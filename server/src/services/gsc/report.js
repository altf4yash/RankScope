import { gscStore } from '../../store/gscStore.js';
import { serviceAccountEmail } from '../google/auth.js';
import {
  brandKeysFor,
  isBrandQuery,
  pageKey,
  periodFor,
  strikingDistance,
  sumTotals,
  summarizePages,
  summarizeQueries,
} from './metrics.js';
import { isGscConfigured, isSyncing } from './sync.js';

/**
 * Read models for the Search Console screens. Thin: fetch from the store, hand to `metrics.js`.
 */

const LIST_LIMIT = 200;

/** Totals from `gsc_daily`, which, unlike query rows, include anonymized queries. */
function dailyTotals(days) {
  return sumTotals(days.map((day) => ({ ...day, position: day.position ?? 0 })));
}

/** Header every GSC response carries, so the client can explain an empty screen. */
async function connection(site) {
  return {
    configured: isGscConfigured(),
    serviceAccount: serviceAccountEmail(),
    state: { ...(await gscStore.getState(site.id)), syncing: isSyncing(site.id) },
  };
}

/** The Search Console overview for one site over the last `days` days that have data. */
export async function buildOverview(site, { days = 28 } = {}) {
  const header = await connection(site);
  const coverage = await gscStore.coverage(site.id);
  if (!coverage.to) return { ...header, period: null };

  const period = periodFor(coverage.to, days);
  const [daily, previousDaily, queryRows, pairs] = await Promise.all([
    gscStore.daily(site.id, period.from, period.to),
    gscStore.daily(site.id, period.previous.from, period.previous.to),
    gscStore.queryTotals(site.id, period.from, period.to),
    gscStore.pairs(site.id, period.from, period.to),
  ]);

  const brandKeys = brandKeysFor(site);
  const queries = summarizeQueries(queryRows, { pairs, brandKeys });
  const brandRows = queryRows.filter((row) => isBrandQuery(row.query, brandKeys));
  const nonBrandRows = queryRows.filter((row) => !isBrandQuery(row.query, brandKeys));

  return {
    ...header,
    coverage,
    period,
    // The previous window only counts as a comparison when we actually hold data for it
    hasPrevious: Boolean(coverage.from && coverage.from <= period.previous.to),
    totals: dailyTotals(daily),
    previousTotals: dailyTotals(previousDaily),
    // Sums to less than `totals`: Google withholds rare (anonymized) queries from query-level data
    brandSplit: { brand: sumTotals(brandRows), nonBrand: sumTotals(nonBrandRows) },
    daily: daily.map((day) => ({
      ...day,
      ctr: day.impressions ? day.clicks / day.impressions : null,
    })),
    queries: queries.slice(0, LIST_LIMIT),
    queryCount: queries.length,
    pages: summarizePages(pairs).slice(0, LIST_LIMIT),
    strikingDistance: strikingDistance(queries).slice(0, 50),
  };
}

/** Day-by-day position and CTR for one query, plus the pages it lands on. */
export async function buildQueryTrend(site, query, { days = 90 } = {}) {
  const header = await connection(site);
  const coverage = await gscStore.coverage(site.id);
  if (!coverage.to) return { ...header, query, period: null, daily: [], pages: [] };

  const period = periodFor(coverage.to, days);
  const [daily, pairs] = await Promise.all([
    gscStore.queryDaily(site.id, query, period.from, period.to),
    gscStore.pairs(site.id, period.from, period.to),
  ]);

  return {
    ...header,
    query,
    brand: isBrandQuery(query, brandKeysFor(site)),
    coverage,
    period,
    totals: sumTotals(daily.map((day) => ({ ...day, position: day.position ?? 0 }))),
    daily: daily.map((day) => ({ ...day, ctr: day.impressions ? day.clicks / day.impressions : null })),
    pages: summarizePages(pairs.filter((row) => row.query === query)),
  };
}

/**
 * What one URL actually ranks for — the join from a crawled page to real queries. Matched on the
 * normalized URL, since the crawler and Google rarely agree on trailing slashes or `www.`.
 */
export async function buildPageQueries(site, url, { days = 90 } = {}) {
  const header = await connection(site);
  const coverage = await gscStore.coverage(site.id);
  if (!coverage.to) return { ...header, url, period: null, queries: [] };

  const period = periodFor(coverage.to, days);
  const pairs = await gscStore.pagePairs(site.id, pageKey(url), period.from, period.to);
  // Scoped to one page, each query appears once, so the page's own position is the right number
  const queries = summarizeQueries(pairs, { pairs, brandKeys: brandKeysFor(site) });

  return {
    ...header,
    url,
    coverage,
    period,
    totals: sumTotals(pairs),
    queries: queries.slice(0, LIST_LIMIT),
    strikingDistance: strikingDistance(queries),
  };
}
