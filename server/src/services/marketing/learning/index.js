import { contentStore } from '../../../store/contentStore.js';
import { learningStore } from '../../../store/learningStore.js';
import { planningStore } from '../../../store/planningStore.js';
import { HttpError } from '../../../utils/errors.js';
import { logger } from '../../../utils/logger.js';
import { isAiConfigured } from '../../ai/aiClient.js';
import { describeProviderError } from '../../ai/providers.js';
import { recordEvent } from '../../audit/index.js';
import { brandDigest, buildBrandContext } from '../brand/context.js';
import { writePlan } from '../content/index.js';
import { specFor } from '../content/platforms.js';
import { stillAhead, updateItem } from '../planning/index.js';
import { evidencePlan, planWithAi } from '../planning/planner.js';
import { addDays, cadenceOf, formatFor, PLATFORM_FORMATS } from '../planning/schedule.js';
import { latestResearch, runResearch, todayIn } from '../research/index.js';
import { isTrendResearchConfigured } from '../research/trends.js';
import { proposeChanges } from './adjust.js';
import { bestTimes, EARLY_DAYS, engagementOf, FINAL_DAYS, findings, judge, MIN_SAMPLE, platformName, scoreboard } from './forecast.js';
import { forecastItems, loadHistory } from './model.js';

/**
 * The learning loop (M12): every day, look at the market and at our own results, and make the posts
 * still ahead better.
 *
 *   1. Research: search demand, AI visibility, competitor gaps, the seasonal calendar and live trends
 *      (the paid step, when a grounded engine is configured). Today's research is reused, never bought twice.
 *   2. Check: every post that is out is judged against the prediction it was given (day 2, then day 7).
 *   3. Learn: which formats, evidence and hours beat this audience's typical post (`forecast.js`).
 *   4. Adjust: move, reformat or re-topic posts nobody has written or approved yet, and add a second take
 *      for a post that is behind (`adjust.js` decides what may be touched).
 *   5. Write: the posts it changed or added, and anything in an accepted plan due within three days, are
 *      written now, so they reach the approval queue in time. **Nothing is approved or published here**:
 *      approval stays a person's, bound to the exact content.
 *
 * Every run is stored with what it found and what it changed, in words.
 */

/** Research younger than this is today's: reused by the loop and the weekly planner. */
const FRESH_RESEARCH_HOURS = 20;
/** Posts in accepted plans due within this many days are written if nobody has yet. */
const WRITE_AHEAD_DAYS = 3;
/** Pieces one run queues for writing at most (each is one AI call, about $0.01). */
const MAX_WRITES = 10;

const DAY_MS = 86_400_000;
const actorName = (actor) => actor?.username ?? actor?.name ?? null;

/** Today's research when there is one (with trends, if trends can be had), else a new run. */
export async function freshResearch(site, actor, { includeTrends = isTrendResearchConfigured() } = {}) {
  const latest = await latestResearch(site);
  const ageHours = latest ? (Date.now() - new Date(latest.createdAt).getTime()) / 3_600_000 : Infinity;
  if (latest && ageHours < FRESH_RESEARCH_HOURS && (latest.includeTrends || !includeTrends)) return { run: latest, reused: true };
  return { run: await runResearch(site, { includeTrends, actor }), reused: false };
}

/** Formats the content engine can write for a platform. */
const formatsFor = (platform) => (PLATFORM_FORMATS[platform] ?? []).filter((format) => specFor(platform, format));

/** The newest numbers for a piece, as the forecast stores them. */
function actualOf(rows) {
  const latest = rows.sort((a, b) => String(b.measuredAt ?? b.updatedAt ?? '').localeCompare(String(a.measuredAt ?? a.updatedAt ?? '')))[0];
  return latest ? { views: latest.views ?? null, engagement: engagementOf(latest), watchMinutes: latest.watchMinutes ?? null } : null;
}

/**
 * Step 2: judge every forecast whose post is out. Freezes a forecast when its post is published, records
 * the day-2 result once and the day-7 result once.
 *
 * @returns {object[]} what was judged this run
 */
export async function checkForecasts(site, history, { now = new Date() } = {}) {
  const [forecasts, items] = await Promise.all([learningStore.forecasts.find({ siteId: site.id }), planningStore.items.find({ siteId: site.id })]);
  const itemById = new Map(items.map((item) => [item.id, item]));
  const pieceById = new Map(history.pieces.map((piece) => [piece.id, piece]));
  const pieceByItem = new Map(history.pieces.filter((piece) => piece.planItemId).map((piece) => [piece.planItemId, piece]));
  const metricsByContent = new Map();
  for (const row of history.postMetrics) {
    if (!row.contentId) continue;
    if (!metricsByContent.has(row.contentId)) metricsByContent.set(row.contentId, []);
    metricsByContent.get(row.contentId).push(row);
  }

  const judged = [];
  for (const forecast of forecasts) {
    if (forecast.final) continue;
    const item = itemById.get(forecast.planItemId);
    const piece = pieceById.get(forecast.contentId ?? item?.contentId) ?? pieceByItem.get(forecast.planItemId);
    if (!piece?.publishedAt) continue;

    const ageDays = (now.getTime() - new Date(piece.publishedAt).getTime()) / DAY_MS;
    const actual = actualOf(metricsByContent.get(piece.id) ?? []);
    const { verdict, ratio } = judge(forecast.predicted, actual, ageDays);
    const patch = { contentId: piece.id, frozenAt: forecast.frozenAt ?? piece.publishedAt, verdict };
    const at = now.toISOString();
    let stage = null;
    if (ageDays >= FINAL_DAYS) {
      patch.final = actual ? { ...actual, ratio, at } : { ratio: null, at };
      stage = 'final';
    } else if (ageDays >= EARLY_DAYS && !forecast.early && actual) {
      patch.early = { ...actual, ratio, at };
      stage = 'early';
    }
    const updated = await learningStore.forecasts.update(site.id, forecast.id, patch);
    if (stage && verdict !== 'pending') {
      judged.push({
        forecastId: forecast.id,
        contentId: piece.id,
        title: piece.title ?? item?.title ?? 'Untitled',
        platform: piece.platform,
        format: piece.format,
        stage,
        verdict,
        ratio,
        ageDays: Math.round(ageDays * 10) / 10,
        predicted: updated.predicted,
        actual,
      });
    }
  }
  return judged;
}

/** Upcoming items with what the adjuster needs to know about each. */
async function upcomingItems(site, today) {
  const [plans, items, ideas, pieces] = await Promise.all([
    planningStore.plans.find({ siteId: site.id }),
    planningStore.items.find({ siteId: site.id }, { range: { field: 'scheduledDate', from: today, to: null } }),
    planningStore.ideas.find({ siteId: site.id }),
    contentStore.items.find({ siteId: site.id }, { fields: ['id', 'planItemId', 'status', 'approvalStatus', 'title'] }),
  ]);
  const open = new Map(plans.filter((plan) => plan.status !== 'archived').map((plan) => [plan.id, plan]));
  const ideaById = new Map(ideas.map((idea) => [idea.id, idea]));
  // The newest piece per item: a failed first attempt and its rewrite are both rows
  const pieceByItem = new Map();
  for (const piece of pieces.filter((entry) => entry.planItemId)) {
    const seen = pieceByItem.get(piece.planItemId);
    if (!seen || seen.status === 'failed') pieceByItem.set(piece.planItemId, piece);
  }

  const enriched = items
    .filter((item) => open.has(item.planId))
    .map((item) => {
      const idea = ideaById.get(item.ideaId) ?? null;
      const piece = pieceByItem.get(item.id) ?? null;
      return {
        ...item,
        planStatus: open.get(item.planId).status,
        content: piece && { id: piece.id, status: piece.status, approvalStatus: piece.approvalStatus },
        idea: idea && {
          id: idea.id,
          source: idea.opportunity?.source ?? null,
          origin: idea.source ?? null,
          score: idea.opportunity?.score ?? null,
          opportunityId: idea.opportunity?.id ?? null,
          title: idea.title,
        },
        ideaRow: idea,
      };
    });
  return { plans: [...open.values()], items: enriched, ideas, pieces };
}

/** Posts judged behind at their early check and not acted on yet, with the evidence behind each. */
async function behindPosts(site, judgedNow) {
  const forecasts = await learningStore.forecasts.find({ siteId: site.id, verdict: 'behind' });
  const ideas = await planningStore.ideas.find({ siteId: site.id });
  const items = await planningStore.items.find({ siteId: site.id });
  const itemById = new Map(items.map((item) => [item.id, item]));
  const ideaById = new Map(ideas.map((idea) => [idea.id, idea]));
  const fresh = new Map(judgedNow.map((entry) => [entry.forecastId, entry]));
  return forecasts
    .filter((forecast) => forecast.early && !forecast.final && !forecast.acted)
    .map((forecast) => {
      const item = itemById.get(forecast.planItemId);
      const idea = item ? ideaById.get(item.ideaId) : null;
      const now = fresh.get(forecast.id);
      return {
        forecastId: forecast.id,
        title: now?.title ?? item?.title ?? 'Untitled',
        platform: forecast.platform,
        format: forecast.format,
        ratio: forecast.early.ratio,
        ageDays: now?.ageDays ?? EARLY_DAYS,
        score: idea?.opportunity?.score ?? null,
        source: idea?.opportunity?.source ?? null,
        opportunity: idea?.opportunity ?? null,
      };
    });
}

/** New titles and angles for the posts whose topic is being replaced: the planner, or the evidence alone. */
async function replacementIdeas(site, topicChanges, items, profile) {
  const opportunities = topicChanges.map((change) => change.to.opportunity);
  const platforms = [...new Set(topicChanges.map((change) => items.find((item) => item.id === change.itemId).platform))];
  const ctx = {
    opportunities,
    platforms,
    formats: profile.contentPreferences?.formats ?? [],
    ctas: profile.contentPreferences?.ctas ?? [],
    personas: [],
    offerings: [],
    period: { start: todayIn('UTC'), end: addDays(todayIn('UTC'), 28) },
    count: opportunities.length,
    taken: [],
  };
  let ideas = [];
  let costUsd = 0;
  if (isAiConfigured()) {
    try {
      const digest = brandDigest(await buildBrandContext(site));
      const answer = await planWithAi({ ...ctx, digest, spend: { siteId: site.id, feature: 'plan' } });
      ideas = answer.ideas;
      costUsd = answer.costUsd ?? 0;
    } catch (err) {
      logger.warn(`Learning: ${site.domain} replacement ideas fell back to the evidence: ${describeProviderError(err).message}`);
    }
  }
  const byOpportunity = new Map(ideas.map((idea) => [idea.opportunity.id, idea]));
  const fallback = new Map(evidencePlan(ctx).ideas.map((idea) => [idea.opportunity.id, idea]));
  return { pick: (opportunity) => byOpportunity.get(opportunity.id) ?? fallback.get(opportunity.id) ?? null, costUsd };
}

/** Step 4, applied. Returns the changes that took effect, each with the item it touched. */
async function applyChanges(site, changes, { items, profile, timezone, actor }) {
  const applied = [];
  const itemById = new Map(items.map((item) => [item.id, item]));
  const topicChanges = changes.filter((change) => change.type === 'topic');
  const replacements = topicChanges.length ? await replacementIdeas(site, topicChanges, items, profile) : null;
  let costUsd = replacements?.costUsd ?? 0;

  for (const change of changes) {
    try {
      const item = change.itemId ? itemById.get(change.itemId) : null;
      if (change.type === 'time') {
        await updateItem(site, item.planId, item.id, { scheduledTime: change.to.time }, actor);
        // Time is not in the approval hash: the piece follows without losing its approval
        if (item.content && !['scheduled', 'publishing', 'published'].includes(item.content.status)) {
          await contentStore.items.update(site.id, item.content.id, { scheduledTime: change.to.time });
        }
        applied.push({ ...change, itemId: item.id, planId: item.planId });
      } else if (change.type === 'format') {
        const updated = await updateItem(site, item.planId, item.id, { format: change.to.format }, actor);
        if (item.ideaId) await planningStore.ideas.update(site.id, item.ideaId, { format: updated.format });
        applied.push({ ...change, itemId: item.id, planId: item.planId, write: true });
      } else if (change.type === 'topic') {
        const idea = replacements.pick(change.to.opportunity);
        if (!idea) continue;
        const format = formatFor(item.platform, idea.format, profile.contentPreferences?.formats ?? []);
        await planningStore.ideas.update(site.id, item.ideaId, {
          title: idea.title,
          angle: idea.angle,
          rationale: idea.rationale,
          cta: idea.cta ?? item.ideaRow?.cta ?? null,
          opportunity: idea.opportunity,
          format,
        });
        await updateItem(site, item.planId, item.id, { title: idea.title, format }, actor);
        applied.push({ ...change, itemId: item.id, planId: item.planId, to: { ...change.to, title: idea.title }, write: true });
      } else if (change.type === 'recovery') {
        const { to } = change;
        const idea = await planningStore.ideas.insert({
          siteId: site.id,
          planId: change.planId,
          title: to.title,
          angle: to.angle,
          platform: to.platform,
          format: to.format,
          priority: 'high',
          rationale: change.why,
          opportunity: to.opportunity,
          status: 'planned',
          source: 'learning',
          createdBy: actorName(actor),
        });
        const created = await planningStore.items.insert({
          siteId: site.id,
          planId: change.planId,
          ideaId: idea.id,
          scheduledDate: to.date,
          scheduledTime: to.time ?? null,
          timezone,
          platform: to.platform,
          format: to.format,
          title: to.title,
          notes: 'Added by the learning loop: a second take on a post that was behind its prediction.',
          status: 'planned',
        });
        await learningStore.forecasts.update(site.id, change.forecastId, { acted: { type: 'recovery', planItemId: created.id, at: new Date().toISOString() } });
        recordEvent({
          actor,
          agent: 'learning-agent',
          siteId: site.id,
          action: 'marketing.item.create',
          entityType: 'marketing_plan_item',
          entityId: created.id,
          platform: created.platform,
          summary: `Added a second take "${created.title}" on ${created.scheduledDate}`,
        });
        applied.push({ ...change, itemId: created.id, write: true });
      }
    } catch (err) {
      // One change that cannot apply (an item edited a moment ago) never stops the rest
      logger.warn(`Learning: ${site.domain} could not apply a ${change.type} change: ${err.message}`);
    }
  }
  return { applied, costUsd };
}

/**
 * Step 5: write what the agent changed or added in accepted plans, and anything in an accepted plan due
 * soon that nobody has written. A draft plan is not written: it is still a proposal waiting for a person.
 */
async function writeAhead(site, applied, { today, actor }) {
  if (!isAiConfigured()) return { written: 0, note: 'no AI provider, so nothing was written' };
  const [plans, items, pieces] = await Promise.all([
    planningStore.plans.find({ siteId: site.id, status: 'accepted' }),
    planningStore.items.find({ siteId: site.id, status: 'planned' }, { range: { field: 'scheduledDate', from: addDays(today, 1), to: null } }),
    contentStore.items.find({ siteId: site.id }, { fields: ['id', 'planItemId', 'status'] }),
  ]);
  const accepted = new Set(plans.map((plan) => plan.id));
  const hasPiece = new Set(pieces.filter((piece) => piece.planItemId && piece.status !== 'failed').map((piece) => piece.planItemId));
  const changed = new Set(applied.filter((change) => change.write).map((change) => change.itemId));
  const soon = addDays(today, WRITE_AHEAD_DAYS);

  const todo = items
    .filter((item) => accepted.has(item.planId) && !item.contentId && !hasPiece.has(item.id) && (changed.has(item.id) || item.scheduledDate <= soon))
    .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate))
    .slice(0, MAX_WRITES);

  let written = 0;
  for (const item of todo) {
    try {
      const { queued } = await writePlan(site, item.planId, actor, { itemId: item.id });
      written += queued.length;
    } catch (err) {
      logger.warn(`Learning: ${site.domain} could not queue "${item.title}": ${err.message}`);
    }
  }
  return { written };
}

/**
 * One run of the loop for one site.
 * @returns {Promise<object>} the stored run
 */
export async function runLearning(site, { actor = null, includeTrends = isTrendResearchConfigured(), now = new Date() } = {}) {
  let research = null;
  try {
    research = await freshResearch(site, actor, { includeTrends });
  } catch (err) {
    // Research needs data the site may not have yet; the checks and lessons do not
    logger.warn(`Learning: ${site.domain} research failed: ${err.message}`);
  }

  const history = await loadHistory(site, { now });
  const today = todayIn(history.timezone, now);
  const checks = await checkForecasts(site, history, { now });
  const lessons = findings(history.model);

  const { plans, items, ideas, pieces } = await upcomingItems(site, today);
  // Refresh the predictions of everything still ahead with today's model
  await forecastItems(site, items.filter((item) => item.status === 'planned'), { model: history.model, ideas });

  const { platforms } = cadenceOf(history.profile.contentPreferences ?? {});
  const taken = [...ideas.filter((idea) => ['planned', 'done'].includes(idea.status)).map((idea) => idea.title), ...pieces.map((piece) => piece.title)].filter(Boolean);
  const changes = proposeChanges({
    items,
    model: history.model,
    today,
    formatsFor,
    opportunities: stillAhead(research?.run?.opportunities ?? [], addDays(today, 1)),
    taken,
    behind: await behindPosts(site, checks),
    plans,
    platforms,
  });
  const { applied, costUsd: planCost } = await applyChanges(site, changes, { items, profile: history.profile, timezone: history.timezone, actor });

  // Changed items get a fresh forecast for their new format, time or topic
  if (applied.length) {
    const ids = new Set(applied.map((change) => change.itemId));
    const fresh = (await planningStore.items.find({ siteId: site.id })).filter((item) => ids.has(item.id));
    await forecastItems(site, fresh, { model: history.model });
  }
  const { written = 0, note = null } = await writeAhead(site, applied, { today, actor });

  const researchCost = research && !research.reused ? research.run.costUsd ?? 0 : 0;
  const summary = summarize({ research, checks, lessons, applied, written, note, model: history.model });
  const run = await learningStore.runs.insert({
    siteId: site.id,
    status: 'done',
    summary,
    findings: lessons,
    checks,
    changes: applied.map(({ type, itemId, planId, from, to, why }) => ({ type, itemId, planId, from, to: to && { ...to, opportunity: to.opportunity ? { id: to.opportunity.id, title: to.opportunity.title, source: to.opportunity.source } : undefined }, why })),
    researchRunId: research?.run?.id ?? null,
    costUsd: Number((researchCost + planCost).toFixed(5)) || null,
    createdBy: actorName(actor),
  });

  recordEvent({
    actor,
    agent: 'learning-agent',
    siteId: site.id,
    action: 'marketing.learning.run',
    entityType: 'marketing_loop_run',
    entityId: run.id,
    summary,
    details: { checks: checks.length, changes: applied.length, written, costUsd: run.costUsd },
  });
  logger.info(`Learning: ${site.domain} ${summary}`);
  return run;
}

/** The run in one line, for the scheduler log and the screen. */
function summarize({ research, checks, lessons, applied, written, note, model }) {
  const parts = [];
  if (research) parts.push(research.reused ? 'used today’s research' : `researched (${research.run.opportunityCount} opportunities${research.run.includeTrends ? ', with trends' : ''})`);
  if (checks.length) {
    const behind = checks.filter((check) => check.verdict === 'behind').length;
    const ahead = checks.filter((check) => check.verdict === 'ahead').length;
    parts.push(`checked ${checks.length} post(s): ${ahead} ahead, ${behind} behind`);
  }
  if (!model.sample) parts.push(`no measured posts yet (lessons start after ${MIN_SAMPLE} per platform)`);
  else if (lessons.length) parts.push(`${lessons.length} lesson(s) from ${model.sample} posts`);
  if (applied.length) {
    const count = (type) => applied.filter((change) => change.type === type).length;
    const words = [
      count('time') && `${count('time')} moved to a better hour`,
      count('format') && `${count('format')} changed format`,
      count('topic') && `${count('topic')} given stronger topics`,
      count('recovery') && `${count('recovery')} second take(s) added`,
    ].filter(Boolean);
    parts.push(words.join(', '));
  } else {
    parts.push('no changes needed');
  }
  if (written) parts.push(`${written} piece(s) sent to be written for approval`);
  else if (note) parts.push(note);
  return parts.join('; ').slice(0, 500);
}

/**
 * Everything the Performance screen shows about the loop: the agent's targets for the posts ahead,
 * how the posts out did against theirs, the lessons, and what each run changed.
 */
export async function getLearning(site, { now = new Date() } = {}) {
  const history = await loadHistory(site, { now });
  const today = todayIn(history.timezone, now);
  const [forecasts, items, runs] = await Promise.all([
    learningStore.forecasts.find({ siteId: site.id }),
    planningStore.items.find({ siteId: site.id }),
    learningStore.runs.find({ siteId: site.id }),
  ]);
  const itemById = new Map(items.map((item) => [item.id, item]));
  const pieceById = new Map(history.pieces.map((piece) => [piece.id, piece]));
  const titleOf = (forecast) => pieceById.get(forecast.contentId)?.title ?? itemById.get(forecast.planItemId)?.title ?? 'Untitled';

  const recentFrom = addDays(today, -28);
  const out = forecasts.filter((forecast) => forecast.frozenAt && String(forecast.frozenAt).slice(0, 10) >= recentFrom);
  const ahead = forecasts.filter((forecast) => !forecast.frozenAt && forecast.scheduledDate >= today && forecast.scheduledDate <= addDays(today, 6) && itemById.get(forecast.planItemId)?.status === 'planned');
  const sum = (rows, key) => rows.reduce((total, row) => total + (row.predicted?.[key] ?? 0), 0);

  const typical = Object.fromEntries(Object.entries(history.model.typical).map(([platform, value]) => [platform, { views: value.views, engagement: value.engagement, sample: value.sample }]));
  const measuredPerPlatform = {};
  for (const outcome of history.outcomes) measuredPerPlatform[outcome.platform] = (measuredPerPlatform[outcome.platform] ?? 0) + 1;

  return {
    // The agent's own target for the coming seven days: the sum of what it predicted for each post
    target: { from: today, to: addDays(today, 6), posts: ahead.length, views: sum(ahead, 'views'), engagement: sum(ahead, 'engagement') },
    // How the last four weeks' posts did against what they were predicted
    scoreboard: { from: recentFrom, ...scoreboard(out) },
    posts: out
      .sort((a, b) => String(b.frozenAt).localeCompare(String(a.frozenAt)))
      .slice(0, 40)
      .map((forecast) => ({
        id: forecast.id,
        title: titleOf(forecast),
        platform: forecast.platform,
        format: forecast.format,
        publishedAt: forecast.frozenAt,
        predicted: forecast.predicted,
        actual: forecast.final ?? forecast.early ?? null,
        stage: forecast.final ? 'final' : forecast.early ? 'early' : null,
        verdict: forecast.verdict,
        basis: forecast.basis?.kind ?? null,
        acted: forecast.acted ?? null,
      })),
    findings: findings(history.model),
    bestTimes: Object.fromEntries(Object.entries(bestTimes(history.model)).map(([platform, best]) => [platform, best])),
    typical,
    readiness: {
      minSample: MIN_SAMPLE,
      measured: measuredPerPlatform,
      note: history.model.sample
        ? null
        : `Predictions use your Performance targets until a platform has ${MIN_SAMPLE} measured posts. Results are collected daily through n8n.`,
    },
    runs: runs
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 10)
      .map(({ id, status, summary, changes, checks, costUsd, createdAt, createdBy }) => ({ id, status, summary, changes, checks, costUsd, createdAt, createdBy })),
    platforms: Object.fromEntries(Object.keys(typical).map((platform) => [platform, platformName(platform)])),
  };
}

/** `POST /learning/run` — a person runs the loop now. */
export async function runLearningNow(site, actor) {
  const latest = (await learningStore.runs.find({ siteId: site.id })).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  // A double click must not buy research twice; the loop is a daily job, a minute between runs is plenty
  if (latest && Date.now() - new Date(latest.createdAt).getTime() < 60_000) throw new HttpError(409, 'The loop ran less than a minute ago. Wait a moment before running it again.');
  return runLearning(site, { actor });
}

