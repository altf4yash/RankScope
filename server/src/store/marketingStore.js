import { randomUUID } from 'node:crypto';
import { emptyProfile } from '../services/marketing/brand/profile.js';

/**
 * Brand intelligence for the marketing agent: one profile per site, plus its offerings, personas and
 * verified facts.
 *
 * Same MySQL-or-memory pattern as every other store. Validation lives in `services/marketing/brand/
 * profile.js`; this module trusts what it is given and only maps rows.
 */

const toIso = (value) => (value ? new Date(value).toISOString() : null);
const toSql = (iso) => new Date(iso).toISOString().slice(0, 23).replace('T', ' ');
const now = () => new Date().toISOString();

const parseJson = (value, fallback) => {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

const json = (value) => (value == null ? null : JSON.stringify(value));

/** Offerings in the order a person arranged them, then oldest first. */
const byOrder = (a, b) => a.sortOrder - b.sortOrder || String(a.createdAt).localeCompare(String(b.createdAt));
const byCreated = (a, b) => String(a.createdAt).localeCompare(String(b.createdAt));

const rowToProfile = (row) => {
  if (!row) return null;
  const empty = emptyProfile(row.site_id);
  return {
    siteId: row.site_id,
    summary: row.summary ?? null,
    positioning: row.positioning ?? null,
    voice: { ...empty.voice, ...parseJson(row.voice, {}) },
    objectives: parseJson(row.objectives, []),
    contentPreferences: { ...empty.contentPreferences, ...parseJson(row.content_preferences, {}) },
    compliance: { ...empty.compliance, ...parseJson(row.compliance, {}) },
    brandTerms: parseJson(row.brand_terms, []),
    version: row.version,
    updatedBy: row.updated_by ?? null,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
};

const rowToOffering = (row) => ({
  id: row.id,
  siteId: row.site_id,
  name: row.name,
  category: row.category ?? null,
  description: row.description ?? null,
  benefits: parseJson(row.benefits, []),
  audience: row.audience ?? null,
  url: row.url ?? null,
  active: Boolean(row.active),
  sortOrder: row.sort_order,
  createdAt: toIso(row.created_at),
  updatedAt: toIso(row.updated_at),
});

const rowToPersona = (row) => ({
  id: row.id,
  siteId: row.site_id,
  name: row.name,
  description: row.description ?? null,
  goals: parseJson(row.goals, []),
  pains: parseJson(row.pains, []),
  objections: parseJson(row.objections, []),
  channels: parseJson(row.channels, []),
  createdAt: toIso(row.created_at),
  updatedAt: toIso(row.updated_at),
});

const rowToFact = (row) => ({
  siteId: row.site_id,
  key: row.fact_key,
  label: row.label,
  value: row.value,
  source: row.source ?? null,
  verifiedBy: row.verified_by ?? null,
  verifiedAt: toIso(row.verified_at),
  createdAt: toIso(row.created_at),
  updatedAt: toIso(row.updated_at),
});

const OFFERING_DEFAULTS = { category: null, description: null, benefits: [], audience: null, url: null, active: true, sortOrder: 0 };
const PERSONA_DEFAULTS = { description: null, goals: [], pains: [], objections: [], channels: [] };

class MemoryMarketingStore {
  #profiles = new Map();
  #offerings = new Map();
  #personas = new Map();
  #facts = new Map();

  async getProfile(siteId) {
    return this.#profiles.get(siteId) ?? null;
  }

  async saveProfile(siteId, profile, { updatedBy = null } = {}) {
    const existing = this.#profiles.get(siteId);
    const stamp = now();
    const row = {
      ...profile,
      siteId,
      version: (existing?.version ?? 0) + 1,
      updatedBy,
      createdAt: existing?.createdAt ?? stamp,
      updatedAt: stamp,
    };
    this.#profiles.set(siteId, row);
    return row;
  }

  async listOfferings(siteId) {
    return [...this.#offerings.values()].filter((row) => row.siteId === siteId).sort(byOrder);
  }

  async getOffering(siteId, id) {
    const row = this.#offerings.get(id);
    return row && row.siteId === siteId ? row : null;
  }

  async createOffering(siteId, input) {
    const stamp = now();
    const row = { ...OFFERING_DEFAULTS, ...input, id: randomUUID(), siteId, createdAt: stamp, updatedAt: stamp };
    this.#offerings.set(row.id, row);
    return row;
  }

  async updateOffering(siteId, id, patch) {
    const row = await this.getOffering(siteId, id);
    if (!row) return null;
    Object.assign(row, patch, { updatedAt: now() });
    return row;
  }

  async removeOffering(siteId, id) {
    return (await this.getOffering(siteId, id)) ? this.#offerings.delete(id) : false;
  }

  async listPersonas(siteId) {
    return [...this.#personas.values()].filter((row) => row.siteId === siteId).sort(byCreated);
  }

  async getPersona(siteId, id) {
    const row = this.#personas.get(id);
    return row && row.siteId === siteId ? row : null;
  }

  async createPersona(siteId, input) {
    const stamp = now();
    const row = { ...PERSONA_DEFAULTS, ...input, id: randomUUID(), siteId, createdAt: stamp, updatedAt: stamp };
    this.#personas.set(row.id, row);
    return row;
  }

  async updatePersona(siteId, id, patch) {
    const row = await this.getPersona(siteId, id);
    if (!row) return null;
    Object.assign(row, patch, { updatedAt: now() });
    return row;
  }

  async removePersona(siteId, id) {
    return (await this.getPersona(siteId, id)) ? this.#personas.delete(id) : false;
  }

  async listFacts(siteId) {
    return [...this.#facts.values()].filter((row) => row.siteId === siteId).sort((a, b) => a.key.localeCompare(b.key));
  }

  async getFact(siteId, key) {
    return this.#facts.get(`${siteId}:${key}`) ?? null;
  }

  async saveFact(siteId, fact) {
    const existing = await this.getFact(siteId, fact.key);
    const stamp = now();
    const row = { ...fact, siteId, createdAt: existing?.createdAt ?? stamp, updatedAt: stamp };
    this.#facts.set(`${siteId}:${fact.key}`, row);
    return row;
  }

  async removeFact(siteId, key) {
    return this.#facts.delete(`${siteId}:${key}`);
  }
}

class MySqlMarketingStore {
  #pool;

  constructor(pool) {
    this.#pool = pool;
  }

  async getProfile(siteId) {
    const [rows] = await this.#pool.execute('SELECT * FROM marketing_profiles WHERE site_id = ?', [siteId]);
    return rowToProfile(rows[0]);
  }

  /** Every save bumps `version`, so content can record which version of the brand it was written to. */
  async saveProfile(siteId, profile, { updatedBy = null } = {}) {
    const stamp = toSql(now());
    await this.#pool.execute(
      `INSERT INTO marketing_profiles
         (site_id, summary, positioning, voice, objectives, content_preferences, compliance, brand_terms,
          version, updated_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         summary = VALUES(summary), positioning = VALUES(positioning), voice = VALUES(voice),
         objectives = VALUES(objectives), content_preferences = VALUES(content_preferences),
         compliance = VALUES(compliance), brand_terms = VALUES(brand_terms),
         version = version + 1, updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`,
      [
        siteId,
        profile.summary ?? null,
        profile.positioning ?? null,
        json(profile.voice),
        json(profile.objectives),
        json(profile.contentPreferences),
        json(profile.compliance),
        json(profile.brandTerms),
        updatedBy,
        stamp,
        stamp,
      ],
    );
    return this.getProfile(siteId);
  }

  async listOfferings(siteId) {
    const [rows] = await this.#pool.execute('SELECT * FROM marketing_offerings WHERE site_id = ?', [siteId]);
    return rows.map(rowToOffering).sort(byOrder);
  }

  async getOffering(siteId, id) {
    const [rows] = await this.#pool.execute('SELECT * FROM marketing_offerings WHERE site_id = ? AND id = ?', [siteId, id]);
    return rows.length ? rowToOffering(rows[0]) : null;
  }

  async createOffering(siteId, input) {
    const row = { ...OFFERING_DEFAULTS, ...input, id: randomUUID(), siteId, createdAt: now(), updatedAt: now() };
    await this.#pool.execute(
      `INSERT INTO marketing_offerings
         (id, site_id, name, category, description, benefits, audience, url, active, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        siteId,
        row.name,
        row.category,
        row.description,
        json(row.benefits),
        row.audience,
        row.url,
        row.active ? 1 : 0,
        row.sortOrder,
        toSql(row.createdAt),
        toSql(row.updatedAt),
      ],
    );
    return row;
  }

  async updateOffering(siteId, id, patch) {
    const current = await this.getOffering(siteId, id);
    if (!current) return null;
    const next = { ...current, ...patch, updatedAt: now() };
    await this.#pool.execute(
      `UPDATE marketing_offerings
          SET name = ?, category = ?, description = ?, benefits = ?, audience = ?, url = ?, active = ?,
              sort_order = ?, updated_at = ?
        WHERE site_id = ? AND id = ?`,
      [
        next.name,
        next.category,
        next.description,
        json(next.benefits),
        next.audience,
        next.url,
        next.active ? 1 : 0,
        next.sortOrder,
        toSql(next.updatedAt),
        siteId,
        id,
      ],
    );
    return next;
  }

  async removeOffering(siteId, id) {
    const [result] = await this.#pool.execute('DELETE FROM marketing_offerings WHERE site_id = ? AND id = ?', [siteId, id]);
    return result.affectedRows > 0;
  }

  async listPersonas(siteId) {
    const [rows] = await this.#pool.execute('SELECT * FROM marketing_personas WHERE site_id = ?', [siteId]);
    return rows.map(rowToPersona).sort(byCreated);
  }

  async getPersona(siteId, id) {
    const [rows] = await this.#pool.execute('SELECT * FROM marketing_personas WHERE site_id = ? AND id = ?', [siteId, id]);
    return rows.length ? rowToPersona(rows[0]) : null;
  }

  async createPersona(siteId, input) {
    const row = { ...PERSONA_DEFAULTS, ...input, id: randomUUID(), siteId, createdAt: now(), updatedAt: now() };
    await this.#pool.execute(
      `INSERT INTO marketing_personas
         (id, site_id, name, description, goals, pains, objections, channels, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        siteId,
        row.name,
        row.description,
        json(row.goals),
        json(row.pains),
        json(row.objections),
        json(row.channels),
        toSql(row.createdAt),
        toSql(row.updatedAt),
      ],
    );
    return row;
  }

  async updatePersona(siteId, id, patch) {
    const current = await this.getPersona(siteId, id);
    if (!current) return null;
    const next = { ...current, ...patch, updatedAt: now() };
    await this.#pool.execute(
      `UPDATE marketing_personas
          SET name = ?, description = ?, goals = ?, pains = ?, objections = ?, channels = ?, updated_at = ?
        WHERE site_id = ? AND id = ?`,
      [
        next.name,
        next.description,
        json(next.goals),
        json(next.pains),
        json(next.objections),
        json(next.channels),
        toSql(next.updatedAt),
        siteId,
        id,
      ],
    );
    return next;
  }

  async removePersona(siteId, id) {
    const [result] = await this.#pool.execute('DELETE FROM marketing_personas WHERE site_id = ? AND id = ?', [siteId, id]);
    return result.affectedRows > 0;
  }

  async listFacts(siteId) {
    const [rows] = await this.#pool.execute('SELECT * FROM brand_facts WHERE site_id = ?', [siteId]);
    return rows.map(rowToFact).sort((a, b) => a.key.localeCompare(b.key));
  }

  async getFact(siteId, key) {
    const [rows] = await this.#pool.execute('SELECT * FROM brand_facts WHERE site_id = ? AND fact_key = ?', [siteId, key]);
    return rows.length ? rowToFact(rows[0]) : null;
  }

  async saveFact(siteId, fact) {
    const stamp = now();
    await this.#pool.execute(
      `INSERT INTO brand_facts (site_id, fact_key, label, value, source, verified_by, verified_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE label = VALUES(label), value = VALUES(value), source = VALUES(source),
         verified_by = VALUES(verified_by), verified_at = VALUES(verified_at), updated_at = VALUES(updated_at)`,
      [
        siteId,
        fact.key,
        fact.label,
        fact.value,
        fact.source ?? null,
        fact.verifiedBy ?? null,
        fact.verifiedAt ? toSql(fact.verifiedAt) : null,
        toSql(stamp),
        toSql(stamp),
      ],
    );
    return this.getFact(siteId, fact.key);
  }

  async removeFact(siteId, key) {
    const [result] = await this.#pool.execute('DELETE FROM brand_facts WHERE site_id = ? AND fact_key = ?', [siteId, key]);
    return result.affectedRows > 0;
  }
}

let active = new MemoryMarketingStore();

export function useMySqlMarketing(pool) {
  active = new MySqlMarketingStore(pool);
}

export const marketingStore = {
  getProfile: (siteId) => active.getProfile(siteId),
  saveProfile: (siteId, profile, options) => active.saveProfile(siteId, profile, options),
  listOfferings: (siteId) => active.listOfferings(siteId),
  getOffering: (siteId, id) => active.getOffering(siteId, id),
  createOffering: (siteId, input) => active.createOffering(siteId, input),
  updateOffering: (siteId, id, patch) => active.updateOffering(siteId, id, patch),
  removeOffering: (siteId, id) => active.removeOffering(siteId, id),
  listPersonas: (siteId) => active.listPersonas(siteId),
  getPersona: (siteId, id) => active.getPersona(siteId, id),
  createPersona: (siteId, input) => active.createPersona(siteId, input),
  updatePersona: (siteId, id, patch) => active.updatePersona(siteId, id, patch),
  removePersona: (siteId, id) => active.removePersona(siteId, id),
  listFacts: (siteId) => active.listFacts(siteId),
  getFact: (siteId, key) => active.getFact(siteId, key),
  saveFact: (siteId, fact) => active.saveFact(siteId, fact),
  removeFact: (siteId, key) => active.removeFact(siteId, key),
};

export { MemoryMarketingStore };
