import { createHash } from 'node:crypto';
import { pageKey } from '../services/gsc/metrics.js';

/**
 * Search Console data per site: sync state, and three granularities of the same numbers.
 *
 *   daily    day                 true site totals (includes anonymized queries)
 *   queries  day × query         true per-query totals and position
 *   rows     day × query × page  which URL served which query
 *
 * Reads return rows already summed over the requested days, so the report code in
 * `services/gsc/metrics.js` works the same on both backends. MySQL does that sum in SQL, because a busy
 * site has far more daily rows than distinct queries.
 */

const toIso = (value) => (value ? new Date(value).toISOString() : null);
const toSql = (iso) => (iso ? new Date(iso).toISOString().slice(0, 23).replace('T', ' ') : null);
// DATE columns come back as JS Dates at UTC midnight (the pool reads in UTC), so the ISO date is the day
const dayOf = (value) => {
  if (value == null) return null;
  if (typeof value === 'string') return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
};

const rowHash = (query, page) => createHash('sha1').update(`${query}\n${page}`).digest('hex');

const EMPTY_STATE = {
  property: null,
  permission: null,
  status: 'never',
  lastSyncedAt: null,
  lastError: null,
  dataFrom: null,
  dataTo: null,
};

/** Sums day rows into one row per (query, page), position weighted by impressions. */
function sumPairs(rows, keyOf = (row) => `${row.query}\n${row.page}`) {
  const pairs = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    const pair = pairs.get(key) ?? { query: row.query, page: row.page, clicks: 0, impressions: 0, weighted: 0 };
    pair.clicks += row.clicks;
    pair.impressions += row.impressions;
    pair.weighted += row.position * row.impressions;
    pairs.set(key, pair);
  }
  return [...pairs.values()].map(({ weighted, ...pair }) => ({
    ...pair,
    position: pair.impressions ? weighted / pair.impressions : 0,
  }));
}

class MemoryGscStore {
  #state = new Map();
  #daily = new Map(); // siteId -> Map(day -> row)
  #queries = new Map(); // siteId -> row[]
  #rows = new Map(); // siteId -> row[]

  async getState(siteId) {
    return { ...EMPTY_STATE, ...this.#state.get(siteId) };
  }

  async setState(siteId, patch) {
    const next = { ...(await this.getState(siteId)), ...patch };
    this.#state.set(siteId, next);
    return next;
  }

  async replaceRange(siteId, from, to, { daily, queries, rows }) {
    const inRange = (day) => day >= from && day <= to;
    const days = this.#daily.get(siteId) ?? new Map();
    for (const day of [...days.keys()]) if (inRange(day)) days.delete(day);
    for (const row of daily) days.set(row.day, row);
    this.#daily.set(siteId, days);

    const keptQueries = (this.#queries.get(siteId) ?? []).filter((row) => !inRange(row.day));
    this.#queries.set(siteId, [...keptQueries, ...queries]);

    const kept = (this.#rows.get(siteId) ?? []).filter((row) => !inRange(row.day));
    this.#rows.set(siteId, [...kept, ...rows.map((row) => ({ ...row, pageKey: pageKey(row.page) }))]);
  }

  async queryTotals(siteId, from, to) {
    const rows = (this.#queries.get(siteId) ?? []).filter((row) => row.day >= from && row.day <= to);
    return sumPairs(rows, (row) => row.query).map(({ page, ...row }) => row);
  }

  async coverage(siteId) {
    const days = [...(this.#daily.get(siteId)?.keys() ?? [])].sort();
    return { from: days[0] ?? null, to: days.at(-1) ?? null };
  }

  async daily(siteId, from, to) {
    return [...(this.#daily.get(siteId)?.values() ?? [])]
      .filter((row) => row.day >= from && row.day <= to)
      .sort((a, b) => a.day.localeCompare(b.day));
  }

  async pairs(siteId, from, to) {
    return sumPairs((this.#rows.get(siteId) ?? []).filter((row) => row.day >= from && row.day <= to));
  }

  async queryDaily(siteId, query, from, to) {
    return this.#byDay((this.#queries.get(siteId) ?? []).filter((r) => r.query === query && r.day >= from && r.day <= to));
  }

  async pagePairs(siteId, key, from, to) {
    return sumPairs((this.#rows.get(siteId) ?? []).filter((r) => r.pageKey === key && r.day >= from && r.day <= to));
  }

  #byDay(rows) {
    const days = new Map();
    for (const row of rows) {
      const day = days.get(row.day) ?? { day: row.day, clicks: 0, impressions: 0, weighted: 0 };
      day.clicks += row.clicks;
      day.impressions += row.impressions;
      day.weighted += row.position * row.impressions;
      days.set(row.day, day);
    }
    return [...days.values()]
      .sort((a, b) => a.day.localeCompare(b.day))
      .map(({ weighted, ...day }) => ({ ...day, position: day.impressions ? weighted / day.impressions : null }));
  }
}

class MySqlGscStore {
  #pool;

  constructor(pool) {
    this.#pool = pool;
  }

  async getState(siteId) {
    const [rows] = await this.#pool.execute('SELECT * FROM gsc_properties WHERE site_id = ?', [siteId]);
    if (!rows.length) return { ...EMPTY_STATE };
    const row = rows[0];
    return {
      property: row.property,
      permission: row.permission,
      status: row.status,
      lastSyncedAt: toIso(row.last_synced_at),
      lastError: row.last_error,
      dataFrom: dayOf(row.data_from),
      dataTo: dayOf(row.data_to),
    };
  }

  async setState(siteId, patch) {
    const next = { ...(await this.getState(siteId)), ...patch };
    await this.#pool.execute(
      `INSERT INTO gsc_properties
         (site_id, property, permission, status, last_synced_at, last_error, data_from, data_to)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         property = VALUES(property), permission = VALUES(permission), status = VALUES(status),
         last_synced_at = VALUES(last_synced_at), last_error = VALUES(last_error),
         data_from = VALUES(data_from), data_to = VALUES(data_to)`,
      [
        siteId,
        next.property,
        next.permission,
        next.status,
        toSql(next.lastSyncedAt),
        next.lastError,
        next.dataFrom,
        next.dataTo,
      ],
    );
    return next;
  }

  /**
   * Replaces every row in [from, to] in one transaction. Delete-then-insert rather than upsert because
   * a re-pulled day can legitimately *lose* rows (a query that dropped below Google's threshold), and
   * an upsert would keep the stale ones forever.
   */
  async replaceRange(siteId, from, to, { daily, queries, rows }) {
    const connection = await this.#pool.getConnection();
    // Batched: a large site returns tens of thousands of rows, past max_allowed_packet in one statement
    const insertBatched = async (sql, values) => {
      for (let i = 0; i < values.length; i += 2000) await connection.query(sql, [values.slice(i, i + 2000)]);
    };
    try {
      await connection.beginTransaction();
      for (const table of ['gsc_daily', 'gsc_queries', 'gsc_rows']) {
        await connection.execute(`DELETE FROM ${table} WHERE site_id = ? AND day BETWEEN ? AND ?`, [siteId, from, to]);
      }

      await insertBatched(
        'INSERT INTO gsc_daily (site_id, day, clicks, impressions, position) VALUES ?',
        daily.map((row) => [siteId, row.day, row.clicks, row.impressions, row.position]),
      );
      await insertBatched(
        'INSERT INTO gsc_queries (site_id, day, query_hash, query, clicks, impressions, position) VALUES ?',
        queries.map((row) => [
          siteId,
          row.day,
          rowHash(row.query, ''),
          row.query.slice(0, 512),
          row.clicks,
          row.impressions,
          row.position,
        ]),
      );
      await insertBatched(
        'INSERT INTO gsc_rows (site_id, day, row_hash, query, page, page_key, clicks, impressions, position) VALUES ?',
        rows.map((row) => [
          siteId,
          row.day,
          rowHash(row.query, row.page),
          row.query.slice(0, 512),
          row.page.slice(0, 2048),
          pageKey(row.page).slice(0, 512),
          row.clicks,
          row.impressions,
          row.position,
        ]),
      );
      await connection.commit();
    } catch (err) {
      await connection.rollback().catch(() => {});
      throw err;
    } finally {
      connection.release();
    }
  }

  async coverage(siteId) {
    const [rows] = await this.#pool.execute('SELECT MIN(day) AS first, MAX(day) AS last FROM gsc_daily WHERE site_id = ?', [siteId]);
    return { from: dayOf(rows[0]?.first), to: dayOf(rows[0]?.last) };
  }

  async daily(siteId, from, to) {
    const [rows] = await this.#pool.execute(
      'SELECT day, clicks, impressions, position FROM gsc_daily WHERE site_id = ? AND day BETWEEN ? AND ? ORDER BY day',
      [siteId, from, to],
    );
    return rows.map((row) => ({ day: dayOf(row.day), clicks: row.clicks, impressions: row.impressions, position: row.position == null ? null : Number(row.position) }));
  }

  async pairs(siteId, from, to) {
    const [rows] = await this.#pool.execute(
      `SELECT query, page, SUM(clicks) AS clicks, SUM(impressions) AS impressions,
              SUM(position * impressions) / NULLIF(SUM(impressions), 0) AS position
         FROM gsc_rows
        WHERE site_id = ? AND day BETWEEN ? AND ?
        GROUP BY query, page`,
      [siteId, from, to],
    );
    return rows.map(toPair);
  }

  async queryTotals(siteId, from, to) {
    const [rows] = await this.#pool.execute(
      `SELECT query, SUM(clicks) AS clicks, SUM(impressions) AS impressions,
              SUM(position * impressions) / NULLIF(SUM(impressions), 0) AS position
         FROM gsc_queries
        WHERE site_id = ? AND day BETWEEN ? AND ?
        GROUP BY query`,
      [siteId, from, to],
    );
    return rows.map(toPair).map(({ page, ...row }) => row);
  }

  async queryDaily(siteId, query, from, to) {
    const [rows] = await this.#pool.execute(
      `SELECT day, SUM(clicks) AS clicks, SUM(impressions) AS impressions,
              SUM(position * impressions) / NULLIF(SUM(impressions), 0) AS position
         FROM gsc_queries
        WHERE site_id = ? AND query = ? AND day BETWEEN ? AND ?
        GROUP BY day ORDER BY day`,
      [siteId, query, from, to],
    );
    return rows.map((row) => ({
      day: dayOf(row.day),
      clicks: Number(row.clicks),
      impressions: Number(row.impressions),
      position: row.position == null ? null : Number(row.position),
    }));
  }

  async pagePairs(siteId, key, from, to) {
    const [rows] = await this.#pool.execute(
      `SELECT query, page, SUM(clicks) AS clicks, SUM(impressions) AS impressions,
              SUM(position * impressions) / NULLIF(SUM(impressions), 0) AS position
         FROM gsc_rows
        WHERE site_id = ? AND page_key = ? AND day BETWEEN ? AND ?
        GROUP BY query, page`,
      [siteId, key, from, to],
    );
    return rows.map(toPair);
  }
}

// SUM() comes back as a string (DECIMAL) from mysql2
const toPair = (row) => ({
  query: row.query,
  page: row.page,
  clicks: Number(row.clicks),
  impressions: Number(row.impressions),
  position: Number(row.position ?? 0),
});

let active = new MemoryGscStore();

/** Called by `initStore()` once it knows whether MySQL won. */
export function useMySqlGsc(pool) {
  active = new MySqlGscStore(pool);
}

export const gscStore = {
  getState: (siteId) => active.getState(siteId),
  setState: (siteId, patch) => active.setState(siteId, patch),
  replaceRange: (siteId, from, to, data) => active.replaceRange(siteId, from, to, data),
  coverage: (siteId) => active.coverage(siteId),
  daily: (siteId, from, to) => active.daily(siteId, from, to),
  pairs: (siteId, from, to) => active.pairs(siteId, from, to),
  queryTotals: (siteId, from, to) => active.queryTotals(siteId, from, to),
  queryDaily: (siteId, query, from, to) => active.queryDaily(siteId, query, from, to),
  pagePairs: (siteId, key, from, to) => active.pagePairs(siteId, key, from, to),
};

export { MemoryGscStore };
