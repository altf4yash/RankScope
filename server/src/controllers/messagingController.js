import {
  discardReply,
  draftReply,
  getConversation,
  getMessaging,
  listConversations,
  listMessages,
  listOptOuts,
  listTemplates,
  requestCallback,
  saveMessaging,
  sendReply,
  sendSms,
  sendWhatsapp,
  setConversation,
  setOptOut,
  webhookAddress,
} from '../services/messaging/index.js';
import { addTemplate, draftTemplate, linkSmsToMsg91, listStudio, removeTemplate, submitTemplate, updateTemplate } from '../services/messaging/studio.js';
import * as campaigns from '../services/messaging/campaigns.js';
import * as journeys from '../services/messaging/journeys.js';
import { decideFinding, getLearning } from '../services/messaging/learning.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';

/** `/api/sites/:id/messaging` — WhatsApp and SMS through MSG91: settings, templates, a test, messages, opt-outs. */

async function findSite(id) {
  const site = await siteStore.get(id);
  if (!site) throw new HttpError(404, 'Site not found');
  return site;
}

export const messagingController = {
  /** GET — the settings (never the AuthKey) and what is set up. */
  async status(req, res) {
    res.json(await getMessaging(await findSite(req.params.id)));
  },

  /** PUT — saves the settings; an `authkey` typed in replaces the stored one. */
  async save(req, res) {
    res.json(await saveMessaging(await findSite(req.params.id), req.body ?? {}, req.actor));
  },

  /** GET — the address to paste into MSG91's Webhook (New); it carries the token, so managers only. */
  async webhook(req, res) {
    res.json(await webhookAddress(await findSite(req.params.id)));
  },

  /** GET — WhatsApp templates on the site's number, from MSG91 (`?refresh=1` skips the 10-minute cache). */
  async templates(req, res) {
    res.json(await listTemplates(await findSite(req.params.id), { refresh: req.query.refresh === '1' }));
  },

  /** POST — one test message to a number a person typed: `{ channel, to, template, params }` (SMS: templateId, variables). */
  async test(req, res) {
    const site = await findSite(req.params.id);
    const body = req.body ?? {};
    if (body.channel === 'sms') {
      return res.json(await sendSms(site, { to: body.to, templateId: body.templateId, variables: body.variables ?? {}, purpose: 'test', actor: req.actor }));
    }
    const params = Array.isArray(body.params) ? body.params : [];
    res.json(await sendWhatsapp(site, { to: body.to, template: body.template, params, purpose: 'test', actor: req.actor }));
  },

  /** GET — messages, newest first: `?channel=&direction=&status=&number=&limit=&offset=`. */
  async messages(req, res) {
    const { channel, direction, status, number, limit, offset } = req.query;
    res.json(await listMessages(await findSite(req.params.id), { channel, direction, status, number, limit, offset }));
  },

  /** GET — numbers that opted out. */
  async optOuts(req, res) {
    res.json(await listOptOuts(await findSite(req.params.id)));
  },

  /** GET — the inbox: `?status=open|done|all&q=&page=`. */
  async conversations(req, res) {
    const { status, q, page } = req.query;
    res.json(await listConversations(await findSite(req.params.id), { status, q, page }));
  },

  /** GET — one conversation with its messages, notes and waiting draft. */
  async conversation(req, res) {
    res.json(await getConversation(await findSite(req.params.id), req.params.number));
  },

  /** PUT — `{ read, conversation: 'open' | 'done' }`. */
  async updateConversation(req, res) {
    const body = req.body ?? {};
    res.json({ contact: await setConversation(await findSite(req.params.id), req.params.number, { read: body.read === true, conversation: body.conversation ?? null }, req.actor) });
  },

  /** POST — drafts a reply (replacing a waiting draft). */
  async draft(req, res) {
    res.json({ reply: await draftReply(await findSite(req.params.id), req.params.number, { actor: req.actor }) });
  },

  /** POST — `{ text, replyId, acknowledge }`: sends a reply inside WhatsApp's 24-hour window. */
  async reply(req, res) {
    const body = req.body ?? {};
    res.json(await sendReply(await findSite(req.params.id), req.params.number, { text: body.text, replyId: body.replyId ?? null, acknowledge: body.acknowledge === true }, req.actor));
  },

  /** POST — books a call with the AI calling agent for this number. */
  async callback(req, res) {
    res.json(await requestCallback(await findSite(req.params.id), req.params.number, { actor: req.actor }));
  },

  /** DELETE — throws a waiting draft away. */
  async discard(req, res) {
    res.json({ reply: await discardReply(await findSite(req.params.id), req.params.replyId, req.actor) });
  },

  /** GET — the template studio: its templates (WhatsApp statuses read back from MSG91) and MSG91's own. */
  async studio(req, res) {
    res.json(await listStudio(await findSite(req.params.id)));
  },

  /** POST — `{ channel, purpose, category, language }`: the agent drafts a template. */
  async draftTemplate(req, res) {
    res.json({ template: await draftTemplate(await findSite(req.params.id), req.body ?? {}, req.actor) });
  },

  /** POST — adds a template by hand (e.g. one already approved on DLT, with its IDs). */
  async addTemplate(req, res) {
    res.json({ template: await addTemplate(await findSite(req.params.id), req.body ?? {}, req.actor) });
  },

  /** PUT — edits a template; an SMS template takes `dltTemplateId`, `msg91TemplateId` or `rejected`. */
  async updateTemplate(req, res) {
    res.json({ template: await updateTemplate(await findSite(req.params.id), req.params.templateId, req.body ?? {}, req.actor) });
  },

  /** POST — WhatsApp: submits to Meta through MSG91. SMS: records it was registered on the DLT portal. */
  async submitTemplate(req, res) {
    res.json({ template: await submitTemplate(await findSite(req.params.id), req.params.templateId, req.actor) });
  },

  /** POST — adds an approved SMS template to MSG91 and keeps its MSG91 template ID. */
  async linkTemplate(req, res) {
    res.json({ template: await linkSmsToMsg91(await findSite(req.params.id), req.params.templateId, req.actor) });
  },

  /** DELETE — removes a template from the studio (a WhatsApp one stays in MSG91). */
  async removeTemplate(req, res) {
    res.json(await removeTemplate(await findSite(req.params.id), req.params.templateId, req.actor));
  },

  // Campaigns (MS5)
  async campaigns(req, res) {
    res.json(await campaigns.listCampaigns(await findSite(req.params.id)));
  },
  async createCampaign(req, res) {
    res.json({ campaign: await campaigns.createCampaign(await findSite(req.params.id), req.body ?? {}, req.actor) });
  },
  async campaign(req, res) {
    res.json(await campaigns.getCampaign(await findSite(req.params.id), req.params.campaignId));
  },
  async updateCampaign(req, res) {
    res.json({ campaign: await campaigns.updateCampaign(await findSite(req.params.id), req.params.campaignId, req.body ?? {}, req.actor) });
  },
  async previewCampaign(req, res) {
    res.json(await campaigns.previewCampaign(await findSite(req.params.id), req.params.campaignId));
  },
  async approveCampaign(req, res) {
    res.json({ campaign: await campaigns.approveCampaign(await findSite(req.params.id), req.params.campaignId, { consentConfirmed: req.body?.consentConfirmed === true }, req.actor) });
  },
  async pauseCampaign(req, res) {
    res.json({ campaign: await campaigns.pauseCampaign(await findSite(req.params.id), req.params.campaignId, req.actor) });
  },
  async resumeCampaign(req, res) {
    res.json({ campaign: await campaigns.resumeCampaign(await findSite(req.params.id), req.params.campaignId, req.actor) });
  },
  async cancelCampaign(req, res) {
    res.json({ campaign: await campaigns.cancelCampaign(await findSite(req.params.id), req.params.campaignId, req.actor) });
  },
  async removeCampaign(req, res) {
    res.json(await campaigns.removeCampaign(await findSite(req.params.id), req.params.campaignId, req.actor));
  },
  async recipients(req, res) {
    res.json(await campaigns.listRecipients(await findSite(req.params.id), req.params.campaignId, { status: req.query.status || null, page: req.query.page }));
  },

  // Journeys (MS6)
  async journeys(req, res) {
    res.json(await journeys.listJourneys(await findSite(req.params.id)));
  },
  async createJourney(req, res) {
    res.json({ journey: await journeys.createJourney(await findSite(req.params.id), req.body ?? {}, req.actor) });
  },
  async updateJourney(req, res) {
    res.json({ journey: await journeys.updateJourney(await findSite(req.params.id), req.params.journeyId, req.body ?? {}, req.actor) });
  },
  async approveJourney(req, res) {
    res.json({ journey: await journeys.approveJourney(await findSite(req.params.id), req.params.journeyId, { consentConfirmed: req.body?.consentConfirmed === true }, req.actor) });
  },
  async pauseJourney(req, res) {
    res.json({ journey: await journeys.pauseJourney(await findSite(req.params.id), req.params.journeyId, req.actor) });
  },
  async resumeJourney(req, res) {
    res.json({ journey: await journeys.resumeJourney(await findSite(req.params.id), req.params.journeyId, req.actor) });
  },
  async removeJourney(req, res) {
    res.json(await journeys.removeJourney(await findSite(req.params.id), req.params.journeyId, req.actor));
  },
  async enrolments(req, res) {
    res.json(await journeys.listEnrolments(await findSite(req.params.id), req.params.journeyId, { page: req.query.page }));
  },

  // Learning (MS7)
  async learning(req, res) {
    res.json(await getLearning(await findSite(req.params.id)));
  },
  async acceptFinding(req, res) {
    res.json({ finding: await decideFinding(await findSite(req.params.id), req.params.findingId, { accept: true }, req.actor) });
  },
  async dismissFinding(req, res) {
    res.json({ finding: await decideFinding(await findSite(req.params.id), req.params.findingId, { accept: false }, req.actor) });
  },

  /** POST — `{ number, optedOut }`: opts a number out, or back in, by hand. */
  async setOptOut(req, res) {
    const body = req.body ?? {};
    res.json({ contact: await setOptOut(await findSite(req.params.id), body.number, body.optedOut !== false, req.actor) });
  },
};
