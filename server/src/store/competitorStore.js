import { randomUUID } from 'node:crypto';

/**
 * Phase 9: the competitors we track per site.
 *
 * Rows are upserted rather than inserted: discovery re-runs after every sweep and must refresh the
 * citation counts without losing the hand-made decisions on the row (`status`, `kind`, `name`), and
 * without forgetting a competitor that happened to be cited nowhere in the newest sweep.
 */

const toIso = (value) => (value ? new Date(value).toISOString() : null);
const toSql = (iso) => (iso ? new Date(iso).toISOString().slice(0, 23).replace('T', ' ') : null);

const parseJson = (value, fallback = null) => {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

/** Fields discovery owns. Everything else on an existing row is left alone. */
const STATS = ['cited', 'retrieved', 'queries', 'bestCitedRank'];

const withDefaults = (row) => ({
  name: null,
  kind: 'competitor',
  status: 'tracked',
  cited: 0,
  retrieved: 0,
  queries: 0,
  bestCitedRank: null,
  lastJobId: null,
  crawledAt: null,
  profile: null,
  ...row,
});

class MemoryCompetitorStore {
  #rows = new Map(); // id -> row

  async list(siteId) {
    return [...this.#rows.values()]
      .filter((row) => row.siteId === siteId)
      .sort((a, b) => b.cited - a.cited || b.retrieved - a.retrieved || a.domain.localeCompare(b.domain));
  }

  async get(siteId, id) {
    const row = this.#rows.get(id);
    return row && row.siteId === siteId ? row : null;
  }

  async findByDomain(siteId, domain) {
    return [...this.#rows.values()].find((row) => row.siteId === siteId && row.domain === domain) ?? null;
  }

  async upsert(siteId, input) {
    const now = new Date().toISOString();
    const existing = await this.findByDomain(siteId, input.domain);
    if (existing) {
      // Only the stats refresh; `status`/`kind`/`name` are human decisions
      for (const field of STATS) if (input[field] !== undefined) existing[field] = input[field];
      existing.updatedAt = now;
      return existing;
    }
    const row = withDefaults({ id: randomUUID(), siteId, ...input, firstSeenAt: now, updatedAt: now });
    this.#rows.set(row.id, row);
    return row;
  }

  async update(siteId, id, patch) {
    const row = await this.get(siteId, id);
    if (!row) return null;
    Object.assign(row, patch, { updatedAt: new Date().toISOString() });
    return row;
  }

  async remove(siteId, id) {
    const row = await this.get(siteId, id);
    if (!row) return false;
    return this.#rows.delete(id);
  }
}

class MySqlCompetitorStore {
  #pool;

  constructor(pool) {
    this.#pool = pool;
  }

  async list(siteId) {
    const [rows] = await this.#pool.execute(
      'SELECT * FROM competitors WHERE site_id = ? ORDER BY cited DESC, retrieved DESC, domain',
      [siteId],
    );
    return rows.map((row) => this.#toRow(row));
  }

  async get(siteId, id) {
    const [rows] = await this.#pool.execute('SELECT * FROM competitors WHERE site_id = ? AND id = ?', [siteId, id]);
    return rows.length ? this.#toRow(rows[0]) : null;
  }

  async findByDomain(siteId, domain) {
    const [rows] = await this.#pool.execute('SELECT * FROM competitors WHERE site_id = ? AND domain = ?', [siteId, domain]);
    return rows.length ? this.#toRow(rows[0]) : null;
  }

  async upsert(siteId, input) {
    const now = new Date().toISOString();
    const existing = await this.findByDomain(siteId, input.domain);
    if (existing) {
      const stats = Object.fromEntries(STATS.filter((field) => input[field] !== undefined).map((f) => [f, input[f]]));
      return this.update(siteId, existing.id, stats);
    }
    const row = withDefaults({ id: randomUUID(), siteId, ...input, firstSeenAt: now, updatedAt: now });
    await this.#pool.execute(
      `INSERT INTO competitors
         (id, site_id, domain, name, kind, status, source, first_seen_at, updated_at,
          cited, retrieved, queries, best_cited_rank, last_job_id, crawled_at, profile)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        siteId,
        row.domain.slice(0, 255),
        row.name,
        row.kind,
        row.status,
        row.source,
        toSql(row.firstSeenAt),
        toSql(row.updatedAt),
        row.cited,
        row.retrieved,
        row.queries,
        row.bestCitedRank,
        row.lastJobId,
        toSql(row.crawledAt),
        JSON.stringify(row.profile),
      ],
    );
    return row;
  }

  async update(siteId, id, patch) {
    const current = await this.get(siteId, id);
    if (!current) return null;
    const next = { ...current, ...patch, updatedAt: new Date().toISOString() };

    const columns = {
      name: next.name,
      kind: next.kind,
      status: next.status,
      updated_at: toSql(next.updatedAt),
      cited: next.cited,
      retrieved: next.retrieved,
      queries: next.queries,
      best_cited_rank: next.bestCitedRank,
      last_job_id: next.lastJobId,
      crawled_at: toSql(next.crawledAt),
      profile: JSON.stringify(next.profile ?? null),
    };
    const assignments = Object.keys(columns).map((column) => `${column} = ?`).join(', ');
    await this.#pool.execute(`UPDATE competitors SET ${assignments} WHERE id = ?`, [...Object.values(columns), id]);
    return next;
  }

  async remove(siteId, id) {
    const [result] = await this.#pool.execute('DELETE FROM competitors WHERE site_id = ? AND id = ?', [siteId, id]);
    return result.affectedRows > 0;
  }

  #toRow(row) {
    return {
      id: row.id,
      siteId: row.site_id,
      domain: row.domain,
      name: row.name,
      kind: row.kind,
      status: row.status,
      source: row.source,
      firstSeenAt: toIso(row.first_seen_at),
      updatedAt: toIso(row.updated_at),
      cited: row.cited,
      retrieved: row.retrieved,
      queries: row.queries,
      bestCitedRank: row.best_cited_rank,
      lastJobId: row.last_job_id,
      crawledAt: toIso(row.crawled_at),
      profile: parseJson(row.profile, null),
    };
  }
}

let active = new MemoryCompetitorStore();

export function useMySqlCompetitors(pool) {
  active = new MySqlCompetitorStore(pool);
}

export const competitorStore = {
  list: (siteId) => active.list(siteId),
  get: (siteId, id) => active.get(siteId, id),
  findByDomain: (siteId, domain) => active.findByDomain(siteId, domain),
  upsert: (siteId, input) => active.upsert(siteId, input),
  update: (siteId, id, patch) => active.update(siteId, id, patch),
  remove: (siteId, id) => active.remove(siteId, id),
};

export { MemoryCompetitorStore, MySqlCompetitorStore };
