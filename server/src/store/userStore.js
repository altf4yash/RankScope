import { randomUUID } from 'node:crypto';

/**
 * The people who use the app, as the reverse proxy names them.
 *
 * Authentication belongs to the proxy (Apache Basic auth on the deployed copy), so this store holds no
 * credentials at all. A user row is created the first time a username is seen, which gives every later
 * approval and audit event a stable id to point at instead of a free-text name.
 */

export const ROLES = ['admin', 'approver', 'editor', 'viewer'];

const toIso = (value) => (value ? new Date(value).toISOString() : null);
const toSql = (iso) => new Date(iso).toISOString().slice(0, 23).replace('T', ' ');

const rowToUser = (row) =>
  row && {
    id: row.id,
    username: row.username,
    displayName: row.display_name ?? null,
    email: row.email ?? null,
    role: row.role,
    createdAt: toIso(row.created_at),
    lastSeenAt: toIso(row.last_seen_at),
  };

/** Usernames compare case-insensitively: "Dev2" and "dev2" signing in through the proxy are one person. */
export const normalizeUsername = (value) => String(value ?? '').trim().toLowerCase().slice(0, 190);

class MemoryUserStore {
  #rows = new Map();

  async touch(username) {
    const key = normalizeUsername(username);
    const now = new Date().toISOString();
    const existing = this.#rows.get(key);
    if (existing) {
      existing.lastSeenAt = now;
      return existing;
    }
    const row = { id: randomUUID(), username: key, displayName: null, email: null, role: 'admin', createdAt: now, lastSeenAt: now };
    this.#rows.set(key, row);
    return row;
  }

  async list() {
    return [...this.#rows.values()].sort((a, b) => a.username.localeCompare(b.username));
  }
}

class MySqlUserStore {
  #pool;

  constructor(pool) {
    this.#pool = pool;
  }

  /** Creates the user on first sight, otherwise records that they were seen. */
  async touch(username) {
    const key = normalizeUsername(username);
    const now = new Date().toISOString();
    await this.#pool.execute(
      `INSERT INTO users (id, username, role, created_at, last_seen_at) VALUES (?, ?, 'admin', ?, ?)
       ON DUPLICATE KEY UPDATE last_seen_at = VALUES(last_seen_at)`,
      [randomUUID(), key, toSql(now), toSql(now)],
    );
    const [rows] = await this.#pool.execute('SELECT * FROM users WHERE username = ?', [key]);
    return rowToUser(rows[0]);
  }

  async list() {
    const [rows] = await this.#pool.execute('SELECT * FROM users');
    return rows.map(rowToUser).sort((a, b) => a.username.localeCompare(b.username));
  }
}

let active = new MemoryUserStore();

export function useMySqlUsers(pool) {
  active = new MySqlUserStore(pool);
}

export const userStore = {
  touch: (username) => active.touch(username),
  list: () => active.list(),
};

export { MemoryUserStore };
