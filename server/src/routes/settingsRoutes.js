import { Router } from 'express';
import { isAppMode } from '../services/auth/index.js';
import { listSettings, revealSetting, saveSettings } from '../services/settings/index.js';
import { HttpError } from '../utils/errors.js';

/**
 * `/api/admin/settings`: the App settings screen. Admins only: the role is checked by the policy in
 * `services/auth/policy.js`, and the screen exists only with sign-in inside the app, because the proxy
 * modes have no roles to check (everyone through Apache's login would be an admin). Secrets are never
 * sent in the list, only "ends in 4f2a"; Edit asks for one value at a time (recorded in the audit trail).
 */
export function createSettingsRouter() {
  const router = Router();
  router.use((_req, _res, next) => {
    if (!isAppMode()) throw new HttpError(404, 'Keys in Settings need sign-in inside the app (IDENTITY_MODE=app in server/.env). Until then, keys stay in server/.env.');
    next();
  });
  router.get('/', async (_req, res) => {
    res.json(await listSettings());
  });
  /** GET /:key/value — one setting's value, for Edit (a secret's reveal is recorded in the audit trail) */
  router.get('/:key/value', async (req, res) => {
    res.json(await revealSetting(req.actor, req.params.key));
  });
  /** PUT `{ changes: { key: value | null } }` — null puts the server/.env value back */
  router.put('/', async (req, res) => {
    res.json(await saveSettings(req.actor, req.body?.changes ?? {}));
  });
  return router;
}
