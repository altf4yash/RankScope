import { Router } from 'express';
import { marketingPublishingController as publishing } from '../controllers/marketingPublishingController.js';

/**
 * Mounted at `/api/integrations`. Only the OAuth callbacks live here: the service redirects the
 * browser to one fixed URL per connector, which cannot carry a site id in its path.
 */
export function createIntegrationRouter() {
  const router = Router();
  router.get('/:connector/callback', publishing.callback);
  return router;
}
