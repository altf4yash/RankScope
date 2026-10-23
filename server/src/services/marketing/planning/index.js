import { config } from '../../../config/index.js';
import { draftStore } from '../../../store/draftStore.js';
import { marketingStore } from '../../../store/marketingStore.js';
import { planningStore } from '../../../store/planningStore.js';
import { publicationStore } from '../../../store/publicationStore.js';
import { HttpError } from '../../../utils/errors.js';
import { logger } from '../../../utils/logger.js';
import { isAiConfigured } from '../../ai/aiClient.js';
import { describeProviderError } from '../../ai/providers.js';
import { diffFields, recordEvent } from '../../audit/index.js';
import { buildBrandContext, brandDigest } from '../brand/context.js';
import { emptyProfile, marketOf, timezoneOf } from '../brand/profile.js';
import { latestResearch, runResearch, todayIn } from '../research/index.js';
import { isTrendResearchConfigured } from '../research/trends.js';
import {
  parseCampaignInput,
  parseIdeaInput,
  parseItemInput,
  parsePlanPatch,
  parsePlanRequest,
} from './inputs.js';
import { forecastItems, learnedFor } from '../learning/model.js';
import { evidencePlan, planWithAi } from './planner.js';
import { DEFAULT_PLATFORMS, DEFAULT_POSTS_PER_WEEK, addDays, cadenceOf, scheduleIdeas, slotsPerPlatform } from './schedule.js';

/**
 * The Marketing Planning Agent and everything a person does to its plans.
 *
 * A plan is a proposal: it is created as `draft`, a person edits and accepts it, and nothing in this
 * phase creates content or publishes anything. Accepting a plan is what later phases (content, then
 * approval and publishing) start from.
 */

/** Research older than this is re-run (without the paid trend step) before planning on it. */
const RESEARCH_MAX_AGE_DAYS = 7;
const RECENT_DAYS = 60;

const actorName = (actor) => actor?.username ?? actor?.name ?? null;
const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };

async function findPlan(site, planId) {
  const plan = await planningStore.plans.get(site.id, planId);
  if (!plan) throw new HttpError(404, 'Plan not found');
  return plan;
}

/**
 * Opportunities still worth planning for a period starting on `start`. Research looks ahead from
 * the day it ran, but a plan may start days later: a moment that is over by then (World Animal Day on
 * the 4th, for a week starting the 5th) must not reach the planner, or it becomes a hook for a day
 * that has already passed. A season counts until its last day.
 */
export const stillAhead = (opportunities, start) =>
  (opportunities ?? []).filter((opportunity) => !opportunity.timing || (opportunity.timing.endDate ?? opportunity.timing.date) >= start);

const overlaps = (plan, start, end) => plan.status !== 'archived' && plan.periodStart <= end && plan.periodEnd >= start;

/** Titles the planner must not repeat: recent ideas, drafts and published articles. */
async function takenTitles(site, since) {
  const [ideas, drafts, publications] = await Promise.all([
    planningStore.ideas.find({ siteId: site.id, status: ['planned', 'done'] }),
    draftStore.list(site.id, { limit: 100 }),
    publicationStore.list(site.id, { status: null }),
  ]);
  return [
    ...ideas.filter((idea) => idea.updatedAt >= since).map((idea) => idea.title),
    ...drafts.map((draft) => draft.title),
    ...publications.map((publication) => publication.article?.title ?? publication.slug),
  ].filter(Boolean);
}

/** Research to plan from: the one asked for, the newest if it is recent, or a fresh free run. */
async function researchFor(site, researchRunId, actor, warnings) {
  if (researchRunId) {
    const run = await planningStore.researchRuns.get(site.id, researchRunId);
    if (!run) throw new HttpError(404, 'Research run not found');
    return run;
  }
  const latest = await latestResearch(site);
  const ageDays = latest ? (Date.now() - new Date(latest.createdAt).getTime()) / 86_400_000 : Infinity;
  if (latest && ageDays <= RESEARCH_MAX_AGE_DAYS) return latest;

  // Free research only: planning should never spend on trends without someone choosing to
  if (isTrendResearchConfigured()) {
    warnings.push('Planned from fresh research without live trends. Run research with trends first to include them.');
  }
  return runResearch(site, { includeTrends: false, actor });
}

/** Ideas one planner call writes at most: a month of daily posting is planned a week per call. */
const IDEAS_PER_CALL = 25;

/**
 * The AI planner, one call per week when the period holds more ideas than one answer should carry.
 * Each call sees the titles the earlier ones chose, so a month never repeats itself. Pure arithmetic
 * aside from the calls: campaigns from every call are kept, summaries are joined.
 */
async function planInBatches(site, ctx, { cadence, backlog }) {
  const weeks = Math.round((new Date(`${ctx.period.end}T00:00:00Z`) - new Date(`${ctx.period.start}T00:00:00Z`)) / 86_400_000 + 1) / 7;
  if (ctx.count <= IDEAS_PER_CALL || weeks <= 1) return planWithAi(ctx);

  const out = { summary: null, theme: null, campaigns: [], ideas: [], dropped: [], provider: null, model: null, costUsd: 0 };
  const summaries = [];
  // Backlog ideas fill the first slots; the weeks share what is left
  let left = ctx.count;
  for (let week = 0; week < weeks && left > 0; week += 1) {
    const start = addDays(ctx.period.start, week * 7);
    const end = addDays(start, 6);
    const count = week === weeks - 1 ? left : Math.min(left, Math.ceil(ctx.count / weeks));
    const answer = await planWithAi({
      ...ctx,
      // The first week's theme (the person's, or the one the agent chose) carries the whole plan
      theme: ctx.theme ?? out.theme,
      period: { start, end },
      count,
      perPlatform: cadence ? slotsPerPlatform({ start, weeks: 1, cadence }) : null,
      opportunities: stillAhead(ctx.opportunities, start),
      taken: [...ctx.taken, ...out.ideas.map((idea) => idea.title)],
    });
    const offset = out.campaigns.length;
    out.campaigns.push(...answer.campaigns);
    out.ideas.push(...answer.ideas.map((idea) => ({ ...idea, campaignIndex: idea.campaignIndex == null ? null : idea.campaignIndex + offset })));
    out.dropped.push(...answer.dropped);
    if (answer.summary) summaries.push(answer.summary);
    out.theme ??= answer.theme ?? null;
    out.provider = answer.provider;
    out.model = answer.model;
    out.costUsd += answer.costUsd ?? 0;
    left -= answer.ideas.length;
    if (!answer.ideas.length) break;
  }
  logger.info(`Planning: ${site.domain} planned ${out.ideas.length} ideas in weekly calls${backlog ? ` after ${backlog} from the backlog` : ''}`);
  return { ...out, summary: summaries.join(' ').slice(0, 2000) || null, costUsd: Number(out.costUsd.toFixed(5)) || null };
}

/**
 * Generates a plan: research → ideas (AI, or evidence when there is none) → calendar.
 *
 * @param {object} site
 * @param {object} body `{ weekStart?, weeks?, researchRunId?, replace? }`
 * @param {object} actor
 */
export async function generatePlan(site, body = {}, actor = null) {
  const [profileRow, offerings, personas] = await Promise.all([
    marketingStore.getProfile(site.id),
    marketingStore.listOfferings(site.id),
    marketingStore.listPersonas(site.id),
  ]);
  const profile = profileRow ?? emptyProfile(site.id);
  const market = marketOf(profile, config.visibility.country);
  const timezone = timezoneOf(profile, market);
  const request = parsePlanRequest(body, todayIn(timezone));
  const period = { start: request.start, end: addDays(request.start, request.weeks * 7 - 1) };

  // One live plan per week: a second draft for the same days would double-book the calendar
  const existing = await planningStore.plans.find({ siteId: site.id });
  const clashing = existing.filter((plan) => overlaps(plan, period.start, period.end));
  const accepted = clashing.filter((plan) => plan.status === 'accepted');
  if (accepted.length) {
    throw new HttpError(409, `An accepted plan already covers ${accepted[0].periodStart} – ${accepted[0].periodEnd}. Reopen or archive it first.`);
  }
  if (clashing.length && !request.replace) {
    throw new HttpError(409, `A draft plan already covers ${clashing[0].periodStart} – ${clashing[0].periodEnd}. Regenerate it to replace it.`);
  }

  const warnings = [];
  const run = await researchFor(site, request.researchRunId, actor, warnings);
  if (!run.opportunities?.length) {
    throw new HttpError(
      422,
      'The research found nothing to plan from yet. Connect Search Console, track AI-visibility questions or crawl competitors, then run research again.',
    );
  }

  const prefs = profile.contentPreferences ?? {};
  const { cadence, perWeek: postsPerWeek, platforms } = cadenceOf(prefs, DEFAULT_PLATFORMS);
  if (!cadence && !prefs.platforms?.length) warnings.push(`No channels chosen on the Brand screen, so the plan uses ${platforms.join(', ')}.`);
  if (!cadence && !prefs.postsPerWeek) {
    warnings.push(`No posting rhythm set on the Brand screen, so the plan has ${DEFAULT_POSTS_PER_WEEK} posts a week across all channels. Set posts a week per channel in Brand → Channels and content.`);
  }
  const count = postsPerWeek * request.weeks;
  // What the learning loop measured: lessons for the planner, and each channel's best hour
  const learned = await learnedFor(site);

  // Backlog ideas go first: a person parked them, or a campaign dated them. A dated idea is taken only
  // in its own week (a campaign piece for the 20th waits for the plan covering the 20th); undated ones
  // follow by priority.
  const waiting = await planningStore.ideas.find({ siteId: site.id, status: 'backlog' });
  const inPeriod = (day) => Boolean(day) && day >= period.start && day <= period.end;
  const backlog = [
    ...waiting.filter((idea) => inPeriod(idea.plannedDate)).sort((a, b) => a.plannedDate.localeCompare(b.plannedDate)),
    ...waiting
      .filter((idea) => !idea.plannedDate)
      .sort((a, b) => (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1) || a.createdAt.localeCompare(b.createdAt)),
  ].slice(0, count);
  const wanted = count - backlog.length;

  const since = new Date(Date.now() - RECENT_DAYS * 86_400_000).toISOString();
  const ctx = {
    opportunities: stillAhead(run.opportunities, period.start),
    platforms,
    formats: prefs.formats ?? [],
    ctas: prefs.ctas ?? [],
    personas,
    offerings,
    period,
    count: wanted,
    taken: [...(await takenTitles(site, since)), ...backlog.map((idea) => idea.title)],
  };

  ctx.learnings = learned.lines;
  ctx.theme = request.theme;
  if (cadence) ctx.perPlatform = slotsPerPlatform({ start: period.start, weeks: request.weeks, cadence });

  let proposal = { summary: null, campaigns: [], ideas: [], dropped: [] };
  let source = 'evidence';
  if (wanted > 0) {
    if (isAiConfigured()) {
      try {
        const digest = brandDigest(await buildBrandContext(site));
        proposal = await planInBatches(site, { ...ctx, digest, spend: { siteId: site.id, feature: 'plan' } }, { cadence, backlog: backlog.length });
        source = 'ai';
      } catch (err) {
        const { message } = describeProviderError(err);
        warnings.push(`The AI planner failed (${message}), so this plan was built from the evidence alone.`);
        logger.warn(`Planning: ${site.domain} AI planner failed: ${err.message}`);
        proposal = evidencePlan(ctx);
      }
    } else {
      warnings.push('No AI provider is configured, so this plan was built from the evidence alone.');
      proposal = evidencePlan(ctx);
    }
  }
  if (proposal.dropped?.length) warnings.push(`${proposal.dropped.length} proposed idea(s) were dropped: ${proposal.dropped.slice(0, 3).join('; ')}`);
  if (wanted > 0 && proposal.ideas.length < wanted) {
    warnings.push(`Only ${proposal.ideas.length + backlog.length} of ${count} slots could be filled from the evidence.`);
  }

  // Replacing archives the old drafts rather than deleting them: what was proposed stays on record
  for (const plan of clashing) await archivePlan(site, plan, actor, 'replaced by a regenerated plan');

  const plan = await planningStore.plans.insert({
    siteId: site.id,
    researchRunId: run.id,
    periodStart: period.start,
    periodEnd: period.end,
    status: 'draft',
    summary: proposal.summary,
    // The person's theme, else the one the agent chose from the evidence (an occasion, the season, a trend)
    theme: request.theme ?? proposal.theme ?? null,
    themeBy: request.theme ? 'person' : proposal.theme ? 'agent' : null,
    warnings,
    source,
    provider: proposal.provider ?? null,
    model: proposal.model ?? null,
    costUsd: proposal.costUsd ?? null,
    createdBy: actorName(actor),
  });

  const campaigns = await planningStore.campaigns.insertMany(
    proposal.campaigns.map((campaign) => ({
      ...campaign,
      siteId: site.id,
      planId: plan.id,
      status: 'draft',
      source: 'ai',
      createdBy: actorName(actor),
    })),
  );

  const created = await planningStore.ideas.insertMany(
    proposal.ideas.map(({ campaignIndex, preferredDate: _preferredDate, ...idea }) => ({
      ...idea,
      siteId: site.id,
      planId: plan.id,
      campaignId: campaignIndex == null ? null : campaigns[campaignIndex]?.id ?? null,
      researchRunId: run.id,
      status: 'planned',
      source,
      createdBy: actorName(actor),
    })),
  );
  const movedBacklog = [];
  for (const idea of backlog) movedBacklog.push(await planningStore.ideas.update(site.id, idea.id, { planId: plan.id, status: 'planned' }));

  // Backlog first, then the new ideas, each carrying its own date preference into the scheduler
  const all = [
    ...movedBacklog.map((idea) => ({ idea, preferredDate: idea.plannedDate ?? null })),
    ...created.map((idea, index) => ({ idea, preferredDate: proposal.ideas[index].preferredDate })),
  ];
  const { items: slots, unscheduled, empty } = scheduleIdeas(
    all.map(({ idea, preferredDate }) => ({ platform: idea.platform, format: idea.format, priority: idea.priority, preferredDate })),
    { start: period.start, weeks: request.weeks, postsPerWeek, cadence, times: learned.times, formats: prefs.formats ?? [] },
  );
  // An idea moved to a channel with room carries its new channel, so the idea and its calendar entry agree
  for (const slot of slots.filter((entry) => entry.moved)) {
    const idea = all[slot.ideaIndex].idea;
    await planningStore.ideas.update(site.id, idea.id, { platform: slot.platform, format: slot.format });
  }
  if (empty > 0) warnings.push(`${empty} slot(s) in the posting rhythm are still empty: the research had too few opportunities to fill them.`);
  if (Object.keys(learned.times).length) {
    warnings.push(`Posting times use the hours your audience responded to best: ${Object.entries(learned.times).map(([platform, time]) => `${platform} ${time}`).join(', ')}.`);
  }
  const createdItems = await planningStore.items.insertMany(
    slots.map((slot) => ({
      siteId: site.id,
      planId: plan.id,
      ideaId: all[slot.ideaIndex].idea.id,
      scheduledDate: slot.date,
      scheduledTime: slot.time,
      timezone,
      platform: slot.platform,
      format: slot.format,
      title: all[slot.ideaIndex].idea.title,
      status: 'planned',
    })),
  );
  // Anything that did not fit goes back to the backlog rather than being lost
  for (const index of unscheduled) await planningStore.ideas.update(site.id, all[index].idea.id, { planId: null, status: 'backlog' });
  // The plan row was written before the calendar existed; the calendar's own warnings join it now
  await planningStore.plans.update(site.id, plan.id, { warnings });
  // Every post gets the agent's own prediction, which the learning loop checks once it is out
  await forecastItems(site, createdItems, { model: learned.model, ideas: all.map(({ idea }) => idea) });

  recordEvent({
    actor,
    agent: 'planning-agent',
    siteId: site.id,
    action: 'marketing.plan.generate',
    entityType: 'marketing_plan',
    entityId: plan.id,
    summary: `Planned ${slots.length} posts for ${period.start} – ${period.end} (${source === 'ai' ? 'AI' : 'from evidence'})`,
    details: { researchRunId: run.id, ideas: slots.length, campaigns: campaigns.length, costUsd: plan.costUsd, warnings },
  });
  logger.info(`Planning: ${site.domain} ${period.start}–${period.end}: ${slots.length} items, ${campaigns.length} campaigns (${source})`);

  return getPlan(site, plan.id);
}

/** A plan with its calendar, ideas, campaigns and the research it came from. */
export async function getPlan(site, planId) {
  const plan = await findPlan(site, planId);
  const [items, ideas, campaigns, offerings, personas, run] = await Promise.all([
    planningStore.items.find({ siteId: site.id, planId }),
    planningStore.ideas.find({ siteId: site.id, planId }),
    planningStore.campaigns.find({ siteId: site.id }),
    marketingStore.listOfferings(site.id),
    marketingStore.listPersonas(site.id),
    plan.researchRunId ? planningStore.researchRuns.get(site.id, plan.researchRunId) : null,
  ]);
  const name = (list, id) => list.find((entry) => entry.id === id)?.name ?? null;

  return {
    plan,
    items: items.sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate) || String(a.scheduledTime).localeCompare(String(b.scheduledTime))),
    ideas: ideas.map((idea) => ({
      ...idea,
      campaign: name(campaigns, idea.campaignId),
      persona: name(personas, idea.personaId),
      offering: name(offerings, idea.offeringId),
    })),
    campaigns: campaigns.filter((campaign) => campaign.planId === planId || ideas.some((idea) => idea.campaignId === campaign.id)),
    research: run && {
      id: run.id,
      createdAt: run.createdAt,
      opportunityCount: run.opportunityCount,
      includeTrends: run.includeTrends,
      trends: run.trends?.available ?? false,
    },
  };
}

/** Plans newest period first, with how many posts each has. */
export async function listPlans(site) {
  const [plans, items] = await Promise.all([
    planningStore.plans.find({ siteId: site.id }),
    planningStore.items.find({ siteId: site.id }),
  ]);
  return plans
    .map((plan) => ({
      ...plan,
      itemCount: items.filter((item) => item.planId === plan.id && item.status !== 'cancelled').length,
    }))
    .sort((a, b) => b.periodStart.localeCompare(a.periodStart) || b.createdAt.localeCompare(a.createdAt));
}

async function archivePlan(site, plan, actor, why) {
  await planningStore.plans.update(site.id, plan.id, { status: 'archived' });
  recordEvent({
    actor,
    siteId: site.id,
    action: 'marketing.plan.archive',
    entityType: 'marketing_plan',
    entityId: plan.id,
    summary: `Archived the plan for ${plan.periodStart} – ${plan.periodEnd}${why ? ` (${why})` : ''}`,
  });
}

/** Accept, reopen, archive, or edit the summary. Accepting marks every idea in it as planned work. */
export async function updatePlan(site, planId, body, actor) {
  const plan = await findPlan(site, planId);
  const patch = parsePlanPatch(body);

  if (patch.status === 'accepted' && plan.status !== 'accepted') {
    const clash = (await planningStore.plans.find({ siteId: site.id, status: 'accepted' })).find(
      (other) => other.id !== plan.id && overlaps(other, plan.periodStart, plan.periodEnd),
    );
    if (clash) throw new HttpError(409, `Another accepted plan already covers ${clash.periodStart} – ${clash.periodEnd}.`);
    patch.acceptedBy = actorName(actor);
    patch.acceptedAt = new Date().toISOString();
  }
  if (patch.status === 'draft') {
    patch.acceptedBy = null;
    patch.acceptedAt = null;
  }

  const updated = await planningStore.plans.update(site.id, planId, patch);
  const action = { accepted: 'marketing.plan.accept', draft: 'marketing.plan.reopen', archived: 'marketing.plan.archive' }[patch.status];
  recordEvent({
    actor,
    siteId: site.id,
    action: action ?? 'marketing.plan.update',
    entityType: 'marketing_plan',
    entityId: planId,
    summary: `${patch.status ? `${patch.status === 'accepted' ? 'Accepted' : patch.status === 'draft' ? 'Reopened' : 'Archived'}` : 'Edited'} the plan for ${plan.periodStart} – ${plan.periodEnd}`,
    details: { changes: diffFields(plan, updated, ['status', 'summary']) },
  });
  return updated;
}

/**
 * Deletes a plan. Generated ideas go with it; ideas a person added return to the backlog, because
 * deleting a week's plan should not throw away work somebody chose.
 */
export async function deletePlan(site, planId, actor) {
  const plan = await findPlan(site, planId);
  if (plan.status === 'accepted') throw new HttpError(409, 'Reopen an accepted plan before deleting it.');

  const ideas = await planningStore.ideas.find({ siteId: site.id, planId });
  for (const idea of ideas) {
    if (idea.source === 'manual') await planningStore.ideas.update(site.id, idea.id, { planId: null, status: 'backlog' });
    else await planningStore.ideas.remove(site.id, idea.id);
  }
  await planningStore.items.removeWhere({ siteId: site.id, planId });
  await planningStore.campaigns.removeWhere({ siteId: site.id, planId, source: 'ai' });
  await planningStore.plans.remove(site.id, planId);

  recordEvent({
    actor,
    siteId: site.id,
    action: 'marketing.plan.delete',
    entityType: 'marketing_plan',
    entityId: planId,
    summary: `Deleted the plan for ${plan.periodStart} – ${plan.periodEnd}`,
  });
}

// ---------------------------------------------------------------------------------------------------
// Calendar items

async function findItem(site, planId, itemId) {
  const item = await planningStore.items.get(site.id, itemId);
  if (!item || item.planId !== planId) throw new HttpError(404, 'Calendar item not found');
  return item;
}

export async function addItem(site, planId, body, actor) {
  const plan = await findPlan(site, planId);
  if (plan.status === 'archived') throw new HttpError(409, 'An archived plan cannot be changed.');
  const input = parseItemInput(body);
  const profile = (await marketingStore.getProfile(site.id)) ?? emptyProfile(site.id);

  // A hand-added post gets a manual idea behind it, so it shows up with the rest of the plan's ideas
  const idea = await planningStore.ideas.insert({
    siteId: site.id,
    planId,
    title: input.title,
    angle: input.notes ?? null,
    platform: input.platform,
    format: input.format,
    priority: 'medium',
    status: 'planned',
    source: 'manual',
    createdBy: actorName(actor),
  });
  const item = await planningStore.items.insert({
    ...input,
    siteId: site.id,
    planId,
    ideaId: idea.id,
    timezone: timezoneOf(profile, marketOf(profile, config.visibility.country)),
    status: input.status ?? 'planned',
  });
  recordEvent({
    actor,
    siteId: site.id,
    action: 'marketing.item.create',
    entityType: 'marketing_plan_item',
    entityId: item.id,
    platform: item.platform,
    summary: `Added "${item.title}" on ${item.scheduledDate}`,
  });
  return item;
}

export async function updateItem(site, planId, itemId, body, actor) {
  const plan = await findPlan(site, planId);
  if (plan.status === 'archived') throw new HttpError(409, 'An archived plan cannot be changed.');
  const current = await findItem(site, planId, itemId);
  const patch = parseItemInput(body, { partial: true, current });
  const updated = await planningStore.items.update(site.id, itemId, patch);

  // The idea behind it follows a change of title, platform or format, so the two never disagree
  if (current.ideaId && (patch.title || patch.platform || patch.format)) {
    await planningStore.ideas.update(site.id, current.ideaId, {
      ...(patch.title ? { title: patch.title } : {}),
      ...(patch.platform ? { platform: patch.platform, format: patch.format } : {}),
    });
  }
  recordEvent({
    actor,
    siteId: site.id,
    action: 'marketing.item.update',
    entityType: 'marketing_plan_item',
    entityId: itemId,
    platform: updated.platform,
    summary: `Changed "${updated.title}"`,
    details: { changes: diffFields(current, updated, ['title', 'scheduledDate', 'scheduledTime', 'platform', 'format', 'notes', 'status']) },
  });
  return updated;
}

/** Removes an entry from the calendar; its idea goes back to the backlog rather than disappearing. */
export async function removeItem(site, planId, itemId, actor) {
  const plan = await findPlan(site, planId);
  if (plan.status === 'archived') throw new HttpError(409, 'An archived plan cannot be changed.');
  const item = await findItem(site, planId, itemId);
  await planningStore.items.remove(site.id, itemId);
  if (item.ideaId) await planningStore.ideas.update(site.id, item.ideaId, { planId: null, status: 'backlog' });
  recordEvent({
    actor,
    siteId: site.id,
    action: 'marketing.item.delete',
    entityType: 'marketing_plan_item',
    entityId: itemId,
    platform: item.platform,
    summary: `Removed "${item.title}" from ${item.scheduledDate}; the idea is back in the backlog`,
  });
}

/** Everything scheduled between two dates, across plans that are not archived. */
export async function calendar(site, { from, to }) {
  const [items, plans] = await Promise.all([
    planningStore.items.find({ siteId: site.id }, { range: { field: 'scheduledDate', from, to } }),
    planningStore.plans.find({ siteId: site.id }),
  ]);
  const live = new Map(plans.filter((plan) => plan.status !== 'archived').map((plan) => [plan.id, plan]));
  return items
    .filter((item) => live.has(item.planId))
    .map((item) => ({ ...item, planStatus: live.get(item.planId).status }))
    .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate) || String(a.scheduledTime).localeCompare(String(b.scheduledTime)));
}

// ---------------------------------------------------------------------------------------------------
// Ideas

export async function listIdeas(site, { status = null } = {}) {
  const ideas = await planningStore.ideas.find({ siteId: site.id, ...(status ? { status } : {}) });
  return ideas.sort((a, b) => (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1) || b.createdAt.localeCompare(a.createdAt));
}

/** An idea added by hand lands in the backlog; the next plan schedules it before generating new ones. */
export async function createIdea(site, body, actor) {
  const idea = await planningStore.ideas.insert({
    ...parseIdeaInput(body),
    siteId: site.id,
    planId: null,
    status: 'backlog',
    source: 'manual',
    createdBy: actorName(actor),
  });
  recordEvent({ actor, siteId: site.id, action: 'marketing.idea.create', entityType: 'marketing_idea', entityId: idea.id, platform: idea.platform, summary: `Added the idea "${idea.title}"` });
  return idea;
}

export async function updateIdea(site, ideaId, body, actor) {
  const current = await planningStore.ideas.get(site.id, ideaId);
  if (!current) throw new HttpError(404, 'Idea not found');
  const patch = parseIdeaInput(body, { partial: true, current });

  // Rejecting a scheduled idea takes it off the calendar too
  if (patch.status === 'rejected' && current.planId) {
    await planningStore.items.removeWhere({ siteId: site.id, ideaId });
    patch.planId = null;
  }
  if (patch.status === 'backlog') patch.planId = null;

  const updated = await planningStore.ideas.update(site.id, ideaId, patch);
  if (current.planId && updated.planId && (patch.title || patch.platform)) {
    for (const item of await planningStore.items.find({ siteId: site.id, ideaId })) {
      await planningStore.items.update(site.id, item.id, {
        ...(patch.title ? { title: patch.title } : {}),
        ...(patch.platform ? { platform: patch.platform, format: patch.format } : {}),
      });
    }
  }
  recordEvent({
    actor,
    siteId: site.id,
    action: patch.status === 'rejected' ? 'marketing.idea.reject' : 'marketing.idea.update',
    entityType: 'marketing_idea',
    entityId: ideaId,
    platform: updated.platform,
    summary: `${patch.status === 'rejected' ? 'Rejected' : 'Edited'} the idea "${updated.title}"`,
    details: { changes: diffFields(current, updated, ['title', 'angle', 'platform', 'format', 'campaignId', 'priority', 'status', 'cta']) },
  });
  return updated;
}

export async function removeIdea(site, ideaId, actor) {
  const current = await planningStore.ideas.get(site.id, ideaId);
  if (!current) throw new HttpError(404, 'Idea not found');
  await planningStore.items.removeWhere({ siteId: site.id, ideaId });
  await planningStore.ideas.remove(site.id, ideaId);
  recordEvent({ actor, siteId: site.id, action: 'marketing.idea.delete', entityType: 'marketing_idea', entityId: ideaId, summary: `Deleted the idea "${current.title}"` });
}

// ---------------------------------------------------------------------------------------------------
// Campaigns

export async function listCampaigns(site) {
  const [campaigns, ideas] = await Promise.all([planningStore.campaigns.find({ siteId: site.id }), planningStore.ideas.find({ siteId: site.id })]);
  return campaigns
    .map((campaign) => ({ ...campaign, ideaCount: ideas.filter((idea) => idea.campaignId === campaign.id).length }))
    .sort((a, b) => String(b.startDate ?? '').localeCompare(String(a.startDate ?? '')) || b.createdAt.localeCompare(a.createdAt));
}

export async function createCampaign(site, body, actor) {
  const campaign = await planningStore.campaigns.insert({
    ...parseCampaignInput(body),
    siteId: site.id,
    planId: null,
    source: 'manual',
    createdBy: actorName(actor),
  });
  recordEvent({ actor, siteId: site.id, action: 'marketing.campaign.create', entityType: 'marketing_campaign', entityId: campaign.id, summary: `Added the campaign "${campaign.name}"` });
  return campaign;
}

export async function updateCampaign(site, campaignId, body, actor) {
  const current = await planningStore.campaigns.get(site.id, campaignId);
  if (!current) throw new HttpError(404, 'Campaign not found');
  const patch = parseCampaignInput(body, { partial: true });
  const end = patch.endDate ?? current.endDate;
  const start = patch.startDate ?? current.startDate;
  if (start && end && end < start) throw new HttpError(400, '"endDate" must be on or after "startDate"');
  const updated = await planningStore.campaigns.update(site.id, campaignId, patch);
  recordEvent({
    actor,
    siteId: site.id,
    action: 'marketing.campaign.update',
    entityType: 'marketing_campaign',
    entityId: campaignId,
    summary: `Edited the campaign "${updated.name}"`,
    details: { changes: diffFields(current, updated, ['name', 'objective', 'goals', 'channels', 'description', 'startDate', 'endDate', 'status']) },
  });
  return updated;
}

/** Deleting a campaign keeps its ideas; they simply stop belonging to it. */
export async function removeCampaign(site, campaignId, actor) {
  const current = await planningStore.campaigns.get(site.id, campaignId);
  if (!current) throw new HttpError(404, 'Campaign not found');
  for (const idea of await planningStore.ideas.find({ siteId: site.id, campaignId })) {
    await planningStore.ideas.update(site.id, idea.id, { campaignId: null });
  }
  await planningStore.campaigns.remove(site.id, campaignId);
  recordEvent({ actor, siteId: site.id, action: 'marketing.campaign.delete', entityType: 'marketing_campaign', entityId: campaignId, summary: `Deleted the campaign "${current.name}"` });
}
