import {
  addCompetitor,
  buildGapReport,
  discoverCompetitors,
  queueCompetitorCrawl,
} from '../services/competitors/index.js';
import { competitorStore } from '../store/competitorStore.js';
import { focusStore, parseFocusInput } from '../store/focusStore.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

/** `/api/sites/:id/competitors` — who beats us, what they have that we do not, and what to do first. */

const KINDS = new Set(['competitor', 'reference']);
const STATUSES = new Set(['tracked', 'ignored']);

async function findSite(id) {
  const site = await siteStore.get(id);
  if (!site) throw new HttpError(404, 'Site not found');
  return site;
}

async function findCompetitor(siteId, id) {
  const competitor = await competitorStore.get(siteId, id);
  if (!competitor) throw new HttpError(404, 'Competitor not found');
  return competitor;
}

export const competitorController = {
  /** GET /api/sites/:id/focus — the focus category, and every category it could be. */
  async focus(req, res) {
    const site = await findSite(req.params.id);
    res.json({
      focus: await focusStore.get(site.id),
      categories: site.categories ?? [],
    });
  },

  /**
   * PUT /api/sites/:id/focus `{ category, terms? }` — set it, or `{ category: null }` to clear.
   *
   * Clearing has to stay this easy: the whole strategy is "win one category, then widen", and
   * widening must never mean re-crawling anything.
   */
  async setFocus(req, res) {
    const site = await findSite(req.params.id);
    const input = parseFocusInput(req.body ?? {}, site);
    if (!input) {
      await focusStore.clear(site.id);
      logger.info(`Focus: ${site.domain} is no longer focused on one category`);
      return res.json({ focus: null, categories: site.categories ?? [] });
    }
    const focus = await focusStore.set(site.id, input);
    logger.info(`Focus: ${site.domain} is competing in "${focus.category}" first`);
    res.json({ focus, categories: site.categories ?? [] });
  },

  /** GET /api/sites/:id/competitors — the whole gap report. Cheap: no crawl, no model call. */
  async report(req, res) {
    res.json(await buildGapReport(await findSite(req.params.id)));
  },

  /** POST /api/sites/:id/competitors/discover — refresh the list from recent AI-visibility sweeps. */
  async discover(req, res) {
    res.json(await discoverCompetitors(await findSite(req.params.id)));
  },

  /** POST /api/sites/:id/competitors { domain } — track one the sweeps have not cited yet. */
  async add(req, res) {
    const site = await findSite(req.params.id);
    res.status(201).json({ competitor: await addCompetitor(site, req.body?.domain) });
  },

  /** PATCH /api/sites/:id/competitors/:competitorId { kind?, status?, name? } */
  async update(req, res) {
    const site = await findSite(req.params.id);
    await findCompetitor(site.id, req.params.competitorId);

    const patch = {};
    if (req.body?.kind !== undefined) {
      if (!KINDS.has(req.body.kind)) throw new HttpError(400, '"kind" must be "competitor" or "reference"');
      patch.kind = req.body.kind;
    }
    if (req.body?.status !== undefined) {
      if (!STATUSES.has(req.body.status)) throw new HttpError(400, '"status" must be "tracked" or "ignored"');
      patch.status = req.body.status;
    }
    if (req.body?.name !== undefined) patch.name = req.body.name ? String(req.body.name).slice(0, 255) : null;
    if (!Object.keys(patch).length) throw new HttpError(400, 'Nothing to update');

    res.json({ competitor: await competitorStore.update(site.id, req.params.competitorId, patch) });
  },

  /** DELETE /api/sites/:id/competitors/:competitorId — the crawl it produced is kept. */
  async remove(req, res) {
    const site = await findSite(req.params.id);
    await findCompetitor(site.id, req.params.competitorId);
    await competitorStore.remove(site.id, req.params.competitorId);
    res.status(204).end();
  },

  /** POST /api/sites/:id/competitors/:competitorId/crawl — 202; watch the job like any other crawl. */
  async crawl(req, res) {
    const site = await findSite(req.params.id);
    const competitor = await findCompetitor(site.id, req.params.competitorId);
    const queued = await queueCompetitorCrawl(site, competitor, req.app.get('io'), {
      maxPages: Number(req.body?.maxPages) || undefined,
      render: Boolean(req.body?.render),
    });
    res.status(202).json(queued);
  },

  /** GET /api/sites/:id/competitors/:competitorId — one competitor's full profile (topics, page list). */
  async get(req, res) {
    const site = await findSite(req.params.id);
    res.json({ competitor: await findCompetitor(site.id, req.params.competitorId) });
  },
};
