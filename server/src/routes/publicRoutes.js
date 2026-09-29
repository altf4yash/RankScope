import { Router } from 'express';
import { config } from '../config/index.js';
import { publicContentController } from '../controllers/publicContentController.js';
import { HttpError } from '../utils/errors.js';

/**
 * Optional bearer token. Off by default, because published articles are public the moment the site
 * builds. Setting `PUBLIC_API_TOKEN` is for the case where RankScope sits behind Basic auth and the
 * cleanest exception is "open this prefix, but only to something holding a secret" — the token then
 * lives in the website's CI as a secret rather than as Basic auth credentials in a workflow file.
 */
function requireToken(req, _res, next) {
  const expected = config.publicApi.token;
  if (!expected) return next();

  const header = req.get('authorization') ?? '';
  const supplied = header.startsWith('Bearer ') ? header.slice(7).trim() : String(req.query.token ?? '');
  // Length-independent compare is overkill for a read-only content feed; a plain compare is honest here
  if (supplied && supplied === expected) return next();
  next(new HttpError(401, 'This content API requires a bearer token'));
}

/**
 * `/api/public` — published content only, read-only, no auth.
 *
 * Kept as its own router rather than more paths under `/api/sites` so the boundary is obvious in one
 * place: anything mounted here is world-readable, and a reverse proxy can allow this prefix without
 * having to reason about which `/api/sites/...` paths are safe.
 */
export function createPublicRouter() {
  const router = Router();

  router.use(requireToken);
  router.get('/sites/:site/articles', publicContentController.articles);
  router.get('/sites/:site/articles/:slug', publicContentController.article);

  return router;
}
