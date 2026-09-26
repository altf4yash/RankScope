import { pageKey } from '../services/gsc/metrics.js';

/**
 * Finished PageSpeed runs (done or error). Queued and running runs live in the in-process queue only,
 * for the same reason GSC's "syncing" does: a persisted "running" outlives a restart and then lies.
 */

const toIso = (value) => (value ? new Date(value).toISOString() : null);
const toSql = (iso) => new Date(iso).toISOString().slice(0, 23).replace('T', ' ');

const parseJson = (value, fallback = null) => {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

const EMPTY_DETAILS = { finalUrl: null, lighthouseVersion: null, field: null, opportunities: [], failedAudits: [] };

class MemoryPageSpeedStore {
  #runs = [];

  async save(run) {
    this.#runs.push({ ...run, pageKey: pageKey(run.url) });
    return run;
  }

  async list(siteId, { limit = 500 } = {}) {
    return this.#runs
      .filter((run) => run.siteId === siteId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  }

  async latestAt(siteId) {
    return (await this.list(siteId, { limit: 1 }))[0]?.createdAt ?? null;
  }
}

class MySqlPageSpeedStore {
  #pool;

  constructor(pool) {
    this.#pool = pool;
  }

  async save(run) {
    await this.#pool.execute(
      `INSERT INTO pagespeed_runs
         (id, site_id, url, page_key, strategy, status, created_at, duration_ms, performance, seo, accessibility,
          best_practices, lcp_ms, fcp_ms, tbt_ms, cls, si_ms, error, details)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        run.id,
        run.siteId,
        run.url.slice(0, 2048),
        pageKey(run.url).slice(0, 512),
        run.strategy,
        run.status,
        toSql(run.createdAt),
        run.durationMs ?? null,
        run.scores?.performance ?? null,
        run.scores?.seo ?? null,
        run.scores?.accessibility ?? null,
        run.scores?.bestPractices ?? null,
        run.lab?.lcpMs ?? null,
        run.lab?.fcpMs ?? null,
        run.lab?.tbtMs ?? null,
        run.lab?.cls ?? null,
        run.lab?.siMs ?? null,
        run.error ?? null,
        JSON.stringify({
          finalUrl: run.finalUrl ?? null,
          lighthouseVersion: run.lighthouseVersion ?? null,
          field: run.field ?? null,
          opportunities: run.opportunities ?? [],
          failedAudits: run.failedAudits ?? [],
        }),
      ],
    );
    return run;
  }

  /** Newest first. Bounded: the report only needs the latest run and a short trend per page. */
  async list(siteId, { limit = 500 } = {}) {
    const [rows] = await this.#pool.query(
      'SELECT * FROM pagespeed_runs WHERE site_id = ? ORDER BY created_at DESC LIMIT ?',
      [siteId, Number(limit)],
    );
    return rows.map((row) => {
      const details = { ...EMPTY_DETAILS, ...parseJson(row.details, {}) };
      return {
        id: row.id,
        siteId: row.site_id,
        url: row.url,
        pageKey: row.page_key,
        strategy: row.strategy,
        status: row.status,
        createdAt: toIso(row.created_at),
        durationMs: row.duration_ms,
        scores: {
          performance: row.performance,
          seo: row.seo,
          accessibility: row.accessibility,
          bestPractices: row.best_practices,
        },
        lab: {
          lcpMs: row.lcp_ms,
          fcpMs: row.fcp_ms,
          tbtMs: row.tbt_ms,
          cls: row.cls == null ? null : Number(row.cls),
          siMs: row.si_ms,
        },
        error: row.error,
        ...details,
      };
    });
  }

  async latestAt(siteId) {
    const [rows] = await this.#pool.execute('SELECT MAX(created_at) AS last FROM pagespeed_runs WHERE site_id = ?', [siteId]);
    return toIso(rows[0]?.last);
  }
}

let active = new MemoryPageSpeedStore();

export function useMySqlPageSpeed(pool) {
  active = new MySqlPageSpeedStore(pool);
}

export const pagespeedStore = {
  save: (run) => active.save(run),
  list: (siteId, options) => active.list(siteId, options),
  latestAt: (siteId) => active.latestAt(siteId),
};

export { MemoryPageSpeedStore };
