import { config } from '../../config/index.js';
import { competitorStore } from '../../store/competitorStore.js';
import { focusStore } from '../../store/focusStore.js';
import { gscStore } from '../../store/gscStore.js';
import { jobStore } from '../../store/index.js';
import { visibilityStore } from '../../store/visibilityStore.js';
import { HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { normalizeInputUrl } from '../../utils/url.js';
import { assertPublicUrl } from '../../utils/ssrf.js';
import { startCrawlJob } from '../crawlJobService.js';
import { brandKeysFor, periodFor, summarizeQueries } from '../gsc/metrics.js';
import { normalizeDomain } from '../../store/siteStore.js';
import { mergeDiscovered, rankCompetitors } from './discovery.js';
import { applyFocus, focusContext, focusTerms } from './focus.js';
import { buildQueue, contentGap, hasUsableProfile, keywordGap, pageGap } from './gaps.js';
import { PAGE_TYPES, buildProfile, classifyPage } from './profile.js';

/**
 * Phase 9: competitor and gap intelligence.
 *
 * Nothing here is bought. Competitors come from the Phase 8 sweeps, their content comes from the
 * Phase 1 crawler, and demand comes from Search Console — the whole phase is a join over data we
 * already pay for, which is the reason it was scheduled after 7 and 8 rather than before them.
 */

// How many recent sweeps discovery reads. One sweep is noisy; too many and a competitor who stopped
// being cited months ago still ranks.
const DISCOVERY_SWEEPS = 4;
const CRAWL_MAX_PAGES = 25;
const CRAWL_CONCURRENCY = 1; // competitor crawls are background work; never compete with a user's crawl

/** competitorId -> { jobId, startedAt } for crawls in flight; in memory, like every other run state. */
const running = new Map();
const queue = [];
let active = 0;

export const runningCrawls = () => [...running.entries()].map(([competitorId, state]) => ({ competitorId, ...state }));

// ---------------------------------------------------------------------------------------------------
// Discovery

/**
 * Refreshes the competitor list from the most recent sweeps. Free and idempotent: safe to call after
 * every sweep, and it never overrides a `kind` or `status` someone set by hand.
 */
export async function discoverCompetitors(site, { limit = 30 } = {}) {
  const sweeps = (await visibilityStore.listSweeps(site.id, DISCOVERY_SWEEPS * 2))
    .filter((sweep) => sweep.finishedAt)
    .slice(0, DISCOVERY_SWEEPS);
  if (!sweeps.length) {
    throw new HttpError(400, 'Run an AI visibility sweep first — competitors are discovered from who gets cited instead of us');
  }

  const checks = await visibilityStore.checksForSweeps(sweeps.map((sweep) => sweep.id));
  const ranked = rankCompetitors(checks, { ourDomain: site.domain, limit });
  const existing = await competitorStore.list(site.id);

  const merged = mergeDiscovered(ranked.rows, existing);
  for (const row of merged) await competitorStore.upsert(site.id, row);

  const added = merged.filter((row) => row.isNew).length;
  logger.info(`Competitors: ${site.domain} discovery over ${sweeps.length} sweep(s): ${merged.length} domains, ${added} new`);
  return { sweeps: sweeps.length, questions: ranked.queries, found: merged.length, added };
}

/** Adds a competitor by hand, for one the sweeps have not cited yet. */
export async function addCompetitor(site, domainInput) {
  const domain = normalizeDomain(domainInput);
  if (domain === site.domain) throw new HttpError(400, 'That is this site, not a competitor');
  if (await competitorStore.findByDomain(site.id, domain)) throw new HttpError(409, `${domain} is already tracked`);
  return competitorStore.upsert(site.id, { domain, source: 'manual', kind: 'competitor' });
}

// ---------------------------------------------------------------------------------------------------
// Crawling

/**
 * Queues a competitor crawl. The crawl itself is an ordinary job (`site_id` stays null — a competitor
 * is not one of our sites), so it streams progress, is analyzed and is browsable like any other; the
 * competitor row just remembers which job was the latest and caches the profile built from it.
 */
export async function queueCompetitorCrawl(site, competitor, io, { maxPages = CRAWL_MAX_PAGES, render = false } = {}) {
  if (running.has(competitor.id) || queue.some((item) => item.competitor.id === competitor.id)) {
    throw new HttpError(409, `A crawl of ${competitor.domain} is already running`);
  }
  const startUrl = normalizeInputUrl(`https://${competitor.domain}`);
  await assertPublicUrl(startUrl);

  // 25 pages of a competitor is a sample, not a crawl. When the site has a focus category, the
  // sample should be of that category rather than of whatever their navigation links first.
  const focus = focusContext(await focusStore.get(site.id), site);

  queue.push({
    site,
    competitor,
    io,
    options: {
      startUrl,
      mode: 'site',
      maxPages: Math.min(maxPages, config.crawler.maxPagesLimit),
      maxDepth: 3,
      render,
      respectRobots: true,
      useSitemap: true,
      targetKeyword: null,
      siteId: null,
      // Steers which pages the budget is spent on; empty means the old behaviour exactly
      focusTerms: focusTerms(focus),
    },
  });
  pump();
  return { queued: true, domain: competitor.domain };
}

function pump() {
  while (active < CRAWL_CONCURRENCY && queue.length) {
    const item = queue.shift();
    active += 1;
    execute(item).finally(() => {
      active -= 1;
      pump();
    });
  }
}

async function execute({ site, competitor, io, options }) {
  // Marked running *before* the job starts, and awaited through a promise rather than by polling the
  // map: `onFinish` can fire before `startCrawlJob` even returns for a one-page site, and a poll loop
  // on a key that was deleted before it was set holds the concurrency slot forever.
  let settle;
  const done = new Promise((resolve) => {
    settle = resolve;
  });
  running.set(competitor.id, { jobId: null, startedAt: new Date().toISOString() });

  try {
    const job = await startCrawlJob(options, io, {
      onFinish: async (finished) => {
        const profile = finished.status === 'failed' ? null : buildProfile(finished);
        await competitorStore.update(site.id, competitor.id, {
          lastJobId: finished.id,
          crawledAt: new Date().toISOString(),
          profile,
        });
        logger.info(
          `Competitors: ${competitor.domain} crawled (${finished.pages?.length ?? 0} pages)` +
            (profile ? `, ${profile.pageTypes.length} page types, ${profile.topics.length} topics` : ', no profile'),
        );
        settle();
      },
    });
    const state = running.get(competitor.id);
    if (state) state.jobId = job.id;
  } catch (err) {
    // The job was never created (a bad URL, or the store rejected it): nothing will ever settle it
    logger.warn(`Competitors: could not start a crawl of ${competitor.domain}: ${err.message}`);
    settle();
  }

  await done;
  running.delete(competitor.id);
}

// ---------------------------------------------------------------------------------------------------
// The gap report

/**
 * Our own baseline: the newest finished crawl of this site. Gaps mean nothing without it — "they have
 * an FAQ page" is only a finding once we know we do not.
 */
async function ourProfile(site) {
  // `history` is oldest → newest and already excludes failed and running crawls
  const history = await jobStore.history(site.id, 20);
  let jobId = history.at(-1)?.jobId ?? null;

  // The in-memory store has no history query; fall back to scanning, so gaps still work without MySQL
  if (!jobId) {
    const jobs = await jobStore.list();
    jobId = jobs
      .filter((entry) => entry.siteId === site.id && entry.status === 'completed')
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
      .at(-1)?.id ?? null;
  }
  if (!jobId) return { profile: null, job: null };

  const job = await jobStore.get(jobId);
  if (!job) return { profile: null, job: null };

  const profile = buildProfile(job);
  const known = await pageTypesKnownToGoogle(site);
  return {
    profile: mergeKnownPageTypes(profile, known),
    job: { id: job.id, url: job.url, finishedAt: job.finishedAt ?? job.createdAt },
    // Named so the screen can explain why a page type counts as covered without appearing in the crawl
    knownToGoogle: known,
  };
}

/**
 * Page types Search Console proves we have, even though the crawler never reached them.
 *
 * tommyandfurry.com's links only exist after JavaScript runs, so a 30-page crawl finds 5 pages — but
 * Google has `/comparison/` indexed with real impressions. Measuring the gap against the crawl alone
 * reported "you have no comparison page" about a page that exists, which is the worst kind of wrong:
 * it reads as a finding and it would have sent someone off to write a duplicate.
 *
 * Only the URL is available here, so classification is path-based; that is exactly what `classifyPage`
 * checks first anyway. It can only ever *add* coverage, never remove it.
 */
async function pageTypesKnownToGoogle(site) {
  const coverage = await gscStore.coverage(site.id).catch(() => ({ to: null }));
  if (!coverage.to) return [];

  const period = periodFor(coverage.to, 90);
  const pairs = await gscStore.pairs(site.id, period.from, period.to).catch(() => []);
  const urls = [...new Set(pairs.map((row) => row.page).filter(Boolean))];

  const found = new Map();
  for (const url of urls) {
    // A URL alone: no title, no headings. `classifyPage` matches the path first, which is enough.
    for (const type of classifyPage({ url, finalUrl: url, meta: {}, headings: { items: [] } })) {
      if (!found.has(type)) found.set(type, { type, pages: [] });
      found.get(type).pages.push({ url, title: null });
    }
  }
  return [...found.values()].map((entry) => ({ ...entry, count: entry.pages.length, source: 'search-console' }));
}

/** Adds Google-known page types to our crawled profile without overwriting what the crawl found. */
function mergeKnownPageTypes(profile, known) {
  if (!profile || !known.length) return profile;
  const byType = new Map(profile.pageTypes.map((entry) => [entry.type, entry]));

  for (const entry of known) {
    if (byType.has(entry.type)) continue;
    byType.set(entry.type, {
      type: entry.type,
      label: PAGE_TYPES.find((page) => page.id === entry.type)?.label ?? entry.type,
      count: entry.count,
      pages: entry.pages.slice(0, 5),
      source: 'search-console',
    });
  }
  return { ...profile, pageTypes: [...byType.values()] };
}

/**
 * Everything the Competitors screen shows. Read-only and cheap: profiles are cached on their rows, so
 * this never crawls and never calls a model.
 */
export async function buildGapReport(site) {
  const [competitors, sweeps, baseline] = await Promise.all([
    competitorStore.list(site.id),
    visibilityStore.listSweeps(site.id, 1),
    ourProfile(site),
  ]);

  const tracked = competitors.filter((row) => row.status === 'tracked' && row.kind === 'competitor');
  // A one-page crawl of a JavaScript shell is not a profile; it would drag every coverage figure down
  // by counting as a competitor that "does not have" whatever we are measuring. See MIN_PROFILE_PAGES.
  const crawled = tracked.filter(hasUsableProfile);
  const thin = tracked.filter((row) => row.profile && !hasUsableProfile(row));

  // GSC is optional: a site without it still gets citation-ranked gaps, just without demand numbers
  let gscQueries = [];
  const coverage = await gscStore.coverage(site.id).catch(() => ({ to: null }));
  if (coverage.to) {
    const period = periodFor(coverage.to, 90);
    gscQueries = summarizeQueries(await gscStore.queryTotals(site.id, period.from, period.to), {
      brandKeys: brandKeysFor(site),
    });
  }

  const latestSweep = sweeps.find((sweep) => sweep.finishedAt) ?? null;
  const checks = latestSweep ? await visibilityStore.checksForSweep(latestSweep.id) : [];
  const trackedDomains = new Set(tracked.map((row) => row.domain));

  const pages = pageGap(baseline.profile, crawled);
  const content = contentGap(baseline.profile, crawled);
  const keywords = keywordGap(checks, gscQueries, trackedDomains);

  // The focus tilts the queue rather than filtering it: a gap outside the focus category keeps half
  // its priority and stays visible, so widening the focus later needs a setting change, not a re-crawl.
  // Resolved against this site's own categories, so the tilt means the same thing on a site that
  // sells compliance APIs as on one that sells pet cover
  const focus = focusContext(await focusStore.get(site.id), site);
  const queue = applyFocus(
    buildQueue({ pages, content, keywords }, { totalCompetitors: crawled.length || 1 }),
    focus,
  ).slice(0, 50);
  const focusCounts = queue.reduce(
    (counts, item) => ({ ...counts, [item.focus]: (counts[item.focus] ?? 0) + 1 }),
    { on: 0, off: 0, neutral: 0 },
  );

  return {
    // Named on purpose: gaps are measured against this crawl, so after a site change it is stale
    // until the site is re-crawled, and the screen must be able to say so.
    baseline: baseline.job && {
      jobId: baseline.job.id,
      url: baseline.job.url,
      finishedAt: baseline.job.finishedAt,
      pagesCrawled: baseline.profile?.pagesSucceeded ?? 0,
      // Page types Search Console proves we have but the crawl never reached. Surfaced rather than
      // silently merged: "we counted this because Google indexes it" is a thing a reviewer must see.
      knownToGoogle: (baseline.knownToGoogle ?? []).map(({ type, count, pages }) => ({
        type,
        count,
        example: pages[0]?.url ?? null,
      })),
    },
    ourProfile: baseline.profile,
    sources: {
      citations: latestSweep && { sweepId: latestSweep.id, startedAt: latestSweep.startedAt, questions: latestSweep.succeeded },
      searchConsole: coverage.to ? { from: coverage.from, to: coverage.to, queries: gscQueries.length } : null,
    },
    competitors: competitors.map((row) => ({
      ...row,
      // The table renders counts; the pages and topics behind them are fetched per competitor
      profile: row.profile && {
        pagesSucceeded: row.profile.pagesSucceeded,
        avgWordCount: row.profile.avgWordCount,
        pageTypes: row.profile.pageTypes.map((entry) => entry.type),
        schemaTypes: Object.keys(row.profile.schemaTypes ?? {}),
        topicCount: row.profile.topics?.length ?? 0,
        scores: row.profile.scores,
      },
      running: running.get(row.id) ?? null,
    })),
    counts: {
      tracked: tracked.length,
      crawled: crawled.length,
      total: competitors.length,
      // Crawled but too thin to use: the screen says so rather than silently dropping them
      thin: thin.map((row) => ({ domain: row.domain, pages: row.profile.pagesSucceeded })),
    },
    // What the site is competing in first, and what that did to the order below
    focus: focus && { category: focus.category, startedAt: focus.startedAt, counts: focusCounts },
    gaps: { pages, content, keywords },
    queue,
  };
}
