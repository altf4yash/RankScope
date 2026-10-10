import { config } from '../../config/index.js';
import { settingsStore } from '../../store/settingsStore.js';
import { HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { aiRouting } from '../ai/aiClient.js';
import { recordEvent } from '../audit/index.js';
import { loadServiceAccount, resetServiceAccount, serviceAccountEmail } from '../google/auth.js';
import { isVaultConfigured, open, seal } from '../vault/index.js';
import { GROUPS, getPath, isSecret, maskSecret, parseValue, SECTIONS, setPath, settingByKey, SETTINGS } from './registry.js';

/**
 * App settings saved in the database (App settings screen, admins) on top of server/.env.
 *
 * At startup `loadSettings()` writes every saved value over the matching `config` entry; a save does
 * the same for the settings it changed, and removing one puts the .env value (or the default) back.
 * Secrets are sealed with the vault, the setting's key as associated data, and never leave this
 * module in clear: the list shows "ends in 4f2a" or a service account's email, never the value.
 */

/** What each setting was before anything saved was applied: server/.env, else the built-in default. */
const fallback = new Map(SETTINGS.map((setting) => [setting.key, getPath(config, setting.key)]));

const context = (key) => `setting:${key}`;

function decode(setting, row) {
  return row.secret ? open(row.value, context(setting.key)) : JSON.parse(row.value);
}

function apply(setting, value) {
  setPath(config, setting.key, value);
  if (setting.key === 'google.serviceAccountJson') resetServiceAccount();
}

/** Writes every saved setting over config. Called once at startup, after the store is chosen. Never throws. */
export async function loadSettings() {
  let rows;
  try {
    rows = await settingsStore.list();
  } catch (err) {
    logger.warn(`Settings: could not read saved settings (${err.message}); using server/.env only`);
    return { applied: 0 };
  }
  let applied = 0;
  for (const row of rows) {
    const setting = settingByKey(row.key);
    if (!setting) continue;
    try {
      apply(setting, decode(setting, row));
      applied += 1;
    } catch (err) {
      // Usually VAULT_KEY changed: the saved secret cannot be opened. Say so; .env still applies
      logger.warn(`Settings: "${setting.label}" could not be read (${err.message}); using server/.env for it. Save it again.`);
    }
  }
  if (applied) logger.info(`Settings: ${applied} saved setting(s) applied over server/.env`);
  return { applied };
}

const envSet = (setting) => Boolean(String(process.env[setting.env] ?? '').trim());

/** The settings screen: every setting, where its value comes from, and what may be shown of it. */
export async function listSettings() {
  const rows = new Map((await settingsStore.list()).map((row) => [row.key, row]));
  return {
    vault: isVaultConfigured(),
    // Which provider each kind of job uses right now (the screen's "Which AI does what")
    ai: aiRouting(),
    sections: SECTIONS,
    groups: GROUPS,
    settings: SETTINGS.map((setting) => {
      const row = rows.get(setting.key) ?? null;
      const secret = isSecret(setting);
      const current = getPath(config, setting.key);
      const base = fallback.get(setting.key);
      const hasDefault = !secret && base !== undefined && base !== '' && !envSet(setting);
      const source = row ? 'saved' : envSet(setting) ? 'env' : hasDefault ? 'default' : 'unset';
      // A service account set by GSC_KEY_FILE lives in a file, not in config: show its email
      const shown = secret ? (setting.type === 'serviceAccount' && !current ? (envSet(setting) ? serviceAccountEmail() ?? 'set' : null) : maskSecret(setting, current)) : null;
      return {
        key: setting.key,
        group: setting.group,
        label: setting.label,
        type: setting.type,
        options: setting.options ?? null,
        choices: setting.choices ?? null,
        min: setting.min ?? null,
        max: setting.max ?? null,
        hint: setting.hint ?? null,
        env: setting.env,
        secret,
        source,
        value: secret ? null : current ?? null,
        shown,
        // What removing the saved value goes back to
        fallback: secret ? (envSet(setting) ? 'server/.env' : null) : base ?? null,
        fallbackFrom: envSet(setting) ? 'env' : 'default',
        updatedBy: row?.updatedBy ?? null,
        updatedAt: row?.updatedAt ?? null,
      };
    }),
  };
}

/**
 * Saves the settings in `changes` (`{ key: value }`); `null` or `''` removes a saved value so .env
 * applies again. Everything is checked before anything is saved, so a bad value saves nothing.
 */
export async function saveSettings(actor, changes = {}) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw new HttpError(400, 'Send the settings to change as { key: value }.');
  const plan = [];
  for (const [key, raw] of Object.entries(changes)) {
    const setting = settingByKey(key);
    if (!setting) throw new HttpError(400, `There is no setting "${key}".`);
    if (raw === null || raw === '') {
      plan.push({ setting, remove: true });
      continue;
    }
    let value;
    try {
      value = parseValue(setting, raw);
    } catch (err) {
      throw new HttpError(400, err.message);
    }
    if (isSecret(setting) && !isVaultConfigured()) throw new HttpError(409, 'VAULT_KEY is not set in server/.env, so keys cannot be stored safely. Set it and restart first.');
    plan.push({ setting, value });
  }
  if (!plan.length) return listSettings();

  for (const { setting, value, remove } of plan) {
    if (remove) {
      await settingsStore.remove(setting.key);
      apply(setting, fallback.get(setting.key));
    } else {
      const stored = isSecret(setting) ? seal(value, context(setting.key)) : JSON.stringify(value);
      await settingsStore.set(setting.key, { value: stored, secret: isSecret(setting), updatedBy: actor?.username ?? null });
      apply(setting, value);
    }
  }
  // Which settings changed, never their values
  recordEvent({
    actor,
    action: 'settings.update',
    entityType: 'app_settings',
    entityId: null,
    summary: `Changed ${plan.map(({ setting, remove }) => `${setting.label}${remove ? ' (back to .env)' : ''}`).join(', ')}`,
    details: { keys: plan.map(({ setting }) => setting.key) },
  });
  return listSettings();
}

/**
 * The value of one secret, for an admin who pressed Edit on it. The list never carries a secret; this
 * is the only way one leaves the server, one at a time, on purpose, and it is recorded in the audit
 * trail. A service account set by GSC_KEY_FILE comes back as the file's JSON.
 */
export async function revealSetting(actor, key) {
  const setting = settingByKey(key);
  if (!setting) throw new HttpError(404, `There is no setting "${key}".`);
  let value = getPath(config, setting.key);
  if (setting.type === 'serviceAccount') {
    const account = value ? JSON.parse(value) : loadServiceAccount();
    value = account ? JSON.stringify(account, null, 2) : '';
  }
  if (isSecret(setting)) {
    recordEvent({ actor, action: 'settings.reveal', entityType: 'app_settings', entityId: null, summary: `Viewed ${setting.label}`, details: { key: setting.key } });
  }
  return { key: setting.key, value: value == null ? '' : String(value) };
}

/** For tests: forget what was applied, putting every setting back to its .env value. */
export function _resetAppliedSettings() {
  for (const setting of SETTINGS) apply(setting, fallback.get(setting.key));
}
