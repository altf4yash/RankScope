import { Router } from 'express';
import { aiController as controller } from '../controllers/aiController.js';

export function createAiRouter() {
  const router = Router();

  router.get('/insights/:jobId', controller.getInsights);
  router.post('/insights/:jobId', controller.createInsights);

  return router;
}
