import { Router } from 'express';
import { analysisController as controller } from '../controllers/analysisController.js';

export function createAnalysisRouter() {
  const router = Router();

  // `full` is registered before the `:pillar` routes so it isn't taken for a pillar name
  router.post('/full', controller.analyzeUrlFull);
  router.post('/:pillar', controller.analyzeUrl);
  router.get('/:jobId/full', controller.getFull);
  router.get('/:jobId/:pillar', controller.getPillar);
  router.get('/:jobId/:pillar/pages/:pageId', controller.getPagePillar);

  return router;
}
