import { addFollowup, createLead, deleteLead, getLead, listLeads, logActivity, planFollowups, setFollowup, updateLead } from '../services/marketing/leads/index.js';
import { checkLink, createLink, deleteLink, linksCsv, listLinks, updateLink } from '../services/marketing/links/index.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';

/** `/api/sites/:id/marketing/{leads,links}*`: the leads pipeline and the link tracker (marketing phase 7). */

async function findSite(id) {
  const site = await siteStore.get(id);
  if (!site) throw new HttpError(404, 'Site not found');
  return site;
}

export const marketingLeadsController = {
  /** GET /leads?stage= — leads, counts per stage, and the follow-ups due today. */
  async leads(req, res) {
    const site = await findSite(req.params.id);
    res.json(await listLeads(site, { stage: req.query.stage ? String(req.query.stage) : null }));
  },

  async getLead(req, res) {
    const site = await findSite(req.params.id);
    res.json({ lead: await getLead(site, req.params.leadId) });
  },

  /** POST /leads `{ name, contact?, phone?, email?, platform?, segment?, intent?, need?, notes?, message? }` */
  async createLead(req, res) {
    const site = await findSite(req.params.id);
    const { message = null, ...body } = req.body ?? {};
    res.status(201).json({ lead: await createLead(site, { ...body, source: body.source ?? 'by hand' }, req.actor, { message, channel: body.platform }) });
  },

  async updateLead(req, res) {
    const site = await findSite(req.params.id);
    res.json({ lead: await updateLead(site, req.params.leadId, req.body ?? {}, req.actor) });
  },

  async deleteLead(req, res) {
    const site = await findSite(req.params.id);
    await deleteLead(site, req.params.leadId, req.actor);
    res.status(204).end();
  },

  /** POST /leads/:leadId/activity `{ dir: in|out, channel, text }` */
  async logActivity(req, res) {
    const site = await findSite(req.params.id);
    res.json({ lead: await logActivity(site, req.params.leadId, req.body ?? {}, req.actor) });
  },

  /** POST /leads/:leadId/plan — one AI call: profile, closing plan and dated follow-ups. */
  async plan(req, res) {
    const site = await findSite(req.params.id);
    res.json({ lead: await planFollowups(site, req.params.leadId, req.actor) });
  },

  /** POST /leads/:leadId/followups `{ text, channel?, purpose? }` — one written by a person. */
  async addFollowup(req, res) {
    const site = await findSite(req.params.id);
    res.json({ lead: await addFollowup(site, req.params.leadId, req.body ?? {}, req.actor) });
  },

  /** POST /leads/:leadId/followups/:followupId `{ change: sent|skipped|snooze }` */
  async setFollowup(req, res) {
    const site = await findSite(req.params.id);
    res.json({ lead: await setFollowup(site, req.params.leadId, req.params.followupId, String(req.body?.change ?? ''), req.actor) });
  },

  /** GET /links?status= */
  async links(req, res) {
    const site = await findSite(req.params.id);
    res.json(await listLinks(site, { status: req.query.status ? String(req.query.status) : null }));
  },

  /** GET /links.csv */
  async linksCsv(req, res) {
    const site = await findSite(req.params.id);
    const slug = String(site.domain ?? 'site').replace(/[^a-z0-9]+/gi, '-');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${slug}-links.csv"`);
    res.send(await linksCsv(site));
  },

  async createLink(req, res) {
    const site = await findSite(req.params.id);
    res.status(201).json({ link: await createLink(site, req.body ?? {}, req.actor) });
  },

  async updateLink(req, res) {
    const site = await findSite(req.params.id);
    res.json({ link: await updateLink(site, req.params.linkId, req.body ?? {}, req.actor) });
  },

  async deleteLink(req, res) {
    const site = await findSite(req.params.id);
    await deleteLink(site, req.params.linkId, req.actor);
    res.status(204).end();
  },

  /** POST /links/:linkId/check — the crawler opens the page and looks for the link. */
  async checkLink(req, res) {
    const site = await findSite(req.params.id);
    res.json({ link: await checkLink(site, req.params.linkId, req.actor) });
  },
};
