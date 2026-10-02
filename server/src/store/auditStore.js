import { randomUUID } from 'node:crypto';

/**
 * The audit trail: who (a person, an agent or the scheduler) did what, to what, with what result.
 *
 * Append-only by construction — there is no update and no delete here. Rows are written through
 * `services/audit`, which shapes and redacts them; this module only stores and reads.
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

const MAX_LIMIT = 500;
const clampLimit = (limit) => Math.min(Math.max(Number(limit) || 100, 1), MAX_LIMIT);

const rowToEvent = (row) => ({
  id: row.id,
  siteId: row.site_id,
  actorType: row.actor_type,
  actorId: row.actor_id,
  actorName: row.actor_name,
  agent: row.agent,
  action: row.action,
  entityType: row.entity_type,
  entityId: row.entity_id,
  platform: row.platform,
  summary: row.summary,
  details: parseJson(row.details, null),
  result: row.result,
  error: row.error,
  createdAt: toIso(row.created_at),
});

/** Filters shared by both stores, so the in-memory one answers the same question the SQL one does. */
const matches = (event, { siteId, entityType, entityId }) =>
  (siteId === undefined || event.siteId === siteId) &&
  (!entityType || event.entityType === entityType) &&
  (!entityId || event.entityId === entityId);

class MemoryAuditStore {
  #rows = [];

  async append(event) {
    const row = { id: randomUUID(), createdAt: new Date().toISOString(), ...event };
    this.#rows.push(row);
    return row;
  }

  async list({ siteId, entityType = null, entityId = null, limit = 100 } = {}) {
    return this.#rows
      .filter((event) => matches(event, { siteId, entityType, entityId }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, clampLimit(limit));
  }
}

class MySqlAuditStore {
  #pool;

  constructor(pool) {
    this.#pool = pool;
  }

  async append(event) {
    const row = { id: randomUUID(), createdAt: new Date().toISOString(), ...event };
    await this.#pool.execute(
      `INSERT INTO audit_events
         (id, site_id, actor_type, actor_id, actor_name, agent, action, entity_type, entity_id, platform,
          summary, details, result, error, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.siteId ?? null,
        row.actorType,
        row.actorId ?? null,
        row.actorName ?? null,
        row.agent ?? null,
        row.action,
        row.entityType ?? null,
        row.entityId ?? null,
        row.platform ?? null,
        row.summary ?? null,
        row.details == null ? null : JSON.stringify(row.details),
        row.result ?? 'ok',
        row.error ?? null,
        toSql(row.createdAt),
      ],
    );
    return row;
  }

  /**
   * Newest first. Sorted by an indexed column and with no large JSON in play (details are small by
   * construction), so this ORDER BY does not hit the sort-buffer problem the crawl tables have.
   */
  async list({ siteId, entityType = null, entityId = null, limit = 100 } = {}) {
    const where = [];
    const params = [];
    if (siteId !== undefined) {
      where.push(siteId === null ? 'site_id IS NULL' : 'site_id = ?');
      if (siteId !== null) params.push(siteId);
    }
    if (entityType) {
      where.push('entity_type = ?');
      params.push(entityType);
    }
    if (entityId) {
      where.push('entity_id = ?');
      params.push(entityId);
    }
    // LIMIT is inlined: mysql2's execute() rejects a bound LIMIT on some server versions
    const [rows] = await this.#pool.execute(
      `SELECT * FROM audit_events ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY created_at DESC LIMIT ${clampLimit(limit)}`,
      params,
    );
    return rows.map(rowToEvent);
  }
}

let active = new MemoryAuditStore();

export function useMySqlAudit(pool) {
  active = new MySqlAuditStore(pool);
}

export const auditStore = {
  append: (event) => active.append(event),
  list: (filters) => active.list(filters),
};

export { MemoryAuditStore };
