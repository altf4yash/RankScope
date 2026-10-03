import { randomUUID } from 'node:crypto';

/**
 * A declared table, with the in-memory and MySQL implementations every store here needs.
 *
 * The older stores each hand-write both classes, which is fine for one table and repetitive for the
 * five the marketing planner needs. A spec names each field's column and type once; both backends
 * read it, so they cannot drift apart on how a date or a JSON column round-trips.
 *
 * Deliberately small: equality filters, one optional range, and sorting done in Node. Sorting in
 * Node is on purpose — `ORDER BY` next to a large JSON column is what overflowed MySQL's sort buffer
 * twice in this codebase, and these tables are small per site.
 *
 * Types: string (default) | number | bool | json | date ('YYYY-MM-DD') | datetime (ISO string).
 */

const toSqlDatetime = (iso) => new Date(iso).toISOString().slice(0, 23).replace('T', ' ');

function toDb(value, type) {
  if (value == null) return null;
  switch (type) {
    case 'json':
      return JSON.stringify(value);
    case 'bool':
      return value ? 1 : 0;
    case 'datetime':
      return toSqlDatetime(value);
    case 'date':
      return String(value).slice(0, 10);
    default:
      return value;
  }
}

function fromDb(value, type, fallback = null) {
  if (value == null) return fallback;
  switch (type) {
    case 'json':
      if (typeof value !== 'string') return value;
      try {
        return JSON.parse(value);
      } catch {
        return fallback;
      }
    case 'bool':
      return Boolean(value);
    case 'number':
      return Number(value);
    case 'datetime':
      // A zone-less SQL string is UTC here; `new Date('2026-10-02 06:00:00')` would read it as local time
      return new Date(typeof value === 'string' && !/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? `${value.replace(' ', 'T')}Z` : value).toISOString();
    case 'date':
      // The pool reads in UTC (`timezone: 'Z'`), so a DATE arrives as UTC midnight of the right day
      return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
    default:
      return value;
  }
}

/** Memory rows go through the same conversions, so a test on memory proves the MySQL shape too. */
const roundTrip = (row, fields) =>
  Object.fromEntries(
    Object.entries(fields).map(([name, field]) => [name, fromDb(toDb(row[name], field.type), field.type, field.fallback ?? null)]),
  );

function matches(row, filter) {
  return Object.entries(filter).every(([name, wanted]) => {
    if (wanted === undefined) return true;
    if (Array.isArray(wanted)) return wanted.includes(row[name]);
    return wanted === null ? row[name] == null : row[name] === wanted;
  });
}

const inRange = (row, range) =>
  !range || ((range.from == null || row[range.field] >= range.from) && (range.to == null || row[range.field] <= range.to));

function stamp(row, fields, { creating }) {
  const now = new Date().toISOString();
  const out = { ...row };
  if (creating && fields.id && !out.id) out.id = randomUUID();
  if (creating && fields.createdAt && !out.createdAt) out.createdAt = now;
  if (fields.updatedAt) out.updatedAt = now;
  return out;
}

class MemoryTable {
  #spec;
  #rows = new Map();

  constructor(spec) {
    this.#spec = spec;
  }

  async insert(row) {
    const full = roundTrip(stamp(row, this.#spec.fields, { creating: true }), this.#spec.fields);
    this.#rows.set(full.id, full);
    return { ...full };
  }

  async insertMany(rows) {
    const out = [];
    for (const row of rows) out.push(await this.insert(row));
    return out;
  }

  async get(siteId, id) {
    const row = this.#rows.get(id);
    return row && row.siteId === siteId ? { ...row } : null;
  }

  async find(filter = {}, { range = null } = {}) {
    return [...this.#rows.values()].filter((row) => matches(row, filter) && inRange(row, range)).map((row) => ({ ...row }));
  }

  async update(siteId, id, patch) {
    const row = this.#rows.get(id);
    if (!row || row.siteId !== siteId) return null;
    const next = roundTrip(stamp({ ...row, ...patch, id: row.id, siteId: row.siteId }, this.#spec.fields, { creating: false }), this.#spec.fields);
    this.#rows.set(id, next);
    return { ...next };
  }

  async updateIf(siteId, id, expected, patch) {
    const row = this.#rows.get(id);
    if (!row || row.siteId !== siteId || !matches(row, expected)) return null;
    return this.update(siteId, id, patch);
  }

  async remove(siteId, id) {
    const row = this.#rows.get(id);
    return row && row.siteId === siteId ? this.#rows.delete(id) : false;
  }

  async removeWhere(filter) {
    let count = 0;
    for (const [id, row] of this.#rows) {
      if (matches(row, filter)) {
        this.#rows.delete(id);
        count += 1;
      }
    }
    return count;
  }
}

class MySqlTable {
  #pool;
  #spec;

  constructor(pool, spec) {
    this.#pool = pool;
    this.#spec = spec;
  }

  get #fields() {
    return this.#spec.fields;
  }

  #column(name) {
    const field = this.#fields[name];
    if (!field) throw new Error(`${this.#spec.table}: unknown field "${name}"`);
    return field.column;
  }

  #fromRow(row) {
    return Object.fromEntries(
      Object.entries(this.#fields)
        .filter(([, field]) => field.column in row)
        .map(([name, field]) => [name, fromDb(row[field.column], field.type, field.fallback ?? null)]),
    );
  }

  #where(filter, range) {
    const clauses = [];
    const params = [];
    for (const [name, wanted] of Object.entries(filter)) {
      if (wanted === undefined) continue;
      const column = this.#column(name);
      const { type } = this.#fields[name];
      if (Array.isArray(wanted)) {
        if (!wanted.length) {
          clauses.push('1 = 0');
          continue;
        }
        clauses.push(`${column} IN (${wanted.map(() => '?').join(', ')})`);
        params.push(...wanted.map((value) => toDb(value, type)));
      } else if (wanted === null) {
        clauses.push(`${column} IS NULL`);
      } else {
        clauses.push(`${column} = ?`);
        params.push(toDb(wanted, type));
      }
    }
    if (range) {
      const column = this.#column(range.field);
      const { type } = this.#fields[range.field];
      if (range.from != null) {
        clauses.push(`${column} >= ?`);
        params.push(toDb(range.from, type));
      }
      if (range.to != null) {
        clauses.push(`${column} <= ?`);
        params.push(toDb(range.to, type));
      }
    }
    return { sql: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
  }

  async insert(row) {
    const [inserted] = await this.insertMany([row]);
    return inserted;
  }

  async insertMany(rows) {
    if (!rows.length) return [];
    const names = Object.keys(this.#fields);
    const stamped = rows.map((row) => stamp(row, this.#fields, { creating: true }));
    const placeholders = stamped.map(() => `(${names.map(() => '?').join(', ')})`).join(', ');
    const params = stamped.flatMap((row) => names.map((name) => toDb(row[name], this.#fields[name].type)));
    await this.#pool.query(
      `INSERT INTO ${this.#spec.table} (${names.map((name) => this.#column(name)).join(', ')}) VALUES ${placeholders}`,
      params,
    );
    return stamped.map((row) => roundTrip(row, this.#fields));
  }

  async get(siteId, id) {
    const [rows] = await this.#pool.query(`SELECT * FROM ${this.#spec.table} WHERE ${this.#column('id')} = ? AND ${this.#column('siteId')} = ?`, [id, siteId]);
    return rows.length ? this.#fromRow(rows[0]) : null;
  }

  /** `fields` limits the columns read, which is how a list skips its JSON blobs. */
  async find(filter = {}, { range = null, fields = null } = {}) {
    const { sql, params } = this.#where(filter, range);
    const columns = fields ? fields.map((name) => this.#column(name)).join(', ') : '*';
    const [rows] = await this.#pool.query(`SELECT ${columns} FROM ${this.#spec.table} ${sql}`, params);
    return rows.map((row) => this.#fromRow(row));
  }

  async update(siteId, id, patch) {
    const current = await this.get(siteId, id);
    if (!current) return null;
    const next = stamp({ ...current, ...patch, id: current.id, siteId: current.siteId }, this.#fields, { creating: false });
    const names = Object.keys(this.#fields).filter((name) => name !== 'id' && name !== 'siteId' && name !== 'createdAt');
    await this.#pool.query(
      `UPDATE ${this.#spec.table} SET ${names.map((name) => `${this.#column(name)} = ?`).join(', ')}
        WHERE ${this.#column('id')} = ? AND ${this.#column('siteId')} = ?`,
      [...names.map((name) => toDb(next[name], this.#fields[name].type)), id, siteId],
    );
    return roundTrip(next, this.#fields);
  }

  /**
   * Compare-and-set: applies `patch` only while the row still matches `expected` (an equality filter),
   * and returns null when it no longer does. Only the patched columns are written, in one statement,
   * so two processes claiming the same row cannot both win — which is what a publisher needs.
   */
  async updateIf(siteId, id, expected, patch) {
    const { sql, params } = this.#where({ id, siteId, ...expected }, null);
    const values = stamp(patch, this.#fields, { creating: false });
    const names = Object.keys(values).filter((name) => this.#fields[name] && !['id', 'siteId', 'createdAt'].includes(name));
    const [result] = await this.#pool.query(
      `UPDATE ${this.#spec.table} SET ${names.map((name) => `${this.#column(name)} = ?`).join(', ')} ${sql}`,
      [...names.map((name) => toDb(values[name], this.#fields[name].type)), ...params],
    );
    return result.affectedRows > 0 ? this.get(siteId, id) : null;
  }

  async remove(siteId, id) {
    const [result] = await this.#pool.query(
      `DELETE FROM ${this.#spec.table} WHERE ${this.#column('id')} = ? AND ${this.#column('siteId')} = ?`,
      [id, siteId],
    );
    return result.affectedRows > 0;
  }

  async removeWhere(filter) {
    const { sql, params } = this.#where(filter, null);
    if (!sql) throw new Error(`${this.#spec.table}: refusing to delete without a filter`);
    const [result] = await this.#pool.query(`DELETE FROM ${this.#spec.table} ${sql}`, params);
    return result.affectedRows;
  }
}

/**
 * @param {{ table: string, fields: Record<string, { column: string, type?: string, fallback?: any }> }} spec
 *   Must declare `id` and `siteId`; `createdAt`/`updatedAt` are stamped when declared.
 */
export function defineTable(spec) {
  for (const required of ['id', 'siteId']) {
    if (!spec.fields[required]) throw new Error(`${spec.table}: a table spec needs an "${required}" field`);
  }
  return {
    spec,
    memory: () => new MemoryTable(spec),
    mysql: (pool) => new MySqlTable(pool, spec),
  };
}
