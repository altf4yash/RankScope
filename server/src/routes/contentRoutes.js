import { Router } from 'express';
import { contentController as controller } from '../controllers/contentController.js';

/** `/api/content` — only page optimisation remains; social and blog writing moved to the marketing agent. */
export function createContentRouter() {
  const router = Router();
  router.post('/optimize', controller.optimize);
  return router;
}
