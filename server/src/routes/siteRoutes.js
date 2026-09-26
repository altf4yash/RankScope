import { Router } from 'express';
import { gscController } from '../controllers/gscController.js';
import { pagespeedController } from '../controllers/pagespeedController.js';
import { siteController as controller } from '../controllers/siteController.js';
import { visibilityController } from '../controllers/visibilityController.js';

export function createSiteRouter() {
  const router = Router();

  router.get('/', controller.list);
  router.post('/', controller.create);
  router.get('/:id', controller.get);
  router.patch('/:id', controller.update);
  router.delete('/:id', controller.remove);
  router.get('/:id/history', controller.history);

  router.get('/:id/gsc', gscController.overview);
  router.post('/:id/gsc/sync', gscController.sync);
  router.get('/:id/gsc/query', gscController.query);
  router.get('/:id/gsc/page', gscController.page);

  router.get('/:id/pagespeed', pagespeedController.report);
  router.post('/:id/pagespeed', pagespeedController.run);

  router.get('/:id/visibility', visibilityController.report);
  router.post('/:id/visibility/questions', visibilityController.addQuestions);
  router.delete('/:id/visibility/questions/:questionId', visibilityController.removeQuestion);
  router.get('/:id/visibility/suggestions', visibilityController.suggestions);
  router.post('/:id/visibility/sweep', visibilityController.sweep);
  router.get('/:id/visibility/checks/:checkId', visibilityController.check);

  return router;
}
