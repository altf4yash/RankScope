import { rankCompetitors } from '../competitors/discovery.js';
import { lostQueries } from '../visibility/citations.js';
import { isBrandQuery } from '../gsc/metrics.js';

/**
 * Phase 11b alerts: what changed for the worse since last week, from data already collected. Pure.
 *
 *   rank_drop       a query that brought real impressions fell 3+ places, or stopped showing
 *   traffic_drop    the site's clicks fell 30%+ week on week
 *   lost_citation   the answer engine cited us for a question last sweep, and not this sweep
 *   new_competitor  a business domain now cited in 2+ answers that we were not tracking
 *
 * Each finding carries a `fingerprint`, so the daily run raises it once: a drop is keyed by the week
 * it happened in, a lost citation by the sweep that lost it, a competitor by its domain. The numbers
 * behind each one travel in `detail`, so an alert is evidence rather than an opinion.
 */

export const THRESHOLDS = {
  // Below this a query's position is noise: a handful of impressions can average anywhere
  minImpressions: 30,
  positionDrop: 3,
  // Beyond page two a drop is not worth a person's attention
  maxPreviousPosition: 20,
  trafficDropShare: 0.3,
  minClicks: 20,
  minCitedForNewCompetitor: 2,
  maxRankDrops: 10,
};

/** The Monday (UTC) of the week a day falls in, as the bucket a weekly finding is keyed by. Pure. */
export function weekOf(day) {
  const date = new Date(`${String(day).slice(0, 10)}T00:00:00Z`);
  const offset = (date.getUTCDay() + 6) % 7;
  return new Date(date.getTime() - offset * 86_400_000).toISOString().slice(0, 10);
}

const fmt = (position) => (position == null ? '?' : Number(position).toFixed(1));

/**
 * Queries that lost ground. `current` / `previous`: per-query totals for this week and last
 * (`{ query, clicks, impressions, position }`). Brand queries are left out: a drop on our own name
 * is real but is never fixed by content, and it would crowd out the ones that are.
 */
export function rankDrops(current, previous, { brandKeys = [], week, limits = THRESHOLDS } = {}) {
  const now = new Map(current.map((row) => [row.query, row]));
  const found = [];
  for (const before of previous) {
    if (before.impressions < limits.minImpressions || before.position == null || before.position > limits.maxPreviousPosition) continue;
    if (isBrandQuery(before.query, brandKeys)) continue;
    const after = now.get(before.query);
    // Gone, or nearly: Google still shows it a little but no longer for us in any real way
    if (!after || after.impressions < before.impressions * 0.2) {
      found.push({
        kind: 'rank_drop',
        severity: before.position <= 10 ? 'high' : 'medium',
        fingerprint: `rank_drop:${before.query}:${week}`,
        title: `"${before.query}" has almost stopped showing in Google`,
        detail: { query: before.query, before: pick(before), after: after ? pick(after) : null, week },
        weight: before.impressions,
      });
      continue;
    }
    const fell = after.position - before.position;
    if (fell < limits.positionDrop) continue;
    const leftTop3 = before.position <= 3 && after.position > 3;
    const leftPageOne = before.position <= 10 && after.position > 10;
    found.push({
      kind: 'rank_drop',
      severity: leftTop3 || leftPageOne ? 'high' : 'medium',
      fingerprint: `rank_drop:${before.query}:${week}`,
      title: `"${before.query}" fell from position ${fmt(before.position)} to ${fmt(after.position)}${leftPageOne ? ' (off page one)' : ''}`,
      detail: { query: before.query, before: pick(before), after: pick(after), week },
      weight: before.impressions,
    });
  }
  // The ones that cost the most impressions first, and only a page of them: ten is a to-do list
  return found
    .sort((a, b) => b.weight - a.weight)
    .slice(0, limits.maxRankDrops)
    .map(({ weight, ...alert }) => alert);
}

const pick = (row) => ({ clicks: row.clicks, impressions: row.impressions, position: row.position == null ? null : Number(Number(row.position).toFixed(1)) });

/** The whole site's clicks, week on week. */
export function trafficDrop(current, previous, { week, limits = THRESHOLDS } = {}) {
  if (!previous || previous.clicks < limits.minClicks) return [];
  const change = (current.clicks - previous.clicks) / previous.clicks;
  if (change > -limits.trafficDropShare) return [];
  return [
    {
      kind: 'traffic_drop',
      severity: change <= -0.5 ? 'high' : 'medium',
      fingerprint: `traffic_drop:${week}`,
      title: `Clicks from Google down ${Math.round(-change * 100)}% this week (${previous.clicks} → ${current.clicks})`,
      detail: { before: previous, after: current, change: Number(change.toFixed(3)), week },
    },
  ];
}

/** Questions the answer engine cited us for in the previous sweep and not in the latest. */
export function lostCitations(latest, previous, { sweepId }) {
  return lostQueries(latest, previous).map((check) => ({
    kind: 'lost_citation',
    severity: 'medium',
    fingerprint: `lost_citation:${check.queryId}:${sweepId}`,
    title: `No longer cited for "${check.query}"`,
    detail: { queryId: check.queryId, query: check.query, category: check.category ?? null, sweepId },
  }));
}

/**
 * Business domains the latest sweep cited in several answers, that we are not tracking (or ignoring)
 * and that the sweep before did not cite. Reference sites (government, news) are not competitors.
 */
export function newCompetitors(latest, previous, { ourDomain, known = [], limits = THRESHOLDS }) {
  const knownSet = new Set(known);
  const before = new Map(rankCompetitors(previous, { ourDomain, limit: 200 }).rows.map((row) => [row.domain, row.cited]));
  return rankCompetitors(latest, { ourDomain, limit: 50 })
    .rows.filter((row) => row.kind === 'competitor' && row.cited >= limits.minCitedForNewCompetitor && !knownSet.has(row.domain) && !before.get(row.domain))
    .map((row) => ({
      kind: 'new_competitor',
      severity: 'low',
      fingerprint: `new_competitor:${row.domain}`,
      title: `New competitor in AI answers: ${row.domain} (cited in ${row.cited} answer${row.cited === 1 ? '' : 's'})`,
      detail: { domain: row.domain, cited: row.cited, queries: row.queries.slice(0, 5) },
    }));
}

/**
 * Everything worth raising, from one site's data. Each input is optional: a site without Search
 * Console still gets its citation alerts.
 *
 * @param {object} input `{ gsc: { week, current, previous, totals, previousTotals }, visibility: { sweepId,
 *   latest, previous }, ourDomain, knownCompetitors, brandKeys }`
 */
export function buildAlerts({ gsc = null, visibility = null, ourDomain, knownCompetitors = [], brandKeys = [] } = {}) {
  const alerts = [];
  if (gsc) {
    alerts.push(...trafficDrop(gsc.totals, gsc.previousTotals, { week: gsc.week }));
    alerts.push(...rankDrops(gsc.current, gsc.previous, { brandKeys, week: gsc.week }));
  }
  if (visibility?.previous?.length) {
    alerts.push(...lostCitations(visibility.latest, visibility.previous, { sweepId: visibility.sweepId }));
    alerts.push(...newCompetitors(visibility.latest, visibility.previous, { ourDomain, known: knownCompetitors }));
  }
  return alerts;
}
