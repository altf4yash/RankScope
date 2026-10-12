import { dismiss, draftReplies, listInbox, markReplied, qualifyNewLeads, sendReply, unqualifiedLeads, updateDraft } from '../services/marketing/inbox/index.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';

/** `/api/sites/:id/marketing/inbox*` and new-lead scoring (M10). */

async function findSite(id) {
  const site = await siteStore.get(id);
  if (!site) throw new HttpError(404, 'Site not found');
  return site;
}

export const marketingInboxController = {
  /** GET /inbox?status= — comments and messages, newest first, with counts and whether replies can be posted. */
  async inbox(req, res) {
    const site = await findSite(req.params.id);
    res.json(await listInbox(site, { status: req.query.status ? String(req.query.status) : null }));
  },

  /** POST /inbox/draft `{ ids? }` — drafts replies (new ones, or the ones named). */
  async draft(req, res) {
    const site = await findSite(req.params.id);
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : null;
    res.json(await draftReplies(site, { ids, limit: ids?.length ?? 20 }, req.actor));
  },

  /** PATCH /inbox/:itemId `{ reply?, privateReply? }` */
  async update(req, res) {
    const site = await findSite(req.params.id);
    res.json({ item: await updateDraft(site, req.params.itemId, req.body ?? {}, req.actor) });
  },

  /** POST /inbox/:itemId/send `{ text? }` — posts the approved reply through n8n (an approver's). */
  async send(req, res) {
    const site = await findSite(req.params.id);
    res.json({ item: await sendReply(site, req.params.itemId, req.body ?? {}, req.actor) });
  },

  /** POST /inbox/:itemId/replied — answered by hand on the platform. */
  async replied(req, res) {
    const site = await findSite(req.params.id);
    res.json({ item: await markReplied(site, req.params.itemId, req.actor) });
  },

  /** POST /inbox/:itemId/dismiss */
  async dismiss(req, res) {
    const site = await findSite(req.params.id);
    res.json({ item: await dismiss(site, req.params.itemId, req.actor) });
  },

  /** GET /leads-to-qualify — leads that arrived with a message and have no score yet. */
  async toQualify(req, res) {
    const site = await findSite(req.params.id);
    const leads = await unqualifiedLeads(site);
    res.json({ leads: leads.map(({ id, name, platform, contact, createdAt, activity }) => ({ id, name, platform, contact, createdAt, message: [...(activity ?? [])].reverse().find((entry) => entry.dir === 'in')?.text ?? null })) });
  },

  /** POST /leads-to-qualify `{ limit? }` — scores them with the Lead Qualifier, onto each lead. */
  async qualify(req, res) {
    const site = await findSite(req.params.id);
    res.json(await qualifyNewLeads(site, { limit: Math.min(Number(req.body?.limit) || 10, 25) }, req.actor));
  },
};
