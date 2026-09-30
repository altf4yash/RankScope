import { config } from '../../config/index.js';
import { automationStore } from '../../store/automationStore.js';
import { competitorStore } from '../../store/competitorStore.js';
import { siteStore } from '../../store/siteStore.js';
import { visibilityStore } from '../../store/visibilityStore.js';
import { logger } from '../../utils/logger.js';
import { normalizeInputUrl } from '../../utils/url.js';
import { isAiConfigured } from '../ai/aiClient.js';
import { queueCompetitorCrawl } from '../competitors/index.js';
import { startCrawlJob } from '../crawlJobService.js';
import { isGscConfigured, syncSite } from '../gsc/sync.js';
import { enqueue as enqueuePageSpeed, isPageSpeedConfigured } from '../pagespeed/index.js';
import { generateDraft } from '../pipeline/index.js';
import { isEngineConfigured } from '../visibility/engine.js';
import { startSweep } from '../visibility/index.js';
import { estimateMonthly, monthStart, planFor, taskById } from './schedule.js';

/**
 * The one scheduler.
 *
 * It replaces three separate timers, each driven by its own environment variable and each applying a
 * single answer to every site. Everything it decides comes from `planFor`, which the Settings screen
 * also reads — so what the screen says would run and what actually runs cannot disagree.
 *
 * Deliberately sequential and slow. This is background work on the same process that serves the UI
 * and runs a user's crawl; one task at a time, one site at a time, is the right amount of ambition.
 */

/** How often the runner wakes. Frequencies are measured in days, so this is fine-grained enough. */
const TICK_MS = 15 * 60_000;

/** A fresh process waits this long before its first tick, so a restart loop cannot spend money. */
const FIRST_TICK_MS = 2 * 60_000;

let timer = null;
let ticking = false;

/** Which integrations exist at all. A task whose integration is missing is blocked, not failed. */
export const availableIntegrations = () => ({
  gsc: isGscConfigured(),
  pagespeed: isPageSpeedConfigured(),
  ai: isAiConfigured() && isEngineConfigured(),
});

/**
 * Global kill switches, kept from the environment variables this replaced.
 *
 * A deployment that set `GSC_SYNC=off` or left `VISIBILITY_SCHEDULE` unset did so for a reason, and
 * an upgrade that quietly started spending because the default is "weekly" would be a nasty surprise.
 * The per-site setting can only narrow these, never widen them.
 */
function allowedByEnv(taskId) {
  if (!config.gsc.schedulerEnabled) return false;
  if (taskId === 'visibility' && config.visibility.schedule !== 'weekly') return false;
  return true;
}

// ---------------------------------------------------------------------------------------------------
// The tasks

/**
 * A scheduled crawl of our own site.
 *
 * `crawlDefaults` is finally read here. It has been stored on every site since Phase 6 and never used,
 * which is why a site whose real content lives on `insurance.` subdomain kept being crawled at its
 * apex domain and coming back with one page.
 */
async function runCrawl(site, io) {
  const defaults = site.crawlDefaults ?? {};
  const startUrl = normalizeInputUrl(defaults.startUrl || `https://${site.domain}`);
  await startCrawlJob(
    {
      startUrl,
      mode: 'site',
      maxPages: Math.min(defaults.maxPages ?? 50, config.crawler.maxPagesLimit),
      maxDepth: defaults.maxDepth ?? 3,
      render: defaults.render ?? false,
      respectRobots: true,
      useSitemap: true,
      targetKeyword: defaults.targetKeyword ?? null,
      siteId: site.id,
    },
    io,
  );
  return `crawling ${startUrl}`;
}

/**
 * A task with nothing to do is not a task that failed.
 *
 * The difference matters because a failure is logged and retried, while a skip is silent and leaves
 * `lastRunAt` alone — so a site with no tracked questions does not warn every fifteen minutes, and
 * does not wait a week once someone adds one.
 */
const skip = (reason) => ({ skip: reason });

/**
 * How many competitors one scheduled run will crawl.
 *
 * The first live run queued 26 — discovery had found that many over several sweeps — which is 650
 * page fetches at one URL at a time against other people's servers, from a task nobody watched start.
 * Eight is a bounded, considerate batch, and stalest-first means a newly discovered competitor is
 * profiled on the next run rather than in three months.
 */
const COMPETITORS_PER_RUN = 8;

async function runCompetitors(site, io) {
  const tracked = (await competitorStore.list(site.id)).filter(
    (row) => row.status === 'tracked' && row.kind === 'competitor',
  );
  if (!tracked.length) return skip('no tracked competitors');

  const batch = [...tracked]
    .sort((a, b) => new Date(a.crawledAt ?? 0).getTime() - new Date(b.crawledAt ?? 0).getTime())
    .slice(0, COMPETITORS_PER_RUN);

  let queued = 0;
  for (const competitor of batch) {
    // One already running is not an error here: it will be picked up on the next pass
    await queueCompetitorCrawl(site, competitor, io).then(
      () => { queued += 1; },
      () => {},
    );
  }
  return `queued ${queued} of ${tracked.length} competitor crawls (stalest first)`;
}

const RUNNERS = {
  gsc: async (site) => {
    const state = await syncSite(site);
    return `synced to ${state?.lastSyncedTo ?? 'latest'}`;
  },
  crawl: runCrawl,
  pagespeed: async (site) => {
    await enqueuePageSpeed(site);
    return 'queued PageSpeed runs';
  },
  competitors: runCompetitors,
  visibility: async (site) => {
    // Checked here rather than letting `startSweep` throw: "add some questions first" is a state to
    // wait in, not an error to report every fifteen minutes
    if (!(await visibilityStore.listQueries(site.id)).length) return skip('no questions tracked yet');
    const sweep = await startSweep(site);
    return `sweep ${sweep?.id ?? ''} started`;
  },
  drafts: async (site) => {
    const draft = await generateDraft(site);
    return `drafted "${draft.title}" ($${(draft.costUsd ?? 0).toFixed(4)})`;
  },
};

// ---------------------------------------------------------------------------------------------------
// The plan

/**
 * What would run for one site right now, and why anything would not.
 *
 * Shared by the runner and by `GET /api/sites/:id/automation`, which is the point: a screen that
 * predicts the runner's behaviour by reimplementing it is a screen that will eventually lie.
 */
export async function buildPlan(site, { now = new Date() } = {}) {
  const automation = await automationStore.get(site.id);
  const spentUsd = await automationStore.spendSince(site.id, monthStart(now));
  const plan = planFor({
    automation,
    lastRunAt: automation.lastRunAt,
    spentUsd,
    available: availableIntegrations(),
    now,
  });

  const tasks = plan.tasks.map((task) => ({
    ...task,
    // The environment still has the final say, and the screen should say so rather than promising a
    // run that the deployment will refuse
    blocked: task.blocked ?? (allowedByEnv(task.id) ? null : 'disabled for this deployment'),
    due: task.due && allowedByEnv(task.id),
  }));

  return {
    ...plan,
    updatedAt: automation.updatedAt,
    tasks,
    // Recomputed once the deployment's own switches are known, or the figure beside the spend cap
    // would include a sweep this server will never run
    estimatedMonthlyUsd: estimateMonthly(tasks),
  };
}

// ---------------------------------------------------------------------------------------------------
// The runner

/** Runs whatever is due for one site. Returns what it did, for the log and for tests. */
export async function runDueTasks(site, io, { now = new Date() } = {}) {
  const plan = await buildPlan(site, { now });
  const ran = [];

  for (const task of plan.tasks.filter((entry) => entry.due)) {
    try {
      const result = await RUNNERS[task.id](site, io);
      if (result?.skip) {
        // Nothing to do, so nothing is recorded: the task stays due and runs the moment it can
        ran.push({ task: task.id, skipped: result.skip });
        continue;
      }
      // Marked only after a real run: a task that threw should be retried on the next tick
      await automationStore.markRun(site.id, task.id, new Date().toISOString());
      ran.push({ task: task.id, detail: result });
      logger.info(`Automation: ${site.domain} ${task.id} — ${result}`);
    } catch (err) {
      logger.warn(`Automation: ${site.domain} ${task.id} failed: ${err.message}`);
      ran.push({ task: task.id, error: err.message });
    }
  }
  return ran;
}

async function tick(io) {
  if (ticking) return;
  ticking = true;
  try {
    for (const site of await siteStore.list()) {
      await runDueTasks(site, io).catch((err) => logger.warn(`Automation: ${site.domain}: ${err.message}`));
    }
  } finally {
    ticking = false;
  }
}

export function startAutomation(io) {
  const run = () => tick(io).catch((err) => logger.error(`Automation: tick failed: ${err.message}`));
  timer = setInterval(run, TICK_MS);
  timer.unref();
  const first = setTimeout(run, FIRST_TICK_MS);
  first.unref();

  const names = Object.keys(RUNNERS).filter(allowedByEnv).join(', ');
  logger.info(`Automation: on, checking every ${TICK_MS / 60_000} minutes (${names || 'nothing enabled'})`);
}

export function stopAutomation() {
  clearInterval(timer);
  timer = null;
}

export { taskById };
