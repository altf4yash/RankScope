import express, { Router } from 'express';
import { automationController } from '../controllers/automationController.js';
import { callingController } from '../controllers/callingController.js';
import { competitorController } from '../controllers/competitorController.js';
import { gscController } from '../controllers/gscController.js';
import { messagingController } from '../controllers/messagingController.js';
import { offpageController } from '../controllers/offpageController.js';
import { pipelineController } from '../controllers/pipelineController.js';
import { pagespeedController } from '../controllers/pagespeedController.js';
import { siteController as controller } from '../controllers/siteController.js';
import { siteOpsController as ops } from '../controllers/siteOpsController.js';
import { visibilityController } from '../controllers/visibilityController.js';
import { createMarketingRouter } from './marketingRoutes.js';
import { assistantController as assistant } from '../controllers/assistantController.js';

export function createSiteRouter() {
  const router = Router();

  router.get('/', controller.list);
  router.post('/', controller.create);
  // Before `/:id`, or Express reads "inspect" as a site id
  router.post('/inspect', controller.inspect);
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

  // M9 Off-page SEO. The import takes the CSV as text (an export can be over the 1 MB JSON limit)
  router.get('/:id/offpage', offpageController.overview);
  router.get('/:id/offpage/summary', offpageController.summary);
  router.get('/:id/offpage/backlinks.csv', offpageController.csv);
  router.post('/:id/offpage/sync', offpageController.sync);
  router.post('/:id/offpage/check', offpageController.check);
  router.post('/:id/offpage/import', express.text({ type: ['text/csv', 'text/plain', 'application/vnd.ms-excel'], limit: '5mb' }), offpageController.import);
  router.post('/:id/offpage/mentions', offpageController.mentions);
  router.post('/:id/offpage/listings/check', offpageController.checkListings);
  router.post('/:id/offpage/track', offpageController.track);

  // Messaging: WhatsApp and SMS through MSG91
  router.get('/:id/messaging', messagingController.status);
  router.put('/:id/messaging/settings', messagingController.save);
  router.get('/:id/messaging/webhook', messagingController.webhook);
  router.get('/:id/messaging/templates', messagingController.templates);
  router.post('/:id/messaging/test', messagingController.test);
  router.get('/:id/messaging/messages', messagingController.messages);
  router.get('/:id/messaging/conversations', messagingController.conversations);
  router.get('/:id/messaging/conversations/:number', messagingController.conversation);
  router.put('/:id/messaging/conversations/:number', messagingController.updateConversation);
  router.post('/:id/messaging/conversations/:number/draft', messagingController.draft);
  router.post('/:id/messaging/conversations/:number/reply', messagingController.reply);
  router.post('/:id/messaging/conversations/:number/callback', messagingController.callback);
  router.delete('/:id/messaging/replies/:replyId', messagingController.discard);
  router.get('/:id/messaging/studio', messagingController.studio);
  router.post('/:id/messaging/studio/draft', messagingController.draftTemplate);
  router.post('/:id/messaging/studio', messagingController.addTemplate);
  router.put('/:id/messaging/studio/:templateId', messagingController.updateTemplate);
  router.post('/:id/messaging/studio/:templateId/submit', messagingController.submitTemplate);
  router.post('/:id/messaging/studio/:templateId/msg91', messagingController.linkTemplate);
  router.delete('/:id/messaging/studio/:templateId', messagingController.removeTemplate);
  router.get('/:id/messaging/campaigns', messagingController.campaigns);
  router.post('/:id/messaging/campaigns', messagingController.createCampaign);
  router.get('/:id/messaging/campaigns/:campaignId', messagingController.campaign);
  router.put('/:id/messaging/campaigns/:campaignId', messagingController.updateCampaign);
  router.post('/:id/messaging/campaigns/:campaignId/preview', messagingController.previewCampaign);
  router.post('/:id/messaging/campaigns/:campaignId/approve', messagingController.approveCampaign);
  router.post('/:id/messaging/campaigns/:campaignId/pause', messagingController.pauseCampaign);
  router.post('/:id/messaging/campaigns/:campaignId/resume', messagingController.resumeCampaign);
  router.post('/:id/messaging/campaigns/:campaignId/cancel', messagingController.cancelCampaign);
  router.delete('/:id/messaging/campaigns/:campaignId', messagingController.removeCampaign);
  router.get('/:id/messaging/campaigns/:campaignId/recipients', messagingController.recipients);
  router.get('/:id/messaging/journeys', messagingController.journeys);
  router.post('/:id/messaging/journeys', messagingController.createJourney);
  router.put('/:id/messaging/journeys/:journeyId', messagingController.updateJourney);
  router.post('/:id/messaging/journeys/:journeyId/approve', messagingController.approveJourney);
  router.post('/:id/messaging/journeys/:journeyId/pause', messagingController.pauseJourney);
  router.post('/:id/messaging/journeys/:journeyId/resume', messagingController.resumeJourney);
  router.delete('/:id/messaging/journeys/:journeyId', messagingController.removeJourney);
  router.get('/:id/messaging/journeys/:journeyId/people', messagingController.enrolments);
  router.get('/:id/messaging/learning', messagingController.learning);
  router.post('/:id/messaging/learning/:findingId/accept', messagingController.acceptFinding);
  router.post('/:id/messaging/learning/:findingId/dismiss', messagingController.dismissFinding);
  router.get('/:id/messaging/opt-outs', messagingController.optOuts);
  router.post('/:id/messaging/opt-outs', messagingController.setOptOut);

  // The AI calling agent
  router.get('/:id/calling', callingController.status);
  router.get('/:id/calling/backend-settings', callingController.backendSettings);
  router.put('/:id/calling/profile', callingController.saveProfile);
  router.post('/:id/calling/purposes/draft', callingController.draftPurpose);
  router.post('/:id/calling/personas/suggest', callingController.suggestPersonaGroups);
  router.get('/:id/calling/calls', callingController.calls);
  router.get('/:id/calling/calls/:callId', callingController.call);
  router.post('/:id/calling/calls/:callId/call-now', callingController.callNow);
  router.get('/:id/calling/callbacks', callingController.callbacks);
  // :action is cancel | now, checked in actOnCallback
  router.post('/:id/calling/callbacks/:callbackId/:action', callingController.callbackAction);
  router.post('/:id/calling/calls/:callId/cancel', callingController.cancel);
  router.post('/:id/calling/calls/:callId/sync', callingController.sync);
  // The older name for the same action, kept for a screen still loaded from before the rename
  router.post('/:id/calling/calls/:callId/refresh', callingController.sync);
  router.post('/:id/calling/sync', callingController.syncAll);
  router.get('/:id/calling/suggestions', callingController.suggestions);
  router.post('/:id/calling/review', callingController.review);
  // :action is accept | done | dismiss, checked in decideSuggestion (Express 5 routes take no inline patterns)
  router.post('/:id/calling/suggestions/:suggestionId/:action', callingController.decide);
  router.post('/:id/calling/test', callingController.test);
  router.get('/:id/calling/knowledge', callingController.knowledge);
  router.post('/:id/calling/knowledge', callingController.addKnowledge);
  router.post('/:id/calling/knowledge/build', callingController.buildKnowledge);
  router.post('/:id/calling/knowledge/lookup', callingController.lookup);
  router.post('/:id/calling/knowledge/page', callingController.knowledgePage);
  router.get('/:id/calling/knowledge/export', callingController.exportKnowledge);
  router.patch('/:id/calling/knowledge/:passageId', callingController.updateKnowledge);
  router.delete('/:id/calling/knowledge/:passageId', callingController.removeKnowledge);

  router.get('/:id/automation', automationController.report);
  router.put('/:id/automation', automationController.update);
  router.post('/:id/automation/run', automationController.runNow);

  router.get('/:id/focus', competitorController.focus);
  router.put('/:id/focus', competitorController.setFocus);

  router.get('/:id/competitors', competitorController.report);
  router.post('/:id/competitors', competitorController.add);
  router.post('/:id/competitors/discover', competitorController.discover);
  router.get('/:id/competitors/:competitorId', competitorController.get);
  router.patch('/:id/competitors/:competitorId', competitorController.update);
  router.delete('/:id/competitors/:competitorId', competitorController.remove);
  router.post('/:id/competitors/:competitorId/crawl', competitorController.crawl);

  router.get('/:id/pipeline', pipelineController.report);
  router.get('/:id/pipeline/fixes', pipelineController.fixes);
  router.post('/:id/pipeline/drafts', pipelineController.create);
  router.get('/:id/pipeline/drafts/:draftId', pipelineController.get);
  router.patch('/:id/pipeline/drafts/:draftId', pipelineController.review);
  router.delete('/:id/pipeline/drafts/:draftId', pipelineController.remove);
  router.get('/:id/pipeline/published', pipelineController.published);
  router.get('/:id/pipeline/published/:publicationId/download', ops.download);

  // Phase 11b: how the site receives what it publishes, alerts, and the agent report
  router.get('/:id/publishing', ops.publishing);
  router.put('/:id/publishing', ops.savePublishing);
  router.post('/:id/publishing/test', ops.testPublishing);
  router.get('/:id/alerts', ops.alerts);
  router.post('/:id/alerts/run', ops.runAlerts);
  router.post('/:id/alerts/:alertId/dismiss', ops.dismissAlert);
  router.get('/:id/report', ops.report);
  router.get('/:id/pipeline/drafts/:draftId/preview', pipelineController.preview);
  router.patch('/:id/pipeline/drafts/:draftId/placeholders', pipelineController.fill);
  router.post('/:id/pipeline/drafts/:draftId/publish', pipelineController.publish);
  router.post('/:id/pipeline/published/:publicationId/withdraw', pipelineController.withdraw);
  // Before the per-publication route, or Express reads "check" as a publication id
  router.post('/:id/pipeline/published/check', pipelineController.checkAll);
  router.post('/:id/pipeline/published/:publicationId/check', pipelineController.checkOne);

  // Marketing agent: brand intelligence and, in later phases, planning, content and approvals
  router.use('/:id/marketing', createMarketingRouter());
  // M11: the AI assistant
  router.get('/:id/assistant', assistant.state);
  router.post('/:id/assistant/ask', assistant.ask);
  router.post('/:id/assistant/act', assistant.act);
  router.delete('/:id/assistant', assistant.clear);

  return router;
}
