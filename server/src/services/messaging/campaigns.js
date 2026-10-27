import { callingStore } from '../../store/callingStore.js';
import { messagingStore } from '../../store/messagingStore.js';
import { HttpError } from '../../utils/errors.js';
import { recordEvent } from '../audit/index.js';
import {
  batchSize,
  buildAudience,
  campaignHash,
  estimateCost,
  paramsFor,
  parseList,
  priceOf,
  SOURCES,
  variableMapProblem,
  withinSendingHours,
  zoneTime,
} from './campaignRules.js';
import { listTemplates, messagingConnection, sendSms, sendWhatsapp } from './index.js';
import { maskNumber } from './rules.js';
import { smsVariableCount } from './templates.js';

/**
 * Bulk campaigns (MS5). A person picks an approved template and an audience; code builds the audience (each
 * number once, opted-out numbers left out), fills each person's values, estimates the cost, and a person with
 * the Approve level approves exactly that. The scheduler then sends a batch each run, within sending hours and
 * the daily limit, claiming each recipient before sending so no number gets the campaign twice. Any change to
 * an approved campaign clears the approval.
 */

const AGENT = { type: 'agent', id: null, username: null, name: 'campaign sender' };
const REPLY_WINDOW_MS = 3 * 24 * 3600_000;
const STARTED = ['sending', 'paused', 'done', 'cancelled'];

async function campaignOf(site, id) {
  const campaign = await messagingStore.campaigns.get(site.id, id);
  if (!campaign) throw new HttpError(404, 'Campaign not found.');
  return campaign;
}

/** The template a campaign sends, as the app knows it: `{ templateName, templateRef, language, category, variableCount }`. */
export async function resolveTemplate(site, channel, templateName) {
  const name = String(templateName ?? '').trim();
  if (!name) throw new HttpError(400, 'Choose the template to send.');
  if (channel === 'sms') {
    const [template] = await messagingStore.templates.find({ siteId: site.id, channel: 'sms', name });
    if (!template || template.status !== 'approved') throw new HttpError(400, `"${name}" is not an approved SMS template in Messaging → Templates.`);
    if (!template.msg91TemplateId) throw new HttpError(400, `"${name}" has no MSG91 SMS template ID yet: add it in Messaging → Templates once the template is set up in MSG91.`);
    return { templateName: name, templateRef: template.msg91TemplateId, language: template.language ?? 'en', category: 'service-implicit', variableCount: smsVariableCount(template.body) };
  }
  let templates;
  try {
    ({ templates } = await listTemplates(site));
  } catch (err) {
    throw new HttpError(err.status ?? 502, `Could not read the WhatsApp templates from MSG91: ${err.message}`);
  }
  const template = templates.find((item) => item.name === name && String(item.status).toUpperCase() === 'APPROVED');
  if (!template) throw new HttpError(400, `"${name}" is not an approved WhatsApp template on this number (Messaging → Templates).`);
  return { templateName: name, templateRef: null, language: template.language ?? 'en', category: template.category ?? 'UTILITY', variableCount: template.variables ?? 0 };
}

function cleanAudience(audience = {}) {
  const source = SOURCES.includes(audience.source) ? audience.source : null;
  if (!source) throw new HttpError(400, 'Choose who the campaign goes to: AI calling\'s enquiries, the inbox\'s conversations, or a list.');
  const filters = audience.filters ?? {};
  const clean = {
    source,
    filters: {
      sinceDays: filters.sinceDays ? Math.max(1, Math.min(3650, Math.round(Number(filters.sinceDays)))) : null,
      categories: (Array.isArray(filters.categories) ? filters.categories : []).map((value) => String(value).trim().toLowerCase()).filter(Boolean).slice(0, 20),
      outcomes: (Array.isArray(filters.outcomes) ? filters.outcomes : []).map((value) => String(value).trim()).filter(Boolean).slice(0, 10),
    },
  };
  if (source === 'list') {
    const list = String(audience.list ?? '');
    if (!list.trim()) throw new HttpError(400, 'Paste the list: one number a line, or a CSV with a "phone" column.');
    if (list.length > 1_500_000) throw new HttpError(400, 'The list is too long: at most 10,000 rows.');
    clean.list = list;
  }
  return clean;
}

const cleanMap = (map) => (Array.isArray(map) ? map : []).slice(0, 10).map((entry) => ({ source: String(entry?.source ?? ''), value: String(entry?.value ?? '').slice(0, 120) }));

/** The candidate rows for an audience definition, before code's filters. */
async function candidates(site, audience) {
  const since = audience.filters?.sinceDays ? Date.now() - audience.filters.sinceDays * 24 * 3600_000 : null;
  if (audience.source === 'list') return parseList(audience.list).rows;
  if (audience.source === 'conversations') {
    return (await messagingStore.contacts.find({ siteId: site.id }))
      .filter((contact) => contact.lastInboundAt && (!since || new Date(contact.lastInboundAt).getTime() >= since))
      .map((contact) => ({ phone: contact.number, name: contact.name ?? '' }));
  }
  const calls = await callingStore.calls.find({ siteId: site.id }, { fields: ['phone', 'name', 'category', 'outcome', 'source', 'createdAt'] });
  return calls
    .filter((call) => call.source !== 'test')
    .filter((call) => !since || new Date(call.createdAt).getTime() >= since)
    .filter((call) => !audience.filters.categories.length || audience.filters.categories.includes(String(call.category ?? '').toLowerCase()))
    .filter((call) => !audience.filters.outcomes.length || audience.filters.outcomes.includes(call.outcome))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .map((call) => ({ phone: call.phone, name: call.name ?? '', category: call.category ?? '', outcome: call.outcome ?? '' }));
}

/** The audience with every person's values: `{ recipients: [{ number, name, fields, params }], excluded }`. */
async function audienceOf(site, campaign) {
  const optedOut = new Set((await messagingStore.contacts.find({ siteId: site.id, optedOut: true })).map((contact) => contact.number));
  const { recipients, excluded } = buildAudience(await candidates(site, campaign.audience), { optedOut });
  const ready = [];
  let missingValue = 0;
  for (const recipient of recipients) {
    const filled = paramsFor(recipient, campaign.variableMap);
    if (filled.missing) missingValue += 1;
    else ready.push({ ...recipient, params: filled.params });
  }
  return { recipients: ready, excluded: { ...excluded, missingValue } };
}

const editor = (actor) => actor?.username ?? actor?.name ?? null;

/** A new campaign, as a draft: `{ name, channel, templateName, variableMap, audience, consentNote }`. */
export async function createCampaign(site, body = {}, actor = null) {
  const channel = body.channel === 'sms' ? 'sms' : 'whatsapp';
  const name = String(body.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 190);
  if (!name) throw new HttpError(400, 'Give the campaign a name.');
  const template = await resolveTemplate(site, channel, body.templateName);
  const campaign = await messagingStore.campaigns.insert({
    siteId: site.id,
    name,
    channel,
    ...template,
    variableMap: cleanMap(body.variableMap),
    audience: cleanAudience(body.audience),
    consentNote: String(body.consentNote ?? '').trim().slice(0, 300) || null,
    status: 'draft',
    createdBy: editor(actor),
  });
  recordEvent({ actor, siteId: site.id, action: 'messaging.campaign.create', entityType: 'messaging_campaign', entityId: campaign.id, summary: `Campaign "${name}" created (${channel}, ${template.templateName})` });
  return campaign;
}

/** Edits a campaign that has not started. An approved one goes back to draft: it needs approving again. */
export async function updateCampaign(site, id, body = {}, actor = null) {
  const current = await campaignOf(site, id);
  if (STARTED.includes(current.status)) throw new HttpError(409, 'This campaign has started: pause or cancel it, and make a new one for changes.');
  const patch = {};
  if ('name' in body) patch.name = String(body.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 190) || current.name;
  const channel = body.channel === 'sms' || body.channel === 'whatsapp' ? body.channel : current.channel;
  if ('templateName' in body || channel !== current.channel) Object.assign(patch, { channel, ...(await resolveTemplate(site, channel, body.templateName ?? current.templateName)) });
  if ('variableMap' in body) patch.variableMap = cleanMap(body.variableMap);
  if ('audience' in body) patch.audience = cleanAudience(body.audience);
  if ('consentNote' in body) patch.consentNote = String(body.consentNote ?? '').trim().slice(0, 300) || null;
  if (current.status === 'approved') Object.assign(patch, { status: 'draft', approvalHash: null, approvedBy: null, approvedAt: null });
  patch.estimate = null;
  const saved = await messagingStore.campaigns.update(site.id, id, patch);
  recordEvent({ actor, siteId: site.id, action: 'messaging.campaign.edit', entityType: 'messaging_campaign', entityId: id, summary: `Campaign "${saved.name}" edited${current.status === 'approved' ? ' (approval cleared)' : ''}` });
  return saved;
}

/**
 * Who would get the campaign now and what it costs, with a few people's filled-in values to read. Stores the
 * estimate on the campaign.
 */
export async function previewCampaign(site, id) {
  const campaign = await campaignOf(site, id);
  const problem = variableMapProblem(campaign.variableMap, campaign.variableCount);
  const { settings } = await messagingConnection(site);
  const { recipients, excluded } = await audienceOf(site, campaign);
  const cost = estimateCost({ channel: campaign.channel, category: campaign.category, recipients: recipients.length }, { prices: settings.prices, dailyLimit: settings.dailyLimit });
  const estimate = { recipients: recipients.length, excluded, ...cost, at: new Date().toISOString() };
  if (!STARTED.includes(campaign.status)) await messagingStore.campaigns.update(site.id, id, { estimate });
  return { estimate, problem, sample: recipients.slice(0, 5).map(({ number, name, params }) => ({ number: maskNumber(number), name, params })) };
}

/**
 * Approves a draft and starts it: freezes the audience into recipient rows (one per number) and binds the
 * approval to a hash of what was approved. The first batch goes on the next scheduler run.
 */
export async function approveCampaign(site, id, { consentConfirmed = false } = {}, actor = null) {
  const campaign = await campaignOf(site, id);
  if (campaign.status !== 'draft') throw new HttpError(409, `This campaign is ${campaign.status}.`);
  const problem = variableMapProblem(campaign.variableMap, campaign.variableCount);
  if (problem) throw new HttpError(400, problem);
  if (!campaign.consentNote || !consentConfirmed) throw new HttpError(400, 'Say how these people agreed to hear from you, and confirm it: WhatsApp and TRAI require their consent.');
  const { ready, settings } = await messagingConnection(site);
  if (campaign.channel === 'whatsapp' ? !ready.whatsapp : !ready.sms) throw new HttpError(409, campaign.channel === 'whatsapp' ? 'WhatsApp is not set up in Messaging → Settings.' : 'SMS is not set up: add the DLT sender ID in Messaging → Settings.');
  // The template must still be approved now, not only when the draft was made
  await resolveTemplate(site, campaign.channel, campaign.templateName);
  const { recipients, excluded } = await audienceOf(site, campaign);
  if (!recipients.length) throw new HttpError(400, 'Nobody is left in this audience after the opt-outs and checks.');

  const claimed = await messagingStore.campaigns.updateIf(site.id, id, { status: 'draft' }, { status: 'approving' });
  if (!claimed) throw new HttpError(409, 'This campaign is being approved already.');
  try {
    for (const recipient of recipients) {
      await messagingStore.recipients.insert({ siteId: site.id, campaignId: id, number: recipient.number, name: recipient.name, fields: recipient.fields, params: recipient.params, status: 'pending' });
    }
  } catch (err) {
    await messagingStore.recipients.removeWhere({ siteId: site.id, campaignId: id });
    await messagingStore.campaigns.update(site.id, id, { status: 'draft' });
    throw err;
  }
  const cost = estimateCost({ channel: campaign.channel, category: campaign.category, recipients: recipients.length }, { prices: settings.prices, dailyLimit: settings.dailyLimit });
  const saved = await messagingStore.campaigns.update(site.id, id, {
    status: 'sending',
    approvalHash: campaignHash(campaign),
    approvedBy: editor(actor),
    approvedAt: new Date().toISOString(),
    startedAt: new Date().toISOString(),
    estimate: { recipients: recipients.length, excluded, ...cost, at: new Date().toISOString() },
  });
  recordEvent({
    actor,
    siteId: site.id,
    action: 'messaging.campaign.approve',
    entityType: 'messaging_campaign',
    entityId: id,
    summary: `Campaign "${campaign.name}" approved: ${recipients.length} people, about ₹${cost.costInr}`,
    details: { recipients: recipients.length, excluded, costInr: cost.costInr, consentNote: campaign.consentNote },
  });
  return saved;
}

/** Stops sending; what was sent stays sent. */
export async function pauseCampaign(site, id, actor = null, reason = null) {
  const saved = await messagingStore.campaigns.updateIf(site.id, id, { status: 'sending' }, { status: 'paused', pausedReason: reason ?? `Paused by ${editor(actor) ?? 'a person'}` });
  if (!saved) throw new HttpError(409, 'Only a campaign that is sending can be paused.');
  recordEvent({ actor: actor ?? AGENT, siteId: site.id, action: 'messaging.campaign.pause', entityType: 'messaging_campaign', entityId: id, summary: `Campaign "${saved.name}" paused${reason ? `: ${reason}` : ''}` });
  return saved;
}

/** Starts a paused campaign again, if it is still what was approved. */
export async function resumeCampaign(site, id, actor = null) {
  const campaign = await campaignOf(site, id);
  if (campaign.status !== 'paused') throw new HttpError(409, 'Only a paused campaign can be resumed.');
  if (campaign.approvalHash !== campaignHash(campaign)) throw new HttpError(409, 'This campaign changed after it was approved; make a new one.');
  const saved = await messagingStore.campaigns.updateIf(site.id, id, { status: 'paused' }, { status: 'sending', pausedReason: null });
  recordEvent({ actor, siteId: site.id, action: 'messaging.campaign.resume', entityType: 'messaging_campaign', entityId: id, summary: `Campaign "${campaign.name}" resumed` });
  return saved;
}

/** Ends a campaign for good: whoever was not sent to yet is skipped. */
export async function cancelCampaign(site, id, actor = null) {
  const campaign = await campaignOf(site, id);
  if (['done', 'cancelled'].includes(campaign.status)) throw new HttpError(409, `This campaign is already ${campaign.status}.`);
  const saved = await messagingStore.campaigns.update(site.id, id, { status: 'cancelled', finishedAt: new Date().toISOString() });
  for (const recipient of await messagingStore.recipients.find({ siteId: site.id, campaignId: id, status: 'pending' })) {
    await messagingStore.recipients.updateIf(site.id, recipient.id, { status: 'pending' }, { status: 'skipped', error: 'The campaign was cancelled.' });
  }
  recordEvent({ actor, siteId: site.id, action: 'messaging.campaign.cancel', entityType: 'messaging_campaign', entityId: id, summary: `Campaign "${campaign.name}" cancelled` });
  return saved;
}

/** Removes a campaign that never started. */
export async function removeCampaign(site, id, actor = null) {
  const campaign = await campaignOf(site, id);
  if (!['draft', 'approved'].includes(campaign.status)) throw new HttpError(409, 'A campaign that started stays, as the record of what was sent. Cancel it instead.');
  await messagingStore.campaigns.remove(site.id, id);
  recordEvent({ actor, siteId: site.id, action: 'messaging.campaign.remove', entityType: 'messaging_campaign', entityId: id, summary: `Draft campaign "${campaign.name}" removed` });
  return { removed: true };
}

/** Campaign and journey messages sent today (in the brand's zone): they share the daily limit. */
export async function sentToday(site, timeZone, now = new Date()) {
  const today = zoneTime(now, timeZone).day;
  const rows = [...(await messagingStore.messages.find({ siteId: site.id, purpose: 'campaign', direction: 'outbound' })), ...(await messagingStore.messages.find({ siteId: site.id, purpose: 'journey', direction: 'outbound' }))];
  return rows.filter(
    (message) => !['blocked', 'failed'].includes(message.status) && zoneTime(new Date(message.createdAt), timeZone).day === today,
  ).length;
}

async function sendOne(site, campaign, recipient) {
  const ref = `campaign:${campaign.id}`;
  if (campaign.channel === 'sms') {
    const variables = Object.fromEntries(recipient.params.map((value, index) => [`var${index + 1}`, value]));
    return sendSms(site, { to: recipient.number, templateId: campaign.templateRef, variables, purpose: 'campaign', ref, actor: AGENT });
  }
  return sendWhatsapp(site, { to: recipient.number, template: campaign.templateName, params: recipient.params, language: campaign.language, purpose: 'campaign', ref, actor: AGENT });
}

/**
 * The scheduler's task (`campaigns`): sends the next batch of every sending campaign, oldest first, within
 * sending hours and the daily limit. A campaign that no longer matches its approval, or whose batch mostly
 * failed (the number's quality rating is at stake), is paused with the reason. Returns a sentence or `{ skip }`.
 */
export async function runCampaigns(site, { now = new Date() } = {}) {
  const sending = (await messagingStore.campaigns.find({ siteId: site.id, status: 'sending' })).sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
  if (!sending.length) return { skip: 'no campaign is sending' };
  const { settings } = await messagingConnection(site);
  const { getProfile } = await import('../calling/index.js');
  const timeZone = (await getProfile(site).catch(() => null))?.timeZone ?? 'Asia/Kolkata';
  const hours = settings.sendingHours ?? { from: 10, to: 21 };
  if (!withinSendingHours(now, timeZone, hours)) return { skip: `outside sending hours (${hours.from}:00–${hours.to}:00)` };
  let left = batchSize({ sentToday: await sentToday(site, timeZone, now), dailyLimit: settings.dailyLimit });
  if (!left) return { skip: `the daily limit of ${settings.dailyLimit} campaign messages is reached` };

  const lines = [];
  for (const campaign of sending) {
    if (!left) break;
    if (campaign.approvalHash !== campaignHash(campaign)) {
      await pauseCampaign(site, campaign.id, AGENT, 'It changed after it was approved: approve it again as a new campaign.');
      continue;
    }
    const due = (await messagingStore.recipients.find({ siteId: site.id, campaignId: campaign.id, status: 'pending' })).slice(0, left);
    if (!due.length) {
      await messagingStore.campaigns.updateIf(site.id, campaign.id, { status: 'sending' }, { status: 'done', finishedAt: new Date().toISOString() });
      recordEvent({ actor: AGENT, siteId: site.id, action: 'messaging.campaign.done', entityType: 'messaging_campaign', entityId: campaign.id, summary: `Campaign "${campaign.name}" finished` });
      lines.push(`"${campaign.name}" finished`);
      continue;
    }
    const tally = { sent: 0, failed: 0, other: 0 };
    for (const recipient of due) {
      const claimed = await messagingStore.recipients.updateIf(site.id, recipient.id, { status: 'pending' }, { status: 'sending' });
      if (!claimed) continue;
      left -= 1;
      let status;
      let messageId = null;
      let error = null;
      try {
        const result = await sendOne(site, campaign, recipient);
        status = result.status;
        messageId = result.message?.id ?? null;
        error = result.message?.error ?? null;
      } catch (err) {
        if (err.status === 409) {
          // Messaging is not set up any more: stop here, the recipient goes back to waiting
          await messagingStore.recipients.update(site.id, recipient.id, { status: 'pending' });
          await pauseCampaign(site, campaign.id, AGENT, err.message);
          break;
        }
        status = 'failed';
        error = err.message;
      }
      await messagingStore.recipients.update(site.id, recipient.id, { status, messageId, error, sentAt: new Date().toISOString() });
      if (status === 'sent') tally.sent += 1;
      else if (status === 'failed') tally.failed += 1;
      else tally.other += 1;
    }
    lines.push(`"${campaign.name}": ${tally.sent} sent${tally.failed ? `, ${tally.failed} failed` : ''}${tally.other ? `, ${tally.other} not sent (opted out or unclear)` : ''}`);
    if (tally.failed >= 10 && tally.failed > tally.sent) {
      await pauseCampaign(site, campaign.id, AGENT, `${tally.failed} of ${tally.sent + tally.failed} failed in one batch: check the reasons on the campaign and in MSG91 before resuming.`);
    }
  }
  return lines.length ? lines.join('; ') : { skip: 'nothing due' };
}

/** Counts by recipient status. */
const countsOf = (recipients) => recipients.reduce((counts, recipient) => ({ ...counts, [recipient.status]: (counts[recipient.status] ?? 0) + 1 }), {});

/** Campaigns, newest first, with their recipient counts. */
export async function listCampaigns(site) {
  const campaigns = (await messagingStore.campaigns.find({ siteId: site.id })).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const out = [];
  for (const campaign of campaigns) {
    const recipients = STARTED.includes(campaign.status) ? await messagingStore.recipients.find({ siteId: site.id, campaignId: campaign.id }) : [];
    out.push({ ...campaign, audience: { ...campaign.audience, list: undefined, listRows: campaign.audience?.list ? parseList(campaign.audience.list).rows.length : undefined }, counts: countsOf(recipients), total: recipients.length });
  }
  return { campaigns: out };
}

/**
 * One campaign with its report: delivery as MSG91 reported it, replies within 3 days of a person's message,
 * calls booked from those replies, and what it cost.
 */
export async function getCampaign(site, id) {
  const campaign = await campaignOf(site, id);
  const { settings } = await messagingConnection(site);
  const recipients = await messagingStore.recipients.find({ siteId: site.id, campaignId: id });
  const messages = await messagingStore.messages.find({ siteId: site.id, ref: `campaign:${id}` });
  const delivery = messages.reduce((counts, message) => ({ ...counts, [message.status]: (counts[message.status] ?? 0) + 1 }), {});
  const sentAt = new Map(recipients.filter((recipient) => recipient.sentAt && recipient.status === 'sent').map((recipient) => [recipient.number, new Date(recipient.sentAt).getTime()]));
  const inbound = await messagingStore.messages.find({ siteId: site.id, direction: 'inbound' });
  const repliedNumbers = new Set(
    inbound
      .filter((message) => {
        const at = sentAt.get(message.number);
        const time = new Date(message.createdAt).getTime();
        return at != null && time >= at && time - at <= REPLY_WINDOW_MS;
      })
      .map((message) => message.number),
  );
  const notes = await messagingStore.messages.find({ siteId: site.id, direction: 'note', purpose: 'callback' });
  const callbacks = new Set(notes.filter((note) => repliedNumbers.has(note.number) && ['call', 'queued', 'schedule', 'person'].includes(note.params?.[0])).map((note) => note.number));
  const sent = (delivery.sent ?? 0) + (delivery.delivered ?? 0) + (delivery.read ?? 0);
  const perMessage = priceOf(campaign, settings.prices);
  const costInr = Number((sent * perMessage).toFixed(2));
  return {
    campaign: { ...campaign, audience: { ...campaign.audience, listRows: campaign.audience?.list ? parseList(campaign.audience.list).rows.length : undefined } },
    counts: countsOf(recipients),
    total: recipients.length,
    report: {
      sent,
      delivered: (delivery.delivered ?? 0) + (delivery.read ?? 0),
      read: delivery.read ?? 0,
      failed: delivery.failed ?? 0,
      replies: repliedNumbers.size,
      callbacks: callbacks.size,
      costInr,
      perMessage,
      costPerReply: repliedNumbers.size ? Number((costInr / repliedNumbers.size).toFixed(2)) : null,
    },
  };
}

/** A campaign's recipients, a page at a time: `?status=&page=`. Numbers are masked. */
export async function listRecipients(site, id, { status = null, page = 1 } = {}) {
  await campaignOf(site, id);
  const rows = (await messagingStore.recipients.find({ siteId: site.id, campaignId: id, ...(status ? { status } : {}) })).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const size = 50;
  const current = Math.max(1, Number(page) || 1);
  return {
    recipients: rows.slice((current - 1) * size, current * size).map(({ id: rowId, number, name, params, status: state, error, sentAt }) => ({ id: rowId, number: maskNumber(number), name, params, status: state, error, sentAt })),
    total: rows.length,
    page: current,
    pageSize: size,
  };
}

