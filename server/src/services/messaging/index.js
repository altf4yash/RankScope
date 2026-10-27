import { randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from '../../config/index.js';
import { ConnectorError } from '../../integrations/connector.js';
import { fetchWhatsappTemplates, readTemplates, sendSms as msg91Sms, sendWhatsappTemplate } from '../../integrations/msg91/client.js';
import { messagingStore } from '../../store/messagingStore.js';
import { HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { recordEvent } from '../audit/index.js';
import { isVaultConfigured, open, seal } from '../vault/index.js';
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
async function recordAndSend(site, { channel, number, template, params, purpose, ref, actor }, deliver) {
  const contact = await contactOf(site, number);
  const base = { siteId: site.id, channel, direction: 'outbound', number, template, params, purpose: purpose ?? null, ref: ref ?? null, createdBy: actor?.username ?? actor?.name ?? null };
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
  recordEvent({
    actor,
    siteId: site.id,
    action: `messaging.${channel}.send`,
    entityType: 'messaging_message',
    entityId: row.id,
    summary: `${channel === 'whatsapp' ? 'WhatsApp' : 'SMS'} "${template}" to ${maskNumber(number)}: ${status}`,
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
  await messagingStore.messages.insert({ siteId: site.id, channel: 'whatsapp', direction: 'inbound', number: event.number, body: event.text ? String(event.text).slice(0, 4000) : null, status: 'received', requestId: event.requestId ? String(event.requestId) : null, reports: [] });
  const change = optChange(event.text, { optOutWords: settings.optOutWords });
  const contact = await contactOf(site, event.number);
  const patch = { lastInboundAt: at };
  if (change === 'out') Object.assign(patch, { optedOut: true, optedOutAt: at, optNote: `replied "${String(event.text).trim().slice(0, 40)}"` });
  if (change === 'in') Object.assign(patch, { optedOut: false, optedOutAt: null, optNote: `replied "${String(event.text).trim().slice(0, 40)}"` });
  if (contact) await messagingStore.contacts.update(site.id, contact.id, patch);
  else await messagingStore.contacts.insert({ siteId: site.id, number: event.number, optedOut: false, ...patch });
  if (change) {
    recordEvent({ actor: { type: 'system', id: null, username: null, name: 'msg91' }, siteId: site.id, action: change === 'out' ? 'messaging.opt-out' : 'messaging.opt-in', entityType: 'messaging_contact', summary: `${maskNumber(event.number)} ${change === 'out' ? 'opted out' : 'opted back in'} by replying` });
  }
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
  const rows = (await messagingStore.messages.find(filter)).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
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

/** For tests. */
export function _clearTemplateCache() {
  templateCache.clear();
}
