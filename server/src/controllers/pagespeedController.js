import { buildPageSpeedReport, enqueue } from '../services/pagespeed/index.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';

/** PageSpeed Insights per site: latest Lighthouse run per page, and a queue to run more. */

const STRATEGIES = { mobile: ['mobile'], desktop: ['desktop'], both: ['mobile', 'desktop'] };

async function findSite(id) {
  const site = await siteStore.get(id);
  if (!site) throw new HttpError(404, 'Site not found');
  return site;
}

export const pagespeedController = {
  /** GET /api/sites/:id/pagespeed */
  async report(req, res) {
    res.json(await buildPageSpeedReport(await findSite(req.params.id)));
  },

  /**
   * POST /api/sites/:id/pagespeed { urls?, strategy? } — 202 with the runs queued. Without `urls`, tests
   * the pages Search Console shows most. `strategy` is mobile (default; Google indexes mobile-first),
   * desktop or both.
   */
  async run(req, res) {
    const site = await findSite(req.params.id);
    const { urls, strategy = 'mobile' } = req.body ?? {};
    if (!STRATEGIES[strategy]) throw new HttpError(400, '"strategy" must be mobile, desktop or both');
    if (urls != null && (!Array.isArray(urls) || urls.some((url) => typeof url !== 'string'))) {
      throw new HttpError(400, '"urls" must be an array of URLs');
    }
    if (urls?.length > 20) throw new HttpError(400, 'At most 20 URLs per request');
    const queued = await enqueue(site, { urls, strategies: STRATEGIES[strategy] });
    res.status(202).json({ queued });
  },
};
