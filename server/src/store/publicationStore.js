import { randomUUID } from 'node:crypto';

/**
 * Phase 11: what is live on the website.
 *
 * A publication is a snapshot of the article payload, not a join onto `drafts`. Publishing freezes
 * what was reviewed; editing the draft afterwards changes nothing until someone republishes. That is
 * the whole point for YMYL content — "what is on the site" must be a thing you can point at, not a
 * projection of whatever the draft happens to say today.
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

export const PUBLICATION_STATUSES = ['live', 'withdrawn'];

class MemoryPublicationStore {
  #rows = new Map();

  async upsert(entry) {
    const now = new Date().toISOString();
    const existing = [...this.#rows.values()].find((row) => row.siteId === entry.siteId && row.slug === entry.slug);
    if (existing) {
      Object.assign(existing, entry, {
        status: 'live',
        withdrawnAt: null,
        // First publication date is kept: republishing is an update, not a new article
        publishedAt: existing.publishedAt,
        updatedAt: now,
      });
      return existing;
    }
    const row = { id: randomUUID(), status: 'live', publishedAt: now, updatedAt: now, withdrawnAt: null, ...entry };
    this.#rows.set(row.id, row);
    return row;
  }

  async list(siteId, { status = 'live' } = {}) {
    return [...this.#rows.values()]
      .filter((row) => row.siteId === siteId && (!status || row.status === status))
      .sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)));
  }

  async getBySlug(siteId, slug) {
    return [...this.#rows.values()].find((row) => row.siteId === siteId && row.slug === slug) ?? null;
  }

  async get(siteId, id) {
    const row = this.#rows.get(id);
    return row && row.siteId === siteId ? row : null;
  }

  async setStatus(siteId, id, status) {
    const row = await this.get(siteId, id);
    if (!row) return null;
    row.status = status;
    row.withdrawnAt = status === 'withdrawn' ? new Date().toISOString() : null;
    row.updatedAt = new Date().toISOString();
    return row;
  }

  async setLiveCheck(siteId, id, check) {
    const row = await this.get(siteId, id);
    if (!row) return null;
    row.live = { ...check };
    return row;
  }
}

/**
 * The last "is it on the website?" check, or null when it has never been checked. Not part of
 * `updatedAt`: checking a page is not a change to what was published.
 */
const liveFrom = (row) =>
  row.live_checked_at
    ? {
        status: row.live_status,
        url: row.live_url,
        httpStatus: row.live_http_status,
        detail: row.live_detail,
        checkedAt: toIso(row.live_checked_at),
      }
    : null;

class MySqlPublicationStore {
  #pool;

  constructor(pool) {
    this.#pool = pool;
  }

  async upsert(entry) {
    const existing = await this.getBySlug(entry.siteId, entry.slug);
    const now = new Date().toISOString();

    if (existing) {
      await this.#pool.execute(
        `UPDATE publications
            SET draft_id = ?, article = ?, warnings = ?, status = 'live', withdrawn_at = NULL, updated_at = ?
          WHERE id = ?`,
        [entry.draftId ?? null, JSON.stringify(entry.article), JSON.stringify(entry.warnings ?? []), toSql(now), existing.id],
      );
      return { ...existing, ...entry, status: 'live', withdrawnAt: null, updatedAt: now };
    }

    const row = { id: randomUUID(), status: 'live', publishedAt: now, updatedAt: now, withdrawnAt: null, ...entry };
    await this.#pool.execute(
      `INSERT INTO publications (id, site_id, draft_id, slug, status, article, warnings, published_at, updated_at, withdrawn_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      [
        row.id,
        row.siteId,
        row.draftId ?? null,
        String(row.slug).slice(0, 200),
        row.status,
        JSON.stringify(row.article),
        JSON.stringify(row.warnings ?? []),
        toSql(row.publishedAt),
        toSql(row.updatedAt),
      ],
    );
    return row;
  }

  async list(siteId, { status = 'live' } = {}) {
    const [rows] = status
      ? await this.#pool.execute(
          'SELECT * FROM publications WHERE site_id = ? AND status = ? ORDER BY published_at DESC',
          [siteId, status],
        )
      : await this.#pool.execute('SELECT * FROM publications WHERE site_id = ? ORDER BY published_at DESC', [siteId]);
    return rows.map((row) => this.#toRow(row));
  }

  async getBySlug(siteId, slug) {
    const [rows] = await this.#pool.execute('SELECT * FROM publications WHERE site_id = ? AND slug = ?', [siteId, slug]);
    return rows.length ? this.#toRow(rows[0]) : null;
  }

  async get(siteId, id) {
    const [rows] = await this.#pool.execute('SELECT * FROM publications WHERE site_id = ? AND id = ?', [siteId, id]);
    return rows.length ? this.#toRow(rows[0]) : null;
  }

  async setStatus(siteId, id, status) {
    const current = await this.get(siteId, id);
    if (!current) return null;
    const now = new Date().toISOString();
    await this.#pool.execute('UPDATE publications SET status = ?, withdrawn_at = ?, updated_at = ? WHERE id = ?', [
      status,
      status === 'withdrawn' ? toSql(now) : null,
      toSql(now),
      id,
    ]);
    return { ...current, status, withdrawnAt: status === 'withdrawn' ? now : null, updatedAt: now };
  }

  async setLiveCheck(siteId, id, check) {
    const current = await this.get(siteId, id);
    if (!current) return null;
    await this.#pool.execute(
      `UPDATE publications
          SET live_status = ?, live_url = ?, live_http_status = ?, live_detail = ?, live_checked_at = ?
        WHERE id = ? AND site_id = ?`,
      [
        check.status,
        check.url ? String(check.url).slice(0, 2048) : null,
        check.httpStatus ?? null,
        check.detail ? String(check.detail).slice(0, 500) : null,
        toSql(check.checkedAt),
        id,
        siteId,
      ],
    );
    return { ...current, live: { ...check } };
  }

  #toRow(row) {
    return {
      id: row.id,
      siteId: row.site_id,
      draftId: row.draft_id,
      slug: row.slug,
      status: row.status,
      article: parseJson(row.article, null),
      warnings: parseJson(row.warnings, []),
      publishedAt: toIso(row.published_at),
      updatedAt: toIso(row.updated_at),
      withdrawnAt: toIso(row.withdrawn_at),
      live: liveFrom(row),
    };
  }
}

let active = new MemoryPublicationStore();

export function useMySqlPublications(pool) {
  active = new MySqlPublicationStore(pool);
}

export const publicationStore = {
  upsert: (entry) => active.upsert(entry),
  list: (siteId, options) => active.list(siteId, options),
  getBySlug: (siteId, slug) => active.getBySlug(siteId, slug),
  get: (siteId, id) => active.get(siteId, id),
  setStatus: (siteId, id, status) => active.setStatus(siteId, id, status),
  setLiveCheck: (siteId, id, check) => active.setLiveCheck(siteId, id, check),
};

export { MemoryPublicationStore };
