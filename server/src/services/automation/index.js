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
import { generateDraft, nextUp } from '../pipeline/index.js';
import { checkAllPublications } from '../publish/liveCheck.js';
import { agentActor, recordEvent } from '../audit/index.js';
import { generatePlan, listPlans } from '../marketing/planning/index.js';
import { freshResearch, runLearning } from '../marketing/learning/index.js';
import { runPublishing } from '../marketing/publishing/index.js';
import { catchUpMedia } from '../marketing/media/auto.js';
import { runDesignLearning } from '../marketing/media/lessons.js';
import { runDesignTrends } from '../marketing/media/designTrends.js';
import { runLinkChecks } from '../marketing/links/index.js';
import { runRecommendedTools } from '../marketing/tools/index.js';
import { runInbox } from '../marketing/inbox/index.js';
import { runBacklinkTask, runMentionTask } from '../offpage/index.js';
import { marketingStore } from '../../store/marketingStore.js';
import { metricsStore } from '../../store/metricsStore.js';
import { isTrendResearchConfigured } from '../marketing/research/trends.js';
import { publicationStore } from '../../store/publicationStore.js';
import { isEngineConfigured } from '../visibility/engine.js';
import { startSweep } from '../visibility/index.js';
import { runAlerts } from '../alerts/index.js';
import { collectBlocker, collectResults } from '../marketing/dashboard/collect.js';
import { publishingStore } from '../../store/publishingStore.js';
import { canDial, runCalling } from '../calling/index.js';
import { runReview } from '../calling/review.js';
import { runCampaigns } from '../messaging/campaigns.js';
import { runJourneys } from '../messaging/journeys.js';
import { runMessagingLearning } from '../messaging/learning.js';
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
  // The current engine's dialler: Muktam's key and agent, or Smartflo's. Checking Smartflo alone blocked every
  // scheduled call and retry while Muktam was the engine (found on prod, 2026-10-19)
  calling: canDial(),
});

/**
 * Settings decides what runs; "Pause all" there is the emergency stop. The one environment switch
 * left is `GSC_SYNC=off`, a developer's way to keep a test machine from running the scheduler at all.
 * `VISIBILITY_SCHEDULE` is ignored on purpose: two controls for one decision left Settings saying
 * "Weekly" while a file nobody could see from the app said no.
 *
 * Returns why a task is blocked, naming the variable to change, or null when it is allowed.
 */
function blockedByEnv() {
  return config.gsc.schedulerEnabled ? null : 'stopped by GSC_SYNC=off in server/.env';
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
      // The whole site by default. This crawl becomes the latest audit and the gap baseline, so a
      // 50-page sample (the old default) quietly replaced a 177-page audit with a third of the site
      maxPages: Math.min(defaults.maxPages ?? config.crawler.maxPagesLimit, config.crawler.maxPagesLimit),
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

/** Next Monday in UTC. A day either side does not matter: the plan snaps to whole weeks. */
function nextMondayUtc(now = new Date()) {
  const day = now.getUTCDay();
  const next = new Date(now.getTime() + ((8 - day) % 7 || 7) * 86_400_000);
  return next.toISOString().slice(0, 10);
}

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
  livecheck: async (site) => {
    if (!(await publicationStore.list(site.id, { status: null })).length) return skip('nothing published yet');
    const checks = await checkAllPublications(site);
    const live = checks.filter((check) => check.status === 'live').length;
    const problems = checks.filter((check) => ['mismatch', 'missing', 'still_live', 'error'].includes(check.status)).length;
    return `${live} on the website${problems ? `, ${problems} need attention` : ''}`;
  },
  alerts: async (site) => {
    const { raised, checked } = await runAlerts(site);
    if (!checked.gsc && !checked.visibility) return skip('no Search Console week or second visibility sweep to compare yet');
    return raised.length ? `raised ${raised.length} alert(s)` : 'nothing new';
  },
  socialmetrics: async (site) => {
    const connection = (await publishingStore.connections.find({ siteId: site.id, connector: 'n8n' }))[0] ?? null;
    const blocker = collectBlocker(connection);
    if (blocker) return skip(blocker);
    const result = await collectResults(site, agentActor('scheduler'));
    return `${result.accounts} account figure(s), ${result.posts} post(s)${result.errors.length ? `, ${result.errors.length} could not be read` : ''}`;
  },
  marketingplan: async (site) => {
    // Next week only, and never over a plan that already exists: a person may be editing it
    const nextMonday = nextMondayUtc();
    const covered = (await listPlans(site)).some(
      (plan) => plan.status !== 'archived' && plan.periodStart <= nextMonday && plan.periodEnd >= nextMonday,
    );
    if (covered) return skip('next week already has a plan');
    const actor = agentActor('planning-agent');
    // The daily learning loop may already have bought today's research; it is not bought twice
    const { run } = await freshResearch(site, actor, { includeTrends: isTrendResearchConfigured() });
    const { plan, items } = await generatePlan(site, { weekStart: nextMonday, weeks: 1, researchRunId: run.id }, actor);
    return `planned ${items.length} posts for the week of ${plan.periodStart}, waiting for review`;
  },
  marketinglearn: async (site) => {
    // Always on, so it must not spend on a site that does no marketing (a parked site, one added for SEO only)
    const prefs = (await marketingStore.getProfile(site.id))?.contentPreferences ?? {};
    if (!prefs.platforms?.length && !Object.keys(prefs.postsPerPlatform ?? {}).length) return skip('no channels chosen on the Brand screen yet');
    const run = await runLearning(site, { actor: agentActor('learning-agent') });
    return run.summary;
  },
  // Nothing new is a finished run, not a skip (a skip is re-checked every 15 minutes)
  inbox: (site) => runInbox(site, agentActor('marketing-inbox')),
  toolkit: async (site) => {
    const result = await runRecommendedTools(site, agentActor('marketing-tools'));
    // Nothing new is a finished run, not a skip: a skip is re-checked every 15 minutes, and each check builds the brand context
    if (!result.recommended) return 'no tool had anything new to work on';
    return result.ran.length ? `ran ${result.ran.join(', ')}` : `${result.recommended} recommended tool(s) could not run`;
  },
  // Confirms scheduled posts went out, recovers interrupted ones, retries passing failures. Only ever
  // acts on pieces a person approved and scheduled
  publishing: (site) => runPublishing(site),
  // Pictures and videos the media agent never finished (a restart lost the job, a passing failure)
  media: async (site) => {
    const result = await catchUpMedia(site);
    return result.skip ? skip(result.skip) : result.text;
  },
  // What the brand's own designs teach the art director (free: no AI call)
  designlearn: async (site) => {
    const result = await runDesignLearning(site, { actor: agentActor('design-agent') });
    return result.skip ? skip(result.skip) : result.text;
  },
  // How posts in the market are designed now (about a cent: one grounded search)
  designtrends: async (site) => {
    const result = await runDesignTrends(site, { actor: agentActor('design-agent') });
    return result.skip ? skip(result.skip) : result.text;
  },
  // Retries that are due, and calls Smartflo never reported on. New enquiries are called as they arrive
  calling: (site) => runCalling(site),
  // Approved campaigns first, then journeys' due steps; both share the day's limit and the sending hours
  campaigns: async (site) => {
    const sent = [await runCampaigns(site), await runJourneys(site)].filter((result) => typeof result === 'string');
    return sent.length ? sent.join('; ') : skip('no approved campaign or journey has anything due');
  },
  messaginglearn: async (site) => {
    const result = await runMessagingLearning(site);
    return result.skip ? skip(result.skip) : result.text;
  },
  callingreview: async (site) => {
    if (!isAiConfigured()) return skip('no AI provider is set up (Settings → AI)');
    const result = await runReview(site, { actor: agentActor('call-review-agent') });
    if (!result.reviewed) return skip('no new answered calls to review');
    return `read ${result.reviewed} call(s): ${result.created} new suggestion(s), ${result.updated} updated`;
  },
  linkcheck: async (site) => {
    const tracked = (await metricsStore.links.find({ siteId: site.id })).filter((link) => link.url && ['live', 'submitted'].includes(link.status));
    if (!tracked.length) return skip('no live or submitted links with a URL yet');
    const result = await runLinkChecks(site);
    return `checked ${result.checked} link(s): ${result.found} linking${result.lost ? `, ${result.lost} lost their link` : ''}`;
  },
  backlinks: async (site) => {
    const result = await runBacklinkTask(site);
    return result?.skip ? skip(result.skip) : result;
  },
  mentions: async (site) => {
    const result = await runMentionTask(site);
    return result?.skip ? skip(result.skip) : result;
  },
  drafts: async (site) => {
    // Nothing to write is a skip, not a failure: generateDraft throws for it, which is right for a person
    const up = await nextUp(site);
    if (!up.queueSize) return skip('no gaps to write for yet: discover competitors and crawl at least two of them');
    if (!up.next) return skip('every gap in the queue already has a draft: review those first');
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
    blocked: task.blocked ?? blockedByEnv(task.id),
    due: task.due && !blockedByEnv(task.id),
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

/**
 * Every run the scheduler makes goes in the audit trail as the "scheduler" agent, with the task's own
 * reason for running at that frequency, so "what did it do on its own, and why" has an answer (the
 * agent report reads it). The every-15-minutes publishing check is left out: each post it sends is
 * already audited on its own, and a row per tick would bury everything else.
 */
function logRun(site, task, { result = null, error = null }) {
  if (task.frequency === 'continuous') return;
  recordEvent({
    actor: agentActor('scheduler'),
    siteId: site.id,
    action: 'automation.run',
    entityType: 'automation_task',
    entityId: task.id,
    summary: `${task.label}: ${error ? 'failed' : typeof result === 'string' ? result : 'done'}`,
    details: { task: task.id, frequency: task.frequency, why: task.why },
    ...(error ? { error } : {}),
  });
}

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
      logRun(site, task, { result });
    } catch (err) {
      logger.warn(`Automation: ${site.domain} ${task.id} failed: ${err.message}`);
      ran.push({ task: task.id, error: err.message });
      logRun(site, task, { error: err });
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

  const names = Object.keys(RUNNERS).filter((id) => !blockedByEnv(id)).join(', ');
  logger.info(`Automation: on, checking every ${TICK_MS / 60_000} minutes (${names || 'nothing enabled'})`);
}

export function stopAutomation() {
  clearInterval(timer);
  timer = null;
}

export { taskById };
