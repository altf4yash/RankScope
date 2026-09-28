import { randomUUID } from 'node:crypto';

/**
 * Phase 10: the review queue.
 *
 * Same MySQL-or-memory pattern as the other stores. One deliberate difference: `list()` never selects
 * `content` or `markdown`. A queue of 40 drafts is megabytes of article text that the list view shows
 * none of — the same mistake the jobs list and crawl detail both had to be fixed for.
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

export const DRAFT_STATUSES = ['draft', 'approved', 'rejected', 'published'];

/** The columns a list row carries. Everything heavy is fetched by id. */
const summarize = (draft) => {
  const { content, markdown, ...rest } = draft;
  return rest;
};

class MemoryDraftStore {
  #drafts = new Map();

  async create(draft) {
    const now = new Date().toISOString();
    const row = { id: randomUUID(), status: 'draft', createdAt: now, updatedAt: now, ...draft };
    this.#drafts.set(row.id, row);
    return row;
  }

  async get(siteId, id) {
    const row = this.#drafts.get(id);
    return row && row.siteId === siteId ? row : null;
  }

  async list(siteId, { status = null, limit = 100 } = {}) {
    return [...this.#drafts.values()]
      .filter((row) => row.siteId === siteId && (!status || row.status === status))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit)
      .map(summarize);
  }

  async update(siteId, id, patch) {
    const row = await this.get(siteId, id);
    if (!row) return null;
    Object.assign(row, patch, { updatedAt: new Date().toISOString() });
    return row;
  }

  async remove(siteId, id) {
    const row = await this.get(siteId, id);
    return row ? this.#drafts.delete(id) : false;
  }

  /** Topics already drafted, so the agent does not pick the same gap twice. */
  async takenTopics(siteId) {
    return [...this.#drafts.values()]
      .filter((row) => row.siteId === siteId && row.status !== 'rejected')
      .map((row) => ({ kind: row.kind, topic: row.topic, title: row.title }));
  }
}

class MySqlDraftStore {
  #pool;

  constructor(pool) {
    this.#pool = pool;
  }

  async create(draft) {
    const now = new Date().toISOString();
    const row = { id: randomUUID(), status: 'draft', createdAt: now, updatedAt: now, ...draft };
    await this.#pool.execute(
      `INSERT INTO drafts
         (id, site_id, kind, format, status, title, topic, brief, content, markdown,
          seo_score, aeo_score, geo_score, overall_score, scores, priority,
          provider, model, cost_usd, review_notes, reviewed_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.siteId,
        row.kind,
        row.format,
        row.status,
        String(row.title).slice(0, 500),
        row.topic ? String(row.topic).slice(0, 500) : null,
        JSON.stringify(row.brief ?? null),
        JSON.stringify(row.content ?? null),
        row.markdown ?? null,
        row.scores?.seo?.score ?? null,
        row.scores?.aeo?.score ?? null,
        row.scores?.geo?.score ?? null,
        row.scores?.overall ?? null,
        JSON.stringify(row.scores ?? null),
        row.priority ?? null,
        row.provider ?? null,
        row.model ?? null,
        row.costUsd ?? null,
        row.reviewNotes ?? null,
        toSql(row.reviewedAt),
        toSql(row.createdAt),
        toSql(row.updatedAt),
      ],
    );
    return row;
  }

  async get(siteId, id) {
    const [rows] = await this.#pool.execute('SELECT * FROM drafts WHERE site_id = ? AND id = ?', [siteId, id]);
    return rows.length ? this.#toDraft(rows[0]) : null;
  }

  /** Never selects `content` or `markdown`: see the note at the top of this file. */
  async list(siteId, { status = null, limit = 100 } = {}) {
    const columns = `id, site_id, kind, format, status, title, topic, brief, seo_score, aeo_score, geo_score,
                     overall_score, scores, priority, provider, model, cost_usd, review_notes, reviewed_at,
                     created_at, updated_at`;
    const [rows] = status
      ? await this.#pool.query(
          `SELECT ${columns} FROM drafts WHERE site_id = ? AND status = ? ORDER BY created_at DESC LIMIT ?`,
          [siteId, status, Number(limit)],
        )
      : await this.#pool.query(`SELECT ${columns} FROM drafts WHERE site_id = ? ORDER BY created_at DESC LIMIT ?`, [
          siteId,
          Number(limit),
        ]);
    return rows.map((row) => summarize(this.#toDraft(row)));
  }

  async update(siteId, id, patch) {
    const current = await this.get(siteId, id);
    if (!current) return null;
    const next = { ...current, ...patch, updatedAt: new Date().toISOString() };

    const columns = {
      status: next.status,
      title: String(next.title).slice(0, 500),
      topic: next.topic ? String(next.topic).slice(0, 500) : null,
      content: JSON.stringify(next.content ?? null),
      markdown: next.markdown ?? null,
      seo_score: next.scores?.seo?.score ?? null,
      aeo_score: next.scores?.aeo?.score ?? null,
      geo_score: next.scores?.geo?.score ?? null,
      overall_score: next.scores?.overall ?? null,
      scores: JSON.stringify(next.scores ?? null),
      review_notes: next.reviewNotes ?? null,
      reviewed_at: toSql(next.reviewedAt),
      updated_at: toSql(next.updatedAt),
    };
    const assignments = Object.keys(columns).map((column) => `${column} = ?`).join(', ');
    await this.#pool.execute(`UPDATE drafts SET ${assignments} WHERE id = ?`, [...Object.values(columns), id]);
    return next;
  }

  async remove(siteId, id) {
    const [result] = await this.#pool.execute('DELETE FROM drafts WHERE site_id = ? AND id = ?', [siteId, id]);
    return result.affectedRows > 0;
  }

  async takenTopics(siteId) {
    const [rows] = await this.#pool.execute(
      "SELECT kind, topic, title FROM drafts WHERE site_id = ? AND status <> 'rejected'",
      [siteId],
    );
    return rows.map((row) => ({ kind: row.kind, topic: row.topic, title: row.title }));
  }

  #toDraft(row) {
    return {
      id: row.id,
      siteId: row.site_id,
      kind: row.kind,
      format: row.format,
      status: row.status,
      title: row.title,
      topic: row.topic,
      brief: parseJson(row.brief, null),
      content: parseJson(row.content, null),
      markdown: row.markdown ?? null,
      scores: parseJson(row.scores, null),
      priority: row.priority,
      provider: row.provider,
      model: row.model,
      costUsd: row.cost_usd == null ? null : Number(row.cost_usd),
      reviewNotes: row.review_notes,
      reviewedAt: toIso(row.reviewed_at),
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
    };
  }
}

let active = new MemoryDraftStore();

export function useMySqlDrafts(pool) {
  active = new MySqlDraftStore(pool);
}

export const draftStore = {
  create: (draft) => active.create(draft),
  get: (siteId, id) => active.get(siteId, id),
  list: (siteId, options) => active.list(siteId, options),
  update: (siteId, id, patch) => active.update(siteId, id, patch),
  remove: (siteId, id) => active.remove(siteId, id),
  takenTopics: (siteId) => active.takenTopics(siteId),
};

export { MemoryDraftStore };
