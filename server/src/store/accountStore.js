import { randomUUID } from 'node:crypto';
import { normalizeUsername } from './userStore.js';

/**
 * Accounts for sign-in inside the app (IDENTITY_MODE=app): users with their password hash and status,
 * sessions and one-use links (invites, password resets). Migrations 015, 016 (must_change_password) and 037 (access: modules × level × sites, see services/auth/access.js).
 *
 * Tokens are never stored: sessions and links are looked up by the SHA-256 of their token, which
 * `services/auth` computes. Password hashes never leave this store except to `services/auth`.
 */

const toIso = (value) => (value ? new Date(value).toISOString() : null);
const toSql = (iso) => (iso ? new Date(iso).toISOString().slice(0, 23).replace('T', ' ') : null);
// mysql2 hands back a JSON column parsed; a string (an older driver, or memory) is parsed here
const fromJson = (value) => {
  if (value == null) return null;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
};
const toJson = (value) => (value == null ? null : JSON.stringify(value));

const userFromRow = (row) =>
  row && {
    id: row.id,
    username: row.username,
    displayName: row.display_name ?? null,
    email: row.email ?? null,
    role: row.role,
    access: fromJson(row.access),
    status: row.status ?? 'active',
    passwordHash: row.password_hash ?? null,
    failedLogins: Number(row.failed_logins ?? 0),
    lockedUntil: toIso(row.locked_until),
    passwordChangedAt: toIso(row.password_changed_at),
    mustChangePassword: Boolean(row.must_change_password),
    createdAt: toIso(row.created_at),
    lastSeenAt: toIso(row.last_seen_at),
  };

const sessionFromRow = (row) =>
  row && { id: row.id, tokenHash: row.token_hash, userId: row.user_id, ip: row.ip, userAgent: row.user_agent, createdAt: toIso(row.created_at), lastSeenAt: toIso(row.last_seen_at), expiresAt: toIso(row.expires_at) };

const inviteFromRow = (row) =>
  row && { id: row.id, tokenHash: row.token_hash, kind: row.kind, userId: row.user_id, email: row.email, role: row.role, access: fromJson(row.access), createdBy: row.created_by, createdAt: toIso(row.created_at), expiresAt: toIso(row.expires_at), usedAt: toIso(row.used_at) };

const USER_COLUMNS = { displayName: 'display_name', email: 'email', role: 'role', access: 'access', status: 'status', passwordHash: 'password_hash', failedLogins: 'failed_logins', lockedUntil: 'locked_until', passwordChangedAt: 'password_changed_at', mustChangePassword: 'must_change_password', lastSeenAt: 'last_seen_at' };
const DATETIMES = new Set(['lockedUntil', 'passwordChangedAt', 'lastSeenAt']);

class MemoryAccountStore {
  #users = new Map();
  #sessions = new Map();
  #invites = new Map();

  async findUser(username) {
    const key = normalizeUsername(username);
    return [...this.#users.values()].find((user) => user.username === key) ?? null;
  }
  async getUser(id) {
    return this.#users.get(id) ?? null;
  }
  async listUsers() {
    return [...this.#users.values()].sort((a, b) => a.username.localeCompare(b.username));
  }
  async createUser({ username, displayName = null, email = null, role, access = null, passwordHash = null, mustChangePassword = false }) {
    const now = new Date().toISOString();
    const user = { id: randomUUID(), username: normalizeUsername(username), displayName, email, role, access, status: 'active', passwordHash, failedLogins: 0, lockedUntil: null, passwordChangedAt: passwordHash ? now : null, mustChangePassword, createdAt: now, lastSeenAt: null };
    this.#users.set(user.id, user);
    return user;
  }
  async updateUser(id, patch) {
    const user = this.#users.get(id);
    if (!user) return null;
    Object.assign(user, Object.fromEntries(Object.entries(patch).filter(([key]) => key in USER_COLUMNS)));
    return user;
  }
  async createSession(session) {
    const row = { id: randomUUID(), ...session };
    this.#sessions.set(row.tokenHash, row);
    return row;
  }
  async findSession(tokenHash) {
    return this.#sessions.get(tokenHash) ?? null;
  }
  async touchSession(tokenHash, { lastSeenAt, expiresAt }) {
    const row = this.#sessions.get(tokenHash);
    if (row) Object.assign(row, { lastSeenAt, expiresAt });
  }
  async deleteSession(tokenHash) {
    this.#sessions.delete(tokenHash);
  }
  async deleteSessionsFor(userId) {
    for (const [hash, row] of this.#sessions) if (row.userId === userId) this.#sessions.delete(hash);
  }
  async createInvite(invite) {
    const row = { id: randomUUID(), usedAt: null, ...invite };
    this.#invites.set(row.id, row);
    return row;
  }
  async findInvite(tokenHash) {
    return [...this.#invites.values()].find((row) => row.tokenHash === tokenHash) ?? null;
  }
  async listInvites() {
    return [...this.#invites.values()];
  }
  async useInvite(id) {
    const row = this.#invites.get(id);
    // One use: a second claim of the same link finds it used
    if (!row || row.usedAt) return false;
    row.usedAt = new Date().toISOString();
    return true;
  }
  async deleteInvite(id) {
    return this.#invites.delete(id);
  }
}

class MySqlAccountStore {
  #pool;
  constructor(pool) {
    this.#pool = pool;
  }
  async #one(sql, params) {
    const [rows] = await this.#pool.execute(sql, params);
    return rows[0] ?? null;
  }
  async findUser(username) {
    return userFromRow(await this.#one('SELECT * FROM users WHERE username = ?', [normalizeUsername(username)]));
  }
  async getUser(id) {
    return userFromRow(await this.#one('SELECT * FROM users WHERE id = ?', [id]));
  }
  async listUsers() {
    const [rows] = await this.#pool.execute('SELECT * FROM users');
    return rows.map(userFromRow).sort((a, b) => a.username.localeCompare(b.username));
  }
  async createUser({ username, displayName = null, email = null, role, access = null, passwordHash = null, mustChangePassword = false }) {
    const id = randomUUID();
    const now = new Date().toISOString();
    await this.#pool.execute(
      'INSERT INTO users (id, username, display_name, email, role, access, password_hash, status, failed_logins, password_changed_at, must_change_password, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)',
      [id, normalizeUsername(username), displayName, email, role, toJson(access), passwordHash, 'active', passwordHash ? toSql(now) : null, mustChangePassword ? 1 : 0, toSql(now)],
    );
    return this.getUser(id);
  }
  async updateUser(id, patch) {
    const entries = Object.entries(patch).filter(([key]) => key in USER_COLUMNS);
    if (entries.length) {
      await this.#pool.execute(`UPDATE users SET ${entries.map(([key]) => `${USER_COLUMNS[key]} = ?`).join(', ')} WHERE id = ?`, [...entries.map(([key, value]) => (DATETIMES.has(key) ? toSql(value) : key === 'mustChangePassword' ? (value ? 1 : 0) : key === 'access' ? toJson(value) : value)), id]);
    }
    return this.getUser(id);
  }
  async createSession({ tokenHash, userId, ip = null, userAgent = null, createdAt, lastSeenAt, expiresAt }) {
    const id = randomUUID();
    await this.#pool.execute('INSERT INTO user_sessions (id, token_hash, user_id, ip, user_agent, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [id, tokenHash, userId, ip, userAgent, toSql(createdAt), toSql(lastSeenAt), toSql(expiresAt)]);
    return { id, tokenHash, userId, ip, userAgent, createdAt, lastSeenAt, expiresAt };
  }
  async findSession(tokenHash) {
    return sessionFromRow(await this.#one('SELECT * FROM user_sessions WHERE token_hash = ?', [tokenHash]));
  }
  async touchSession(tokenHash, { lastSeenAt, expiresAt }) {
    await this.#pool.execute('UPDATE user_sessions SET last_seen_at = ?, expires_at = ? WHERE token_hash = ?', [toSql(lastSeenAt), toSql(expiresAt), tokenHash]);
  }
  async deleteSession(tokenHash) {
    await this.#pool.execute('DELETE FROM user_sessions WHERE token_hash = ?', [tokenHash]);
  }
  async deleteSessionsFor(userId) {
    await this.#pool.execute('DELETE FROM user_sessions WHERE user_id = ?', [userId]);
  }
  async createInvite({ tokenHash, kind, userId = null, email = null, role, access = null, createdBy = null, createdAt, expiresAt }) {
    const id = randomUUID();
    await this.#pool.execute('INSERT INTO user_invites (id, token_hash, kind, user_id, email, role, access, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, tokenHash, kind, userId, email, role, toJson(access), createdBy, toSql(createdAt), toSql(expiresAt)]);
    return { id, tokenHash, kind, userId, email, role, access, createdBy, createdAt, expiresAt, usedAt: null };
  }
  async findInvite(tokenHash) {
    return inviteFromRow(await this.#one('SELECT * FROM user_invites WHERE token_hash = ?', [tokenHash]));
  }
  async listInvites() {
    const [rows] = await this.#pool.execute('SELECT * FROM user_invites');
    return rows.map(inviteFromRow);
  }
  async useInvite(id) {
    // Compare-and-set: two people pressing the same link cannot both use it
    const [result] = await this.#pool.execute('UPDATE user_invites SET used_at = ? WHERE id = ? AND used_at IS NULL', [toSql(new Date().toISOString()), id]);
    return result.affectedRows === 1;
  }
  async deleteInvite(id) {
    const [result] = await this.#pool.execute('DELETE FROM user_invites WHERE id = ?', [id]);
    return result.affectedRows === 1;
  }
}

let active = new MemoryAccountStore();

export function useMySqlAccounts(pool) {
  active = new MySqlAccountStore(pool);
}

/** For tests: a fresh in-memory store. */
export function _resetAccounts() {
  active = new MemoryAccountStore();
}

export const accountStore = new Proxy({}, { get: (_target, name) => (...args) => active[name](...args) });
