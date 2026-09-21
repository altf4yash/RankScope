import { Router } from 'express';
import { createCrawlController } from '../controllers/crawlController.js';

export function createCrawlRouter(io) {
  const controller = createCrawlController(io);
  const router = Router();

  router.post('/', controller.startJob);
  router.post('/page', controller.crawlSinglePage);
  router.get('/jobs', controller.listJobs);
  router.get('/jobs/:id', controller.getJob);
  router.get('/jobs/:id/export', controller.exportJob);
  router.get('/jobs/:id/pages/:pageId', controller.getPage);
  router.post('/jobs/:id/cancel', controller.cancelJob);
  router.delete('/jobs/:id', controller.deleteJob);

  return router;
}
