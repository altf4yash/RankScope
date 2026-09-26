import { config } from '../../config/index.js';
import { gscStore } from '../../store/gscStore.js';
import { siteStore } from '../../store/siteStore.js';
import { logger } from '../../utils/logger.js';
import { loadServiceAccount, serviceAccountEmail } from '../google/auth.js';
import { listProperties, querySearchAnalytics } from './client.js';
import { addDays, matchProperty, toDay } from './metrics.js';

/**
 * Pulls Search Console data into our own tables.
 *
 * First sync imports everything Google still holds (16 months). After that each run re-pulls a
 * trailing window: the last few days are provisional in GSC and get revised as Google finalises them,
 * so re-fetching them is how our copy converges on Google's.
 *
 * Owning a copy matters beyond speed: GSC deletes data older than 16 months, and our copy does not.
 */

const HISTORY_DAYS = 16 * 30;
const REFRESH_DAYS = 5;

/**
 * Sites currently syncing in this process, so a click during the scheduled run cannot double-import.
 * Kept in memory, never persisted: a stored 'syncing' outlives a restart and then lies forever.
 */
const running = new Set();

export const isSyncing = (siteId) => running.has(siteId);

export const isGscConfigured = () => {
  try {
    return Boolean(loadServiceAccount());
  } catch {
    return false;
  }
};

/**
 * Syncs one site. Never throws for Google-side problems: the outcome, including a readable error, is
 * written to the site's sync state and returned, because the scheduler and the UI both want to show it.
 */
export async function syncSite(site, { full = false } = {}) {
  if (running.has(site.id)) return { ...(await gscStore.getState(site.id)), syncing: true };
  running.add(site.id);
  const started = Date.now();

  try {
    const previous = await gscStore.getState(site.id);

    const properties = await listProperties();
    const property =
      properties.find((p) => p.siteUrl === previous.property) ?? matchProperty(site.domain, properties);
    if (!property) {
      return await gscStore.setState(site.id, {
        status: 'error',
        property: null,
        lastSyncedAt: new Date().toISOString(),
        lastError:
          `The service account (${serviceAccountEmail()}) cannot see a Search Console property for ${site.domain}. ` +
          'In Search Console, open the property → Settings → Users and permissions → Add user, and add that email.',
      });
    }

    const today = toDay(Date.now());
    const incremental = !full && previous.dataTo;
    const from = incremental ? addDays(previous.dataTo, -REFRESH_DAYS) : addDays(today, -HISTORY_DAYS);
    const request = { startDate: from, endDate: today };

    // Three pulls of the same days, because each finer split loses accuracy on the coarser numbers:
    // `date` alone includes anonymized queries; `query` gives true per-query position; `page` is only
    // for knowing which URL served what.
    const [dailyRows, queryRows, detailRows] = await Promise.all([
      querySearchAnalytics(property.siteUrl, { ...request, dimensions: ['date'] }),
      querySearchAnalytics(property.siteUrl, { ...request, dimensions: ['date', 'query'] }),
      querySearchAnalytics(property.siteUrl, { ...request, dimensions: ['date', 'query', 'page'] }),
    ]);

    await gscStore.replaceRange(site.id, from, today, {
      daily: dailyRows.map((row) => ({
        day: row.keys[0],
        clicks: row.clicks,
        impressions: row.impressions,
        position: row.position,
      })),
      queries: queryRows.map((row) => ({
        day: row.keys[0],
        query: row.keys[1],
        clicks: row.clicks,
        impressions: row.impressions,
        position: row.position,
      })),
      rows: detailRows.map((row) => ({
        day: row.keys[0],
        query: row.keys[1],
        page: row.keys[2],
        clicks: row.clicks,
        impressions: row.impressions,
        position: row.position,
      })),
    });

    const coverage = await gscStore.coverage(site.id);
    const state = await gscStore.setState(site.id, {
      status: 'ok',
      property: property.siteUrl,
      permission: property.permissionLevel,
      lastSyncedAt: new Date().toISOString(),
      lastError: null,
      dataFrom: coverage.from,
      dataTo: coverage.to,
    });
    logger.info(
      `GSC: ${site.domain} synced ${from}..${today} from ${property.siteUrl}: ` +
        `${dailyRows.length} days, ${queryRows.length} query rows, ${detailRows.length} query×page rows in ${Date.now() - started}ms`,
    );
    return {
      ...state,
      pulled: { from, to: today, days: dailyRows.length, queries: queryRows.length, rows: detailRows.length },
    };
  } catch (err) {
    logger.warn(`GSC: ${site.domain} sync failed: ${err.message}`);
    return gscStore.setState(site.id, {
      status: 'error',
      lastSyncedAt: new Date().toISOString(),
      lastError: err.message,
    });
  } finally {
    running.delete(site.id);
  }
}

/** Sites whose last sync is older than the configured interval, or that never synced. */
async function syncDueSites() {
  const dueBefore = Date.now() - config.gsc.syncEveryHours * 3600_000;
  for (const site of await siteStore.list()) {
    const state = await gscStore.getState(site.id);
    const last = state.lastSyncedAt ? new Date(state.lastSyncedAt).getTime() : 0;
    // A crashed process can leave 'syncing' behind; the age check alone decides
    if (last < dueBefore) await syncSite(site);
  }
}

let timers = [];

/**
 * Hourly check, first one shortly after boot. In-process rather than cron because the app is a single
 * server; the interval and the idempotent trailing re-pull mean a missed hour costs nothing.
 */
export function startGscScheduler() {
  if (!config.gsc.schedulerEnabled) return logger.info('GSC: scheduler off (GSC_SYNC=off)');
  if (!isGscConfigured()) return logger.info('GSC: not configured (no GSC_KEY_FILE); scheduler not started');

  const tick = () => syncDueSites().catch((err) => logger.warn(`GSC: scheduled sync failed: ${err.message}`));
  timers = [setTimeout(tick, 15_000), setInterval(tick, 3600_000)];
  for (const timer of timers) timer.unref();
  logger.info(`GSC: scheduler on, syncing each site every ${config.gsc.syncEveryHours}h`);
}

export function stopGscScheduler() {
  for (const timer of timers) clearTimeout(timer);
  timers = [];
}
