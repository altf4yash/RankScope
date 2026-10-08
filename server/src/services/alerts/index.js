import { alertStore } from '../../store/alertStore.js';
import { competitorStore } from '../../store/competitorStore.js';
import { gscStore } from '../../store/gscStore.js';
import { visibilityStore } from '../../store/visibilityStore.js';
import { HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { recordEvent } from '../audit/index.js';
import { brandKeysFor, periodFor, sumTotals } from '../gsc/metrics.js';
import { withBrandTerms } from '../marketing/brand/index.js';
import { buildAlerts, weekOf } from './detect.js';

/**
 * Phase 11b: raising alerts from the data the other tasks collect (the `alerts` automation task,
 * daily, free) and the list a person works through. Nothing here calls Google or an AI: it compares
 * what Search Console and the last two AI visibility sweeps already brought in.
 */

const SEVERITY_ORDER = { high: 0, medium: 1, low: 2 };

/** The inputs for `buildAlerts`, from the stores. Exported for the agent report. */
export async function alertInputs(site) {
  const input = { ourDomain: site.domain, brandKeys: brandKeysFor(await withBrandTerms(site)) };

  // Search Console: the latest full week against the one before, anchored on the latest day with data
  const coverage = await gscStore.coverage(site.id);
  if (coverage.to && coverage.from && coverage.from <= periodFor(coverage.to, 7).previous.from) {
    const period = periodFor(coverage.to, 7);
    const [current, previous, days, previousDays] = await Promise.all([
      gscStore.queryTotals(site.id, period.from, period.to),
      gscStore.queryTotals(site.id, period.previous.from, period.previous.to),
      gscStore.daily(site.id, period.from, period.to),
      gscStore.daily(site.id, period.previous.from, period.previous.to),
    ]);
    const totals = (rows) => sumTotals(rows.map((row) => ({ ...row, position: row.position ?? 0 })));
    input.gsc = { week: weekOf(period.to), current, previous, totals: totals(days), previousTotals: totals(previousDays) };
  }

  // AI visibility: the two latest finished sweeps
  const finished = (await visibilityStore.listSweeps(site.id, 10)).filter((sweep) => sweep.finishedAt);
  if (finished.length >= 2) {
    const [latest, previous] = await Promise.all([visibilityStore.checksForSweep(finished[0].id), visibilityStore.checksForSweep(finished[1].id)]);
    input.visibility = { sweepId: finished[0].id, latest, previous };
  }

  input.knownCompetitors = (await competitorStore.list(site.id)).map((row) => row.domain);
  return input;
}

/**
 * Raises what is new. A finding already raised (open or dismissed) is not raised again, so dismissing
 * one is final for that week, sweep or domain.
 *
 * @returns {Promise<{ raised: object[], checked: { gsc: boolean, visibility: boolean } }>}
 */
export async function runAlerts(site) {
  const input = await alertInputs(site);
  const raised = await raiseAlerts(site, buildAlerts(input));
  return { raised, checked: { gsc: Boolean(input.gsc), visibility: Boolean(input.visibility) } };
}

/**
 * Stores the alerts that are new for the site (by fingerprint) and returns them. Shared by the daily
 * `alerts` task and by checks that find something as they run (a lost backlink).
 */
export async function raiseAlerts(site, found) {
  if (!found.length) return [];
  const existing = new Set((await alertStore.find({ siteId: site.id })).map((row) => row.fingerprint));
  const raised = [];
  for (const alert of found) {
    if (existing.has(alert.fingerprint)) continue;
    try {
      raised.push(await alertStore.insert({ siteId: site.id, ...alert, status: 'open' }));
      existing.add(alert.fingerprint);
    } catch (err) {
      // Two runs at once: the unique key on (site, fingerprint) keeps one, which is the point
      if (err.code !== 'ER_DUP_ENTRY') throw err;
    }
  }
  if (raised.length) logger.info(`Alerts: ${site.domain} raised ${raised.length} (${[...new Set(raised.map((alert) => alert.kind))].join(', ')})`);
  return raised;
}

/** Open alerts first, most severe first, newest first. */
export async function listAlerts(site, { status = 'open', limit = 100 } = {}) {
  const rows = await alertStore.find(status === 'all' ? { siteId: site.id } : { siteId: site.id, status });
  return rows
    .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 3) - (SEVERITY_ORDER[b.severity] ?? 3) || String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, limit);
}

export async function dismissAlert(site, alertId, actor) {
  const alert = await alertStore.get(site.id, alertId);
  if (!alert) throw new HttpError(404, 'Alert not found');
  if (alert.status === 'dismissed') return alert;
  const updated = await alertStore.update(site.id, alertId, { status: 'dismissed', dismissedBy: actor?.username ?? null, dismissedAt: new Date().toISOString() });
  recordEvent({ actor, siteId: site.id, action: 'alert.dismiss', entityType: 'site_alert', entityId: alertId, summary: `Dismissed: ${alert.title}` });
  return updated;
}
