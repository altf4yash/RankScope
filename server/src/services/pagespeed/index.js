import { randomUUID } from 'node:crypto';
import { config } from '../../config/index.js';
import { gscStore } from '../../store/gscStore.js';
import { pagespeedStore } from '../../store/pagespeedStore.js';
import { siteStore } from '../../store/siteStore.js';
import { HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { pageKey, periodFor, summarizePages } from '../gsc/metrics.js';
import { parsePageSpeed } from './parse.js';

/**
 * PageSpeed Insights: Google's own Lighthouse run against our pages, plus real-user Core Web Vitals
 * when Chrome has enough traffic to report them.
 *
 * A run takes ~15s on Google's side, so runs go through an in-process queue and the API returns at once.
 * Which pages to test defaults to the ones Search Console says people actually see: a slow page nobody
 * lands on matters less than a slightly slow one that gets every impression.
 */

const API = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';
const CATEGORIES = ['performance', 'seo', 'accessibility', 'best-practices'];
const CONCURRENCY = 2;
const DEFAULT_PAGES = 5;
const REFRESH_DAYS = 7;

export const isPageSpeedConfigured = () => Boolean(config.google.pagespeedApiKey);

/** One Lighthouse run. Retries once on Google-side failures, which happen on a few percent of runs. */
export async function runPageSpeed(url, strategy) {
  const request = new URL(API);
  request.searchParams.set('url', url);
  request.searchParams.set('strategy', strategy);
  for (const category of CATEGORIES) request.searchParams.append('category', category);
  request.searchParams.set('key', config.google.pagespeedApiKey);

  for (let attempt = 1; ; attempt += 1) {
    let res;
    try {
      res = await fetch(request, { signal: AbortSignal.timeout(120_000) });
    } catch (err) {
      if (attempt < 2) continue;
      throw new Error(err.name === 'TimeoutError' ? 'PageSpeed did not answer within 2 minutes' : err.message);
    }
    const body = await res.json().catch(() => ({}));
    if (res.ok) return parsePageSpeed(body, { strategy });
    // 5xx and 429 are Google's problem and worth one retry; a 400 means the page itself failed to load
    if ((res.status >= 500 || res.status === 429) && attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      continue;
    }
    // Never echo the request URL: it carries the API key
    throw new Error(`PageSpeed ${res.status}: ${body.error?.message ?? 'no detail'}`);
  }
}

// ---------------------------------------------------------------------------------------------------
// Queue

const queue = []; // { id, siteId, url, strategy, status: 'queued' | 'running', queuedAt, startedAt }
let active = 0;

const sameTarget = (a, b) => a.siteId === b.siteId && a.strategy === b.strategy && pageKey(a.url) === pageKey(b.url);

function pump() {
  while (active < CONCURRENCY) {
    const item = queue.find((entry) => entry.status === 'queued');
    if (!item) return;
    item.status = 'running';
    item.startedAt = new Date().toISOString();
    active += 1;
    execute(item).finally(() => {
      active -= 1;
      queue.splice(queue.indexOf(item), 1);
      pump();
    });
  }
}

async function execute(item) {
  const started = Date.now();
  const base = { id: item.id, siteId: item.siteId, url: item.url, strategy: item.strategy, createdAt: new Date().toISOString() };
  try {
    const result = await runPageSpeed(item.url, item.strategy);
    await pagespeedStore.save({ ...base, ...result, status: 'done', durationMs: Date.now() - started });
    logger.info(`PageSpeed: ${item.url} (${item.strategy}) performance ${result.scores.performance} in ${Date.now() - started}ms`);
  } catch (err) {
    logger.warn(`PageSpeed: ${item.url} (${item.strategy}) failed: ${err.message}`);
    await pagespeedStore
      .save({ ...base, status: 'error', error: err.message, durationMs: Date.now() - started })
      .catch((saveErr) => logger.error(`PageSpeed: could not record failure: ${saveErr.message}`));
  }
}

export const pendingFor = (siteId) => queue.filter((item) => item.siteId === siteId).map((item) => ({ ...item }));

// ---------------------------------------------------------------------------------------------------
// Targets

/** A URL is testable for a site only on its own domain or a subdomain, so the API cannot be pointed elsewhere. */
export function belongsToSite(url, domain) {
  try {
    const { protocol, hostname } = new URL(url);
    const host = hostname.toLowerCase().replace(/^www\./, '');
    return /^https?:$/.test(protocol) && (host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

/** The pages Search Console shows most, else the home page. */
export async function defaultTargets(site, limit = DEFAULT_PAGES) {
  const coverage = await gscStore.coverage(site.id);
  if (coverage.to) {
    const period = periodFor(coverage.to, 28);
    const pages = summarizePages(await gscStore.pairs(site.id, period.from, period.to))
      .filter((page) => belongsToSite(page.page, site.domain))
      .slice(0, limit)
      .map((page) => page.page);
    if (pages.length) return pages;
  }
  return [`https://${site.domain}/`];
}

/** Queues runs, skipping any page + strategy already waiting. Returns what was actually queued. */
export async function enqueue(site, { urls, strategies = ['mobile'] } = {}) {
  if (!isPageSpeedConfigured()) throw new HttpError(503, 'PageSpeed is not configured: set PAGESPEED_API_KEY in server/.env');

  const targets = urls?.length ? urls : await defaultTargets(site);
  const invalid = targets.filter((url) => !belongsToSite(url, site.domain));
  if (invalid.length) throw new HttpError(400, `Not on ${site.domain}: ${invalid.join(', ')}`);

  const added = [];
  for (const url of targets) {
    for (const strategy of strategies) {
      const item = { id: randomUUID(), siteId: site.id, url, strategy, status: 'queued', queuedAt: new Date().toISOString(), startedAt: null };
      if (queue.some((entry) => sameTarget(entry, item))) continue;
      queue.push(item);
      added.push({ ...item });
    }
  }
  pump();
  return added;
}

// ---------------------------------------------------------------------------------------------------
// Report

/**
 * Latest run per page and strategy, with the previous score and a short trend, joined to how many
 * Search Console impressions the page earned — the number that says which slow page to fix first.
 */
export async function buildPageSpeedReport(site) {
  const runs = await pagespeedStore.list(site.id);

  const impressions = new Map();
  const coverage = await gscStore.coverage(site.id);
  if (coverage.to) {
    const period = periodFor(coverage.to, 28);
    for (const page of summarizePages(await gscStore.pairs(site.id, period.from, period.to))) {
      const key = pageKey(page.page);
      impressions.set(key, (impressions.get(key) ?? 0) + page.impressions);
    }
  }

  const groups = new Map();
  for (const run of runs) {
    const key = `${run.pageKey ?? pageKey(run.url)}|${run.strategy}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(run);
  }

  const pages = [...groups.values()].map((group) => {
    const done = group.filter((run) => run.status === 'done');
    const latest = group[0];
    return {
      url: latest.url,
      strategy: latest.strategy,
      impressions: impressions.get(pageKey(latest.url)) ?? 0,
      latest,
      // The last successful run, when the newest one errored: a failed retest should not hide known numbers
      lastGood: latest.status === 'done' ? latest : done[0] ?? null,
      previousPerformance: done[1]?.scores.performance ?? null,
      trend: done.slice(0, 10).map((run) => run.scores.performance).reverse(),
      runs: group.length,
    };
  });

  pages.sort((a, b) => b.impressions - a.impressions || a.url.localeCompare(b.url));
  return { configured: isPageSpeedConfigured(), pages, pending: pendingFor(site.id) };
}

// ---------------------------------------------------------------------------------------------------
// Weekly refresh

let timers = [];

async function refreshStaleSites() {
  const staleBefore = Date.now() - REFRESH_DAYS * 86400_000;
  for (const site of await siteStore.list()) {
    const last = await pagespeedStore.latestAt(site.id);
    if (!last || new Date(last).getTime() < staleBefore) await enqueue(site);
  }
}

/** Checks every six hours; each site is retested weekly on its top pages. */
export function startPageSpeedScheduler() {
  if (!config.gsc.schedulerEnabled) return;
  if (!isPageSpeedConfigured()) return logger.info('PageSpeed: not configured (no PAGESPEED_API_KEY); scheduler not started');
  const tick = () => refreshStaleSites().catch((err) => logger.warn(`PageSpeed: scheduled run failed: ${err.message}`));
  // After the GSC sync's first tick, so default targets can come from fresh Search Console data
  timers = [setTimeout(tick, 60_000), setInterval(tick, 6 * 3600_000)];
  for (const timer of timers) timer.unref();
  logger.info(`PageSpeed: scheduler on, retesting top pages every ${REFRESH_DAYS} days`);
}

export function stopPageSpeedScheduler() {
  for (const timer of timers) clearTimeout(timer);
  timers = [];
}
