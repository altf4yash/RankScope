import { randomUUID } from 'node:crypto';
import { HttpError } from '../utils/errors.js';

/**
 * AI visibility: tracked questions, sweeps over them, and one check per question per sweep.
 * Same pattern as the other stores: MySQL when active, an in-memory fallback otherwise.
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

/** Questions compare case- and space-insensitively, so "Pet insurance " and "pet insurance" are one. */
export const normalizeQuery = (query) => String(query ?? '').replace(/\s+/g, ' ').trim();
const sameQuery = (a, b) => normalizeQuery(a).toLowerCase() === normalizeQuery(b).toLowerCase();

const DETAIL_FIELDS = ['answer', 'sources', 'domains', 'ourUrls', 'citedCount'];

class MemoryVisibilityStore {
  #queries = [];
  #sweeps = [];
  #checks = [];

  async listQueries(siteId) {
    return this.#queries.filter((q) => q.siteId === siteId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async addQueries(siteId, items) {
    const added = [];
    for (const item of items) {
      if (this.#queries.some((q) => q.siteId === siteId && sameQuery(q.query, item.query))) continue;
      const query = { id: randomUUID(), siteId, query: normalizeQuery(item.query), category: item.category ?? null, source: item.source, createdAt: new Date().toISOString() };
      this.#queries.push(query);
      added.push(query);
    }
    return added;
  }

  async removeQuery(siteId, id) {
    const index = this.#queries.findIndex((q) => q.siteId === siteId && q.id === id);
    if (index < 0) return false;
    this.#queries.splice(index, 1);
    return true;
  }

  async createSweep(sweep) {
    this.#sweeps.push({ ...sweep });
    return sweep;
  }

  async updateSweep(id, patch) {
    Object.assign(this.#sweeps.find((s) => s.id === id) ?? {}, patch);
  }

  async listSweeps(siteId, limit = 20) {
    return this.#sweeps.filter((s) => s.siteId === siteId).sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, limit);
  }

  async saveCheck(check) {
    this.#checks.push({ ...check });
    return check;
  }

  async checksForSweep(sweepId, { withDetails = false } = {}) {
    return this.#checks.filter((c) => c.sweepId === sweepId).map((c) => (withDetails ? c : stripDetails(c)));
  }

  async checksForSweeps(sweepIds) {
    return this.#checks.filter((c) => sweepIds.includes(c.sweepId)).map(stripDetails);
  }

  async getCheck(siteId, id) {
    return this.#checks.find((c) => c.siteId === siteId && c.id === id) ?? null;
  }
}

/** Answers are ~2 KB each; list views carry only what a table row shows, plus the domain list. */
function stripDetails(check) {
  const { answer, sources, ourUrls, ...rest } = check;
  return rest;
}

class MySqlVisibilityStore {
  #pool;

  constructor(pool) {
    this.#pool = pool;
  }

  async listQueries(siteId) {
    const [rows] = await this.#pool.execute('SELECT * FROM visibility_queries WHERE site_id = ? ORDER BY created_at', [siteId]);
    return rows.map((row) => ({
      id: row.id,
      siteId: row.site_id,
      query: row.query,
      category: row.category,
      source: row.source,
      createdAt: toIso(row.created_at),
    }));
  }

  async addQueries(siteId, items) {
    const existing = await this.listQueries(siteId);
    const added = [];
    for (const item of items) {
      if ([...existing, ...added].some((q) => sameQuery(q.query, item.query))) continue;
      const query = { id: randomUUID(), siteId, query: normalizeQuery(item.query).slice(0, 500), category: item.category ?? null, source: item.source, createdAt: new Date().toISOString() };
      await this.#pool.execute(
        'INSERT INTO visibility_queries (id, site_id, query, category, source, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [query.id, siteId, query.query, query.category, query.source, toSql(query.createdAt)],
      );
      added.push(query);
    }
    return added;
  }

  async removeQuery(siteId, id) {
    const [result] = await this.#pool.execute('DELETE FROM visibility_queries WHERE site_id = ? AND id = ?', [siteId, id]);
    return result.affectedRows > 0;
  }

  async createSweep(sweep) {
    await this.#pool.execute(
      'INSERT INTO visibility_sweeps (id, site_id, engine, started_at, total) VALUES (?, ?, ?, ?, ?)',
      [sweep.id, sweep.siteId, sweep.engine, toSql(sweep.startedAt), sweep.total],
    );
    return sweep;
  }

  async updateSweep(id, patch) {
    const columns = {
      finished_at: patch.finishedAt !== undefined ? toSql(patch.finishedAt) : undefined,
      succeeded: patch.succeeded,
      cited: patch.cited,
      retrieved: patch.retrieved,
      mentioned: patch.mentioned,
      cost_usd: patch.costUsd,
    };
    const set = Object.entries(columns).filter(([, value]) => value !== undefined);
    if (!set.length) return;
    await this.#pool.execute(
      `UPDATE visibility_sweeps SET ${set.map(([column]) => `${column} = ?`).join(', ')} WHERE id = ?`,
      [...set.map(([, value]) => value), id],
    );
  }

  async listSweeps(siteId, limit = 20) {
    const [rows] = await this.#pool.query(
      'SELECT * FROM visibility_sweeps WHERE site_id = ? ORDER BY started_at DESC LIMIT ?',
      [siteId, Number(limit)],
    );
    return rows.map((row) => ({
      id: row.id,
      siteId: row.site_id,
      engine: row.engine,
      startedAt: toIso(row.started_at),
      finishedAt: toIso(row.finished_at),
      total: row.total,
      succeeded: row.succeeded,
      cited: row.cited,
      retrieved: row.retrieved,
      mentioned: row.mentioned,
      costUsd: row.cost_usd == null ? null : Number(row.cost_usd),
    }));
  }

  async saveCheck(check) {
    const details = Object.fromEntries(DETAIL_FIELDS.map((field) => [field, check[field] ?? null]));
    await this.#pool.execute(
      `INSERT INTO visibility_checks
         (id, sweep_id, site_id, query_id, query, category, created_at, status, cited, cited_rank, retrieved,
          retrieved_rank, mentioned, cost_usd, error, details)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        check.id,
        check.sweepId,
        check.siteId,
        check.queryId,
        check.query,
        check.category ?? null,
        toSql(check.createdAt),
        check.status,
        check.cited ? 1 : 0,
        check.citedRank ?? null,
        check.retrieved ? 1 : 0,
        check.retrievedRank ?? null,
        check.mentioned ? 1 : 0,
        check.costUsd ?? null,
        check.error ?? null,
        JSON.stringify(details),
      ],
    );
    return check;
  }

  async checksForSweep(sweepId, { withDetails = false } = {}) {
    const [rows] = await this.#pool.execute('SELECT * FROM visibility_checks WHERE sweep_id = ?', [sweepId]);
    return rows.map((row) => (withDetails ? this.#toCheck(row) : stripDetails(this.#toCheck(row))));
  }

  async checksForSweeps(sweepIds) {
    if (!sweepIds.length) return [];
    const [rows] = await this.#pool.query('SELECT * FROM visibility_checks WHERE sweep_id IN (?)', [sweepIds]);
    return rows.map((row) => stripDetails(this.#toCheck(row)));
  }

  async getCheck(siteId, id) {
    const [rows] = await this.#pool.execute('SELECT * FROM visibility_checks WHERE site_id = ? AND id = ?', [siteId, id]);
    return rows.length ? this.#toCheck(rows[0]) : null;
  }

  #toCheck(row) {
    const details = parseJson(row.details, {});
    return {
      id: row.id,
      sweepId: row.sweep_id,
      siteId: row.site_id,
      queryId: row.query_id,
      query: row.query,
      category: row.category,
      createdAt: toIso(row.created_at),
      status: row.status,
      cited: Boolean(row.cited),
      citedRank: row.cited_rank,
      retrieved: Boolean(row.retrieved),
      retrievedRank: row.retrieved_rank,
      mentioned: Boolean(row.mentioned),
      costUsd: row.cost_usd == null ? null : Number(row.cost_usd),
      error: row.error,
      answer: details.answer ?? null,
      sources: details.sources ?? [],
      domains: details.domains ?? [],
      ourUrls: details.ourUrls ?? [],
      citedCount: details.citedCount ?? null,
    };
  }
}

let active = new MemoryVisibilityStore();

export function useMySqlVisibility(pool) {
  active = new MySqlVisibilityStore(pool);
}

export const visibilityStore = {
  listQueries: (siteId) => active.listQueries(siteId),
  addQueries: (siteId, items) => active.addQueries(siteId, items),
  removeQuery: async (siteId, id) => {
    if (!(await active.removeQuery(siteId, id))) throw new HttpError(404, 'Question not found');
  },
  createSweep: (sweep) => active.createSweep(sweep),
  updateSweep: (id, patch) => active.updateSweep(id, patch),
  listSweeps: (siteId, limit) => active.listSweeps(siteId, limit),
  saveCheck: (check) => active.saveCheck(check),
  checksForSweep: (sweepId, options) => active.checksForSweep(sweepId, options),
  checksForSweeps: (sweepIds) => active.checksForSweeps(sweepIds),
  getCheck: (siteId, id) => active.getCheck(siteId, id),
};

export { MemoryVisibilityStore };
