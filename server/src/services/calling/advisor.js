import { config } from '../../config/index.js';
import { callingStore } from '../../store/callingStore.js';
import { HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { generateJson, isAiConfigured, nonSearchingProvider } from '../ai/aiClient.js';
import { agentActor, recordEvent } from '../audit/index.js';
import { isValidDate, isValidTime, utcToZoned, zonedToUtc } from '../marketing/publishing/time.js';
import { sendWhatsapp as sendMessagingWhatsapp } from '../messaging/index.js';
import { getProfile, toN8n } from './index.js';
import { categoryLabel, nextOpening, resolveProfile, withinHours } from './rules.js';

/**
 * What happens after the agent's call, for the people who take over (2026-10-22):
 *
 *   alert      the advisor gets the call's result (WhatsApp template + email) when it is worth acting on
 *   callback   a time the customer agreed is read into a date ("kal shaam 6 baje"), the advisor is reminded
 *              10 minutes before, and at the time Smartflo rings the advisor and then the customer
 *   consent    a customer who said yes to "Can <business> send you the details on WhatsApp?" gets the details
 *              template, and the proof (the lines where it was asked and answered) is kept on the call
 *
 * Everything goes out through n8n: WhatsApp through its follow-up step, email and the connected call through
 * the panel's backend (its mailer, and the Smartflo Click-to-Call its call button already uses). Nothing here
 * throws into the call's own handling: a failure is recorded on the call and the advisor is told in words.
 */

const ACTOR = agentActor('calling-agent');
/** The outcomes an advisor acts on; the rest reach the panel as a remark only. */
export const ACT_ON = ['interested', 'callback', 'needs_human'];
const OUTCOME_WORDS = {
  interested: 'Interested',
  callback: 'Wants a callback',
  needs_human: 'Wants to talk to a person',
  not_interested: 'Not interested',
  wrong_number: 'Wrong number',
  no_conversation: 'No conversation',
};
/** A callback may be read up to this far ahead; anything later is treated as unclear. */
const MAX_AHEAD_DAYS = 30;
/** The advisor is reminded this long before a callback. */
const REMIND_BEFORE_MS = 10 * 60_000;
/** A callback whose time passed by more than this (the server was down, say) is not dialled late. */
const LATE_MS = 30 * 60_000;
/** Advisor calls may be placed in these hours (the legal window for calls), on the site's calling days. */
const ADVISOR_HOURS = { start: '09:00', end: '21:00' };

export const advisorFor = (profile) => resolveProfile(profile).advisors?.[0] ?? null;
const oneLine = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const phoneWords = (phone) => (/^\d{10}$/.test(String(phone)) ? `+91 ${phone.slice(0, 5)} ${phone.slice(5)}` : String(phone ?? ''));

/** "Wed 22 Oct, 2:00 PM" in the site's timezone. Pure. */
export function localWords(iso, timeZone = 'Asia/Kolkata') {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-IN', { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true })
    .format(new Date(iso))
    .replace(' at ', ', ');
}

// ---------------------------------------------------------------------------------------------------
// Consent

const WHATSAPP_WORD = /whats\s?app|व्हाट्स\s?ऐप|व्हाट्सएप|वॉट्सऐप|वाट्सऐप|वॉट्सएप/i;

/**
 * The lines that prove a WhatsApp consent: each agent line that names WhatsApp and the customer's reply after
 * it, numbered as in the transcript. Pure.
 */
export function consentProof(transcript = []) {
  const lines = [];
  transcript.forEach((turn, index) => {
    if (turn.role !== 'agent' || !WHATSAPP_WORD.test(turn.text)) return;
    lines.push({ n: index + 1, role: 'agent', text: oneLine(turn.text, 300) });
    const reply = transcript.slice(index + 1).find((next) => next.role === 'customer');
    if (reply) lines.push({ n: transcript.indexOf(reply) + 1, role: 'customer', text: oneLine(reply.text, 300) });
  });
  return lines.slice(0, 4);
}

/**
 * The consent kept on a call. Only Muktam's explicit "yes" counts (never a model's reading of the call), and
 * only when the transcript has the agent asking about WhatsApp and the customer answering. Pure.
 */
export function whatsappConsent({ said, transcript = [], at = new Date().toISOString() }) {
  if (said !== 'yes') return said === 'no' ? { given: false, at, reason: 'They said no on the call.' } : null;
  const proof = consentProof(transcript);
  if (!proof.some((line) => line.role === 'customer')) return { given: false, at, reason: 'Muktam noted a yes, but the transcript has no line where WhatsApp was asked and answered.' };
  return { given: true, at, source: 'call', proof };
}

// ---------------------------------------------------------------------------------------------------
// Reading the callback time

const TIME_SCHEMA = {
  type: 'object',
  properties: { date: { type: 'string' }, time: { type: 'string' } },
  required: ['date', 'time'],
};

/**
 * The callback time a customer gave in their own words, as an instant, or null when no day and time can be
 * worked out. `now` and the timezone are given to the model in words; code checks what it answers. Never throws.
 */
export async function readCallbackTime(site, said, { now = new Date(), timeZone = 'Asia/Kolkata', callId = null } = {}) {
  const text = oneLine(said, 200);
  if (!text || !isAiConfigured()) return null;
  const local = new Intl.DateTimeFormat('en-IN', { timeZone, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(now);
  try {
    const { data } = await generateJson({
      label: 'calling:callback-time',
      system: [
        'You turn the time a customer asked to be called back, in their own words (English, Hindi or Hinglish), into a date',
        'and a time. "kal" is tomorrow, "parson" the day after, "subah" morning (10:00), "dopahar" afternoon (14:00),',
        '"shaam" evening (18:00), "raat" night (20:00); "Wednesday" is the next Wednesday; a time with no day is today if it',
        'is still ahead, else tomorrow. Answer date as YYYY-MM-DD and time as HH:MM (24-hour). If no day and time can be',
        'worked out ("later", "sometime", "when I am free"), answer both as empty strings.',
      ].join('\n'),
      prompt: `Now: ${local} (${timeZone}).\nThey said: "${text}"`,
      schema: TIME_SCHEMA,
      provider: nonSearchingProvider(),
      spend: { siteId: site.id, feature: 'calling', entityType: 'calling_call', entityId: callId },
    });
    const date = String(data?.date ?? '').trim();
    const time = String(data?.time ?? '').trim();
    if (!isValidDate(date) || !isValidTime(time)) return null;
    const at = zonedToUtc(date, time, timeZone);
    const ms = new Date(at).getTime() - now.getTime();
    return ms > 2 * 60_000 && ms < MAX_AHEAD_DAYS * 86_400_000 ? at : null;
  } catch (err) {
    logger.warn(`Calling: could not read the callback time "${text}": ${err.message}`);
    return null;
  }
}

/** A callback time moved into the hours an advisor may call (09:00–21:00 on the calling days), with why. Pure. */
export function advisorSlot(profile, at) {
  const resolved = { ...resolveProfile(profile), hours: ADVISOR_HOURS };
  if (withinHours(resolved, at)) return { at, moved: null };
  const next = nextOpening(resolved, at);
  return { at: next, moved: next ? `asked for ${localWords(at, resolved.timezone)}, outside calling hours` : 'no calling day is set' };
}

// ---------------------------------------------------------------------------------------------------
// The advisor's alert

/**
 * What the advisor is sent about a call. WhatsApp template parameters are single lines (Meta refuses new
 * lines in them): name, phone, about, outcome, summary, callback. Pure.
 */
export function advisorAlert({ call, topic, callback = null, consent = null, link = null, timeZone = 'Asia/Kolkata' }) {
  const name = oneLine(call.name, 80) || 'A customer';
  const outcome = OUTCOME_WORDS[call.outcome] ?? (call.outcome ? String(call.outcome) : 'No outcome');
  const when = callback ? (callback.dueAt ? localWords(callback.dueAt, timeZone) : `time not clear ("${oneLine(callback.said, 80)}"): please call`) : 'none asked';
  const summary = oneLine(call.summary, 400) || 'No summary.';
  const lines = [
    `${name} (${phoneWords(call.phone)}) about ${topic}.`,
    `Outcome: ${outcome}.`,
    `Summary: ${summary}`,
    `Callback: ${when}${callback?.dueAt ? ` (they said "${oneLine(callback.said, 80)}"). You will be connected automatically: your phone rings first.` : ''}`,
    consent ? `WhatsApp details: ${consent.given ? 'they agreed on the call' : 'not agreed'}.` : null,
    link ? `Call record: ${link}` : null,
  ].filter(Boolean);
  return {
    whatsappParams: [name, phoneWords(call.phone), oneLine(topic, 80), outcome, summary, oneLine(when, 120)],
    subject: `${outcome}: ${name}, ${oneLine(topic, 60)}${callback?.dueAt ? `, callback ${localWords(callback.dueAt, timeZone)}` : ''}`,
    text: lines.join('\n'),
  };
}

/** The reminder before a callback: WhatsApp parameters (name, phone, time, about) and an email. Pure. */
export function callbackReminder({ callback, timeZone = 'Asia/Kolkata' }) {
  const name = oneLine(callback.name, 80) || 'A customer';
  const when = localWords(callback.dueAt, timeZone);
  return {
    whatsappParams: [name, phoneWords(callback.phone), when, oneLine(callback.topic, 80) || 'their enquiry'],
    subject: `Callback at ${when}: ${name}`,
    text: `In about 10 minutes, at ${when}, your phone will ring and connect you to ${name} (${phoneWords(callback.phone)}) about ${callback.topic || 'their enquiry'}. They said: "${oneLine(callback.said, 120)}".`,
  };
}

const topicOf = (site, call) => call.context?.purposeName || categoryLabel(call.category, site.categories ?? []) || 'their enquiry';
const callLink = (site) => (config.publicBaseUrl ? `${config.publicBaseUrl}/calling/${site.id}` : null);

/**
 * Sends one WhatsApp template, by the route the profile chose: n8n's Meta step (`followup`), or the panel
 * backend's provider (MSG91 for TommyAndFurry) through the workflow's panel step. `{ status, error }`.
 */
async function sendWhatsapp(site, profile, { phone, name, template, language, params, call = { id: null }, purpose = 'calling' }) {
  const via = resolveProfile(profile).advisorAlerts.whatsappVia;
  if (via === 'msg91') return viaMessaging(site, { phone, template, language, params, call, purpose });
  if (via === 'panel') {
    const sent = await toN8n(site, { type: 'panel', action: 'whatsapp', to: phone, name: name ?? null, template, language: language || 'en', params, call });
    return { status: sent.ok ? 'sent' : sent.skipped ? 'skipped' : 'failed', error: sent.ok ? null : sent.error ?? null };
  }
  const sent = await toN8n(site, { type: 'followup', call, phone, name, whatsapp: { template, language: language || 'en', params } });
  const ok = sent.answer?.sent && 'whatsapp' in sent.answer.sent ? Boolean(sent.answer.sent.whatsapp) : sent.ok;
  return { status: ok ? 'sent' : sent.skipped ? 'skipped' : 'failed', error: ok ? null : (sent.answer?.errors ?? [])[0] ?? sent.error ?? null };
}

/**
 * One WhatsApp template through the Messaging module (the site's MSG91 company): `{ status, error }` as the
 * follow-up entries keep it. 'unknown' means MSG91 may have sent it (a timeout); it is never retried.
 */
export async function viaMessaging(site, { phone, template, language, params, call = { id: null }, purpose = 'calling' }) {
  try {
    const result = await sendMessagingWhatsapp(site, { to: phone, template, language, params, purpose, ref: call?.id ? `calling_call:${call.id}` : null, actor: ACTOR });
    if (result.status === 'sent') return { status: 'sent', error: null, messageId: result.message?.id ?? null };
    if (result.status === 'blocked') return { status: 'skipped', error: result.message?.error ?? 'This number opted out of messages.' };
    return { status: result.status === 'unknown' ? 'unknown' : 'failed', error: result.message?.error ?? null, messageId: result.message?.id ?? null };
  } catch (err) {
    // Messaging not set up, or a number that is not an Indian mobile: nothing was sent
    return { status: err.status === 409 ? 'skipped' : 'failed', error: err.message };
  }
}

/** Sends the advisor a WhatsApp template and an email; returns the follow-up entries to keep on the call. */
async function tellAdvisor(site, profile, advisor, message, template, purpose = 'advisor-alert') {
  const alerts = resolveProfile(profile).advisorAlerts;
  const at = new Date().toISOString();
  const entries = [];
  if (template) {
    const sent = await sendWhatsapp(site, profile, { phone: advisor.phone, name: advisor.name, template, language: alerts.language, params: message.whatsappParams, purpose });
    entries.push({ channel: 'advisor-whatsapp', at, ...sent, to: advisor.name });
  } else {
    entries.push({ channel: 'advisor-whatsapp', at, status: 'skipped', error: 'No WhatsApp template for advisor alerts (Calling → Settings → Advisors).', to: advisor.name });
  }
  if (alerts.email && advisor.email) {
    const sent = await toN8n(site, { type: 'panel', action: 'notify', to: { email: advisor.email, name: advisor.name }, subject: message.subject, text: message.text });
    entries.push({ channel: 'advisor-email', at, status: sent.ok ? 'sent' : sent.skipped ? 'skipped' : 'failed', error: sent.ok ? null : sent.error ?? null, to: advisor.name });
  }
  return entries;
}

async function addFollowups(site, call, entries) {
  if (!entries.length) return call;
  const fresh = (await callingStore.calls.get(site.id, call.id)) ?? call;
  return callingStore.calls.update(site.id, call.id, { followups: [...(fresh.followups ?? []), ...entries] });
}

/**
 * After an answered call is closed (`finishCall`): schedules the callback the customer agreed, alerts the
 * advisor when the call is worth acting on, and sends the details a consenting customer asked for. Never throws.
 */
export async function afterCall(site, call, { callbackTime = null } = {}) {
  try {
    const profile = await getProfile(site);
    const advisor = advisorFor(profile);
    const topic = topicOf(site, call);
    const entries = [];

    let callback = null;
    const said = oneLine(callbackTime, 200);
    if (said && advisor && !['not_interested', 'wrong_number'].includes(call.outcome)) {
      callback = await scheduleCallback(site, profile, call, { said, advisor, topic });
    }

    if (advisor && (ACT_ON.includes(call.outcome) || callback)) {
      const message = advisorAlert({ call, topic, callback, consent: call.context?.whatsappConsent ?? null, link: callLink(site), timeZone: profile.timezone });
      entries.push(...(await tellAdvisor(site, profile, advisor, message, profile.advisorAlerts.whatsappTemplate)));
    }
    // No advisor set: nothing is noted on every call; the Settings screen and Setup say advisors are missing

    const consent = call.context?.whatsappConsent;
    const template = profile.followups.detailsTemplate;
    if (consent?.given && template) {
      const sent = await sendWhatsapp(site, profile, {
        phone: call.phone,
        name: call.name,
        template,
        language: profile.followups.whatsappLanguage,
        purpose: 'details',
        params: [oneLine(call.name, 80) || 'there', oneLine(topic, 80)],
        call: { id: call.id, enquiryRef: call.enquiryRef, category: call.category },
      });
      entries.push({ channel: 'details-whatsapp', at: new Date().toISOString(), ...sent });
    }
    return await addFollowups(site, call, entries);
  } catch (err) {
    logger.warn(`Calling: after-call steps for ${call.id} failed: ${err.message}`);
    return call;
  }
}

// ---------------------------------------------------------------------------------------------------
// Callbacks

/** Records the callback a customer agreed; one an advisor can be connected to soon is armed at once. */
async function scheduleCallback(site, profile, call, { said, advisor, topic }) {
  const read = await readCallbackTime(site, said, { timeZone: profile.timezone, callId: call.id });
  const slot = read ? advisorSlot(profile, read) : { at: null, moved: null };
  const row = await callingStore.callbacks.insert({
    siteId: site.id,
    callId: call.id,
    enquiryRef: call.enquiryRef ?? null,
    name: call.name ?? null,
    phone: call.phone,
    topic,
    said,
    dueAt: slot.at,
    advisor,
    status: slot.at ? 'scheduled' : 'unclear',
    attempts: [],
    note: slot.moved ?? (slot.at ? null : 'No day and time could be read from what they said: the advisor was asked to call.'),
  });
  recordEvent({ actor: ACTOR, siteId: site.id, action: 'calling.callback.schedule', entityType: 'calling_callback', entityId: row.id, summary: slot.at ? `Callback for ${advisor.name} at ${localWords(slot.at, profile.timezone)}` : `Callback time not clear ("${said}")` });
  if (slot.at && new Date(slot.at).getTime() - Date.now() < 16 * 60_000) arm(site, row);
  return row;
}

/** Timers armed in this process, by callback id. The scheduler re-arms after a restart (`runCallbacks`). */
const armed = new Map();

function arm(site, row, now = Date.now()) {
  if (armed.has(row.id) || !row.dueAt) return false;
  const due = new Date(row.dueAt).getTime();
  const timers = [];
  if (row.status === 'scheduled') timers.push(setTimeout(() => remind(site, row.id).catch(() => {}), Math.max(0, due - REMIND_BEFORE_MS - now)));
  timers.push(setTimeout(() => dial(site, row.id).catch(() => {}), Math.max(0, due - now)));
  timers.forEach((timer) => timer.unref?.());
  armed.set(row.id, timers);
  return true;
}

/** For tests: forget armed timers. */
export function _disarmAll() {
  for (const timers of armed.values()) timers.forEach(clearTimeout);
  armed.clear();
}

/**
 * The scheduler's part (run by the `calling` task every 15 minutes): arms exact timers for callbacks due
 * before the next run, and closes those whose time passed long ago (the advisor is told). `{ armed, missed }`.
 */
export async function runCallbacks(site, { now = new Date() } = {}) {
  const rows = await callingStore.callbacks.find({ siteId: site.id, status: ['scheduled', 'reminded'] });
  let count = 0;
  let missed = 0;
  for (const row of rows) {
    const due = new Date(row.dueAt).getTime();
    if (!Number.isFinite(due)) continue;
    if (due < now.getTime() - LATE_MS) {
      const closed = await callingStore.callbacks.updateIf(site.id, row.id, { status: ['scheduled', 'reminded'] }, { status: 'missed', note: 'The time passed while the agent could not dial (the server was down). Please call them.' });
      if (closed) {
        missed += 1;
        await remark(site, closed, `Advisor callback missed (${localWords(closed.dueAt)}): the time passed before it could be placed. ${closed.advisor?.name ?? 'The advisor'} was asked to call.`);
        await tellAdvisorPlain(site, closed, `Missed callback: ${closed.name ?? 'a customer'}`, `The callback with ${closed.name ?? 'a customer'} (${phoneWords(closed.phone)}) at ${localWords(closed.dueAt)} could not be placed in time. Please call them.`);
      }
      continue;
    }
    if (due <= now.getTime() + 16 * 60_000 && arm(site, row, now.getTime())) count += 1;
  }
  return { armed: count, missed };
}

async function remind(site, id) {
  const row = await callingStore.callbacks.updateIf(site.id, id, { status: 'scheduled' }, { status: 'reminded', remindedAt: new Date().toISOString() });
  if (!row) return;
  const profile = await getProfile(site);
  const message = callbackReminder({ callback: row, timeZone: profile.timezone });
  const entries = await tellAdvisor(site, profile, row.advisor, message, profile.advisorAlerts.reminderTemplate, 'callback-reminder');
  const call = await callingStore.calls.get(site.id, row.callId);
  if (call) await addFollowups(site, call, entries.map((entry) => ({ ...entry, channel: `reminder-${entry.channel.replace('advisor-', '')}` })));
}

/** Connects the advisor to the customer: claims the callback, then asks Smartflo (through the panel) to dial. */
export async function dial(site, id) {
  armed.delete(id);
  const row = await callingStore.callbacks.updateIf(site.id, id, { status: ['scheduled', 'reminded'] }, { status: 'dialing' });
  if (!row) return null;
  const sent = await toN8n(site, {
    type: 'panel',
    action: 'advisor-call',
    agent_number: row.advisor?.phone,
    destination_number: row.phone,
    call: { id: row.callId, enquiryRef: row.enquiryRef },
  });
  const refId = sent.answer?.data?.ref_id ?? sent.answer?.ref_id ?? null;
  const attempt = { at: new Date().toISOString(), ok: sent.ok, refId: refId ? String(refId) : null, error: sent.ok ? null : sent.error ?? 'Smartflo did not take the call.' };
  const done = await callingStore.callbacks.update(site.id, id, { status: sent.ok ? 'placed' : 'failed', attempts: [...(row.attempts ?? []), attempt], note: sent.ok ? null : attempt.error });
  recordEvent({ actor: ACTOR, siteId: site.id, action: sent.ok ? 'calling.callback.dial' : 'calling.callback.fail', entityType: 'calling_callback', entityId: id, summary: `${sent.ok ? 'Connected' : 'Could not connect'} ${row.advisor?.name ?? 'the advisor'} to ${row.name ?? 'the customer'}`, error: attempt.error });
  await remark(site, done, sent.ok ? `Advisor callback placed: ${row.advisor?.name ?? 'advisor'} connected to the customer at ${localWords(row.dueAt)} (Smartflo).` : `Advisor callback could not be placed at ${localWords(row.dueAt)}: ${attempt.error}`);
  if (!sent.ok) await tellAdvisorPlain(site, done, `Could not connect you to ${row.name ?? 'a customer'}`, `The automatic callback to ${row.name ?? 'a customer'} (${phoneWords(row.phone)}) at ${localWords(row.dueAt)} could not be placed: ${attempt.error}. Please call them.`);
  return done;
}

/** A plain email to the callback's advisor (no template): for a missed or failed callback. */
async function tellAdvisorPlain(site, row, subject, text) {
  if (!row.advisor?.email) return;
  await toN8n(site, { type: 'panel', action: 'notify', to: { email: row.advisor.email, name: row.advisor.name }, subject, text });
}

async function remark(site, row, text) {
  if (!row?.enquiryRef) return;
  await toN8n(site, { type: 'result', call: { id: row.callId, enquiryRef: row.enquiryRef }, remark: text });
}

// ---------------------------------------------------------------------------------------------------
// The screen

/** Callbacks for the Calls screen, newest first. */
export async function listCallbacks(site) {
  const rows = await callingStore.callbacks.find({ siteId: site.id });
  return rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 200);
}

/** "Cancel" or "Call now" on a waiting callback. */
export async function actOnCallback(site, id, action, actor) {
  const row = await callingStore.callbacks.get(site.id, id);
  if (!row) throw new HttpError(404, 'Callback not found');
  if (action === 'cancel') {
    const done = await callingStore.callbacks.updateIf(site.id, id, { status: ['scheduled', 'reminded', 'unclear'] }, { status: 'cancelled', note: `Cancelled by ${actor?.name ?? actor?.username ?? 'a person'}.` });
    if (!done) throw new HttpError(409, `This callback is ${row.status}; it cannot be cancelled.`);
    for (const timer of armed.get(id) ?? []) clearTimeout(timer);
    armed.delete(id);
    return done;
  }
  if (action === 'now') {
    if (!row.advisor?.phone) throw new HttpError(409, 'This callback has no advisor.');
    const ready = ['failed', 'missed', 'unclear'].includes(row.status) ? await callingStore.callbacks.update(site.id, id, { status: 'scheduled' }) : row;
    if (!['scheduled', 'reminded'].includes(ready.status)) throw new HttpError(409, `This callback is ${row.status}.`);
    for (const timer of armed.get(id) ?? []) clearTimeout(timer);
    return dial(site, id);
  }
  throw new HttpError(400, 'Cancel or now.');
}
