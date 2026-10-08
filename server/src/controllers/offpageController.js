import {
  backlinksCsv,
  checkBacklinks,
  checkListings,
  getOffPage,
  importLinksExport,
  offPageSummary,
  scanMentions,
  scoreDomains,
  syncSources,
  trackCitedSources,
} from '../services/offpage/index.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';

/** `/api/sites/:id/offpage` — M9 Off-page SEO: backlinks, their strength, and link opportunities. */

async function findSite(id) {
  const site = await siteStore.get(id);
  if (!site) throw new HttpError(404, 'Site not found');
  return site;
}

export const offpageController = {
  /** GET — the profile, the backlinks, AI-cited sources and the outreach counts. */
  async overview(req, res) {
    res.json(await getOffPage(await findSite(req.params.id)));
  },

  /** GET /summary — the few numbers the site page shows. */
  async summary(req, res) {
    res.json(await offPageSummary(await findSite(req.params.id)));
  },

  /** POST /sync — collect from Bing and the tracker, score new sites, check the pages that most need it. */
  async sync(req, res) {
    const site = await findSite(req.params.id);
    const synced = await syncSources(site, req.actor);
    const scored = await scoreDomains(site).catch((err) => ({ scored: 0, error: err.message }));
    const checked = await checkBacklinks(site);
    res.json({ synced, scored, checked, offpage: await getOffPage(site) });
  },

  /** POST /check `{ ids? }` — open linking pages now (capped). */
  async check(req, res) {
    const site = await findSite(req.params.id);
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String).slice(0, 25) : null;
    const checked = await checkBacklinks(site, { ids });
    res.json({ checked, offpage: await getOffPage(site) });
  },

  /** POST /import — the CSV text of a Search Console Links export (sent as text/csv). */
  async import(req, res) {
    const site = await findSite(req.params.id);
    const csv = typeof req.body === 'string' ? req.body : req.body?.csv;
    const imported = await importLinksExport(site, csv, req.actor);
    res.json({ imported, offpage: await getOffPage(site) });
  },

  /** POST /listings/check — open the directory listings: the link, and the same name, address and phone. */
  async checkListings(req, res) {
    const site = await findSite(req.params.id);
    const listings = await checkListings(site, req.actor);
    res.json({ listings, offpage: await getOffPage(site) });
  },

  /** POST /mentions — search the news for the brand now. */
  async mentions(req, res) {
    const site = await findSite(req.params.id);
    const result = await scanMentions(site, req.actor);
    res.json({ mentions: result, offpage: await getOffPage(site) });
  },

  /** POST /track `{ domains }` — add AI-cited sites to the link tracker. */
  async track(req, res) {
    const site = await findSite(req.params.id);
    const domains = Array.isArray(req.body?.domains) ? req.body.domains.map(String).slice(0, 50) : [];
    const added = await trackCitedSources(site, domains, req.actor);
    res.json({ added, offpage: await getOffPage(site) });
  },

  /** GET /backlinks.csv */
  async csv(req, res) {
    const site = await findSite(req.params.id);
    const slug = String(site.domain ?? 'site').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${slug}-backlinks.csv"`);
    res.send(await backlinksCsv(site));
  },
};
