import {
  getMessaging,
  listMessages,
  listOptOuts,
  listTemplates,
  saveMessaging,
  sendSms,
  sendWhatsapp,
  setOptOut,
  webhookAddress,
} from '../services/messaging/index.js';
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

  /** POST — `{ number, optedOut }`: opts a number out, or back in, by hand. */
  async setOptOut(req, res) {
    const body = req.body ?? {};
    res.json({ contact: await setOptOut(await findSite(req.params.id), body.number, body.optedOut !== false, req.actor) });
  },
};
