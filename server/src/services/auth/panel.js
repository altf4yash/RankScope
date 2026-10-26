import { config } from '../../config/index.js';
import { HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { MODULE_IDS, MODULE_LEVELS } from './access.js';

/**
 * Panel staff sign in with their panel email and password (the TommyAndFurry panel: tommyfury-backend
 * `controllers/rankscopeController.js`). The password is checked by the panel and never stored here; the
 * modules each person may use live in the panel's permissions (category `rankscope`) and are read at sign-in
 * and every hour after (`services/auth/index.js`). Every call carries the shared secret in X-RankScope-Secret.
 *
 * Settings → Users → Panel sign-in: `panel.apiUrl`, `panel.secret`, `panel.siteId`. Read at call time.
 */

const TIMEOUT_MS = 10_000;
let fetchImpl = (...args) => fetch(...args);
/** For tests: a stand-in for the panel. */
export const _setPanelFetch = (fn = null) => {
  fetchImpl = fn ?? ((...args) => fetch(...args));
};

export const panelConfigured = () => Boolean(config.panel?.apiUrl && config.panel?.secret);

/** `{ seo: 'write' … }` as the panel sent it, kept to modules and levels RankScope knows. Pure. */
export const panelModules = (modules) =>
  Object.fromEntries(Object.entries(modules && typeof modules === 'object' ? modules : {}).filter(([id, level]) => MODULE_IDS.includes(id) && MODULE_LEVELS.includes(level)));

async function call(method, path, body) {
  const base = config.panel.apiUrl.replace(/\/+$/, '');
  let res;
  try {
    res = await fetchImpl(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', accept: 'application/json', 'X-RankScope-Secret': config.panel.secret },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    logger.warn(`Panel sign-in: the panel did not answer (${err.message})`);
    return { status: 0, data: null };
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data };
}

/**
 * Checks a panel email and password. `{ ok: true, user: { id, name, email }, modules }`, or
 * `{ ok: false, code: 'wrong' | 'inactive' | 'no_access' | 'unreachable', message }`.
 */
export async function panelLogin(email, password) {
  const { status, data } = await call('POST', '/rankscope/login', { email, password });
  if (status === 200 && data?.ok && data.user?.id != null) return { ok: true, user: data.user, modules: panelModules(data.modules) };
  if (status === 0 || status >= 500) return { ok: false, code: 'unreachable', message: 'The panel could not be reached to check that password. Try again in a minute.' };
  if (status === 401 && data?.message === 'Not authorised.') {
    logger.warn('Panel sign-in: the panel refused the shared secret (Settings → Users → Panel sign-in)');
    return { ok: false, code: 'unreachable', message: 'Panel sign-in is not set up correctly. Ask a super admin to check Settings → Users → Panel sign-in.' };
  }
  return { ok: false, code: data?.code ?? 'wrong', message: data?.message ?? 'Wrong email or password.' };
}

/** A panel user's current state: `{ active, modules }`, or null when the panel cannot be asked right now. */
export async function panelAccess(panelId) {
  const { status, data } = await call('GET', `/rankscope/access/${encodeURIComponent(panelId)}`);
  if (status !== 200 || !data?.ok) return null;
  return { active: Boolean(data.active), modules: panelModules(data.modules) };
}

/** Writes a panel user's modules back to the panel (RankScope's Users screen). Throws when the panel refuses. */
export async function savePanelAccess(panelId, modules) {
  const { status, data } = await call('PUT', `/rankscope/access/${encodeURIComponent(panelId)}`, { modules });
  if (status !== 200 || !data?.ok) throw new HttpError(502, `The panel did not save it${data?.message ? `: ${data.message}` : ''}. Nothing was changed.`);
  return panelModules(data.modules);
}
