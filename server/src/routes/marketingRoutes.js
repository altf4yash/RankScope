import { Router } from 'express';
import { marketingController as controller } from '../controllers/marketingController.js';
import { marketingContentController as content } from '../controllers/marketingContentController.js';
import { marketingLeadsController as leads } from '../controllers/marketingLeadsController.js';
import { marketingInboxController as inbox } from '../controllers/marketingInboxController.js';
import { marketingMediaController as media } from '../controllers/marketingMediaController.js';
import { marketingPublishingController as publishing } from '../controllers/marketingPublishingController.js';
import { marketingToolsController as tools } from '../controllers/marketingToolsController.js';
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
  // M12: the learning loop
  router.get('/learning', planning.learning);
  router.post('/learning/run', planning.runLearning);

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
  router.post('/content/import', content.importPiece);
  router.get('/content', content.list);
  router.post('/content', content.create);
  router.get('/content/:contentId', content.get);
  router.patch('/content/:contentId', content.edit);
  router.delete('/content/:contentId', content.remove);
  router.post('/content/:contentId/regenerate', content.regenerate);
  router.get('/content/:contentId/versions/:versionId', content.version);

  // M4: approval
  router.post('/content/:contentId/approve', publishing.approve);
  router.post('/content/:contentId/reject', publishing.reject);
  router.post('/content/:contentId/withdraw', publishing.withdraw);
  router.put('/content/:contentId/media/:index', publishing.attachMedia);
  router.post('/content/:contentId/media/:index/upload', publishing.uploadMedia);
  router.post('/content/:contentId/visuals', media.visuals);
  router.post('/content/:contentId/visuals/ai-options', media.aiPhotoOptions);
  router.post('/content/:contentId/design-options/:optionId/use', media.useDesignOption);
  router.post('/content/:contentId/manual-prompts', media.manualPrompts);
  router.post('/content/:contentId/manual/:index/upload', media.manualUpload);
  router.post('/content/:contentId/manual/:index/link', media.manualLink);
  router.post('/content/:contentId/manual/scene/:number/upload', media.manualSceneUpload);
  router.delete('/content/:contentId/manual/scene/:number', media.manualSceneRemove);
  router.post('/content/:contentId/manual/video', media.manualVideo);
  router.post('/content/:contentId/video', media.startVideo);
  router.post('/content/:contentId/auto-media', media.autoMedia);
  router.get('/content/:contentId/photos', media.suggestPhotos);
  router.get('/content/:contentId/video', media.videoJob);
  router.delete('/content/:contentId/video', media.stopVideo);
  router.post('/content/:contentId/video/use', media.useVideo);

  // M8 media studio: the brand kit and stock photos
  router.get('/brand-kit', media.kit);
  router.put('/brand-kit', media.saveKit);
  router.post('/brand-kit/logo', media.uploadLogo);
  router.post('/brand-kit/music', media.uploadMusic);
  router.get('/brand-kit/references', media.references);
  router.post('/brand-kit/references', media.addReference);
  router.post('/brand-kit/references/link', media.addReferenceLink);
  router.delete('/brand-kit/references/:refId', media.removeReference);
  router.post('/brand-kit/preview', media.preview);
  router.get('/media/photos', media.photos);
  router.get('/premium', media.premium);
  router.get('/premium/voices', media.premiumVoices);
  router.get('/media/photos/:photoId/preview', media.photoPreview);
  router.post('/content/:contentId/optimize', publishing.optimize);

  // M4: publishing
  router.get('/content/:contentId/destinations', publishing.destinations);
  router.post('/content/:contentId/schedule', publishing.schedule);
  router.post('/content/:contentId/publish', publishing.publishNow);
  router.post('/content/:contentId/unschedule', publishing.unschedule);
  router.post('/content/:contentId/retry', publishing.retry);
  router.post('/content/:contentId/posted', publishing.markPublished);
  router.post('/content/:contentId/removed', publishing.markRemoved);
  router.post('/content/:contentId/restore', publishing.restoreRemoved);
  router.post('/content/:contentId/republish', publishing.republish);
  router.get('/publishing', publishing.queue);

  // M6: the dashboard
  router.get('/dashboard', publishing.dashboard);
  router.get('/dashboard/ads', publishing.ads);
  router.put('/dashboard/targets', publishing.saveTargets);
  router.post('/dashboard/numbers', publishing.saveNumbers);
  router.post('/dashboard/collect', publishing.collect);
  // M10: the live social profiles, for Social Profile SEO
  router.get('/profiles', publishing.profiles);
  router.post('/profiles/refresh', publishing.refreshProfiles);

  // M6/M7: the toolkit (runs before /:toolId, or "runs" reads as a tool id)
  router.get('/tools', tools.tools);
  router.get('/tools/runs', tools.runs);
  router.get('/tools/runs/:runId', tools.getRun);
  router.get('/tools/runs/:runId/progress', tools.progress);
  router.delete('/tools/runs/:runId', tools.deleteRun);
  router.post('/tools/runs/:runId/actions/:actionId', tools.action);
  router.post('/tools/:toolId/run', tools.run);

  // M10: the Inbox (comments in, approved replies out) and scoring new leads
  router.get('/inbox', inbox.inbox);
  router.post('/inbox/draft', inbox.draft);
  router.patch('/inbox/:itemId', inbox.update);
  router.post('/inbox/:itemId/send', inbox.send);
  router.post('/inbox/:itemId/replied', inbox.replied);
  router.post('/inbox/:itemId/dismiss', inbox.dismiss);
  router.get('/leads-to-qualify', inbox.toQualify);
  router.post('/leads-to-qualify', inbox.qualify);

  // M7: the leads pipeline and the link tracker
  router.get('/leads', leads.leads);
  router.post('/leads', leads.createLead);
  router.get('/leads/:leadId', leads.getLead);
  router.patch('/leads/:leadId', leads.updateLead);
  router.delete('/leads/:leadId', leads.deleteLead);
  router.post('/leads/:leadId/activity', leads.logActivity);
  router.post('/leads/:leadId/plan', leads.plan);
  router.post('/leads/:leadId/followups', leads.addFollowup);
  router.post('/leads/:leadId/followups/:followupId', leads.setFollowup);
  router.get('/links', leads.links);
  router.get('/links.csv', leads.linksCsv);
  router.post('/links', leads.createLink);
  router.patch('/links/:linkId', leads.updateLink);
  router.delete('/links/:linkId', leads.deleteLink);
  router.post('/links/:linkId/check', leads.checkLink);

  // M4: connections and channels
  router.get('/connections', publishing.connections);
  // M6: before /connections/:connector/…, or "n8n" and "inbound" read as ids
  router.get('/connections/n8n/workflow', publishing.n8nWorkflow);
  router.post('/connections/n8n/setup', publishing.n8nSetup);
  router.get('/connections/inbound', publishing.inbound);
  router.post('/connections/:connector/token', publishing.connectWithToken);
  router.post('/connections/:connectionId/sync', publishing.syncChannels);
  router.put('/connections/:connectionId/accounts', publishing.updateAccounts);
  router.delete('/connections/:connectionId', publishing.disconnect);
  router.patch('/channels/:channelId', publishing.updateChannel);

  return router;
}
