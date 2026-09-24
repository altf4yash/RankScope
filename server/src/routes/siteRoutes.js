import { Router } from 'express';
import { siteController as controller } from '../controllers/siteController.js';

export function createSiteRouter() {
  const router = Router();

  router.get('/', controller.list);
  router.post('/', controller.create);
  router.get('/:id', controller.get);
  router.patch('/:id', controller.update);
  router.delete('/:id', controller.remove);
  router.get('/:id/history', controller.history);

  return router;
}
