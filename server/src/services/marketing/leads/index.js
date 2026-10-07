import { metricsStore } from '../../../store/metricsStore.js';
import { HttpError } from '../../../utils/errors.js';
import { logger } from '../../../utils/logger.js';
import { generateJson, isAiConfigured } from '../../ai/aiClient.js';
import { describeProviderError } from '../../ai/providers.js';
import { recordEvent } from '../../audit/index.js';
import { brandDigest, buildBrandContext } from '../brand/context.js';
import { timezoneFor } from '../publishing/index.js';
import { HUMAN_STYLE } from '../tools/style.js';
import { SENSITIVE } from '../tools/plan.js';
import { applyActivity, changeFollowup, dueToday, MAX_PER_30_DAYS, nextDueOf, parseLeadInput, replyWindowOpen, scheduleFollowups, STAGES, WINDOW } from './rules.js';

/**
 * The leads pipeline: people who wrote to the brand, where they are, what was said both ways, and the
 * follow-ups planned for them. Leads arrive from the Lead Qualifier, from n8n's lead hook, or by hand.
 *
 * Nothing here sends a message. A follow-up is a drafted message with a time; a person sends it and
 * marks it sent. The model plans the follow-ups and the profile; `rules.js` decides when they may go.
 */

const actorName = (actor) => actor?.username ?? actor?.name ?? null;

async function find(site, id) {
  const lead = await metricsStore.leads.get(site.id, id);
  if (!lead) throw new HttpError(404, 'Lead not found');
  return lead;
}

/** A site's leads, newest first, and the follow-ups due today. */
export async function listLeads(site, { stage = null } = {}) {
  const all = await metricsStore.leads.find({ siteId: site.id });
  const timezone = await timezoneFor(site);
  const counts = Object.fromEntries(STAGES.map((name) => [name, all.filter((lead) => lead.stage === name).length]));
  return {
    counts,
    total: all.length,
    due: dueToday(all, { timezone }),
    timezone,
    leads: all
      .filter((lead) => !stage || lead.stage === stage)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map((lead) => ({ ...lead, replyWindowOpen: replyWindowOpen(lead) })),
  };
}

export async function getLead(site, id) {
  const lead = await find(site, id);
  return { ...lead, replyWindowOpen: replyWindowOpen(lead) };
}

/**
 * Adds a lead. The same person writing twice (same phone, email or handle) is one lead with two
 * messages, not two leads.
 */
export async function createLead(site, body = {}, actor, { message = null, channel = null } = {}) {
  const { lead, error } = parseLeadInput({ stage: 'new', ...body });
  if (error) throw new HttpError(400, error);
  const existing = (await metricsStore.leads.find({ siteId: site.id })).find(
    (row) => (lead.phone && row.phone === lead.phone) || (lead.email && row.email === lead.email) || (lead.contact && row.contact && row.contact.toLowerCase() === lead.contact.toLowerCase()),
  );
  if (existing) {
    if (message) return logActivity(site, existing.id, { dir: 'in', channel: channel ?? lead.platform, text: message }, actor);
    return existing;
  }
  const now = new Date().toISOString();
  const row = await metricsStore.leads.insert({
    siteId: site.id,
    ...lead,
    stage: lead.stage ?? 'new',
    activity: message ? [{ at: now, dir: 'in', channel: channel ?? lead.platform ?? '', text: String(message).slice(0, 2000) }] : [],
    lastInboundAt: message ? now : null,
    followups: [],
    optedOut: false,
    createdBy: actorName(actor),
  });
  recordEvent({ actor, siteId: site.id, action: 'marketing.lead.create', entityType: 'marketing_lead', entityId: row.id, summary: `Added the lead "${row.name}"${row.source ? ` (${row.source})` : ''}` });
  return row;
}

export async function updateLead(site, id, body = {}, actor) {
  const current = await find(site, id);
  const { lead, error } = parseLeadInput(body, { partial: true });
  if (error) throw new HttpError(400, error);
  const updated = await metricsStore.leads.update(site.id, id, lead);
  if (lead.stage && lead.stage !== current.stage) {
    recordEvent({ actor, siteId: site.id, action: 'marketing.lead.stage', entityType: 'marketing_lead', entityId: id, summary: `Moved "${current.name}" from ${current.stage} to ${lead.stage}` });
  }
  return updated;
}

export async function deleteLead(site, id, actor) {
  const lead = await find(site, id);
  await metricsStore.leads.remove(site.id, id);
  recordEvent({ actor, siteId: site.id, action: 'marketing.lead.delete', entityType: 'marketing_lead', entityId: id, summary: `Deleted the lead "${lead.name}"` });
}

/** Logs a message either way. An incoming STOP opts the person out of every follow-up. */
export async function logActivity(site, id, body = {}, actor) {
  const lead = await find(site, id);
  const text = String(body.text ?? '').trim();
  if (!text) throw new HttpError(400, 'Write what was said.');
  const { replanNeeded, ...patch } = applyActivity(lead, { dir: body.dir, channel: body.channel, text });
  // Kept on the plan (it has no column of its own): the screen says "they replied since this plan"
  if (replanNeeded && lead.plan) patch.plan = { ...lead.plan, replanNeeded: true };
  const updated = await metricsStore.leads.update(site.id, id, patch);
  if (patch.optedOut) recordEvent({ actor, siteId: site.id, action: 'marketing.lead.optout', entityType: 'marketing_lead', entityId: id, summary: `"${lead.name}" opted out; follow-ups stopped` });
  return updated;
}

export async function setFollowup(site, id, followupId, change, actor) {
  const lead = await find(site, id);
  const { patch, error } = changeFollowup(lead, followupId, change, { timezone: await timezoneFor(site) });
  if (error) throw new HttpError(409, error);
  const updated = await metricsStore.leads.update(site.id, id, patch);
  if (change === 'sent') recordEvent({ actor, siteId: site.id, action: 'marketing.lead.followup', entityType: 'marketing_lead', entityId: id, summary: `Sent a follow-up to "${lead.name}"` });
  return updated;
}

/** Adds one follow-up a person wrote (or a closing message), at the next slot the rules allow. */
export async function addFollowup(site, id, body = {}, actor) {
  const lead = await find(site, id);
  if (lead.optedOut) throw new HttpError(409, 'This person opted out. Nothing more should be sent.');
  const timezone = await timezoneFor(site);
  const sent = (lead.activity ?? []).filter((entry) => entry.dir === 'out').map((entry) => entry.at);
  const pendingDays = (lead.followups ?? []).filter((followup) => followup.status === 'pending').map((followup) => followup.due);
  const { followups, dropped } = scheduleFollowups([{ inHours: 0, channel: body.channel, purpose: body.purpose ?? 'Follow-up', message: body.text }], { timezone, sentBefore: [...sent, ...pendingDays] });
  if (!followups.length) throw new HttpError(409, dropped[0] ?? 'Write the message first.');
  const all = [...(lead.followups ?? []), ...followups];
  return metricsStore.leads.update(site.id, id, { followups: all, nextDue: nextDueOf(all) });
}

// ---------------------------------------------------------------------------------------------------
// Planning follow-ups (one AI call)

const STR = { type: 'string' };
const STRINGS = { type: 'array', items: STR };
const NUM = { type: 'number' };
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties) });
const list = (items) => ({ type: 'array', items });

export const planSchema = object({
  profile: object({ stage: STR, engagement: STR, bestChannel: STR, bestTime: STR, tone: STR, signals: STRINGS, objections: STRINGS, summary: STR }),
  person: object({ facts: STRINGS, motivations: STRINGS, worries: STRINGS, decisionStyle: STR, timeline: STR, prefers: STR, do: STRINGS, avoid: STRINGS }),
  closing: object({ probability: NUM, blockers: list(object({ blocker: STR, answer: STR })), missing: STRINGS, nextBestAction: STR, offerFit: STR, closingMessage: STR }),
  cadence: STR,
  followups: list(object({ inHours: NUM, time: STR, channel: STR, purpose: STR, message: STR, onlyIf: STR })),
  stopWhen: STRINGS,
});

const safeLines = (lines) => (Array.isArray(lines) ? lines : []).map((line) => String(line ?? '').trim()).filter((line) => line && !SENSITIVE.test(line)).slice(0, 8);

/** The model's profile with anything sensitive removed and the probability bounded. Pure. */
export function cleanPlan(data = {}) {
  const person = data.person ?? {};
  return {
    profile: { ...(data.profile ?? {}), signals: safeLines(data.profile?.signals), objections: safeLines(data.profile?.objections) },
    person: {
      facts: safeLines(person.facts),
      motivations: safeLines(person.motivations),
      worries: safeLines(person.worries),
      decisionStyle: String(person.decisionStyle ?? '').trim(),
      timeline: String(person.timeline ?? '').trim(),
      prefers: String(person.prefers ?? '').trim(),
      do: safeLines(person.do),
      avoid: safeLines(person.avoid),
    },
    closing: {
      ...(data.closing ?? {}),
      probability: Math.max(0, Math.min(100, Math.round(Number(data.closing?.probability) || 0))),
      blockers: (data.closing?.blockers ?? []).filter((row) => row?.blocker).slice(0, 6),
      missing: safeLines(data.closing?.missing),
    },
    cadence: String(data.cadence ?? '').trim(),
    stopWhen: safeLines(data.stopWhen),
  };
}

/**
 * Plans a lead's follow-ups and closing approach. Replaces pending follow-ups; sent and skipped ones
 * stay as history. The run is stored as a tool run so its cost counts in the month's AI spend.
 */
export async function planFollowups(site, id, actor) {
  const lead = await find(site, id);
  if (lead.optedOut) throw new HttpError(409, 'This person opted out. No follow-ups will be planned.');
  if (!isAiConfigured()) throw new HttpError(409, 'No AI provider is configured.');
  const timezone = await timezoneFor(site);
  const now = new Date();
  const history =
    (lead.activity ?? [])
      .slice(-30)
      .map((entry) => `- ${entry.at.slice(0, 16).replace('T', ' ')} UTC | ${entry.dir === 'in' ? 'THEY' : 'WE'} via ${entry.channel || '?'}: ${String(entry.text).slice(0, 400)}`)
      .join('\n') || '(nothing logged yet)';
  const digest = brandDigest(await buildBrandContext(site));
  const prompt = [
    digest,
    '',
    HUMAN_STYLE,
    '',
    '# Task: this lead\'s profile, a plan to close, and their follow-ups',
    `Now: ${now.toISOString().slice(0, 16)} UTC; the brand's timezone is ${timezone}.`,
    `Lead: ${lead.name}. Came from: ${lead.platform ?? 'unknown'}. Segment: ${lead.segment ?? 'unknown'}. Intent: ${lead.intent ?? 'unscored'}. Stage: ${lead.stage}. Need: ${lead.need ?? 'unknown'}. Notes: ${lead.notes ?? 'none'}.`,
    replyWindowOpen(lead, now) ? 'They wrote in the last 24 hours, so a free-form WhatsApp reply is allowed today.' : 'They have not written in the last 24 hours: a WhatsApp message now needs an approved template, so prefer another channel or a short reply to their last message.',
    'History, oldest first:',
    history,
    '',
    '1. Read their behaviour: how fast and when they reply, which channel, how much they write, their tone, questions, objections, buying signals.',
    `2. Plan 3 to 5 follow-ups with a fitting frequency (hot: within hours, then every 1 to 2 days; warm: every 3 to 4 days; cold: weekly). The app sends nothing: it moves each into ${WINDOW.start}:00–${WINDOW.end}:00 brand time, one a day, at most ${MAX_PER_30_DAYS} in 30 days. \`inHours\` from now, \`time\` as HH:MM brand time or "".`,
    '3. Each message refers to what they said and gives something useful; never "just checking in". Follow the compliance rules.',
    '4. Profile: only what they told us or did. Never guess or record religion, caste, health, sexual orientation, politics or income. Say "unknown" rather than guess.',
    '5. Closing: likelihood to buy in 30 days (0–100), blockers with honest answers, what is missing, the single next best action, which offering fits their stated need (no prices unless the brand gave them), and a closing message.',
  ].join('\n');

  let generated;
  try {
    generated = await generateJson({ label: 'marketing:lead:plan', system: 'You plan follow-ups for a small business\'s sales team. Be specific to this person; never invent facts.', schema: planSchema, prompt, spend: { siteId: site.id, feature: 'lead', entityType: 'marketing_lead', entityId: id } });
  } catch (err) {
    const message = describeProviderError(err).message;
    logger.warn(`Leads: planning for ${site.domain} failed: ${err.message}`);
    throw new HttpError(502, `Could not plan follow-ups: ${message}`);
  }
  const data = generated.data ?? {};
  const sent = (lead.activity ?? []).filter((entry) => entry.dir === 'out').map((entry) => entry.at);
  const { followups, dropped } = scheduleFollowups(data.followups ?? [], { now, timezone, sentBefore: sent });
  const kept = (lead.followups ?? []).filter((followup) => followup.status !== 'pending');
  const all = [...kept, ...followups];
  const plan = { ...cleanPlan(data), dropped, plannedAt: now.toISOString() };
  const updated = await metricsStore.leads.update(site.id, id, { plan, followups: all, nextDue: nextDueOf(all) });

  const costUsd = generated.usage?.cost?.total_cost ?? null;
  await metricsStore.toolRuns.insert({ siteId: site.id, toolId: 'leadplan', title: `Follow-up plan: ${lead.name}`, input: { leadId: id }, output: { followups: followups.length }, status: 'done', provider: generated.provider, model: generated.model, costUsd, createdBy: actorName(actor) });
  recordEvent({ actor, agent: 'marketing-leads', siteId: site.id, action: 'marketing.lead.plan', entityType: 'marketing_lead', entityId: id, summary: `Planned ${followups.length} follow-up(s) for "${lead.name}"`, details: { costUsd, dropped } });
  return updated;
}

// ---------------------------------------------------------------------------------------------------
// Leads from elsewhere

/** A Lead Qualifier run, saved as a lead. */
export async function leadFromQualifier(site, run, actor) {
  const out = run.output ?? {};
  return createLead(
    site,
    {
      name: out.name || out.handle || 'Unnamed lead',
      contact: out.handle,
      platform: out.platform,
      segment: out.segment,
      intent: out.intent,
      need: out.need,
      nextStep: out.nextMessage?.text,
      notes: [out.summary, out.redFlags?.length ? `Handle with care: ${out.redFlags.join('; ')}` : ''].filter(Boolean).join('\n'),
      source: 'Lead Qualifier',
    },
    actor,
    { message: out.message, channel: out.platform },
  );
}

/**
 * A lead pushed by n8n (a form, a lead ad, a DM keyword). Free-shaped: the common field names are read,
 * the rest kept in notes.
 */
export async function leadFromInbound(site, payload = {}, actor) {
  const pick = (...keys) => keys.map((key) => payload[key]).find((value) => value != null && String(value).trim());
  const name = pick('name', 'full_name', 'fullName', 'username', 'handle') ?? 'Lead from n8n';
  const message = pick('message', 'text', 'comment', 'enquiry', 'question');
  const phone = pick('phone', 'phone_number', 'mobile', 'whatsapp');
  const extra = Object.entries(payload)
    .filter(([key]) => !['name', 'full_name', 'fullName', 'username', 'handle', 'message', 'text', 'comment', 'enquiry', 'question', 'phone', 'phone_number', 'mobile', 'whatsapp', 'email', 'platform'].includes(key))
    .map(([key, value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`)
    .join('\n')
    .slice(0, 2000);
  // A bad phone or email from a form should not lose the lead: keep it in notes instead
  const parsed = parseLeadInput({ name, phone, email: pick('email') });
  return createLead(
    site,
    {
      name,
      contact: pick('handle', 'username', 'profile'),
      phone: parsed.error ? null : phone,
      email: parsed.error ? null : pick('email'),
      platform: pick('platform', 'source'),
      notes: [parsed.error ? `As sent: phone ${phone ?? '-'}, email ${pick('email') ?? '-'}` : null, extra || null].filter(Boolean).join('\n') || null,
      source: 'n8n',
    },
    actor,
    { message, channel: pick('platform', 'source') },
  );
}
