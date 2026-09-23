import { Router } from 'express';
import { contentController as controller } from '../controllers/contentController.js';

export function createContentRouter() {
  const router = Router();

  // `formats` is registered before `:format` so it isn't taken for a format name
  router.get('/formats', controller.getFormats);
  router.post('/:format', controller.create);

  return router;
}
