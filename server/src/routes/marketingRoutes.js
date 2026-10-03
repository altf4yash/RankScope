import { Router } from 'express';
import { marketingController as controller } from '../controllers/marketingController.js';
import { marketingContentController as content } from '../controllers/marketingContentController.js';
import { planningController as planning } from '../controllers/planningController.js';

/**
 * Mounted at `/api/sites/:id/marketing`. `mergeParams` so every handler still sees the site id.
 *
 * Its own router rather than more lines in `siteRoutes.js`: the marketing agent will grow research,
 * planning, content, approval and publishing routes, and they belong together.
 */
export function createMarketingRouter() {
  const router = Router({ mergeParams: true });

  router.get('/brand', controller.brand);
  router.patch('/brand/profile', controller.updateProfile);
  router.post('/brand/suggest', controller.suggest);

  router.post('/brand/offerings', controller.createOffering);
  router.patch('/brand/offerings/:offeringId', controller.updateOffering);
  router.delete('/brand/offerings/:offeringId', controller.removeOffering);

  router.post('/brand/personas', controller.createPersona);
  router.patch('/brand/personas/:personaId', controller.updatePersona);
  router.delete('/brand/personas/:personaId', controller.removePersona);

  router.put('/brand/facts/:key', controller.saveFact);
  router.delete('/brand/facts/:key', controller.removeFact);

  router.get('/context', controller.context);
  router.get('/audit', controller.audit);

  // M2: research and planning
  router.get('/research', planning.research);
  router.post('/research', planning.runResearch);
  router.get('/research/:runId', planning.getResearch);

  router.get('/plans', planning.plans);
  router.post('/plans', planning.generatePlan);
  router.get('/plans/:planId', planning.getPlan);
  router.patch('/plans/:planId', planning.updatePlan);
  router.delete('/plans/:planId', planning.deletePlan);
  router.post('/plans/:planId/items', planning.addItem);
  router.patch('/plans/:planId/items/:itemId', planning.updateItem);
  router.delete('/plans/:planId/items/:itemId', planning.removeItem);

  router.get('/calendar', planning.calendar);

  router.get('/ideas', planning.ideas);
  router.post('/ideas', planning.createIdea);
  router.patch('/ideas/:ideaId', planning.updateIdea);
  router.delete('/ideas/:ideaId', planning.removeIdea);

  // M3: before the /:campaignId routes, or Express reads "build" as an id
  router.post('/campaigns/build', content.buildCampaign);
  router.post('/campaigns/:campaignId/write', content.writeCampaign);
  router.get('/campaigns', planning.campaigns);
  router.post('/campaigns', planning.createCampaign);
  router.patch('/campaigns/:campaignId', planning.updateCampaign);
  router.delete('/campaigns/:campaignId', planning.removeCampaign);

  // M3: the content engine
  router.post('/plans/:planId/write', content.writePlan);
  router.get('/content/formats', content.formats);
  router.post('/content/repurpose', content.repurpose);
  router.get('/content', content.list);
  router.post('/content', content.create);
  router.get('/content/:contentId', content.get);
  router.patch('/content/:contentId', content.edit);
  router.delete('/content/:contentId', content.remove);
  router.post('/content/:contentId/regenerate', content.regenerate);
  router.get('/content/:contentId/versions/:versionId', content.version);

  return router;
}
