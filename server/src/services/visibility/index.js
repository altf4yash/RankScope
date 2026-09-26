import { randomUUID } from 'node:crypto';
import { config } from '../../config/index.js';
import { gscStore } from '../../store/gscStore.js';
import { siteStore } from '../../store/siteStore.js';
import { visibilityStore } from '../../store/visibilityStore.js';
import { HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { generateJson, isAiConfigured } from '../ai/aiClient.js';
import { brandKeysFor, periodFor, summarizeQueries } from '../gsc/metrics.js';
import { analyzeAnswer, gainedQueries, lostQueries, shareOfVoice } from './citations.js';
import { ask, engineName, isEngineConfigured } from './engine.js';

/**
 * Phase 8: AI visibility. Ask an answer engine the questions our customers ask, and record whether it
 * cites us, how early, and who it cites instead. Repeated weekly, that is a rank tracker for AEO/GEO.
 */

// Three in parallel tripped Perplexity's rate limit on 4 of 22 questions; two with backoff does not
const CONCURRENCY = 2;
const HISTORY_SWEEPS = 8;

/** siteId -> { sweepId, done, total }; in memory only, like every other "running" state here. */
const running = new Map();

export const runningSweep = (siteId) => (running.has(siteId) ? { ...running.get(siteId) } : null);

// ---------------------------------------------------------------------------------------------------
// Sweeps

/**
 * Starts a sweep over every tracked question and returns at once; checks are written as they finish.
 * Costs money (~$0.0055 per question), so the question count is capped by VISIBILITY_MAX_QUERIES.
 */
export async function startSweep(site) {
  if (!isEngineConfigured()) throw new HttpError(503, 'Set PERPLEXITY_API_KEY in server/.env to measure AI visibility');
  if (running.has(site.id)) throw new HttpError(409, 'A sweep is already running for this site');

  const queries = (await visibilityStore.listQueries(site.id)).slice(0, config.visibility.maxQueries);
  if (!queries.length) throw new HttpError(400, 'Add some questions to track first');

  const sweep = { id: randomUUID(), siteId: site.id, engine: engineName(), startedAt: new Date().toISOString(), total: queries.length };
  await visibilityStore.createSweep(sweep);
  running.set(site.id, { sweepId: sweep.id, done: 0, total: queries.length });

  runChecks(site, sweep, queries)
    .catch((err) => logger.error(`Visibility: sweep ${sweep.id} crashed: ${err.message}`))
    .finally(() => running.delete(site.id));
  return { ...sweep, done: 0 };
}

async function runChecks(site, sweep, queries) {
  const brandKeys = brandKeysFor(site);
  const tally = { succeeded: 0, cited: 0, retrieved: 0, mentioned: 0, costUsd: 0 };
  const pending = [...queries];

  const worker = async () => {
    for (let query = pending.shift(); query; query = pending.shift()) {
      const base = {
        id: randomUUID(),
        sweepId: sweep.id,
        siteId: site.id,
        queryId: query.id,
        query: query.query,
        category: query.category,
        createdAt: new Date().toISOString(),
      };
      try {
        const response = await ask(query.query);
        const result = analyzeAnswer(response, { domain: site.domain, brandKeys });
        await visibilityStore.saveCheck({ ...base, status: 'ok', ...result, answer: response.answer, sources: response.sources, costUsd: response.costUsd });
        tally.succeeded += 1;
        tally.cited += result.cited ? 1 : 0;
        tally.retrieved += result.retrieved ? 1 : 0;
        tally.mentioned += result.mentioned ? 1 : 0;
        tally.costUsd += response.costUsd ?? 0;
      } catch (err) {
        await visibilityStore.saveCheck({ ...base, status: 'error', error: err.message });
        // A bad key fails every question identically; stop instead of paying for nothing
        if (err.status === 401) pending.length = 0;
      }
      const state = running.get(site.id);
      if (state) state.done += 1;
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queries.length) }, worker));
  await visibilityStore.updateSweep(sweep.id, {
    ...tally,
    costUsd: Number(tally.costUsd.toFixed(5)),
    finishedAt: new Date().toISOString(),
  });
  logger.info(
    `Visibility: ${site.domain} sweep done: cited in ${tally.cited}/${tally.succeeded}, retrieved in ${tally.retrieved}, ` +
      `$${tally.costUsd.toFixed(4)}`,
  );
}

// ---------------------------------------------------------------------------------------------------
// Questions

/**
 * Non-brand queries Search Console already shows us for. Real demand, and the ones where classic rank
 * and AI citation can be compared directly. Brand queries are left out: an engine asked about us by
 * name will cite us, which measures nothing.
 */
export async function questionsFromGsc(site, limit = 20) {
  const coverage = await gscStore.coverage(site.id);
  if (!coverage.to) return [];
  const period = periodFor(coverage.to, 90);
  const queries = summarizeQueries(await gscStore.queryTotals(site.id, period.from, period.to), { brandKeys: brandKeysFor(site) });
  return queries
    .filter((q) => !q.brand && q.query.split(' ').length >= 2)
    .slice(0, limit)
    // Google localises these for the searcher; an answer engine does not. The first live sweep got US
    // sources for "term life insurance comparison", so the note says to add the market before tracking.
    .map((q) => ({
      query: q.query,
      category: null,
      source: 'gsc',
      note: `${q.impressions} impressions at #${q.position} in Google · add the market (e.g. "in india") if missing`,
    }));
}

const SUGGEST_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          category: { type: 'string' },
          intent: { type: 'string', enum: ['learn', 'compare', 'buy'] },
        },
        required: ['query', 'category', 'intent'],
      },
    },
  },
  required: ['questions'],
};

/**
 * Questions a real buyer would type into ChatGPT or Perplexity, from the site's profile. Returned as
 * suggestions for a person to pick from, never added automatically: every tracked question is a
 * recurring cost, and a vague one measures nothing.
 */
export async function suggestQuestions(site, { count = 20 } = {}) {
  if (!isAiConfigured()) throw new HttpError(503, 'No AI provider configured to suggest questions');
  const existing = (await visibilityStore.listQueries(site.id)).map((q) => q.query);

  const { data } = await generateJson({
    label: 'visibility-suggest',
    system: [
      'You write the questions real people type into AI answer engines (ChatGPT, Perplexity, Google AI Overviews)',
      'when researching a purchase. Write them the way a person types: lowercase is fine, short, specific, no brand names',
      'of the company being measured. Mix learning ("how does…", "what is…"), comparing ("x vs y", "best … for …")',
      'and buying ("cheapest…", "how to buy…") intents. Every question must be one where a good answer would cite',
      'a specialist website. Avoid questions so generic that only encyclopedias would be cited.',
    ].join(' '),
    prompt: JSON.stringify({
      task: `Write ${count} distinct questions. Spread them across the categories. Use the market's own terms (e.g. INR, IRDAI for Indian insurance).`,
      site: { industry: site.industry, audience: site.audience, categories: site.categories, market: config.visibility.country },
      alreadyTracked: existing,
    }),
    schema: SUGGEST_SCHEMA,
  });

  const seen = new Set(existing.map((q) => q.toLowerCase()));
  return (data.questions ?? [])
    .map((q) => ({ query: q.query.trim(), category: q.category || null, intent: q.intent, source: 'ai' }))
    .filter((q) => q.query && !seen.has(q.query.toLowerCase()) && seen.add(q.query.toLowerCase()));
}

// ---------------------------------------------------------------------------------------------------
// Report

export async function buildVisibilityReport(site) {
  const [queries, sweeps] = await Promise.all([visibilityStore.listQueries(site.id), visibilityStore.listSweeps(site.id, 20)]);
  const finished = sweeps.filter((sweep) => sweep.finishedAt);
  const latest = finished[0] ?? null;
  const previous = finished[1] ?? null;

  const recentIds = finished.slice(0, HISTORY_SWEEPS).map((sweep) => sweep.id);
  const checks = await visibilityStore.checksForSweeps(recentIds);
  const bySweep = new Map(recentIds.map((id) => [id, checks.filter((check) => check.sweepId === id)]));
  const latestChecks = latest ? bySweep.get(latest.id) : [];
  const previousChecks = previous ? bySweep.get(previous.id) : [];

  // Oldest → newest, so a row reads left to right like a timeline
  const order = [...recentIds].reverse();
  const rows = queries.map((query) => {
    const history = order
      .map((sweepId) => bySweep.get(sweepId).find((check) => check.queryId === query.id))
      .filter(Boolean)
      .map((check) => ({ sweepId: check.sweepId, status: check.status, cited: check.cited, citedRank: check.citedRank, retrieved: check.retrieved }));
    const check = latestChecks.find((c) => c.queryId === query.id) ?? null;
    return {
      ...query,
      latest: check && {
        id: check.id,
        status: check.status,
        error: check.error,
        cited: check.cited,
        citedRank: check.citedRank,
        retrieved: check.retrieved,
        retrievedRank: check.retrievedRank,
        mentioned: check.mentioned,
        // Who the answer leaned on first: the competitors to study for this question
        topCited: (check.domains ?? []).filter((d) => d.citedRank != null).slice(0, 3).map((d) => d.domain),
      },
      history,
    };
  });

  const categories = {};
  for (const check of latestChecks.filter((c) => c.status === 'ok')) {
    const key = check.category ?? 'Uncategorised';
    categories[key] ??= { category: key, total: 0, cited: 0, retrieved: 0 };
    categories[key].total += 1;
    categories[key].cited += check.cited ? 1 : 0;
    categories[key].retrieved += check.retrieved ? 1 : 0;
  }

  const estimate = Math.min(queries.length, config.visibility.maxQueries) * config.visibility.estimatedCostPerQuery;
  return {
    configured: isEngineConfigured(),
    engine: engineName(),
    schedule: config.visibility.schedule,
    estimate: { questions: Math.min(queries.length, config.visibility.maxQueries), usd: Number(estimate.toFixed(3)), cap: config.visibility.maxQueries },
    running: runningSweep(site.id),
    sweeps: [...sweeps].reverse(),
    latest: latest && {
      sweep: latest,
      shareOfVoice: shareOfVoice(latestChecks, { ourDomain: site.domain }),
      lost: lostQueries(latestChecks, previousChecks).map((c) => c.query),
      gained: gainedQueries(latestChecks, previousChecks).map((c) => c.query),
      // Read by the engine but not cited: the page exists and lost on content, the cheapest fix
      nearMisses: latestChecks.filter((c) => c.status === 'ok' && c.retrieved && !c.cited).map((c) => c.query),
      categories: Object.values(categories).sort((a, b) => b.total - a.total),
    },
    queries: rows,
  };
}

// ---------------------------------------------------------------------------------------------------
// Opt-in weekly schedule

let timer = null;

export function startVisibilityScheduler() {
  if (config.visibility.schedule !== 'weekly') {
    return logger.info('Visibility: scheduled sweeps off (set VISIBILITY_SCHEDULE=weekly; each sweep costs ~$0.0055/question)');
  }
  if (!isEngineConfigured()) return logger.info('Visibility: no PERPLEXITY_API_KEY; scheduler not started');
  const tick = async () => {
    const dueBefore = Date.now() - 7 * 86400_000;
    for (const site of await siteStore.list()) {
      const [last] = await visibilityStore.listSweeps(site.id, 1);
      const hasQueries = (await visibilityStore.listQueries(site.id)).length > 0;
      if (hasQueries && (!last || new Date(last.startedAt).getTime() < dueBefore) && !running.has(site.id)) {
        await startSweep(site).catch((err) => logger.warn(`Visibility: ${site.domain} scheduled sweep: ${err.message}`));
      }
    }
  };
  timer = setInterval(() => tick().catch((err) => logger.warn(`Visibility: scheduler: ${err.message}`)), 6 * 3600_000);
  timer.unref();
  logger.info('Visibility: weekly sweeps on');
}

export function stopVisibilityScheduler() {
  clearInterval(timer);
  timer = null;
}
