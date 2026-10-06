import { randomUUID } from 'node:crypto';
import { config } from '../config/index.js';
import { HttpError } from '../utils/errors.js';

/**
 * The `sites` repository — the new root entity.
 *
 * A site carries the context the agent needs to research and write for it: industry, audience,
 * categories and known competitors. tommyandfurry.com (B2C insurance) and regtechapi.in (B2B developer
 * API) need completely different competitors, keywords and tone, so this is per site rather than one
 * global prompt.
 *
 * Backed by the same pool as the job store when MySQL is active; an in-memory map otherwise, so the
 * app still runs without a database.
 */

const JSON_FIELDS = ['categories', 'competitors', 'publish', 'crawlDefaults'];

const COLUMN = {
  categories: 'categories',
  competitors: 'competitors',
  publish: 'publish',
  crawlDefaults: 'crawl_defaults',
};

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

/** Strips protocol, `www.` and any path, so the same site entered three ways is still one site. */
export function normalizeDomain(input) {
  if (!input || typeof input !== 'string') throw new HttpError(400, '"domain" is required');
  const raw = input.trim();
  let host;
  try {
    host = new URL(raw.includes('://') ? raw : `https://${raw}`).hostname;
  } catch {
    throw new HttpError(400, `"${raw}" is not a valid domain`);
  }
  return host.replace(/^www\./i, '').toLowerCase();
}

const asArray = (value, field) => {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new HttpError(400, `"${field}" must be an array`);
  return value.map((entry) => String(entry).trim()).filter(Boolean);
};

/** Validates and normalizes a site payload from the API. */
export function parseSiteInput(body = {}, { partial = false } = {}) {
  const site = {};

  if (body.domain != null || !partial) site.domain = normalizeDomain(body.domain);
  if (body.name != null || !partial) {
    const name = String(body.name ?? '').trim();
    site.name = name || site.domain || '';
    if (!site.name) throw new HttpError(400, '"name" is required');
  }
  if (body.industry !== undefined) site.industry = body.industry ? String(body.industry).trim() : null;
  if (body.audience !== undefined) site.audience = body.audience ? String(body.audience).trim() : null;
  if (body.categories !== undefined) site.categories = asArray(body.categories, 'categories');
  if (body.competitors !== undefined) site.competitors = asArray(body.competitors, 'competitors');
  if (body.publish !== undefined) site.publish = body.publish ?? null;
  if (body.crawlDefaults !== undefined) site.crawlDefaults = parseCrawlDefaults(body.crawlDefaults);

  return site;
}

/** `crawlDefaults` is free-form apart from `maxPages`, which the scheduled crawl trusts. */
function parseCrawlDefaults(value) {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, '"crawlDefaults" must be an object');
  const defaults = { ...value };
  if (defaults.maxPages == null || defaults.maxPages === '') {
    // Blank means "the whole site, up to the server's limit"
    delete defaults.maxPages;
  } else {
    const limit = config.crawler.maxPagesLimit;
    const pages = Number(defaults.maxPages);
    if (!Number.isInteger(pages) || pages < 1 || pages > limit) {
      throw new HttpError(400, `"Pages per crawl" must be a whole number from 1 to ${limit}`);
    }
    defaults.maxPages = pages;
  }
  return defaults;
}

const withDefaults = (site) => ({
  industry: null,
  audience: null,
  categories: [],
  competitors: [],
  publish: null,
  crawlDefaults: null,
  ...site,
});

/** In-memory fallback so the app runs without MySQL. */
class MemorySiteStore {
  #sites = new Map();

  async create(input) {
    if ([...this.#sites.values()].some((site) => site.domain === input.domain)) {
      throw new HttpError(409, `Site "${input.domain}" already exists`);
    }
    const now = new Date().toISOString();
    const site = withDefaults({ id: randomUUID(), ...input, createdAt: now, updatedAt: now });
    this.#sites.set(site.id, site);
    return site;
  }

  async get(id) {
    return this.#sites.get(id) ?? null;
  }

  async findByDomain(domain) {
    return [...this.#sites.values()].find((site) => site.domain === domain) ?? null;
  }

  async list() {
    return [...this.#sites.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  async update(id, patch) {
    const site = this.#sites.get(id);
    if (!site) return null;
    Object.assign(site, patch, { updatedAt: new Date().toISOString() });
    return site;
  }

  async remove(id) {
    this.#secrets.delete(id);
    return this.#sites.delete(id);
  }

  // The publish method's sealed secret (migration 017): never part of the site object
  #secrets = new Map();
  async getPublishSecret(id) {
    return this.#secrets.get(id) ?? null;
  }
  async setPublishSecret(id, sealed) {
    if (sealed == null) this.#secrets.delete(id);
    else this.#secrets.set(id, sealed);
  }
}

class MySqlSiteStore {
  #pool;

  constructor(pool) {
    this.#pool = pool;
  }

  async create(input) {
    if (await this.findByDomain(input.domain)) throw new HttpError(409, `Site "${input.domain}" already exists`);
    const now = new Date().toISOString();
    const site = withDefaults({ id: randomUUID(), ...input, createdAt: now, updatedAt: now });

    await this.#pool.execute(
      `INSERT INTO sites
         (id, domain, name, industry, audience, categories, competitors, publish, crawl_defaults, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        site.id,
        site.domain,
        site.name,
        site.industry,
        site.audience,
        JSON.stringify(site.categories),
        JSON.stringify(site.competitors),
        JSON.stringify(site.publish),
        JSON.stringify(site.crawlDefaults),
        toSql(site.createdAt),
        toSql(site.updatedAt),
      ],
    );
    return site;
  }

  async get(id) {
    const [rows] = await this.#pool.execute('SELECT * FROM sites WHERE id = ?', [id]);
    return rows.length ? this.#toSite(rows[0]) : null;
  }

  async findByDomain(domain) {
    const [rows] = await this.#pool.execute('SELECT * FROM sites WHERE domain = ?', [domain]);
    return rows.length ? this.#toSite(rows[0]) : null;
  }

  async list() {
    const [rows] = await this.#pool.query('SELECT * FROM sites ORDER BY name');
    return rows.map((row) => this.#toSite(row));
  }

  async update(id, patch) {
    const current = await this.get(id);
    if (!current) return null;
    const next = { ...current, ...patch, updatedAt: new Date().toISOString() };

    const columns = {
      domain: next.domain,
      name: next.name,
      industry: next.industry,
      audience: next.audience,
      categories: JSON.stringify(next.categories ?? []),
      competitors: JSON.stringify(next.competitors ?? []),
      publish: JSON.stringify(next.publish ?? null),
      crawl_defaults: JSON.stringify(next.crawlDefaults ?? null),
      updated_at: toSql(next.updatedAt),
    };
    const assignments = Object.keys(columns).map((column) => `${column} = ?`).join(', ');
    await this.#pool.execute(`UPDATE sites SET ${assignments} WHERE id = ?`, [...Object.values(columns), id]);
    return next;
  }

  async remove(id) {
    const [result] = await this.#pool.execute('DELETE FROM sites WHERE id = ?', [id]);
    return result.affectedRows > 0;
  }

  #toSite(row) {
    return {
      id: row.id,
      domain: row.domain,
      name: row.name,
      industry: row.industry,
      audience: row.audience,
      categories: parseJson(row.categories, []),
      competitors: parseJson(row.competitors, []),
      publish: parseJson(row.publish, null),
      crawlDefaults: parseJson(row.crawl_defaults, null),
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
    };
  }

  async getPublishSecret(id) {
    const [rows] = await this.#pool.execute('SELECT publish_secret FROM sites WHERE id = ?', [id]);
    return rows[0]?.publish_secret ?? null;
  }

  async setPublishSecret(id, sealed) {
    await this.#pool.execute('UPDATE sites SET publish_secret = ? WHERE id = ?', [sealed ?? null, id]);
  }
}

let active = new MemorySiteStore();

/** Called by `initStore()` once it knows whether MySQL won. */
export function useMySqlSites(pool) {
  active = new MySqlSiteStore(pool);
}

export const siteStore = {
  // Sealed with the vault by services/publish/adapters; read nowhere else
  getPublishSecret: (id) => active.getPublishSecret(id),
  setPublishSecret: (id, sealed) => active.setPublishSecret(id, sealed),
  create: (input) => active.create(input),
  get: (id) => active.get(id),
  findByDomain: (domain) => active.findByDomain(domain),
  list: () => active.list(),
  update: (id, patch) => active.update(id, patch),
  remove: (id) => active.remove(id),
};

export { JSON_FIELDS, COLUMN, MemorySiteStore, MySqlSiteStore };
