import { HttpError } from '../utils/errors.js';

/**
 * Which category a site is competing in first.
 *
 * At most one row per site, and no row is a valid state — it means "compete in everything", which is
 * what every site did before this existed. Kept in its own table rather than as a column on `sites`
 * because the schema is applied with `CREATE TABLE IF NOT EXISTS` and nothing runs migrations, so a
 * new column would never appear on a database that already has the table.
 */

const parseJson = (value, fallback) => {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

const toIso = (value) => (value ? new Date(value).toISOString() : null);
const toSql = (iso) => new Date(iso).toISOString().slice(0, 23).replace('T', ' ');

const rowToFocus = (row) =>
  row && {
    siteId: row.site_id,
    category: row.category,
    terms: parseJson(row.terms, {}),
    startedAt: toIso(row.started_at),
    updatedAt: toIso(row.updated_at),
  };

/**
 * Validates a focus against the site's own categories.
 *
 * A focus on a category the site does not sell would silently demote every real gap, so this is a
 * 400 rather than a shrug. `null` clears it.
 */
export function parseFocusInput(body = {}, site) {
  if (body.category == null || body.category === '') return null;

  const category = String(body.category).trim();
  const allowed = site.categories ?? [];
  const match = allowed.find((entry) => entry.toLowerCase() === category.toLowerCase());
  if (!match) {
    throw new HttpError(
      400,
      allowed.length
        ? `"${category}" is not one of this site's categories (${allowed.join(', ')})`
        : 'Add categories to the site before choosing a focus category',
    );
  }

  const terms = body.terms ?? null;
  if (terms != null && (typeof terms !== 'object' || Array.isArray(terms))) {
    throw new HttpError(400, '"terms" must be an object of { category: [term, …] }');
  }

  return {
    // Stored as the site spells it, so the UI and the prompts read the same word
    category: match,
    terms: terms
      ? Object.fromEntries(
          Object.entries(terms).map(([key, list]) => [
            String(key).toLowerCase(),
            [].concat(list ?? []).map((term) => String(term).trim().toLowerCase()).filter(Boolean).slice(0, 50),
          ]),
        )
      : {},
  };
}

class MemoryFocusStore {
  #rows = new Map();

  async get(siteId) {
    return this.#rows.get(siteId) ?? null;
  }

  async set(siteId, input) {
    const now = new Date().toISOString();
    const existing = this.#rows.get(siteId);
    // Changing the terms is not a new run at the category, so `startedAt` only resets on a new one
    const startedAt = existing && existing.category === input.category ? existing.startedAt : now;
    const row = { siteId, ...input, startedAt, updatedAt: now };
    this.#rows.set(siteId, row);
    return row;
  }

  async clear(siteId) {
    return this.#rows.delete(siteId);
  }
}

class MySqlFocusStore {
  #pool;

  constructor(pool) {
    this.#pool = pool;
  }

  async get(siteId) {
    const [rows] = await this.#pool.execute('SELECT * FROM site_focus WHERE site_id = ?', [siteId]);
    return rowToFocus(rows[0]) ?? null;
  }

  async set(siteId, input) {
    const now = new Date().toISOString();
    const existing = await this.get(siteId);
    const startedAt = existing && existing.category === input.category ? existing.startedAt : now;

    await this.#pool.execute(
      `INSERT INTO site_focus (site_id, category, terms, started_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE category = VALUES(category), terms = VALUES(terms),
                               started_at = VALUES(started_at), updated_at = VALUES(updated_at)`,
      [siteId, input.category, JSON.stringify(input.terms ?? {}), toSql(startedAt), toSql(now)],
    );
    return { siteId, ...input, startedAt, updatedAt: now };
  }

  async clear(siteId) {
    const [result] = await this.#pool.execute('DELETE FROM site_focus WHERE site_id = ?', [siteId]);
    return result.affectedRows > 0;
  }
}

let active = new MemoryFocusStore();

/** Called by `initStore()` once it knows whether MySQL won. */
export function useMySqlFocus(pool) {
  active = new MySqlFocusStore(pool);
}

export const focusStore = {
  get: (siteId) => active.get(siteId),
  set: (siteId, input) => active.set(siteId, input),
  clear: (siteId) => active.clear(siteId),
};

export { MemoryFocusStore, MySqlFocusStore };
