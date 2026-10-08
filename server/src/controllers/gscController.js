import { serviceAccountEmail } from '../services/google/auth.js';
import { listProperties } from '../services/gsc/client.js';
import { buildOverview, buildPageQueries, buildQueryTrend } from '../services/gsc/report.js';
import { isGscConfigured, syncSite } from '../services/gsc/sync.js';
import { withBrandTerms } from '../services/marketing/brand/index.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';

/**
 * Google Search Console: real queries, impressions, clicks and positions for the sites we operate.
 */

async function findSite(id) {
  const site = await siteStore.get(id);
  if (!site) throw new HttpError(404, 'Site not found');
  return site;
}

/** The brand's other names (Marketing → Brand) count as brand searches in every report here. */
const findBrandedSite = async (id) => withBrandTerms(await findSite(id));

/** `?days=` bounded to what GSC can hold, so a typo cannot ask for a decade. */
function daysParam(value, fallback) {
  const days = Number(value);
  if (!value) return fallback;
  if (!Number.isInteger(days) || days < 1 || days > 480) throw new HttpError(400, '"days" must be a whole number from 1 to 480');
  return days;
}

export const gscController = {
  /**
   * GET /api/gsc/status — is Google connected, as which account, and which properties it can see.
   * The UI uses this to tell the user exactly which email to add in Search Console.
   */
  async status(_req, res) {
    if (!isGscConfigured()) return res.json({ configured: false, serviceAccount: null, properties: [] });
    try {
      res.json({ configured: true, serviceAccount: serviceAccountEmail(), properties: await listProperties() });
    } catch (err) {
      res.json({ configured: true, serviceAccount: serviceAccountEmail(), properties: [], error: err.message });
    }
  },

  /** GET /api/sites/:id/gsc?days=28 */
  async overview(req, res) {
    const site = await findBrandedSite(req.params.id);
    res.json(await buildOverview(site, { days: daysParam(req.query.days, 28) }));
  },

  /**
   * POST /api/sites/:id/gsc/sync { full? } — pull now instead of waiting for the daily run.
   * Returns the resulting sync state; a Google-side failure is a 200 with `status: 'error'`, because
   * the request itself worked and the error text is what the user needs to read.
   */
  async sync(req, res) {
    const site = await findSite(req.params.id);
    if (!isGscConfigured()) throw new HttpError(503, 'Search Console is not configured: paste the service account key in Settings → SEO');
    res.json({ state: await syncSite(site, { full: req.body?.full === true }) });
  },

  /** GET /api/sites/:id/gsc/query?q=…&days=90 */
  async query(req, res) {
    const site = await findBrandedSite(req.params.id);
    const query = String(req.query.q ?? '').trim();
    if (!query) throw new HttpError(400, '"q" is required');
    res.json(await buildQueryTrend(site, query, { days: daysParam(req.query.days, 90) }));
  },

  /** GET /api/sites/:id/gsc/page?url=…&days=90 */
  async page(req, res) {
    const site = await findBrandedSite(req.params.id);
    const url = String(req.query.url ?? '').trim();
    if (!url) throw new HttpError(400, '"url" is required');
    res.json(await buildPageQueries(site, url, { days: daysParam(req.query.days, 90) }));
  },
};
