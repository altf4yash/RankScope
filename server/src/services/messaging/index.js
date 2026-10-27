import { randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from '../../config/index.js';
import { ConnectorError } from '../../integrations/connector.js';
import { fetchWhatsappTemplates, readTemplates, sendSms as msg91Sms, sendWhatsappTemplate, sendWhatsappText } from '../../integrations/msg91/client.js';
import { callingStore } from '../../store/callingStore.js';
import { messagingStore } from '../../store/messagingStore.js';
import { HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { recordEvent } from '../audit/index.js';
import { brandDigest, buildBrandContext } from '../marketing/brand/context.js';
import { isVaultConfigured, open, seal } from '../vault/index.js';
import { writeDraft } from './drafts.js';
import { blocks, checkReply, conversationText, DRAFT_INTENTS, mentionsTime, previewOf, readIntent, warns, windowState, withDisclaimers } from './inbox.js';
import { cleanSettings, DEFAULT_SETTINGS, isTemplateName, maskNumber, nextStatus, optChange, readWebhook, templateValues, toMsisdn } from './rules.js';

/**
 * The Messaging module: WhatsApp templates and SMS through the site's MSG91 company, the reports that come
 * back, and opt-outs.
 *
 * Every send is recorded before it goes (`sending`), then marked `sent` with MSG91's reference, `failed`
 * when MSG91 said no, or `unknown` when it may have gone (a timeout): an unknown send is never retried.
 * Delivery reports and replies arrive at `/api/hooks/msg91/:siteId/:token` and move a message forward only
 * (sent → delivered → read). A number that replied STOP gets nothing until it replies START.
 *
 * The AuthKey and the webhook token are sealed by the vault per site, never listed, logged or audited.
 */

const TEMPLATE_TTL_MS = 10 * 60_000;
/** A delivery report without MSG91's reference is matched to a send to that number this recent. */
const MATCH_WINDOW_MS = 3 * 24 * 3600_000;
const AUTHKEY = /^[A-Za-z0-9]{10,100}$/;

const sealContext = (siteId) => `messaging:${siteId}`;
const templateCache = new Map();

async function settingsRow(site) {
  const [row] = await messagingStore.settings.find({ siteId: site.id });
  return row ?? null;
}

function secretOf(site, row) {
  if (!row?.secret) return {};
  try {
    return open(row.secret, sealContext(site.id)) ?? {};
  } catch (err) {
    logger.warn(`Messaging: the stored MSG91 key for ${site.domain ?? site.id} could not be opened: ${err.message}`);
    return {};
  }
}

const settingsOf = (row) => ({ ...DEFAULT_SETTINGS, ...(row?.settings ?? {}) });

/** What is set up and what is missing, in words. Pure over the row and its opened secret. */
function readiness(settings, secret) {
  const missing = [];
  if (!secret.authkey) missing.push('the MSG91 AuthKey');
  if (!settings.whatsappNumber) missing.push('the WhatsApp number');
  return {
    whatsapp: Boolean(secret.authkey && settings.whatsappNumber),
    sms: Boolean(secret.authkey && settings.smsSender),
    missing,
  };
}

/** The site's messaging settings for the screen: never the AuthKey or the webhook token. */
export async function getMessaging(site) {
  const row = await settingsRow(site);
  const secret = secretOf(site, row);
  const settings = settingsOf(row);
  return {
    settings,
    hasAuthKey: Boolean(secret.authkey),
    hasWebhook: Boolean(secret.webhookToken),
    ready: readiness(settings, secret),
    vault: isVaultConfigured(),
    publicBaseUrl: config.publicBaseUrl || null,
    updatedAt: row?.updatedAt ?? null,
    updatedBy: row?.updatedBy ?? null,
  };
}

/** Saves the settings; an AuthKey typed in replaces the stored one. Returns the screen's view. */
export async function saveMessaging(site, body = {}, actor = null) {
  const row = await settingsRow(site);
  const current = settingsOf(row);
  const cleaned = cleanSettings(body, current);
  if (cleaned.error) throw new HttpError(400, cleaned.error);

  const secret = { ...secretOf(site, row) };
  let keyChanged = false;
  if (typeof body.authkey === 'string' && body.authkey.trim()) {
    const key = body.authkey.trim();
    if (!AUTHKEY.test(key)) throw new HttpError(400, 'That does not look like an MSG91 AuthKey (letters and numbers, from AuthKey at the top of the MSG91 dashboard).');
    secret.authkey = key;
    keyChanged = true;
  } else if (body.removeAuthKey === true) {
    delete secret.authkey;
    keyChanged = true;
  }
  if (!secret.webhookToken) secret.webhookToken = randomBytes(24).toString('hex');
  if (!isVaultConfigured()) throw new HttpError(400, 'VAULT_KEY is not set on the server, so the MSG91 AuthKey cannot be stored safely.');

  const values = { settings: cleaned.settings, secret: seal(secret, sealContext(site.id)), updatedBy: actor?.username ?? actor?.name ?? null };
  if (row) await messagingStore.settings.update(site.id, row.id, values);
  else await messagingStore.settings.insert({ siteId: site.id, ...values });
  templateCache.delete(site.id);

  const changed = Object.keys(cleaned.settings).filter((key) => JSON.stringify(cleaned.settings[key]) !== JSON.stringify(current[key]));
  recordEvent({
    actor,
    siteId: site.id,
    action: 'messaging.settings.save',
    entityType: 'messaging_settings',
    summary: `Messaging settings saved${keyChanged ? ' (MSG91 AuthKey changed)' : ''}`,
    details: { changed, authKeyChanged: keyChanged },
  });
  return getMessaging(site);
}

/** The webhook address MSG91 sends reports and replies to. It carries the token: for managers only. */
export async function webhookAddress(site) {
  const row = await settingsRow(site);
  const token = secretOf(site, row).webhookToken;
  if (!token) throw new HttpError(409, 'Save the Messaging settings once to create the webhook address.');
  const path = `/api/hooks/msg91/${site.id}/${token}`;
  return { path, url: config.publicBaseUrl ? `${config.publicBaseUrl}${path}` : null, publicBaseUrl: config.publicBaseUrl || null };
}

async function connection(site) {
  const row = await settingsRow(site);
  const secret = secretOf(site, row);
  const settings = settingsOf(row);
  return { settings, secret, ready: readiness(settings, secret) };
}

/** The site's settings and opened secret, for the template studio only (it submits templates with the key). */
export const messagingConnection = (site) => connection(site);

/** Forgets the cached template list, after a template was submitted. */
export const forgetTemplates = (site) => templateCache.delete(site.id);

/** The approved and pending WhatsApp templates on the site's number, from MSG91 (cached 10 minutes). */
export async function listTemplates(site, { refresh = false } = {}) {
  const { settings, secret, ready } = await connection(site);
  if (!ready.whatsapp) throw new HttpError(409, `Messaging is not set up: add ${ready.missing.join(' and ')} in Messaging → Settings.`);
  const cached = templateCache.get(site.id);
  if (!refresh && cached && Date.now() - cached.at < TEMPLATE_TTL_MS) return { templates: cached.templates, fetchedAt: new Date(cached.at).toISOString() };
  try {
    const answer = await fetchWhatsappTemplates({ authkey: secret.authkey, integratedNumber: settings.whatsappNumber });
    const templates = readTemplates(answer);
    templateCache.set(site.id, { at: Date.now(), templates });
    return { templates, fetchedAt: new Date().toISOString() };
  } catch (err) {
    if (err instanceof ConnectorError) throw new HttpError(502, err.message);
    throw err;
  }
}

async function contactOf(site, number) {
  const [contact] = await messagingStore.contacts.find({ siteId: site.id, number });
  return contact ?? null;
}

const publicMessage = (message) => message;

/**
 * Sends one record-first message through `deliver()`, which returns `{ requestId }` or throws. Returns
 * `{ status, message }`; never throws for a refusal (the row says why), only for bad input.
 */
async function recordAndSend(site, { channel, number, template = null, params = [], body = null, purpose, ref, actor }, deliver) {
  const contact = await contactOf(site, number);
  const base = { siteId: site.id, channel, direction: 'outbound', number, template, params, body, purpose: purpose ?? null, ref: ref ?? null, createdBy: actor?.username ?? actor?.name ?? null };
  if (contact?.optedOut) {
    const message = await messagingStore.messages.insert({ ...base, status: 'blocked', error: `Not sent: this number opted out${contact.optNote ? ` (${contact.optNote})` : ''}.` });
    return { status: 'blocked', message: publicMessage(message) };
  }
  const row = await messagingStore.messages.insert({ ...base, status: 'sending' });
  let status = 'sent';
  let error = null;
  let requestId = null;
  try {
    ({ requestId } = await deliver());
  } catch (err) {
    if (!(err instanceof ConnectorError)) logger.warn(`Messaging: unexpected error sending ${channel} for ${site.domain ?? site.id}: ${err.message}`);
    status = err instanceof ConnectorError && !err.ambiguous ? 'failed' : 'unknown';
    error = err.message;
  }
  const message = await messagingStore.messages.update(site.id, row.id, { status, error, requestId });
  // A send to someone who has written to us is part of their conversation in the inbox
  if (contact && channel === 'whatsapp' && status !== 'failed') {
    await messagingStore.contacts.update(site.id, contact.id, { lastMessageAt: message.createdAt, lastPreview: previewOf(message), lastDirection: 'outbound' });
  }
  recordEvent({
    actor,
    siteId: site.id,
    action: `messaging.${channel}.send`,
    entityType: 'messaging_message',
    entityId: row.id,
    summary: `${channel === 'whatsapp' ? 'WhatsApp' : 'SMS'} ${template ? `"${template}"` : 'reply'} to ${maskNumber(number)}: ${status}`,
    details: { purpose: purpose ?? null, ref: ref ?? null, requestId },
    error: status === 'sent' ? null : error,
  });
  return { status, message: publicMessage(message) };
}

/**
 * Sends one approved WhatsApp template. `params` fill {{1}}, {{2}}… in order. Throws `HttpError` only for
 * input that can never work (a bad number, messaging not set up); a refusal is returned as `status`.
 */
export async function sendWhatsapp(site, { to, template, params = [], language = null, buttonParam = null, purpose = null, ref = null, actor = null }) {
  const number = toMsisdn(to);
  if (!number) throw new HttpError(400, 'That is not an Indian mobile number (10 digits, or 91 and 10 digits).');
  if (!isTemplateName(template)) throw new HttpError(400, 'A WhatsApp template name is lower-case letters, numbers and underscores, as MSG91 shows it.');
  const { settings, secret, ready } = await connection(site);
  if (!ready.whatsapp) throw new HttpError(409, `Messaging is not set up: add ${ready.missing.join(' and ')} in Messaging → Settings.`);
  const values = templateValues(params);
  const cached = templateCache.get(site.id)?.templates?.find((item) => item.name === template);
  return recordAndSend(site, { channel: 'whatsapp', number, template, params: values, purpose, ref, actor }, () =>
    sendWhatsappTemplate({
      authkey: secret.authkey,
      integratedNumber: settings.whatsappNumber,
      to: number,
      template,
      language: language || cached?.language || settings.whatsappLanguage || 'en',
      params: values,
      namespace: cached?.namespace ?? null,
      buttonParam,
    }),
  );
}

/**
 * Sends one SMS through an MSG91 template (its DLT template mapped in MSG91). `variables` are named as in
 * the MSG91 template (var1, var2…). Same contract as `sendWhatsapp`.
 */
export async function sendSms(site, { to, templateId, variables = {}, purpose = null, ref = null, actor = null }) {
  const number = toMsisdn(to);
  if (!number) throw new HttpError(400, 'That is not an Indian mobile number (10 digits, or 91 and 10 digits).');
  if (!/^[A-Za-z0-9]{6,64}$/.test(String(templateId ?? ''))) throw new HttpError(400, 'The MSG91 SMS template ID is the ID MSG91 shows for the template (letters and numbers).');
  const { secret, ready } = await connection(site);
  if (!ready.sms) throw new HttpError(409, 'SMS is not set up: add the MSG91 AuthKey and the DLT sender ID in Messaging → Settings.');
  const clean = Object.fromEntries(Object.entries(variables).map(([key, value]) => [key, templateValues([value])[0]]));
  return recordAndSend(site, { channel: 'sms', number, template: String(templateId), params: Object.values(clean), purpose, ref, actor }, () =>
    msg91Sms({ authkey: secret.authkey, templateId, to: number, variables: clean }),
  );
}

/** Which channels can send for this site now: `{ whatsapp, sms, missing }`. */
export async function messagingReady(site) {
  return (await connection(site)).ready;
}

const sameToken = (given, expected) => {
  const a = Buffer.from(String(given ?? ''));
  const b = Buffer.from(String(expected ?? ''));
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
};

async function noteInbound(site, settings, event, at) {
  const message = await messagingStore.messages.insert({ siteId: site.id, channel: 'whatsapp', direction: 'inbound', number: event.number, body: event.text ? String(event.text).slice(0, 4000) : null, status: 'received', requestId: event.requestId ? String(event.requestId) : null, reports: [] });
  const change = optChange(event.text, { optOutWords: settings.optOutWords });
  const intent = change ? `opt-${change}` : readIntent(event.text);
  const contact = await contactOf(site, event.number);
  // Every message opens the conversation again and counts as unread until someone opens it
  const patch = {
    lastInboundAt: at,
    lastMessageAt: message.createdAt,
    lastPreview: previewOf(message),
    lastDirection: 'inbound',
    lastIntent: intent,
    unread: (contact?.unread ?? 0) + 1,
    conversation: 'open',
    handledBy: null,
    handledAt: null,
  };
  if (!contact?.name) patch.name = (await enquiryOf(site, event.number))?.name ?? null;
  if (change === 'out') Object.assign(patch, { optedOut: true, optedOutAt: at, optNote: `replied "${String(event.text).trim().slice(0, 40)}"` });
  if (change === 'in') Object.assign(patch, { optedOut: false, optedOutAt: null, optNote: `replied "${String(event.text).trim().slice(0, 40)}"` });
  if (contact) await messagingStore.contacts.update(site.id, contact.id, patch);
  else await messagingStore.contacts.insert({ siteId: site.id, number: event.number, optedOut: false, ...patch });
  if (change) {
    recordEvent({ actor: AGENT, siteId: site.id, action: change === 'out' ? 'messaging.opt-out' : 'messaging.opt-in', entityType: 'messaging_contact', summary: `${maskNumber(event.number)} ${change === 'out' ? 'opted out' : 'opted back in'} by replying` });
    return;
  }
  // What follows (a call booked, a draft) runs after MSG91 has its answer: a webhook must answer quickly
  later(() => followUp(site, settings, event.number, message, intent));
}

async function noteReport(site, event, at) {
  let message = null;
  if (event.requestId) [message] = await messagingStore.messages.find({ siteId: site.id, requestId: String(event.requestId) });
  if (!message && event.number) {
    const since = new Date(Date.now() - MATCH_WINDOW_MS).toISOString();
    const candidates = (await messagingStore.messages.find({ siteId: site.id, number: event.number, direction: 'outbound' }))
      .filter((row) => row.createdAt >= since && (!event.template || row.template === event.template))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    message = candidates[0] ?? null;
  }
  if (!message) return false;
  const status = nextStatus(message.status, event.status);
  const reports = [...(message.reports ?? []), { at, status: event.status ?? null, reason: event.reason ?? null }].slice(-20);
  await messagingStore.messages.update(site.id, message.id, { reports, ...(status ? { status } : {}), ...(status === 'failed' && event.reason ? { error: String(event.reason).slice(0, 1000) } : {}) });
  return true;
}

/**
 * A call MSG91 makes to `/api/hooks/msg91/:siteId/:token`: delivery reports and incoming messages. The
 * token is compared in constant time and every failure answers the same 401.
 */
export async function receiveWebhook(site, token, body) {
  const row = await settingsRow(site);
  if (!sameToken(token, secretOf(site, row).webhookToken)) throw new HttpError(401, 'Not authorised.');
  const settings = settingsOf(row);
  const at = new Date().toISOString();
  let matched = 0;
  let inbound = 0;
  const events = readWebhook(body);
  for (const event of events) {
    if (!event.number && !event.requestId) continue;
    if (event.direction === 'inbound' && event.number) {
      await noteInbound(site, settings, event, at);
      inbound += 1;
    } else if (await noteReport(site, event, at)) matched += 1;
  }
  return { ok: true, events: events.length, matched, inbound };
}

/** Messages for the screen, newest first, with counts by status. */
export async function listMessages(site, { channel = null, direction = null, status = null, number = null, limit = 50, offset = 0 } = {}) {
  const filter = { siteId: site.id };
  if (channel) filter.channel = channel;
  if (direction) filter.direction = direction;
  if (status) filter.status = status;
  if (number) {
    const msisdn = toMsisdn(number);
    if (!msisdn) throw new HttpError(400, 'That is not an Indian mobile number.');
    filter.number = msisdn;
  }
  // Notes (a call booked, a draft that failed) belong to the inbox, not the list of messages
  const rows = (await messagingStore.messages.find(filter)).filter((row) => direction || row.direction !== 'note').sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const counts = {};
  for (const row of rows) counts[row.status] = (counts[row.status] ?? 0) + 1;
  const size = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const start = Math.max(Number(offset) || 0, 0);
  return { messages: rows.slice(start, start + size).map(publicMessage), total: rows.length, counts };
}

/** Numbers that opted out, newest first. */
export async function listOptOuts(site) {
  const rows = (await messagingStore.contacts.find({ siteId: site.id, optedOut: true })).sort((a, b) => (String(a.optedOutAt) < String(b.optedOutAt) ? 1 : -1));
  return { contacts: rows };
}

/** A person opts a number out (or back in) by hand, e.g. after a phone call. */
export async function setOptOut(site, rawNumber, optedOut, actor = null) {
  const number = toMsisdn(rawNumber);
  if (!number) throw new HttpError(400, 'That is not an Indian mobile number (10 digits, or 91 and 10 digits).');
  const at = new Date().toISOString();
  const who = actor?.name ?? actor?.username ?? 'a person';
  const patch = optedOut ? { optedOut: true, optedOutAt: at, optNote: `set by ${who}` } : { optedOut: false, optedOutAt: null, optNote: `opted back in by ${who}` };
  const contact = await contactOf(site, number);
  const saved = contact ? await messagingStore.contacts.update(site.id, contact.id, patch) : await messagingStore.contacts.insert({ siteId: site.id, number, ...patch });
  recordEvent({ actor, siteId: site.id, action: optedOut ? 'messaging.opt-out' : 'messaging.opt-in', entityType: 'messaging_contact', entityId: saved.id, summary: `${maskNumber(number)} ${optedOut ? 'opted out' : 'opted back in'} by hand` });
  return saved;
}

// ---------------------------------------------------------------------------------------------------
// The inbox (MS3): a number that wrote to us is a conversation. The agent drafts, a person sends.

const AGENT = { type: 'agent', id: null, username: null, name: 'messaging agent' };
const pending = new Set();

/** Runs work after the webhook has answered; never throws. */
function later(work) {
  const task = Promise.resolve()
    .then(work)
    .catch((err) => logger.warn(`Messaging: follow-up failed: ${err.message}`))
    .finally(() => pending.delete(task));
  pending.add(task);
}

/** For tests: waits for the follow-ups started by webhooks. */
export const _settled = () => Promise.allSettled([...pending]);

/** The calling agent's latest enquiry from this number, for its name and what it was about. */
async function enquiryOf(site, number) {
  const calls = await callingStore.calls.find({ siteId: site.id, phone: String(number).slice(2) }, { fields: ['id', 'name', 'category', 'status', 'outcome', 'createdAt'] });
  return calls.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0] ?? null;
}

/** A line in the conversation that is not a message: a call booked, a draft that could not be written. */
async function addNote(site, number, words, { purpose = 'note', params = [] } = {}) {
  return messagingStore.messages.insert({ siteId: site.id, channel: 'whatsapp', direction: 'note', number, body: String(words).slice(0, 1000), status: 'note', purpose, params, reports: [] });
}

async function followUp(site, settings, number, message, intent) {
  let callback = null;
  if (intent === 'callback' && settings.callbacks === 'calling') {
    if (mentionsTime(message.body)) {
      // Their own time: a person books it (Call back, or AI calling), the agent does not call early
      const said = String(message.body).replace(/\s+/g, ' ').trim().slice(0, 80);
      await addNote(site, number, `Asked to be called at a time of their own ("${said}"): press Call back when it is time, or book it in AI calling.`, { purpose: 'callback', params: ['person', ''] });
      callback = { action: 'person' };
    } else {
      callback = await requestCallback(site, number, { actor: AGENT });
    }
  }
  if (settings.autoDraft && DRAFT_INTENTS.includes(intent)) await draftReply(site, number, { actor: AGENT, callback, inboundId: message.id });
}

const timeWords = (iso, timeZone = 'Asia/Kolkata') =>
  new Date(iso).toLocaleString('en-IN', { timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });

/**
 * "Call me": the number goes to the AI calling agent as an enquiry from WhatsApp, under calling's own
 * rules (its switch, calling hours, the duplicate check). Returns `{ action, words, callId, when }` and
 * leaves a note in the conversation saying what happened.
 */
export async function requestCallback(site, rawNumber, { actor = null } = {}) {
  const number = toMsisdn(rawNumber);
  if (!number) throw new HttpError(400, 'That is not an Indian mobile number.');
  const { receiveEnquiry, getProfile } = await import('../calling/index.js');
  const [contact, enquiry] = await Promise.all([contactOf(site, number), enquiryOf(site, number)]);
  let result;
  try {
    result = await receiveEnquiry(
      site,
      { phone: number, name: contact?.name ?? enquiry?.name ?? undefined, category: enquiry?.category ?? undefined, message: 'Asked on WhatsApp to be called.', source: 'whatsapp' },
      { source: 'whatsapp', actor: actor ?? AGENT },
    );
  } catch (err) {
    result = { action: 'skip', reason: err.message };
  }
  const profile = await getProfile(site).catch(() => ({}));
  const when = result.at ? timeWords(result.at, profile?.timeZone) : null;
  const words =
    result.action === 'call' || result.action === 'queued'
      ? 'Asked to be called: the AI calling agent is calling now.'
      : result.action === 'schedule'
        ? `Asked to be called: the AI calling agent calls at ${when} (calling hours).`
        : result.action === 'duplicate'
          ? 'Asked to be called: a call to this number is already booked with the AI calling agent.'
          : `Asked to be called, but no call was booked: ${result.reason ?? 'AI calling did not take it.'}`;
  await addNote(site, number, words, { purpose: 'callback', params: [result.action, when ?? ''] });
  recordEvent({ actor: actor ?? AGENT, siteId: site.id, action: 'messaging.callback', entityType: 'messaging_contact', summary: `${maskNumber(number)}: ${words}`, details: { action: result.action, callId: result.callId ?? null } });
  return { action: result.action, words, callId: result.callId ?? null, when };
}

/** The latest callback note in the reply window, so a draft says what code booked. */
async function latestCallback(site, number, since) {
  const notes = (await messagingStore.messages.find({ siteId: site.id, number, direction: 'note' }))
    .filter((note) => note.purpose === 'callback' && (!since || note.createdAt >= since))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return notes[0] ? { action: notes[0].params?.[0] ?? null, when: notes[0].params?.[1] || null } : null;
}

const threadOf = async (site, number) =>
  (await messagingStore.messages.find({ siteId: site.id, number })).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));

/** What a reply may draw on and be checked against: the brand's material and the conversation. */
async function replyContext(site, number) {
  const [context, passages, thread, enquiry] = await Promise.all([buildBrandContext(site), callingStore.knowledge.find({ siteId: site.id }), threadOf(site, number), enquiryOf(site, number)]);
  const profile = context.brand?.profile ?? {};
  return {
    digest: brandDigest(context),
    compliance: profile.compliance ?? {},
    bannedTerms: profile.voice?.bannedTerms ?? [],
    passages,
    messages: thread.filter((message) => message.direction !== 'note'),
    category: enquiry?.category ?? '',
  };
}

const checksFor = (site, body, ctx, extraAllowed = []) =>
  checkReply(body, {
    allowed: [ctx.digest, conversationText(ctx.messages, 40), ...extraAllowed].join('\n'),
    compliance: ctx.compliance,
    bannedTerms: ctx.bannedTerms,
    siteDomain: site.domain,
  });

async function replaceDrafts(site, number) {
  for (const reply of await messagingStore.replies.find({ siteId: site.id, number, status: 'draft' })) {
    await messagingStore.replies.updateIf(site.id, reply.id, { status: 'draft' }, { status: 'replaced' });
  }
}

/**
 * Drafts a reply to a conversation, replacing any draft waiting there. Code checks it before anyone sees
 * it. Returns the reply row. `actor` is the agent (automatic) or the person who asked.
 */
export async function draftReply(site, rawNumber, { actor = null, callback = null, inboundId = null } = {}) {
  const number = toMsisdn(rawNumber);
  if (!number) throw new HttpError(400, 'That is not an Indian mobile number.');
  const contact = await contactOf(site, number);
  if (!contact?.lastInboundAt) throw new HttpError(404, 'Nobody has written to us from this number, so there is nothing to reply to.');
  const [{ settings }, ctx] = await Promise.all([connection(site), replyContext(site, number)]);
  const lastIn = ctx.messages.filter((message) => message.direction === 'inbound').at(-1);
  const intent = contact.lastIntent && !String(contact.lastIntent).startsWith('opt-') ? contact.lastIntent : readIntent(lastIn?.body);
  const booked = callback ?? (intent === 'callback' ? await latestCallback(site, number, contact.lastInboundAt) : null);

  let draft;
  try {
    draft = await writeDraft({ siteId: site.id, number, messages: ctx.messages, intent, passages: ctx.passages, digest: ctx.digest, category: ctx.category, compliance: ctx.compliance, holdingReply: settings.holdingReply, callback: booked });
  } catch (err) {
    if (actor?.type === 'agent') await addNote(site, number, `The agent could not draft a reply: ${err.message}`);
    throw new HttpError(502, `The reply could not be drafted: ${err.message}`);
  }
  const checks = checksFor(site, draft.body, ctx, draft.usedTexts ?? []);
  await replaceDrafts(site, number);
  const reply = await messagingStore.replies.insert({
    siteId: site.id,
    number,
    inboundId: inboundId ?? lastIn?.id ?? null,
    intent,
    body: draft.body,
    checks,
    sources: draft.sources,
    status: 'draft',
    draftedBy: actor?.type === 'agent' ? 'agent' : (actor?.username ?? actor?.name ?? 'agent'),
    edited: false,
    costUsd: draft.costUsd ?? null,
  });
  recordEvent({
    actor: actor ?? AGENT,
    siteId: site.id,
    action: 'messaging.reply.draft',
    entityType: 'messaging_reply',
    entityId: reply.id,
    summary: `Reply drafted for ${maskNumber(number)} (${draft.by === 'holding' ? 'holding reply: nothing in the knowledge' : intent})`,
    details: { intent, by: draft.by, checks: checks.map((check) => check.code), sources: draft.sources.map((source) => source.id) },
  });
  return { ...reply, by: draft.by, note: draft.note ?? null };
}

/**
 * Sends a reply a person approved: a draft (`replyId`, possibly edited) or text they typed. Only inside
 * WhatsApp's 24-hour window. Code checks the text as sent and adds the disclaimers; a warning needs
 * `acknowledge: true`, a block cannot go. Returns `{ status, reply, message, checks }`; `needs-ack` sends
 * nothing.
 */
export async function sendReply(site, rawNumber, { text, replyId = null, acknowledge = false } = {}, actor = null) {
  const number = toMsisdn(rawNumber);
  if (!number) throw new HttpError(400, 'That is not an Indian mobile number.');
  const contact = await contactOf(site, number);
  if (!contact?.lastInboundAt) throw new HttpError(404, 'Nobody has written to us from this number, so a free reply cannot go: use an approved template.');
  const replyWindow = windowState(contact.lastInboundAt);
  if (!replyWindow.open) throw new HttpError(409, `WhatsApp's 24-hour reply window closed on ${timeWords(replyWindow.closesAt)}. Only an approved template can go now (Send a test).`);
  const { settings, secret, ready } = await connection(site);
  if (!ready.whatsapp) throw new HttpError(409, `Messaging is not set up: add ${ready.missing.join(' and ')} in Messaging → Settings.`);

  let draft = null;
  if (replyId) {
    draft = await messagingStore.replies.get(site.id, replyId);
    if (!draft || draft.number !== number) throw new HttpError(404, 'That draft is not in this conversation.');
    if (draft.status !== 'draft') throw new HttpError(409, `That reply was already ${draft.status === 'replaced' ? 'replaced by a newer draft' : draft.status}.`);
  }
  const ctx = await replyContext(site, number);
  const sourceTexts = draft?.sources?.length ? ctx.passages.filter((passage) => draft.sources.some((source) => String(source.id) === String(passage.id))).map((passage) => passage.text) : [];
  const body = withDisclaimers(String(text ?? draft?.body ?? ''), ctx.compliance.disclaimers ?? []);
  const checks = checksFor(site, body, ctx, [...sourceTexts, draft?.body ?? '']);
  if (blocks(checks)) throw new HttpError(400, checks.filter((check) => check.level === 'block').map((check) => check.words).join(' '));
  if (warns(checks) && !acknowledge) return { status: 'needs-ack', checks, body };

  const who = actor?.username ?? actor?.name ?? null;
  const row = draft
    ? await messagingStore.replies.updateIf(site.id, draft.id, { status: 'draft' }, { status: 'sending', body, checks, edited: body !== draft.body, sentBy: who })
    : await messagingStore.replies.insert({ siteId: site.id, number, intent: contact.lastIntent ?? null, body, checks, sources: [], status: 'sending', draftedBy: who, edited: false, sentBy: who });
  if (!row) throw new HttpError(409, 'That draft is being sent already.');

  const result = await recordAndSend(site, { channel: 'whatsapp', number, body, purpose: 'reply', ref: `messaging_reply:${row.id}`, actor }, () =>
    sendWhatsappText({ authkey: secret.authkey, integratedNumber: settings.whatsappNumber, to: number, text: body }),
  );
  const reply = await messagingStore.replies.update(site.id, row.id, { status: result.status, messageId: result.message?.id ?? null, error: result.message?.error ?? null });
  if (result.status === 'sent') await messagingStore.contacts.update(site.id, contact.id, { unread: 0 });
  return { status: result.status, reply, message: result.message, checks };
}

/** Throws a draft away; the conversation stays as it is. */
export async function discardReply(site, replyId, actor = null) {
  const reply = await messagingStore.replies.get(site.id, replyId);
  if (!reply) throw new HttpError(404, 'Draft not found.');
  const done = await messagingStore.replies.updateIf(site.id, reply.id, { status: 'draft' }, { status: 'discarded' });
  if (!done) throw new HttpError(409, `That reply was already ${reply.status}.`);
  recordEvent({ actor, siteId: site.id, action: 'messaging.reply.discard', entityType: 'messaging_reply', entityId: reply.id, summary: `Draft for ${maskNumber(reply.number)} discarded` });
  return done;
}

const INBOX_PAGE_SIZE = 30;

/**
 * Conversations for the inbox, the latest first: `?status=open|done|all&q=&page=`. A conversation needs a
 * reply when its last message is the customer's.
 */
export async function listConversations(site, { status = 'open', q = '', page = 1 } = {}) {
  const [contacts, drafts] = await Promise.all([messagingStore.contacts.find({ siteId: site.id }), messagingStore.replies.find({ siteId: site.id, status: 'draft' })]);
  const withDraft = new Set(drafts.map((reply) => reply.number));
  const all = contacts.filter((contact) => contact.lastInboundAt);
  const counts = {
    open: all.filter((contact) => contact.conversation !== 'done').length,
    done: all.filter((contact) => contact.conversation === 'done').length,
    unread: all.filter((contact) => contact.unread > 0).length,
    // "ok thanks" needs no reply, and nothing can go to a number that opted out
    needsReply: all.filter((contact) => contact.conversation !== 'done' && contact.lastDirection === 'inbound' && !['thanks', 'opt-out', 'opt-in'].includes(contact.lastIntent)).length,
    all: all.length,
  };
  const needle = String(q ?? '').trim().toLowerCase();
  const digits = needle.replace(/\D/g, '');
  const rows = all
    .filter((contact) => (status === 'all' ? true : status === 'done' ? contact.conversation === 'done' : contact.conversation !== 'done'))
    .filter((contact) => !needle || String(contact.name ?? '').toLowerCase().includes(needle) || (digits.length >= 3 && contact.number.includes(digits)) || String(contact.lastPreview ?? '').toLowerCase().includes(needle))
    .sort((a, b) => String(b.lastMessageAt ?? b.lastInboundAt).localeCompare(String(a.lastMessageAt ?? a.lastInboundAt)));
  const size = INBOX_PAGE_SIZE;
  const current = Math.max(1, Number(page) || 1);
  const conversations = rows.slice((current - 1) * size, current * size).map((contact) => ({
    number: contact.number,
    name: contact.name ?? null,
    conversation: contact.conversation ?? 'open',
    unread: contact.unread ?? 0,
    lastMessageAt: contact.lastMessageAt ?? contact.lastInboundAt,
    lastPreview: contact.lastPreview ?? null,
    lastDirection: contact.lastDirection ?? 'inbound',
    lastIntent: contact.lastIntent ?? null,
    optedOut: Boolean(contact.optedOut),
    hasDraft: withDraft.has(contact.number),
    window: windowState(contact.lastInboundAt),
  }));
  return { conversations, total: rows.length, page: current, pageSize: size, counts };
}

/** One conversation: its messages and notes (oldest first), the waiting draft, the window and the enquiry. */
export async function getConversation(site, rawNumber) {
  const number = toMsisdn(rawNumber);
  if (!number) throw new HttpError(400, 'That is not an Indian mobile number.');
  const contact = await contactOf(site, number);
  if (!contact) throw new HttpError(404, 'No conversation with this number.');
  const [messages, drafts, enquiry] = await Promise.all([threadOf(site, number), messagingStore.replies.find({ siteId: site.id, number, status: 'draft' }), enquiryOf(site, number)]);
  const draft = drafts.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0] ?? null;
  return {
    contact: { ...contact, window: windowState(contact.lastInboundAt) },
    messages,
    draft,
    enquiry: enquiry ? { callId: enquiry.id, name: enquiry.name ?? null, category: enquiry.category ?? null, status: enquiry.status, outcome: enquiry.outcome ?? null, at: enquiry.createdAt } : null,
  };
}

/** Marks a conversation read, done or open again: `{ read, conversation }`. */
export async function setConversation(site, rawNumber, { read = false, conversation = null } = {}, actor = null) {
  const number = toMsisdn(rawNumber);
  if (!number) throw new HttpError(400, 'That is not an Indian mobile number.');
  const contact = await contactOf(site, number);
  if (!contact) throw new HttpError(404, 'No conversation with this number.');
  const patch = {};
  if (read) patch.unread = 0;
  if (conversation) {
    if (!['open', 'done'].includes(conversation)) throw new HttpError(400, 'A conversation is open or done.');
    Object.assign(patch, conversation === 'done' ? { conversation, unread: 0, handledBy: actor?.username ?? actor?.name ?? null, handledAt: new Date().toISOString() } : { conversation, handledBy: null, handledAt: null });
    recordEvent({ actor, siteId: site.id, action: `messaging.conversation.${conversation}`, entityType: 'messaging_contact', entityId: contact.id, summary: `Conversation with ${maskNumber(number)} ${conversation === 'done' ? 'marked done' : 'opened again'}` });
  }
  if (!Object.keys(patch).length) return contact;
  return messagingStore.contacts.update(site.id, contact.id, patch);
}

/** For tests. */
export function _clearTemplateCache() {
  templateCache.clear();
}
