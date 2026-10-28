import { ConnectorError } from '../../integrations/connector.js';
import { createSmsTemplate, createWhatsappTemplate } from '../../integrations/msg91/client.js';
import { messagingStore } from '../../store/messagingStore.js';
import { HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { generateJson, isAiConfigured, nonSearchingProvider } from '../ai/aiClient.js';
import { recordEvent } from '../audit/index.js';
import { registrableLabel } from '../gsc/metrics.js';
import { brandDigest, buildBrandContext } from '../marketing/brand/context.js';
import { forgetTemplates, listTemplates, messagingConnection } from './index.js';
import {
  blocked,
  checkSmsTemplate,
  checkWhatsappTemplate,
  CHANNELS,
  isDltTemplateId,
  readTemplateStatus,
  smsTypeOf,
  smsVariableCount,
  toMsg91SmsText,
  toTemplateName,
  whatsappTemplateRequest,
  whatsappVariables,
  WHATSAPP_CATEGORIES,
} from './templates.js';

/**
 * The template studio (MS4). The agent drafts a WhatsApp or SMS template from what a person says it is for
 * and the brand's verified material; code checks it against Meta's and DLT's rules; a manager submits it.
 * WhatsApp templates go to Meta through MSG91 and their approval is read back from MSG91's list. SMS
 * templates have no API: the person pastes the text on the DLT portal and the IDs back here.
 */

const TEMPLATE_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    body: { type: 'string' },
    header: { type: 'string' },
    footer: { type: 'string' },
    buttons: {
      type: 'array',
      items: { type: 'object', properties: { type: { type: 'string', enum: ['QUICK_REPLY', 'URL', 'PHONE_NUMBER'] }, text: { type: 'string' }, url: { type: 'string' }, phone: { type: 'string' } }, required: ['type', 'text'] },
    },
    variables: { type: 'array', items: { type: 'object', properties: { meaning: { type: 'string' }, sample: { type: 'string' } }, required: ['meaning', 'sample'] } },
  },
  required: ['name', 'body', 'variables'],
};

const COMMON = [
  'Use only what the brand briefing says: never a figure, price, date, offer or claim it does not contain.',
  'Write the brand\'s name in the message so people know who it is from. Plain, friendly, specific; no hype.',
  'variables: one entry per placeholder, in order: what fills it (e.g. "customer\'s first name") and a realistic sample.',
  'name: a short lower_case_with_underscores name saying what the template is for.',
];

const WHATSAPP_RULES = (category) => [
  `You write one WhatsApp message template, category ${category}, that a business sends first, outside a conversation.`,
  'Placeholders are {{1}}, {{2}}… in order, never two side by side, never the first or last thing in the message. Two or three placeholders at most.',
  category === 'UTILITY'
    ? 'Utility: about something the customer asked for or already has (an enquiry, a call, a policy, a reminder). No offers, discounts, "free", sales words: Meta would make it Marketing.'
    : 'Marketing: may promote, but only with what the briefing gives; no made-up offers or prices.',
  'body: at most 600 characters, short lines, at most one emoji. footer: optional, under 60 characters (e.g. the brand name).',
  'buttons: optional, at most 2: QUICK_REPLY with short text, URL only to the brand\'s own website (https), PHONE_NUMBER with the number from the briefing and +91.',
  ...COMMON,
];

const SMS_RULES = ({ brandName, ctaUrls, ctaNumbers }) => [
  'You write one SMS template for India\'s DLT registration (Service Implicit: about the customer\'s own enquiry or service, nothing promotional).',
  'Placeholders are written exactly {#var#}; each is filled with at most 30 characters. Two or three placeholders at most, never side by side.',
  'Plain English letters only (no Hindi, emoji or curly quotes): one SMS is 160 characters, keep it under that.',
  `End with " - ${brandName}".`,
  ctaUrls.length || ctaNumbers.length
    ? `A link or phone number may appear only exactly as one of these whitelisted ones: ${[...ctaUrls, ...ctaNumbers].join(', ')}. Use none if not needed.`
    : 'Do not put any link or phone number in it: none is whitelisted on DLT yet.',
  'No header, footer or buttons: SMS has none (leave them empty).',
  ...COMMON,
];

let writer = (request) => generateJson(request);
let stubbed = false;

/** For tests: a stand-in for the model, `(request) => ({ data })`; null restores it. */
export function _setTemplateWriter(fn) {
  writer = fn ?? ((request) => generateJson(request));
  stubbed = Boolean(fn);
}

const cleanButtons = (buttons = []) =>
  (Array.isArray(buttons) ? buttons : [])
    .filter((button) => ['QUICK_REPLY', 'URL', 'PHONE_NUMBER'].includes(button?.type) && String(button.text ?? '').trim())
    .slice(0, 3)
    .map((button) => ({
      type: button.type,
      text: String(button.text).trim().slice(0, 40),
      ...(button.type === 'URL' ? { url: String(button.url ?? '').trim() } : {}),
      ...(button.type === 'PHONE_NUMBER' ? { phone: String(button.phone ?? '').replace(/[\s-]/g, '') } : {}),
    }));

/** The names a template may call the brand by: the site's name, or its domain's (TommyAndFurry for tommyandfurry.com). */
const brandNames = (site) => [site.name, registrableLabel(site.domain)].filter(Boolean);

/** The checks for a template as it stands, with what code needs to know about the site. */
async function checksOf(site, template) {
  const { settings } = await messagingConnection(site);
  return template.channel === 'sms'
    ? checkSmsTemplate(template, { brandName: brandNames(site), ctaUrls: settings.ctaUrls ?? [], ctaNumbers: settings.ctaNumbers ?? [] })
    : checkWhatsappTemplate(template, { siteDomain: site.domain, brandName: brandNames(site) });
}

/** A name not used by another template of the channel (here, or in MSG91 for WhatsApp). */
async function freeName(site, channel, wanted, { exceptId = null, msg91Names = [] } = {}) {
  const base = toTemplateName(wanted) || `${channel}_template`;
  const taken = new Set([...(await messagingStore.templates.find({ siteId: site.id, channel })).filter((row) => row.id !== exceptId).map((row) => row.name), ...msg91Names]);
  if (!taken.has(base)) return base;
  for (let n = 2; n < 100; n += 1) if (!taken.has(`${base}_${n}`)) return `${base}_${n}`;
  return `${base}_${Date.now()}`;
}

async function msg91Names(site) {
  try {
    return (await listTemplates(site)).templates.map((template) => template.name);
  } catch {
    return [];
  }
}

/**
 * Asks the agent for a template: `{ channel, purpose, category, language }`. Returns the saved draft with
 * code's checks. Throws `HttpError` when no AI is set up or the answer is unusable.
 */
export async function draftTemplate(site, body = {}, actor = null) {
  const channel = CHANNELS.includes(body.channel) ? body.channel : 'whatsapp';
  const purpose = String(body.purpose ?? '').replace(/\s+/g, ' ').trim().slice(0, 600);
  if (purpose.length < 10) throw new HttpError(400, 'Say what the template is for in a sentence (e.g. "remind a customer the day before their callback").');
  const category = channel === 'whatsapp' ? (WHATSAPP_CATEGORIES.includes(String(body.category).toUpperCase()) ? String(body.category).toUpperCase() : 'UTILITY') : 'service-implicit';
  const language = String(body.language ?? 'en').trim() || 'en';
  if (!stubbed && !isAiConfigured()) throw new HttpError(409, 'No AI provider is set up (Settings → AI). Add the template by hand instead.');

  const [{ settings }, context] = await Promise.all([messagingConnection(site), buildBrandContext(site)]);
  const rules = channel === 'sms' ? SMS_RULES({ brandName: site.name, ctaUrls: settings.ctaUrls ?? [], ctaNumbers: settings.ctaNumbers ?? [] }) : WHATSAPP_RULES(category);
  const prompt = [brandDigest(context), '', `# The template is for\n${purpose}`, '', `Language: ${language === 'en' ? 'English' : language}.`].join('\n');

  let data;
  try {
    ({ data } = await writer({ label: 'messaging:template', system: rules.join('\n'), prompt, schema: TEMPLATE_SCHEMA, provider: nonSearchingProvider(), spend: { siteId: site.id, feature: 'messaging', entityType: 'messaging_template' } }));
  } catch (err) {
    throw new HttpError(502, `The template could not be drafted: ${err.message}`);
  }
  let text = String(data?.body ?? '').trim();
  // A model that writes {{1}} in an SMS, or {#var#} in a WhatsApp, is put right by code
  if (channel === 'sms') text = text.replace(/\{\{\s*\d+\s*\}\}/g, '{#var#}');
  else {
    let n = 0;
    text = text.replace(/\{#var#\}/g, () => `{{${(n += 1)}}}`);
  }
  if (!text) throw new HttpError(502, 'The agent returned an empty template. Try again, or say more about what it is for.');
  const variables = (Array.isArray(data?.variables) ? data.variables : []).map((item) => ({ meaning: String(item?.meaning ?? '').slice(0, 120), sample: String(item?.sample ?? '').slice(0, 60) }));
  const name = await freeName(site, channel, data?.name || purpose, { msg91Names: channel === 'whatsapp' ? await msg91Names(site) : [] });

  const template = {
    siteId: site.id,
    channel,
    name,
    language,
    category,
    purpose,
    body: text,
    header: channel === 'whatsapp' ? String(data?.header ?? '').trim().slice(0, 60) || null : null,
    footer: channel === 'whatsapp' ? String(data?.footer ?? '').trim().slice(0, 60) || null : null,
    buttons: channel === 'whatsapp' ? cleanButtons(data?.buttons) : [],
    samples: variables.map((item) => item.sample),
    meanings: variables.map((item) => item.meaning),
    status: 'draft',
    draftedBy: 'agent',
  };
  template.checks = await checksOf(site, template);
  const saved = await messagingStore.templates.insert(template);
  recordEvent({ actor, siteId: site.id, action: 'messaging.template.draft', entityType: 'messaging_template', entityId: saved.id, summary: `${channel === 'sms' ? 'SMS' : 'WhatsApp'} template "${name}" drafted`, details: { checks: template.checks.map((check) => check.code) } });
  return saved;
}

const EDITABLE = ['name', 'language', 'category', 'purpose', 'body', 'header', 'footer', 'buttons', 'samples', 'meanings'];

function patchFrom(body, current) {
  const patch = {};
  for (const key of EDITABLE) if (key in body) patch[key] = body[key];
  if ('name' in patch) patch.name = toTemplateName(patch.name);
  if ('body' in patch) patch.body = String(patch.body ?? '').replace(/\r\n/g, '\n').trim().slice(0, 1100);
  if ('header' in patch) patch.header = String(patch.header ?? '').trim().slice(0, 60) || null;
  if ('footer' in patch) patch.footer = String(patch.footer ?? '').trim().slice(0, 60) || null;
  if ('buttons' in patch) patch.buttons = current.channel === 'whatsapp' ? cleanButtons(patch.buttons) : [];
  if ('samples' in patch) patch.samples = (Array.isArray(patch.samples) ? patch.samples : []).map((value) => String(value ?? '').slice(0, 60));
  if ('meanings' in patch) patch.meanings = (Array.isArray(patch.meanings) ? patch.meanings : []).map((value) => String(value ?? '').slice(0, 120));
  if ('category' in patch && current.channel === 'whatsapp') patch.category = WHATSAPP_CATEGORIES.includes(String(patch.category).toUpperCase()) ? String(patch.category).toUpperCase() : current.category;
  return patch;
}

/** Adds a template by hand (e.g. one already registered on DLT): `{ channel, name, body, … , dltTemplateId }`. */
export async function addTemplate(site, body = {}, actor = null) {
  const channel = CHANNELS.includes(body.channel) ? body.channel : null;
  if (!channel) throw new HttpError(400, 'Choose WhatsApp or SMS.');
  const base = { channel, category: channel === 'sms' ? 'service-implicit' : 'UTILITY', language: 'en' };
  const template = { ...base, ...patchFrom(body, base), siteId: site.id, status: 'draft', draftedBy: actor?.username ?? actor?.name ?? null };
  if (!template.body) throw new HttpError(400, 'The template text is empty.');
  template.name = await freeName(site, channel, template.name || template.purpose || 'template');
  if (channel === 'sms' && body.dltTemplateId) {
    if (!isDltTemplateId(body.dltTemplateId)) throw new HttpError(400, 'A DLT template ID is the 19-digit number the DLT portal shows.');
    Object.assign(template, { dltTemplateId: String(body.dltTemplateId).trim(), status: 'approved', approvedAt: new Date().toISOString() });
    if (body.msg91TemplateId) template.msg91TemplateId = String(body.msg91TemplateId).trim().slice(0, 64);
  }
  template.checks = await checksOf(site, template);
  const saved = await messagingStore.templates.insert(template);
  recordEvent({ actor, siteId: site.id, action: 'messaging.template.add', entityType: 'messaging_template', entityId: saved.id, summary: `${channel === 'sms' ? 'SMS' : 'WhatsApp'} template "${saved.name}" added by hand` });
  return autoLink(site, saved, actor);
}

/** An approved SMS template with no MSG91 ID yet is added to MSG91 at once; a failure is reported, not thrown. */
async function autoLink(site, template, actor) {
  if (template.channel !== 'sms' || template.status !== 'approved' || !template.dltTemplateId || template.msg91TemplateId) return template;
  try {
    return { ...(await linkSmsToMsg91(site, template.id, actor)), msg91Linked: true };
  } catch (err) {
    return { ...template, msg91Note: err.message };
  }
}

/**
 * Adds an approved SMS template to the site's MSG91 company (its DLT text with ##var1##…, the DLT template ID and
 * the sender ID) and keeps the MSG91 template ID, so nobody has to do it in MSG91's panel. MSG91 checks the text
 * against DLT itself: a mismatch shows there as "Auto rejected".
 */
export async function linkSmsToMsg91(site, id, actor = null) {
  const template = await templateOf(site, id);
  if (template.channel !== 'sms') throw new HttpError(400, 'Only SMS templates are added to MSG91 this way; WhatsApp ones are submitted to Meta.');
  if (template.msg91TemplateId) return template;
  if (!template.dltTemplateId) throw new HttpError(400, 'Add the DLT template ID first: MSG91 needs it to match the text.');
  const { settings, secret } = await messagingConnection(site);
  if (!secret.authkey) throw new HttpError(409, 'Save the MSG91 AuthKey in Messaging → Settings first.');
  if (!settings.smsSender) throw new HttpError(409, 'Save the SMS sender ID (the DLT header) in Messaging → Settings first.');
  let providerId;
  try {
    ({ providerId } = await createSmsTemplate({
      authkey: secret.authkey,
      template: toMsg91SmsText(template.body),
      senderId: settings.smsSender,
      name: template.name,
      dltTemplateId: template.dltTemplateId,
      smsType: smsTypeOf(template.body),
    }));
  } catch (err) {
    if (err instanceof ConnectorError) throw new HttpError(502, `MSG91 did not add it: ${err.message}`);
    throw err;
  }
  if (!providerId) throw new HttpError(502, 'MSG91 added the template but did not say its ID: copy it from MSG91 → SMS → Templates.');
  const saved = await messagingStore.templates.update(site.id, id, { msg91TemplateId: providerId });
  recordEvent({ actor, siteId: site.id, action: 'messaging.template.msg91', entityType: 'messaging_template', entityId: id, summary: `SMS template "${template.name}" added to MSG91 (${providerId})` });
  return saved;
}

async function templateOf(site, id) {
  const template = await messagingStore.templates.get(site.id, id);
  if (!template) throw new HttpError(404, 'Template not found.');
  return template;
}

/**
 * Edits a template. A WhatsApp template under review or approved cannot change here (Meta reviews a new one);
 * an SMS template's IDs can be added at any time: `{ dltTemplateId, msg91TemplateId }`, or `{ rejected: reason }`.
 */
export async function updateTemplate(site, id, body = {}, actor = null) {
  const current = await templateOf(site, id);
  const patch = patchFrom(body, current);
  const locked = current.channel === 'whatsapp' ? ['submitted', 'approved', 'paused'].includes(current.status) : current.status === 'approved';
  if (locked && Object.keys(patch).some((key) => ['name', 'body', 'header', 'footer', 'buttons', 'category', 'language'].includes(key))) {
    throw new HttpError(409, current.channel === 'whatsapp' ? 'This template is with Meta or approved: its text cannot change. Draft a new one instead.' : 'This SMS template is approved on DLT: its text cannot change there either. Add a new one.');
  }
  if ('name' in patch) patch.name = await freeName(site, current.channel, patch.name || current.name, { exceptId: current.id });

  if (current.channel === 'sms') {
    if (body.dltTemplateId != null && String(body.dltTemplateId).trim()) {
      if (!isDltTemplateId(body.dltTemplateId)) throw new HttpError(400, 'A DLT template ID is the 19-digit number the DLT portal shows.');
      Object.assign(patch, { dltTemplateId: String(body.dltTemplateId).trim(), status: 'approved', approvedAt: current.approvedAt ?? new Date().toISOString(), rejectedReason: null });
    }
    if (body.msg91TemplateId != null) patch.msg91TemplateId = String(body.msg91TemplateId).trim().slice(0, 64) || null;
    if (body.rejected) Object.assign(patch, { status: 'rejected', rejectedReason: String(body.rejected).slice(0, 500) });
  } else if (current.status === 'rejected' && Object.keys(patch).some((key) => ['body', 'header', 'footer', 'buttons', 'category'].includes(key))) {
    // A rejected WhatsApp template is fixed and submitted again under a new name (Meta keeps the old one)
    Object.assign(patch, { status: 'draft', providerId: null, name: await freeName(site, 'whatsapp', `${current.name}_v2`, { exceptId: current.id, msg91Names: await msg91Names(site) }) });
  }
  const next = { ...current, ...patch };
  patch.checks = await checksOf(site, next);
  const saved = await messagingStore.templates.update(site.id, id, patch);
  recordEvent({ actor, siteId: site.id, action: 'messaging.template.edit', entityType: 'messaging_template', entityId: id, summary: `Template "${saved.name}" edited`, details: { fields: Object.keys(patch).filter((key) => key !== 'checks') } });
  // A DLT ID just pasted (and no MSG91 ID typed): the template goes to MSG91 by itself
  return 'dltTemplateId' in patch && !body.msg91TemplateId ? autoLink(site, saved, actor) : saved;
}

/**
 * Submits a template. WhatsApp: to Meta through MSG91, refused while code finds a block. SMS: there is no
 * API, so it records that the person registered the text on the DLT portal (`registered`).
 */
export async function submitTemplate(site, id, actor = null) {
  const current = await templateOf(site, id);
  const checks = await checksOf(site, current);
  if (blocked(checks)) {
    await messagingStore.templates.update(site.id, id, { checks });
    throw new HttpError(400, checks.filter((check) => check.level === 'block').map((check) => check.words).join(' '));
  }
  const who = actor?.username ?? actor?.name ?? null;
  const now = new Date().toISOString();
  if (current.channel === 'sms') {
    if (current.status === 'approved') throw new HttpError(409, 'This SMS template is already approved.');
    const saved = await messagingStore.templates.update(site.id, id, { status: 'registered', submittedBy: who, submittedAt: now, checks });
    recordEvent({ actor, siteId: site.id, action: 'messaging.template.registered', entityType: 'messaging_template', entityId: id, summary: `SMS template "${current.name}" registered on the DLT portal` });
    return saved;
  }

  if (!['draft', 'rejected'].includes(current.status)) throw new HttpError(409, `This template is already ${current.status}.`);
  const { settings, secret, ready } = await messagingConnection(site);
  if (!ready.whatsapp) throw new HttpError(409, `Messaging is not set up: add ${ready.missing.join(' and ')} in Messaging → Settings.`);
  if ((await msg91Names(site)).includes(current.name)) throw new HttpError(409, `MSG91 already has a template named "${current.name}": rename this one.`);
  const claimed = await messagingStore.templates.updateIf(site.id, id, { status: current.status }, { status: 'submitting' });
  if (!claimed) throw new HttpError(409, 'This template is being submitted already.');
  try {
    const { providerId } = await createWhatsappTemplate({ authkey: secret.authkey, body: whatsappTemplateRequest(current, { integratedNumber: settings.whatsappNumber }) });
    forgetTemplates(site);
    const saved = await messagingStore.templates.update(site.id, id, { status: 'submitted', providerId, submittedBy: who, submittedAt: now, rejectedReason: null, checks });
    recordEvent({ actor, siteId: site.id, action: 'messaging.template.submit', entityType: 'messaging_template', entityId: id, summary: `WhatsApp template "${current.name}" submitted to Meta` });
    return saved;
  } catch (err) {
    // Refused (or unclear): back to where it was, with MSG91's words. Meta refuses a repeated name, so trying
    // again after a timeout cannot make two templates
    await messagingStore.templates.update(site.id, id, { status: current.status });
    if (err instanceof ConnectorError) throw new HttpError(502, err.message);
    throw err;
  }
}

/** Removes a template from the studio. A WhatsApp template already in MSG91 stays there. */
export async function removeTemplate(site, id, actor = null) {
  const current = await templateOf(site, id);
  await messagingStore.templates.remove(site.id, id);
  recordEvent({ actor, siteId: site.id, action: 'messaging.template.remove', entityType: 'messaging_template', entityId: id, summary: `Template "${current.name}" removed from the studio` });
  return { removed: true, stillInMsg91: current.channel === 'whatsapp' && ['submitted', 'approved', 'paused', 'rejected'].includes(current.status) };
}

/**
 * The studio's templates, newest first, with WhatsApp statuses brought up to date from MSG91 (Meta's verdict),
 * and MSG91's own templates the studio does not track, so the list is the whole picture.
 */
export async function listStudio(site) {
  let rows = (await messagingStore.templates.find({ siteId: site.id })).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  let fromMsg91 = [];
  let syncError = null;
  const { ready } = await messagingConnection(site);
  if (ready.whatsapp) {
    try {
      const pending = rows.some((row) => row.channel === 'whatsapp' && ['submitted', 'submitting'].includes(row.status));
      const { templates } = await listTemplates(site, { refresh: pending });
      for (const row of rows.filter((item) => item.channel === 'whatsapp' && ['submitted', 'approved', 'paused', 'rejected'].includes(item.status))) {
        const remote = templates.find((template) => template.name === row.name && (!row.language || template.language.startsWith(row.language)));
        const status = remote ? readTemplateStatus(remote.status) : null;
        if (status && status !== row.status) {
          const patch = { status, ...(status === 'approved' ? { approvedAt: new Date().toISOString(), rejectedReason: null } : {}), ...(status === 'rejected' ? { rejectedReason: remote.reason ? String(remote.reason).slice(0, 500) : 'Meta rejected it (MSG91 → Manage Templates says why).' } : {}) };
          await messagingStore.templates.update(site.id, row.id, patch);
          recordEvent({ actor: { type: 'system', id: null, username: null, name: 'msg91' }, siteId: site.id, action: `messaging.template.${status}`, entityType: 'messaging_template', entityId: row.id, summary: `WhatsApp template "${row.name}" is ${status}` });
        }
      }
      rows = (await messagingStore.templates.find({ siteId: site.id })).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      const tracked = new Set(rows.filter((row) => row.channel === 'whatsapp').map((row) => row.name));
      fromMsg91 = templates.filter((template) => !tracked.has(template.name)).map(({ name, language, status, category, body, variables }) => ({ name, language, status: readTemplateStatus(status) ?? String(status).toLowerCase(), category, body, variables }));
    } catch (err) {
      syncError = err.message;
      logger.warn(`Messaging: could not read templates from MSG91 for ${site.domain}: ${err.message}`);
    }
  }
  return { templates: rows.map((row) => ({ ...row, variableCount: row.channel === 'sms' ? smsVariableCount(row.body) : whatsappVariables(row.body).length })), fromMsg91, syncError };
}
