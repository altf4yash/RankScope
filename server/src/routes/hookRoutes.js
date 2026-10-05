import { Router } from 'express';
import { SECRET_HEADER } from '../integrations/n8n/shape.js';
import { authenticate, receive } from '../services/marketing/inbound/index.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';

/**
 * Mounted at `/api/hooks`: calls automation tools make into the app.
 *
 *   POST /api/hooks/n8n/:siteId/:kind   kind = result | metrics | lead | comment | event
 *
 * Authenticated by the site's n8n secret in `X-RankScope-Secret`, never by the proxy's login: n8n on
 * the same server calls the API directly (`N8N_APP_URL`), and from elsewhere the proxy must let
 * `/api/hooks/` through as it does `/api/public/`.
 */
export function createHookRouter() {
  const router = Router();

  router.post('/n8n/:siteId/:kind', async (req, res) => {
    const site = await siteStore.get(req.params.siteId);
    if (!site) throw new HttpError(401, 'Not authorised.');
    const connection = await authenticate(site.id, req.get(SECRET_HEADER));
    res.json(await receive(site, connection, req.params.kind, req.body ?? {}));
  });

  return router;
}
