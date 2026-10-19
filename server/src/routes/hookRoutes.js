import { Router } from 'express';
import { SECRET_HEADER } from '../integrations/n8n/shape.js';
import { authenticateAgent, purposesForPanel, receiveEnquiry, receiveMuktam, receiveResult, receiveSmartflo, sessionLookup, startSession } from '../services/calling/index.js';
import { authenticate, receive } from '../services/marketing/inbound/index.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';

/** The voice agent's token travels in this header. */
export const AGENT_TOKEN_HEADER = 'X-RankScope-Agent-Token';

/**
 * Mounted at `/api/hooks`: calls automation tools make into the app.
 *
 *   POST /api/hooks/n8n/:siteId/:kind       kind = result | metrics | lead | comment | event
 *   POST /api/hooks/calling/:siteId/:kind   kind = enquiry (from n8n) | smartflo (Smartflo's webhook) | muktam (Muktam's Webhook node)
 *   GET  /api/hooks/calling/:siteId/purposes  the saved call purposes, for the panel's upload dialog (its backend asks)
 *   POST /api/hooks/voice/:siteId/:kind     kind = session | lookup | result (the voice agent)
 *
 * n8n, Smartflo and Muktam send the site's n8n secret in `X-RankScope-Secret` (both webhooks take custom
 * headers); the voice agent sends its own token. Never the proxy's login: from outside the server the
 * proxy must let `/api/hooks/` through as it does `/api/public/`.
 */
export function createHookRouter() {
  const router = Router();

  const siteFor = async (id) => {
    const site = await siteStore.get(id);
    if (!site) throw new HttpError(401, 'Not authorised.');
    return site;
  };

  router.post('/n8n/:siteId/:kind', async (req, res) => {
    const site = await siteFor(req.params.siteId);
    const connection = await authenticate(site.id, req.get(SECRET_HEADER));
    res.json(await receive(site, connection, req.params.kind, req.body ?? {}));
  });

  router.get('/calling/:siteId/purposes', async (req, res) => {
    const site = await siteFor(req.params.siteId);
    await authenticate(site.id, req.get(SECRET_HEADER));
    res.json(await purposesForPanel(site));
  });

  router.post('/calling/:siteId/:kind', async (req, res) => {
    const site = await siteFor(req.params.siteId);
    await authenticate(site.id, req.get(SECRET_HEADER));
    if (req.params.kind === 'enquiry') return res.json(await receiveEnquiry(site, req.body ?? {}, { source: 'n8n' }));
    if (req.params.kind === 'smartflo') return res.json(await receiveSmartflo(site, req.body ?? {}));
    if (req.params.kind === 'muktam') return res.json(await receiveMuktam(site, req.body ?? {}));
    throw new HttpError(404, 'Unknown calling hook. Use enquiry, smartflo or muktam.');
  });

  router.post('/voice/:siteId/:kind', async (req, res) => {
    authenticateAgent(req.get(AGENT_TOKEN_HEADER));
    const site = await siteFor(req.params.siteId);
    const handlers = { session: startSession, lookup: sessionLookup, result: receiveResult };
    const handler = handlers[req.params.kind];
    if (!handler) throw new HttpError(404, 'Unknown voice hook. Use session, lookup or result.');
    res.json(await handler(site, req.body ?? {}));
  });

  return router;
}
