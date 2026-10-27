import { createHash } from 'node:crypto';
import { callingStore } from '../../store/callingStore.js';
import { messagingStore } from '../../store/messagingStore.js';
import { HttpError } from '../../utils/errors.js';
import { recordEvent } from '../audit/index.js';
import { ENQUIRY_SOURCES, OUTCOMES } from '../calling/rules.js';
import { batchSize, paramsFor, PER_RUN, variableMapProblem, withinSendingHours } from './campaignRules.js';
import { resolveTemplate, sentToday } from './campaigns.js';
import { messagingConnection, sendSms, sendWhatsapp } from './index.js';
import { maskNumber, toMsisdn } from './rules.js';

/**
 * Journeys (MS6): a few messages sent over time to each person an event brings in (a new enquiry, a missed
 * call, a call's outcome), stopping by itself when the person replies, speaks with us, says no, or opts out.
 * A person designs the steps from approved templates and approves the journey; code decides who enters, when
 * each step is due, whether it may still go, and claims each step before sending so nobody gets one twice.
 * Only events after the journey was approved bring people in: approving never messages the whole history.
 */

export const TRIGGERS = ['enquiry', 'missed', 'outcome'];
export const MAX_STEPS = 5;
export const MAX_DELAY_HOURS = 720;
const AGENT = { type: 'agent', id: null, username: null, name: 'journey sender' };
const HOUR = 3600_000;

// ---------------------------------------------------------------------------------------------------
// Pure rules

/** A trigger as typed on the screen, checked. Returns `{ trigger }` or `{ error }`. Pure. */
export function cleanTrigger(input = {}) {
  const type = TRIGGERS.includes(input.type) ? input.type : null;
  if (!type) return { error: 'Choose what starts the journey: a new enquiry, a missed call, or a call\'s outcome.' };
  const trigger = { type };
  const categories = (Array.isArray(input.categories) ? input.categories : []).map((value) => String(value).trim().toLowerCase()).filter(Boolean).slice(0, 20);
  if (categories.length) trigger.categories = categories;
  if (type === 'enquiry') {
    const sources = (Array.isArray(input.sources) ? input.sources : []).filter((source) => ENQUIRY_SOURCES.includes(source));
    if (sources.length) trigger.sources = sources;
  }
  if (type === 'outcome') {
    const outcomes = (Array.isArray(input.outcomes) ? input.outcomes : []).filter((outcome) => OUTCOMES.includes(outcome));
    if (!outcomes.length) return { error: 'Choose which call outcomes start the journey (e.g. callback, interested).' };
    trigger.outcomes = outcomes;
  }
  return { trigger };
}

/** Steps as typed, checked for shape (templates are checked against MSG91 separately). Pure. */
export function cleanSteps(input = []) {
  const steps = (Array.isArray(input) ? input : []).slice(0, MAX_STEPS + 1);
  if (!steps.length) return { error: 'Add at least one step.' };
  if (steps.length > MAX_STEPS) return { error: `At most ${MAX_STEPS} steps: more reads as spam.` };
  const out = [];
  for (const [index, step] of steps.entries()) {
    const delayHours = Number(step?.delayHours ?? 0);
    if (!Number.isFinite(delayHours) || delayHours < 0 || delayHours > MAX_DELAY_HOURS) return { error: `Step ${index + 1}: the wait is 0 to ${MAX_DELAY_HOURS} hours.` };
    if (index > 0 && delayHours < 12) return { error: `Step ${index + 1}: wait at least 12 hours after the step before it.` };
    const channel = step?.channel === 'sms' ? 'sms' : 'whatsapp';
    const templateName = String(step?.templateName ?? '').trim();
    if (!templateName) return { error: `Step ${index + 1}: choose its template.` };
    const variableMap = (Array.isArray(step?.variableMap) ? step.variableMap : []).slice(0, 10).map((entry) => ({ source: String(entry?.source ?? ''), value: String(entry?.value ?? '').slice(0, 120) }));
    if (variableMap.some((entry) => entry.source === 'column')) return { error: `Step ${index + 1}: a journey has no list columns; use the name, the enquiry's category or fixed text.` };
    out.push({ delayHours: Math.round(delayHours * 10) / 10, channel, templateName, variableMap });
  }
  return { steps: out };
}

/**
 * The people an event list brings into a journey: `events` are calling calls, `since` the journey's
 * activation, `enrolled` the numbers already in it. Returns `[{ number, name, fields, at }]`. Pure.
 */
export function eventsToEnrol(trigger, events = [], { since, enrolled = new Set(), optedOut = new Set() } = {}) {
  const from = new Date(since).getTime();
  const seen = new Set(enrolled);
  const out = [];
  for (const call of [...events].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))) {
    if (call.source === 'test') continue;
    const at = trigger.type === 'enquiry' ? call.createdAt : call.updatedAt ?? call.createdAt;
    if (!at || new Date(at).getTime() < from) continue;
    if (trigger.categories?.length && !trigger.categories.includes(String(call.category ?? '').toLowerCase())) continue;
    if (trigger.type === 'enquiry' && trigger.sources?.length && !trigger.sources.includes(call.context?.source ?? 'form')) continue;
    if (trigger.type === 'missed' && call.status !== 'missed') continue;
    if (trigger.type === 'outcome' && !(call.status === 'completed' && trigger.outcomes.includes(call.outcome))) continue;
    const number = toMsisdn(call.phone);
    if (!number || seen.has(number) || optedOut.has(number)) continue;
    seen.add(number);
    out.push({ number, name: call.name ?? null, fields: { category: call.category ?? '', source: call.context?.source ?? '' }, at });
  }
  return out;
}

/**
 * Why a person's journey ends before its next step, or null to go on. Pure.
 * Stops on: opting out, any message from them since they entered, a later call where they spoke with us
 * (interested, callback, needs a person) or said no (not interested, wrong number).
 */
export function stopReason(enrolment, { optedOut = false, inbound = [], calls = [] } = {}) {
  if (optedOut) return 'opted out';
  const since = new Date(enrolment.createdAt).getTime();
  if (inbound.some((message) => new Date(message.createdAt).getTime() > since)) return 'replied';
  const later = calls.filter((call) => call.status === 'completed' && new Date(call.updatedAt ?? call.createdAt).getTime() > since);
  if (later.some((call) => ['not_interested', 'wrong_number'].includes(call.outcome))) return 'said no on a call';
  if (later.some((call) => ['interested', 'callback', 'needs_human'].includes(call.outcome))) return 'spoke with us';
  return null;
}

/** What an approval is bound to. Pure. */
export function journeyHash(journey) {
  return createHash('sha256').update(JSON.stringify({ trigger: journey.trigger ?? {}, steps: journey.steps ?? [], consentNote: journey.consentNote ?? null })).digest('hex');
}

// ---------------------------------------------------------------------------------------------------
// Service

async function journeyOf(site, id) {
  const journey = await messagingStore.journeys.get(site.id, id);
  if (!journey) throw new HttpError(404, 'Journey not found.');
  return journey;
}

const who = (actor) => actor?.username ?? actor?.name ?? null;

/** Resolves every step's template against what is approved now, with its variable count. */
async function stepsWithTemplates(site, steps) {
  const out = [];
  for (const [index, step] of steps.entries()) {
    let template;
    try {
      template = await resolveTemplate(site, step.channel, step.templateName);
    } catch (err) {
      throw new HttpError(err.status ?? 400, `Step ${index + 1}: ${err.message}`);
    }
    const problem = variableMapProblem(step.variableMap, template.variableCount);
    out.push({ ...step, ...template, problem: problem ? `Step ${index + 1}: ${problem}` : null });
  }
  return out;
}

/** A new journey, as a draft: `{ name, trigger, steps, consentNote }`. */
export async function createJourney(site, body = {}, actor = null) {
  const name = String(body.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 190);
  if (!name) throw new HttpError(400, 'Give the journey a name.');
  const { trigger, error } = cleanTrigger(body.trigger);
  if (error) throw new HttpError(400, error);
  const cleaned = cleanSteps(body.steps);
  if (cleaned.error) throw new HttpError(400, cleaned.error);
  const steps = await stepsWithTemplates(site, cleaned.steps);
  const journey = await messagingStore.journeys.insert({ siteId: site.id, name, trigger, steps, consentNote: String(body.consentNote ?? '').trim().slice(0, 300) || null, status: 'draft', createdBy: who(actor) });
  recordEvent({ actor, siteId: site.id, action: 'messaging.journey.create', entityType: 'messaging_journey', entityId: journey.id, summary: `Journey "${name}" created (${steps.length} step${steps.length === 1 ? '' : 's'})` });
  return journey;
}

/** Edits a journey that is not running. A paused or approved one goes back to draft: approve it again. */
export async function updateJourney(site, id, body = {}, actor = null) {
  const current = await journeyOf(site, id);
  if (current.status === 'active') throw new HttpError(409, 'Pause the journey before changing it: people are moving through it.');
  const patch = {};
  if ('name' in body) patch.name = String(body.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 190) || current.name;
  if ('trigger' in body) {
    const { trigger, error } = cleanTrigger(body.trigger);
    if (error) throw new HttpError(400, error);
    patch.trigger = trigger;
  }
  if ('steps' in body) {
    const cleaned = cleanSteps(body.steps);
    if (cleaned.error) throw new HttpError(400, cleaned.error);
    patch.steps = await stepsWithTemplates(site, cleaned.steps);
  }
  if ('consentNote' in body) patch.consentNote = String(body.consentNote ?? '').trim().slice(0, 300) || null;
  Object.assign(patch, { status: 'draft', approvalHash: null, approvedBy: null, approvedAt: null });
  const saved = await messagingStore.journeys.update(site.id, id, patch);
  recordEvent({ actor, siteId: site.id, action: 'messaging.journey.edit', entityType: 'messaging_journey', entityId: id, summary: `Journey "${saved.name}" edited (needs approving again)` });
  return saved;
}

/** Approves a draft and switches it on. Only events from now on bring people in. */
export async function approveJourney(site, id, { consentConfirmed = false } = {}, actor = null) {
  const journey = await journeyOf(site, id);
  if (journey.status !== 'draft') throw new HttpError(409, `This journey is ${journey.status}.`);
  if (!journey.consentNote || !consentConfirmed) throw new HttpError(400, 'Say how these people agreed to hear from you, and confirm it.');
  const steps = await stepsWithTemplates(site, journey.steps);
  const problem = steps.find((step) => step.problem)?.problem;
  if (problem) throw new HttpError(400, problem);
  const now = new Date().toISOString();
  const next = { ...journey, steps };
  const saved = await messagingStore.journeys.update(site.id, id, { steps, status: 'active', approvalHash: journeyHash(next), approvedBy: who(actor), approvedAt: now, activatedAt: journey.activatedAt ?? now });
  recordEvent({ actor, siteId: site.id, action: 'messaging.journey.approve', entityType: 'messaging_journey', entityId: id, summary: `Journey "${journey.name}" approved and switched on`, details: { trigger: journey.trigger, steps: steps.length, consentNote: journey.consentNote } });
  return saved;
}

export async function pauseJourney(site, id, actor = null, reason = null) {
  const saved = await messagingStore.journeys.updateIf(site.id, id, { status: 'active' }, { status: 'paused', pausedReason: reason ?? `Paused by ${who(actor) ?? 'a person'}` });
  if (!saved) throw new HttpError(409, 'Only an active journey can be paused.');
  recordEvent({ actor: actor ?? AGENT, siteId: site.id, action: 'messaging.journey.pause', entityType: 'messaging_journey', entityId: id, summary: `Journey "${saved.name}" paused${reason ? `: ${reason}` : ''}` });
  return saved;
}

export async function resumeJourney(site, id, actor = null) {
  const journey = await journeyOf(site, id);
  if (journey.status !== 'paused') throw new HttpError(409, 'Only a paused journey can be resumed.');
  if (journey.approvalHash !== journeyHash(journey)) throw new HttpError(409, 'This journey changed after it was approved: approve it again.');
  const saved = await messagingStore.journeys.updateIf(site.id, id, { status: 'paused' }, { status: 'active', pausedReason: null });
  recordEvent({ actor, siteId: site.id, action: 'messaging.journey.resume', entityType: 'messaging_journey', entityId: id, summary: `Journey "${journey.name}" resumed` });
  return saved;
}

/** Removes a journey; anyone still in it gets nothing more. */
export async function removeJourney(site, id, actor = null) {
  const journey = await journeyOf(site, id);
  for (const enrolment of await messagingStore.enrolments.find({ siteId: site.id, journeyId: id, status: 'active' })) {
    await messagingStore.enrolments.update(site.id, enrolment.id, { status: 'stopped', stopReason: 'the journey was removed' });
  }
  await messagingStore.journeys.update(site.id, id, { status: 'removed' });
  recordEvent({ actor, siteId: site.id, action: 'messaging.journey.remove', entityType: 'messaging_journey', entityId: id, summary: `Journey "${journey.name}" removed` });
  return { removed: true };
}

async function sendStep(site, journey, enrolment, step, index) {
  const filled = paramsFor({ name: enrolment.name, fields: enrolment.fields }, step.variableMap);
  if (filled.missing) return { status: 'skipped', error: `No value for variable ${filled.missing}.` };
  const ref = `journey:${journey.id}:${index + 1}`;
  if (step.channel === 'sms') {
    return sendSms(site, { to: enrolment.number, templateId: step.templateRef, variables: Object.fromEntries(filled.params.map((value, i) => [`var${i + 1}`, value])), purpose: 'journey', ref, actor: AGENT });
  }
  return sendWhatsapp(site, { to: enrolment.number, template: step.templateName, params: filled.params, language: step.language, purpose: 'journey', ref, actor: AGENT });
}

/**
 * The scheduler's part for journeys (inside the `campaigns` task): brings in the people new events name,
 * stops those who replied or spoke with us, and sends each step that is due, within sending hours and the
 * day's limit shared with campaigns. Returns a sentence or `{ skip }`.
 */
export async function runJourneys(site, { now = new Date() } = {}) {
  const journeys = await messagingStore.journeys.find({ siteId: site.id, status: 'active' });
  if (!journeys.length) return { skip: 'no journey is active' };
  const { settings } = await messagingConnection(site);
  const optedOut = new Set((await messagingStore.contacts.find({ siteId: site.id, optedOut: true })).map((contact) => contact.number));
  const calls = await callingStore.calls.find({ siteId: site.id }, { fields: ['id', 'phone', 'name', 'category', 'status', 'outcome', 'source', 'context', 'createdAt', 'updatedAt'] });
  const lines = [];

  // People in: free, and done whatever the hour, so a step's wait counts from the event
  for (const journey of journeys) {
    if (journey.approvalHash !== journeyHash(journey)) {
      await pauseJourney(site, journey.id, AGENT, 'It changed after it was approved: approve it again.');
      continue;
    }
    const enrolled = new Set((await messagingStore.enrolments.find({ siteId: site.id, journeyId: journey.id })).map((row) => row.number));
    const fresh = eventsToEnrol(journey.trigger, calls, { since: journey.activatedAt, enrolled, optedOut });
    for (const person of fresh) {
      const nextAt = new Date(new Date(person.at).getTime() + (journey.steps[0]?.delayHours ?? 0) * HOUR).toISOString();
      await messagingStore.enrolments.insert({ siteId: site.id, journeyId: journey.id, number: person.number, name: person.name, fields: person.fields, stepIndex: 0, nextAt, status: 'active', history: [] });
    }
    if (fresh.length) lines.push(`"${journey.name}": ${fresh.length} joined`);
  }

  const { getProfile } = await import('../calling/index.js');
  const timeZone = (await getProfile(site).catch(() => null))?.timeZone ?? 'Asia/Kolkata';
  const hours = settings.sendingHours ?? { from: 10, to: 21 };
  let left = withinSendingHours(now, timeZone, hours) ? batchSize({ sentToday: await sentToday(site, timeZone, now), dailyLimit: settings.dailyLimit, perRun: PER_RUN }) : 0;

  const inbound = await messagingStore.messages.find({ siteId: site.id, direction: 'inbound' });
  for (const journey of (await messagingStore.journeys.find({ siteId: site.id, status: 'active' })).filter((item) => item.approvalHash === journeyHash(item))) {
    if (!left) break;
    const due = (await messagingStore.enrolments.find({ siteId: site.id, journeyId: journey.id, status: 'active' })).filter((row) => row.nextAt && row.nextAt <= now.toISOString());
    let sent = 0;
    let stopped = 0;
    for (const enrolment of due) {
      const reason = stopReason(enrolment, {
        optedOut: optedOut.has(enrolment.number),
        inbound: inbound.filter((message) => message.number === enrolment.number),
        calls: calls.filter((call) => toMsisdn(call.phone) === enrolment.number),
      });
      if (reason) {
        await messagingStore.enrolments.updateIf(site.id, enrolment.id, { status: 'active' }, { status: 'stopped', stopReason: reason });
        stopped += 1;
        continue;
      }
      if (!left) break;
      const step = journey.steps[enrolment.stepIndex];
      if (!step) {
        await messagingStore.enrolments.updateIf(site.id, enrolment.id, { status: 'active' }, { status: 'done' });
        continue;
      }
      // Claim this step for this person: two runs, or a run and a restart, cannot both send it
      const claimed = await messagingStore.enrolments.updateIf(site.id, enrolment.id, { status: 'active', stepIndex: enrolment.stepIndex }, { status: 'sending' });
      if (!claimed) continue;
      left -= 1;
      let result;
      try {
        result = await sendStep(site, journey, enrolment, step, enrolment.stepIndex);
      } catch (err) {
        result = { status: 'failed', error: err.message };
      }
      const history = [...(enrolment.history ?? []), { step: enrolment.stepIndex + 1, at: new Date().toISOString(), status: result.status, messageId: result.message?.id ?? null, error: result.error ?? result.message?.error ?? null }].slice(-10);
      const nextStep = journey.steps[enrolment.stepIndex + 1];
      await messagingStore.enrolments.update(site.id, enrolment.id, {
        history,
        stepIndex: enrolment.stepIndex + 1,
        lastSentAt: new Date().toISOString(),
        status: result.status === 'blocked' ? 'stopped' : nextStep ? 'active' : 'done',
        stopReason: result.status === 'blocked' ? 'opted out' : null,
        nextAt: nextStep ? new Date(now.getTime() + nextStep.delayHours * HOUR).toISOString() : null,
      });
      if (result.status === 'sent') sent += 1;
    }
    if (sent || stopped) lines.push(`"${journey.name}": ${sent} step${sent === 1 ? '' : 's'} sent${stopped ? `, ${stopped} stopped (replied, spoke with us or opted out)` : ''}`);
  }
  return lines.length ? lines.join('; ') : { skip: 'no journey step is due' };
}

/** Journeys (not removed), newest first, with how many people are at each state. */
export async function listJourneys(site) {
  const journeys = (await messagingStore.journeys.find({ siteId: site.id })).filter((journey) => journey.status !== 'removed').sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const out = [];
  for (const journey of journeys) {
    const enrolments = await messagingStore.enrolments.find({ siteId: site.id, journeyId: journey.id });
    const counts = enrolments.reduce((all, row) => ({ ...all, [row.status]: (all[row.status] ?? 0) + 1 }), {});
    const stops = enrolments.filter((row) => row.stopReason).reduce((all, row) => ({ ...all, [row.stopReason]: (all[row.stopReason] ?? 0) + 1 }), {});
    out.push({ ...journey, counts, stops, total: enrolments.length });
  }
  return { journeys: out };
}

/** The people in a journey, latest first, numbers masked. */
export async function listEnrolments(site, id, { page = 1 } = {}) {
  await journeyOf(site, id);
  const rows = (await messagingStore.enrolments.find({ siteId: site.id, journeyId: id })).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const size = 50;
  const current = Math.max(1, Number(page) || 1);
  return {
    enrolments: rows.slice((current - 1) * size, current * size).map((row) => ({ id: row.id, number: maskNumber(row.number), name: row.name, stepIndex: row.stepIndex, nextAt: row.nextAt, status: row.status, stopReason: row.stopReason, history: row.history, createdAt: row.createdAt })),
    total: rows.length,
    page: current,
    pageSize: size,
  };
}
