import { visibleSites } from '../services/auth/access.js';
import { inspectDomain } from '../services/sites/index.js';
import { gscStore } from '../store/gscStore.js';
import { jobStore } from '../store/index.js';
import { parseSiteInput, siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';

/**
 * `/api/sites` — the portfolio we actually operate.
 *
 * A site is the root entity everything else hangs off: crawls belong to one, score history is per one,
 * and the agent reads its industry/audience/categories/competitors so a B2C insurer and a B2B developer
 * API do not get the same generic treatment.
 */

async function findSite(id) {
  const site = await siteStore.get(id);
  if (!site) throw new HttpError(404, 'Site not found');
  return site;
}

/** Latest crawl plus the score trend, so the sites list is useful without a second round trip. */
async function withLatest(site) {
  const [history, gsc] = await Promise.all([jobStore.history(site.id, 30), gscStore.getState(site.id)]);
  const latest = history.at(-1) ?? null;
  return {
    ...site,
    latest,
    history,
    // Search Console sync state, so lists can show which sites are connected without another request
    gsc,
    // Movement since the previous crawl — the number that says whether the work is paying off
    delta: history.length >= 2 && latest?.overall != null && history.at(-2)?.overall != null
      ? latest.overall - history.at(-2).overall
      : null,
  };
}

export const siteController = {
  /** GET /api/sites */
  async list(req, res) {
    // Only the sites this person may see (Users → access); everyone in the proxy modes
    const sites = visibleSites(req.actor?.access, await siteStore.list());
    res.json({ sites: await Promise.all(sites.map(withLatest)) });
  },

  /** GET /api/sites/:id */
  async get(req, res) {
    res.json({ site: await withLatest(await findSite(req.params.id)) });
  },

  /**
   * POST /api/sites/inspect `{ domain, useAi? }` — read a domain's home page and suggest the rest.
   *
   * Saves nothing. It answers "what is this site?" so the add form can pre-fill, and every field
   * comes back with where it came from, because a wrong industry written silently into every later
   * prompt is worse than an empty field.
   */
  async inspect(req, res) {
    const domain = req.body?.domain;
    if (!domain) throw new HttpError(400, '"domain" is required');
    res.json(await inspectDomain(domain, { useAi: req.body?.useAi !== false }));
  },

  /** POST /api/sites { domain, name, industry?, audience?, categories?, competitors? } */
  async create(req, res) {
    const input = parseSiteInput(req.body);
    res.status(201).json({ site: await siteStore.create(input) });
  },

  /** PATCH /api/sites/:id — partial update; only the fields present are touched. */
  async update(req, res) {
    const site = await findSite(req.params.id);
    const patch = parseSiteInput(req.body, { partial: true });
    res.json({ site: await siteStore.update(site.id, patch) });
  },

  /** DELETE /api/sites/:id — crawls survive, their `site_id` is nulled by the FK. */
  async remove(req, res) {
    await findSite(req.params.id);
    await siteStore.remove(req.params.id);
    res.status(204).end();
  },

  /** GET /api/sites/:id/history — score trend, oldest first. */
  async history(req, res) {
    const site = await findSite(req.params.id);
    res.json({ siteId: site.id, history: await jobStore.history(site.id, Number(req.query.limit) || 50) });
  },
};
