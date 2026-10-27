import { isValidTime, offsetMinutes, utcToZoned, zonedToUtc } from '../marketing/publishing/time.js';
import { REGIONAL_LANGUAGES, pinCode } from './locale.js';
import { parseGroupList, parsePersonas } from './persona.js';

/**
 * The AI calling agent's decisions, in code. Pure.
 *
 * The model talks; code decides who is called, when, how many times, and what follows a missed call.
 * Same split as the leads pipeline (`leads/rules.js`): nothing here asks a model anything.
 */

export const CALL_STATUSES = ['scheduled', 'dialing', 'in_progress', 'completed', 'missed', 'failed', 'skipped', 'cancelled', 'unknown'];
export const OUTCOMES = ['interested', 'callback', 'not_interested', 'wrong_number', 'needs_human', 'no_conversation'];
/** A call in one of these can still change; the rest are where it ended. */
export const OPEN_STATUSES = ['scheduled', 'dialing', 'in_progress'];

export const DEFAULT_FALLBACK_LINE =
  "I don't want to give you wrong information on that. I'll send you the details on WhatsApp, and one of our advisors will call you.";

/**
 * A new site's calling settings. Calls are allowed 10:00–19:00, Monday to Saturday: inside the 9:00–21:00
 * window Indian rules allow for calls, and when someone can pick up the follow-up.
 */
export const DEFAULT_PROFILE = Object.freeze({
  timezone: 'Asia/Kolkata',
  hours: { start: '10:00', end: '19:00' },
  days: [1, 2, 3, 4, 5, 6],
  maxAttempts: 3,
  retryMinutes: 120,
  ringSeconds: 30,
  maxCallSeconds: 300,
  dedupeHours: 24,
  agentName: '',
  categories: [],
  fallbackLine: DEFAULT_FALLBACK_LINE,
  // WhatsApp and SMS after a missed call are later work (2026-10-14): off until a site switches them on.
  // `detailsTemplate`: the WhatsApp sent after a call to someone who agreed on the call to get details there
  followups: { whatsapp: false, sms: false, whatsappTemplate: '', whatsappLanguage: 'en', smsText: '', smsTemplateId: '', detailsTemplate: '' },
  // The people who take over from the agent (2026-10-22): the first is alerted after every call worth acting on
  // and is connected to the customer at the callback time they agreed. [{ id, name, phone, email }]
  advisors: [],
  // Meta-approved WhatsApp templates for the advisor: the alert after a call and the reminder before a callback
  // whatsappVia: 'n8n' (Meta's WhatsApp Cloud API step in the workflow) | 'panel' (the panel backend's provider) |
  // 'msg91' (the Messaging module, the site's own MSG91 company): the route for every WhatsApp and SMS the agent sends
  advisorAlerts: { whatsappTemplate: '', reminderTemplate: '', language: 'en', email: true, whatsappVia: 'n8n' },
  excludedUrls: [],
  // Call purposes (2026-10-19): what an uploaded list is called about when it is not an enquiry, e.g. a vet
  // clinic partnership. Written once here, picked in the panel's upload dialog, sent to the agent as its brief
  purposes: [],
  // Who calls (2026-10-23): the business's agent names, each with its voice, the customer groups it suits and its own
  // Muktam agent (persona.js), sent as {{agent_name}}; and the language a call opens in, from the PIN code (locale.js)
  agentPersonas: [],
  // The groups agent and customer names are read against (empty: persona.js DEFAULT_GROUPS)
  agentGroups: [],
  // Automatic when on: every regional language is used except those in `exclude` (locale.js)
  localLanguage: { enabled: false, exclude: [], metroPrefixes: [] },
});

/** At most this many saved purposes per site, each with these limits. */
export const PURPOSE_LIMITS = { count: 20, name: 60, audience: 120, opening: 200, brief: 1500 };

const clip = (value, max) => String(value ?? '').trim().slice(0, max);
const isZone = (zone) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

/** A stored profile filled in with the defaults, so older rows gain new settings. Pure. */
export function resolveProfile(stored = {}) {
  const base = structuredClone(DEFAULT_PROFILE);
  const merged = { ...base, ...(stored ?? {}) };
  merged.hours = { ...base.hours, ...(stored?.hours ?? {}) };
  merged.followups = { ...base.followups, ...(stored?.followups ?? {}) };
  merged.advisorAlerts = { ...base.advisorAlerts, ...(stored?.advisorAlerts ?? {}) };
  merged.localLanguage = { ...base.localLanguage, ...(stored?.localLanguage ?? {}) };
  return merged;
}

/**
 * Checks what a person saved on the Calling page. Returns `{ profile }` or `{ error }` in words. Pure.
 * Only the keys sent are changed; the rest keep their current value.
 */
export function parseProfile(body = {}, current = DEFAULT_PROFILE) {
  const next = resolveProfile(current);
  const has = (key) => Object.prototype.hasOwnProperty.call(body, key);

  if (has('timezone')) {
    if (!isZone(body.timezone)) return { error: 'Timezone is an IANA name, e.g. Asia/Kolkata.' };
    next.timezone = body.timezone;
  }
  if (has('hours')) {
    const start = body.hours?.start ?? next.hours.start;
    const end = body.hours?.end ?? next.hours.end;
    if (!isValidTime(start) || !isValidTime(end)) return { error: 'Calling hours are HH:MM, e.g. 10:00 to 19:00.' };
    if (start >= end) return { error: 'Calling hours must end after they start.' };
    if (start < '09:00' || end > '21:00') return { error: 'Calls may only be made between 09:00 and 21:00.' };
    next.hours = { start, end };
  }
  if (has('days')) {
    const days = [...new Set((Array.isArray(body.days) ? body.days : []).map(Number))].filter((day) => Number.isInteger(day) && day >= 0 && day <= 6).sort();
    if (!days.length) return { error: 'Choose at least one calling day.' };
    next.days = days;
  }
  const whole = (key, min, max, label) => {
    if (!has(key)) return null;
    const value = Number(body[key]);
    if (!Number.isInteger(value) || value < min || value > max) return `${label}: a whole number from ${min} to ${max}.`;
    next[key] = value;
    return null;
  };
  const problem =
    whole('maxAttempts', 1, 5, 'Attempts per enquiry') ??
    whole('retryMinutes', 15, 1440, 'Minutes between attempts') ??
    whole('ringSeconds', 10, 30, 'Seconds to ring') ??
    whole('maxCallSeconds', 60, 900, 'Longest call (seconds)') ??
    whole('dedupeHours', 1, 168, 'Hours before the same number is called again');
  if (problem) return { error: problem };

  if (has('agentName')) next.agentName = clip(body.agentName, 40);
  if (has('agentPersonas')) {
    const parsed = parsePersonas(body.agentPersonas);
    if (parsed.error) return { error: parsed.error };
    next.agentPersonas = parsed.personas;
    // The single name the older engine (our own voice agent) reads: the female name for everyone else, else the first
    const everyone = parsed.personas.find((persona) => persona.voice === 'female' && (persona.everyone || !persona.groups.length)) ?? parsed.personas[0];
    if (everyone) next.agentName = everyone.name;
  }
  if (has('agentGroups')) next.agentGroups = parseGroupList(body.agentGroups);
  if (has('localLanguage')) {
    const given = body.localLanguage ?? {};
    const exclude = [...new Set((Array.isArray(given.exclude) ? given.exclude : []).filter((code) => REGIONAL_LANGUAGES.includes(code)))];
    const prefixes = (Array.isArray(given.metroPrefixes) ? given.metroPrefixes : String(given.metroPrefixes ?? '').split(/[\s,]+/))
      .map((value) => String(value).trim())
      .filter(Boolean);
    const bad = prefixes.find((prefix) => !/^[1-9]\d{2}$/.test(prefix));
    if (bad) return { error: `"${bad}" is not a PIN prefix: metro cities are the first three digits of their PIN code, e.g. 400 for Mumbai.` };
    next.localLanguage = { enabled: Boolean(given.enabled), exclude, metroPrefixes: [...new Set(prefixes)].slice(0, 40) };
  }

  if (has('categories')) next.categories = [...new Set((Array.isArray(body.categories) ? body.categories : []).map((value) => clip(value, 80).toLowerCase()).filter(Boolean))].slice(0, 30);
  if (has('fallbackLine')) {
    const line = clip(body.fallbackLine, 300);
    if (line.length < 20) return { error: 'The fallback line is what the agent says when it does not know: write a full sentence.' };
    next.fallbackLine = line;
  }
  if (has('followups')) {
    const given = body.followups ?? {};
    const followups = { ...next.followups };
    if ('whatsapp' in given) followups.whatsapp = Boolean(given.whatsapp);
    if ('sms' in given) followups.sms = Boolean(given.sms);
    if ('whatsappTemplate' in given) {
      const name = clip(given.whatsappTemplate, 100);
      if (name && !/^[a-z0-9_]+$/.test(name)) return { error: 'A WhatsApp template name is lower-case letters, numbers and underscores, as Meta shows it.' };
      followups.whatsappTemplate = name;
    }
    if ('whatsappLanguage' in given) {
      const code = clip(given.whatsappLanguage, 10) || 'en';
      if (!/^[a-z]{2}(_[A-Z]{2})?$/.test(code)) return { error: 'The template language is a code such as en or en_US.' };
      followups.whatsappLanguage = code;
    }
    if ('detailsTemplate' in given) {
      const name = clip(given.detailsTemplate, 100);
      if (name && !TEMPLATE_NAME.test(name)) return { error: 'A WhatsApp template name is lower-case letters, numbers and underscores, as Meta shows it.' };
      followups.detailsTemplate = name;
    }
    if ('smsText' in given) followups.smsText = clip(given.smsText, 480);
    if ('smsTemplateId' in given) {
      const id = clip(given.smsTemplateId, 30);
      // A DLT template ID (digits) through n8n, or the MSG91 template ID (letters and numbers) through Messaging
      if (id && !/^[A-Za-z0-9]{6,30}$/.test(id)) return { error: 'The SMS template ID is letters and numbers: the DLT template ID, or the MSG91 template ID when SMS goes through Messaging.' };
      followups.smsTemplateId = id;
    }
    next.followups = followups;
  }
  if (has('excludedUrls')) next.excludedUrls = [...new Set((Array.isArray(body.excludedUrls) ? body.excludedUrls : []).map((url) => clip(url, 2000)).filter(Boolean))].slice(0, 2000);
  if (has('purposes')) {
    const parsed = parsePurposes(body.purposes);
    if (parsed.error) return { error: parsed.error };
    next.purposes = parsed.purposes;
  }
  if (has('advisors')) {
    const parsed = parseAdvisors(body.advisors);
    if (parsed.error) return { error: parsed.error };
    next.advisors = parsed.advisors;
  }
  if (has('advisorAlerts')) {
    const given = body.advisorAlerts ?? {};
    const alerts = { ...next.advisorAlerts };
    for (const key of ['whatsappTemplate', 'reminderTemplate']) {
      if (!(key in given)) continue;
      const name = clip(given[key], 100);
      if (name && !TEMPLATE_NAME.test(name)) return { error: 'A WhatsApp template name is lower-case letters, numbers and underscores, as Meta shows it.' };
      alerts[key] = name;
    }
    if ('language' in given) {
      const code = clip(given.language, 10) || 'en';
      if (!/^[a-z]{2}(_[A-Z]{2})?$/.test(code)) return { error: 'The template language is a code such as en or en_US.' };
      alerts.language = code;
    }
    if ('email' in given) alerts.email = Boolean(given.email);
    if ('whatsappVia' in given) {
      if (!['n8n', 'panel', 'msg91'].includes(given.whatsappVia)) return { error: 'WhatsApp goes through n8n, your panel or MSG91 (Messaging).' };
      alerts.whatsappVia = given.whatsappVia;
    }
    next.advisorAlerts = alerts;
  }
  return { profile: next };
}

const TEMPLATE_NAME = /^[a-z0-9_]+$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * The advisors, checked: a name, an Indian mobile (the callback rings it) and, optionally, an email for the
 * alerts. At most 10; an advisor keeps its id once saved. Returns `{ advisors }` or `{ error }`. Pure.
 */
export function parseAdvisors(list) {
  if (!Array.isArray(list)) return { error: 'Advisors are a list.' };
  if (list.length > 10) return { error: 'At most 10 advisors.' };
  const advisors = [];
  for (const item of list) {
    const name = clip(item?.name, 60);
    if (name.length < 2) return { error: 'Each advisor needs a name.' };
    const phone = normalizePhone(item?.phone);
    if (!phone) return { error: `${name}: a 10-digit Indian mobile number (the callback rings it).` };
    const email = clip(item?.email, 190);
    if (email && !EMAIL.test(email)) return { error: `${name}: the email does not look right.` };
    const given = clip(item?.id, 40);
    let id = /^[a-z0-9-]{1,40}$/.test(given) ? given : slug(name) || 'advisor';
    for (let n = 2; advisors.some((advisor) => advisor.id === id); n += 1) id = `${slug(name).slice(0, 36) || 'advisor'}-${n}`;
    advisors.push({ id, name, phone, email });
  }
  return { advisors };
}

/** "Vet clinic partnership" → "vet-clinic-partnership". Pure. */
const slug = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

/**
 * The saved call purposes, checked. A purpose keeps its id once saved (calls and uploads refer to it), a new
 * one gets one from its name. Returns `{ purposes }` or `{ error }` in words. Pure.
 */
export function parsePurposes(list) {
  if (!Array.isArray(list)) return { error: 'Purposes are a list.' };
  if (list.length > PURPOSE_LIMITS.count) return { error: `At most ${PURPOSE_LIMITS.count} call purposes.` };
  const purposes = [];
  for (const item of list) {
    const name = clip(item?.name, PURPOSE_LIMITS.name);
    const brief = clip(item?.brief, PURPOSE_LIMITS.brief);
    if (name.length < 3) return { error: 'Each call purpose needs a name, e.g. "Vet clinic partnership".' };
    if (brief.length < 30) return { error: `"${name}": describe what the agent should say and ask for (at least a couple of sentences).` };
    // "Write with AI" leaves [what we offer] where a fact is needed; the agent would read it out as written
    const placeholder = `${clip(item?.opening, PURPOSE_LIMITS.opening)}\n${brief}`.match(/\[[^\]\n]{2,120}\]/);
    if (placeholder) return { error: `"${name}": fill in ${placeholder[0]} before saving. The agent says the brief as written.` };
    const given = clip(item?.id, 40);
    let id = /^[a-z0-9-]{1,40}$/.test(given) ? given : slug(name) || 'purpose';
    for (let n = 2; purposes.some((purpose) => purpose.id === id); n += 1) id = `${slug(name).slice(0, 36) || 'purpose'}-${n}`;
    purposes.push({ id, name, audience: clip(item?.audience, PURPOSE_LIMITS.audience), opening: clip(item?.opening, PURPOSE_LIMITS.opening), brief });
  }
  if (new Set(purposes.map((purpose) => purpose.name.toLowerCase())).size !== purposes.length) return { error: 'Two call purposes have the same name.' };
  return { purposes };
}

/** The saved purpose with this id, or null. Pure. */
export const purposeFor = (profile, id) => (id ? (resolveProfile(profile).purposes ?? []).find((purpose) => purpose.id === id) ?? null : null);

/**
 * What the agent is told about a purpose call, in one block it can follow ({{call_brief}} for Muktam, a
 * section of the instructions for our own agent). Pure.
 */
export function callBrief(purpose) {
  if (!purpose) return '';
  return [
    `This call is about: ${purpose.name}. It is not a reply to an insurance enquiry.`,
    purpose.audience ? `You are calling: ${purpose.audience}.` : null,
    purpose.brief,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * An Indian phone number reduced to its 10 digits, or null. "+91 98765-43210", "09876543210" and
 * "919876543210" are all 9876543210. A number that does not reduce to a mobile (6–9 first) is refused:
 * calling a half-typed number is a call to a stranger. Pure.
 */
export function normalizePhone(raw) {
  let digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 14 && digits.startsWith('0091')) digits = digits.slice(4);
  else if (digits.length === 13 && digits.startsWith('091')) digits = digits.slice(3);
  else if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();
const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Is `now` inside the profile's calling hours and days? Pure. */
export function withinHours(profile, now = new Date()) {
  const { timezone, hours, days } = resolveProfile(profile);
  const local = utcToZoned(new Date(now).toISOString(), timezone);
  return days.includes(weekday(local.date)) && local.time >= hours.start && local.time < hours.end;
}

/**
 * The first moment at or after `from` when a call may be made: `from` itself inside the hours, else
 * the start of the next calling window. Pure.
 */
export function nextOpening(profile, from = new Date()) {
  const resolved = resolveProfile(profile);
  const at = new Date(from);
  if (withinHours(resolved, at)) return at.toISOString();
  const local = utcToZoned(at.toISOString(), resolved.timezone);
  for (let offset = 0; offset <= 8; offset += 1) {
    const date = addDays(local.date, offset);
    if (!resolved.days.includes(weekday(date))) continue;
    const start = zonedToUtc(date, resolved.hours.start, resolved.timezone);
    if (new Date(start) > at) return start;
  }
  // No day allowed at all cannot happen (parseProfile refuses it), but never loop or call at night
  return null;
}

/**
 * What a new enquiry should lead to:
 *   { action: 'call' }                        call now
 *   { action: 'schedule', at }                outside calling hours: call when they open
 *   { action: 'skip', reason }                recorded, not called (calling off, bad number, category)
 *   { action: 'duplicate', existingId }       the same number is already being called: nothing new
 * Pure.
 *
 * @param {{ profile, enabled, enquiry: { phone, category }, recent: object[], now }} input
 *   `recent` is this site's calls; `enabled` is the Automation switch (and not paused).
 */
export function decideEnquiry({ profile, enabled, enquiry, recent = [], now = new Date(), purpose = null }) {
  const resolved = resolveProfile(profile);
  const phone = normalizePhone(enquiry?.phone);
  if (!phone) return { action: 'skip', reason: 'No valid Indian mobile number in the enquiry.' };

  const since = new Date(now).getTime() - resolved.dedupeHours * 3600_000;
  const same = recent
    .filter((call) => call.phone === phone && !['skipped', 'cancelled', 'failed'].includes(call.status))
    .filter((call) => OPEN_STATUSES.includes(call.status) || new Date(call.createdAt).getTime() >= since)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  if (same.length) return { action: 'duplicate', existingId: same[0].id };

  if (!enabled) return { action: 'skip', reason: 'AI calling is off for this site (Settings → Automation → AI calling).' };
  const category = String(enquiry?.category ?? '').trim().toLowerCase();
  // A purpose call (a partnership list) is not an insurance enquiry: the categories do not apply to it
  if (!purpose && resolved.categories.length && !resolved.categories.includes(category)) {
    return { action: 'skip', reason: `Enquiries about "${category || 'no category'}" are not called (Calling → Settings → Categories).` };
  }
  const at = nextOpening(resolved, now);
  if (!at) return { action: 'skip', reason: 'No calling day is set.' };
  return new Date(at).getTime() <= new Date(now).getTime() ? { action: 'call' } : { action: 'schedule', at };
}

/**
 * Smartflo's webhook, whichever trigger sent it and however the template spells its fields, as one shape.
 * The template we ask for is in the setup guide; the aliases cover Smartflo's own variable names. Pure.
 */
export function parseSmartfloEvent(body = {}) {
  const pick = (...keys) => {
    for (const key of keys) {
      const value = body[key];
      if (value != null && String(value).trim() !== '' && !String(value).startsWith('$')) return String(value).trim();
    }
    return null;
  };
  const statusText = (pick('status', 'call_status', 'callStatus') ?? '').toLowerCase();
  const billsec = Number(pick('billsec', 'bill_sec', 'billable_seconds') ?? NaN);
  const duration = Number(pick('duration', 'call_duration') ?? NaN);
  const connected = (pick('call_connected', 'connected') ?? '').toLowerCase();
  let status = null;
  // Missed first: 'NOANSWER' and 'unanswered' contain 'answer'
  if (/miss|no.?answer|busy|fail|cancel|reject|unanswer/.test(statusText) || connected === 'false') status = 'missed';
  else if (/answer|complet|connected/.test(statusText) || connected === 'true' || (Number.isFinite(billsec) && billsec > 0)) status = 'answered';
  return {
    refId: pick('ref_id', 'refId', 'reference_id'),
    callId: pick('rs_call', 'rscall', 'call_ref'),
    smartfloCallId: pick('call_id', 'uuid'),
    phone: normalizePhone(pick('customer_number', 'customer_number_with_prefix', 'call_to_number', 'client_number', 'destination_number')),
    status,
    statusText: statusText || null,
    hangupCause: pick('hangup_cause', 'hangupCause', 'reason_key'),
    durationSeconds: Number.isFinite(billsec) ? Math.round(billsec) : Number.isFinite(duration) ? Math.round(duration) : null,
    recordingUrl: pick('recording_url', 'recordingUrl'),
  };
}

/**
 * What a call's row becomes when Smartflo says how an attempt ended. Returns `{ patch, followup }`;
 * `followup` is true only on the first missed attempt, so a person gets one WhatsApp and one SMS, not
 * one per retry. Pure.
 */
export function afterHangup(call, event, profile, now = new Date()) {
  const resolved = resolveProfile(profile);
  const nowIso = new Date(now).toISOString();
  const attempts = (call.attempts ?? []).map((attempt) => ({ ...attempt }));
  const current = [...attempts].reverse().find((attempt) => (event.refId && attempt.refId === event.refId) || !attempt.status) ?? attempts.at(-1);
  if (current) Object.assign(current, { status: event.status ?? 'unknown', hangupCause: event.hangupCause, durationSeconds: event.durationSeconds, endedAt: nowIso });
  const base = { attempts, recordingUrl: event.recordingUrl ?? call.recordingUrl ?? null };

  if (event.status === 'answered') {
    // The voice agent's own report may already have closed it; the hangup only adds what Smartflo knows
    const done = call.status === 'completed';
    return {
      patch: {
        ...base,
        status: 'completed',
        nextAttemptAt: null,
        durationSeconds: call.durationSeconds ?? event.durationSeconds ?? null,
        ...(done ? {} : { outcome: call.outcome ?? null }),
      },
      followup: false,
    };
  }

  if (event.status !== 'missed') {
    return { patch: { ...base, status: 'unknown', nextAttemptAt: null, reason: `Smartflo reported "${event.statusText ?? 'nothing'}", which is neither answered nor missed.` }, followup: false };
  }

  const missedBefore = attempts.filter((attempt) => attempt !== current && attempt.status === 'missed').length;
  const followup = missedBefore === 0;
  if ((call.attemptCount ?? attempts.length) < (call.maxAttempts ?? resolved.maxAttempts)) {
    const retryAt = nextOpening(resolved, new Date(new Date(now).getTime() + resolved.retryMinutes * 60_000));
    return { patch: { ...base, status: 'scheduled', nextAttemptAt: retryAt }, followup };
  }
  return { patch: { ...base, status: 'missed', nextAttemptAt: null, reason: `Not answered after ${call.attemptCount ?? attempts.length} attempt(s).` }, followup };
}

/** How long a call may sit in `dialing` with no word from Smartflo before it is closed as unknown. */
export const DIALING_TIMEOUT_MINUTES = 20;

/** Calls stuck in `dialing` (Smartflo never reported back). Pure. */
export const staleDialing = (calls, now = new Date()) =>
  calls.filter((call) => call.status === 'dialing' && new Date(call.updatedAt).getTime() < new Date(now).getTime() - DIALING_TIMEOUT_MINUTES * 60_000);

/** Calls ringing or on the line: each holds one of the account's phone lines. Pure. */
export const activeCalls = (calls) => calls.filter((call) => call.status === 'dialing' || call.status === 'in_progress');

/** How many more calls may start now, with `limit` lines (Settings → AI calling → Calls at a time). Pure. */
export const freeLines = (calls, limit) => Math.max(0, Math.max(1, Number(limit) || 1) - activeCalls(calls).length);

/** Scheduled calls whose time has come, earliest first. Pure. */
export const dueCalls = (calls, now = new Date()) =>
  calls
    .filter((call) => call.status === 'scheduled' && call.nextAttemptAt && new Date(call.nextAttemptAt).getTime() <= new Date(now).getTime())
    .sort((a, b) => String(a.nextAttemptAt).localeCompare(String(b.nextAttemptAt)));

const fill = (text, values) => String(text ?? '').replace(/\{(\w+)\}/g, (match, key) => (values[key] != null && values[key] !== '' ? String(values[key]) : match));

/**
 * The WhatsApp and SMS to send after a missed call, for n8n to deliver. A channel that is off or not set
 * up comes back with `skip` in words, so the call shows why nothing went. Pure.
 *
 * WhatsApp outside the 24-hour window needs a template Meta approved; SMS in India needs the exact text
 * registered on DLT with its template ID. Neither is invented here: both come from the profile.
 */
export function followupMessages({ call, profile, brandName, categoryLabel }) {
  const { followups } = resolveProfile(profile);
  const values = { name: call.name || 'there', brand: brandName || '', category: categoryLabel || call.category || '' };
  // A template's variables are positional: an empty value keeps its place ("your recent enquiry"), or the
  // values after it would shift and a 3-variable template would get 2
  const params = [values.name, values.brand || 'us', values.category || 'recent'];
  const whatsapp = !followups.whatsapp
    ? { skip: 'WhatsApp follow-ups are off.' }
    : !followups.whatsappTemplate
      ? { skip: 'No WhatsApp template is set (Calling → Settings).' }
      : { template: followups.whatsappTemplate, language: followups.whatsappLanguage || 'en', params };
  const sms = !followups.sms
    ? { skip: 'SMS follow-ups are off.' }
    : !followups.smsText || !followups.smsTemplateId
      ? { skip: 'No DLT-registered SMS text and template ID are set (Calling → Settings).' }
      : { text: fill(followups.smsText, values), templateId: followups.smsTemplateId };
  return { phone: call.phone, name: call.name ?? null, whatsapp, sms };
}

/** A site category's label for a category key from the enquiry ("health" → "Health insurance"). Pure. */
export function categoryLabel(category, siteCategories = []) {
  const key = String(category ?? '').trim().toLowerCase();
  if (!key) return '';
  const match = siteCategories.find((label) => String(label).toLowerCase().split(/\s+/)[0] === key.split(/[\s_]+/)[0]);
  return match ?? key.replace(/_/g, ' ');
}

/**
 * An enquiry as n8n forwards it from the website or the panel, whatever its field names. Returns
 * `{ enquiry }` or `{ error }`. The panel keeps each insurance type in its own table, so a reference is
 * "table:id" when both are given (`source_table` + `source_id`). Pure.
 */
export function parseEnquiry(body = {}) {
  const pick = (...keys) => {
    for (const key of keys) {
      const value = body[key];
      if (value != null && String(value).trim() !== '') return String(value).trim();
    }
    return null;
  };
  const rawPhone = pick('phone', 'mobile', 'customer_mobile', 'phone_number', 'mobile_number', 'contact', 'whatsapp');
  if (!rawPhone) return { error: 'The enquiry has no phone number (send "phone" or "mobile").' };
  const table = pick('source_table', 'sourceTable');
  const id = pick('enquiry_ref', 'enquiryRef', 'source_id', 'sourceId', 'id');
  // Where it came from, for the greeting (calling/intro.js); an unknown source is an ordinary form
  const source = ENQUIRY_SOURCES.includes(pick('source')) ? pick('source') : 'form';
  const context = Object.fromEntries(
    [
      ['source', source],
      ['journey', clip(pick('journey'), 40)],
      ['step', clip(pick('step'), 60)],
      ['title', clip(pick('title'), 190)],
      ['reference', clip(pick('reference', 'reference_name', 'lead_by'), 100)],
      ['salutation', clip(pick('salutation', 'title_prefix'), 10)],
      // Where they are: the language the call opens in can follow it (locale.js)
      ['pincode', pinCode(pick('pincode', 'pin_code', 'pin', 'postal_code', 'zip'))],
      // A saved call purpose's id (Calling → Settings → Call purposes), chosen in the panel's upload dialog
      ['purpose', clip(pick('purpose', 'purpose_id', 'purposeId'), 40)],
    ].filter(([, value]) => value),
  );
  return {
    enquiry: {
      enquiryRef: id ? clip(table && !String(id).includes(':') ? `${table}:${id}` : id, 190) : null,
      name: clip(pick('name', 'customer_name', 'full_name', 'fullName'), 190) || null,
      phone: rawPhone,
      category: clip(pick('category', 'insurance_type', 'insuranceType', 'type', 'product'), 80).toLowerCase() || null,
      message: clip(pick('message', 'enquiry', 'comments', 'query', 'notes'), 1000) || null,
      context,
    },
  };
}

/** Where an enquiry can come from (calling/intro.js says what each one hears first). */
export const ENQUIRY_SOURCES = ['form', 'website-request', 'website-journey', 'upload', 'agent', 'whatsapp'];

/** Minutes the zone is ahead of UTC right now, for the screen's "calls go out in IST". Pure. */
export const zoneOffsetMinutes = (timezone, now = new Date()) => offsetMinutes(new Date(now).getTime(), timezone);
