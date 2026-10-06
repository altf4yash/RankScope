/**
 * App settings saved from the App settings screen (migration 016). One row per setting that has been
 * saved; a setting with no row falls back to server/.env. Secrets arrive here already sealed by the
 * vault: this store never sees a key in clear.
 *
 *   { key, value, secret, updatedBy, updatedAt }   value: a JSON string, or the sealed string
 */

const toIso = (value) => (value ? new Date(value).toISOString() : null);
const toSql = (iso) => new Date(iso).toISOString().slice(0, 23).replace('T', ' ');

const fromRow = (row) => row && { key: row.setting_key, value: row.value, secret: Boolean(row.is_secret), updatedBy: row.updated_by ?? null, updatedAt: toIso(row.updated_at) };

class MemorySettingsStore {
  #rows = new Map();

  async list() {
    return [...this.#rows.values()].map((row) => ({ ...row }));
  }
  async set(key, { value, secret, updatedBy = null }) {
    const row = { key, value, secret: Boolean(secret), updatedBy, updatedAt: new Date().toISOString() };
    this.#rows.set(key, row);
    return { ...row };
  }
  async remove(key) {
    return this.#rows.delete(key);
  }
}

class MySqlSettingsStore {
  #pool;
  constructor(pool) {
    this.#pool = pool;
  }
  async list() {
    const [rows] = await this.#pool.execute('SELECT * FROM app_settings');
    return rows.map(fromRow);
  }
  async set(key, { value, secret, updatedBy = null }) {
    const now = new Date().toISOString();
    await this.#pool.execute(
      `INSERT INTO app_settings (setting_key, value, is_secret, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE value = VALUES(value), is_secret = VALUES(is_secret), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)`,
      [key, value, secret ? 1 : 0, updatedBy, toSql(now)],
    );
    return { key, value, secret: Boolean(secret), updatedBy, updatedAt: now };
  }
  async remove(key) {
    const [result] = await this.#pool.execute('DELETE FROM app_settings WHERE setting_key = ?', [key]);
    return result.affectedRows === 1;
  }
}

let active = new MemorySettingsStore();

export function useMySqlSettings(pool) {
  active = new MySqlSettingsStore(pool);
}

/** For tests: a fresh in-memory store. */
export function _resetSettings() {
  active = new MemorySettingsStore();
}

export const settingsStore = new Proxy({}, { get: (_target, name) => (...args) => active[name](...args) });
