import { describeProviderError } from '../services/ai/providers.js';
import {
  buildFixReport,
  buildQueueReport,
  competitorContext,
  generateDraft,
  nextUp,
  reviewDraft,
} from '../services/pipeline/index.js';
import { LENGTHS, TONES } from '../services/content/options.js';
import {
  buildPublishReport,
  fillPlaceholders,
  previewPublication,
  publishDraft,
  withdrawPublication,
} from '../services/publish/index.js';
import { draftStore } from '../store/draftStore.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';

/**
 * `/api/sites/:id/pipeline` — the agent picks a gap, writes against it, scores what it wrote, and
 * leaves it in a review queue. Nothing here publishes; see the guardrail in `services/pipeline`.
 */

async function findSite(id) {
  const site = await siteStore.get(id);
  if (!site) throw new HttpError(404, 'Site not found');
  return site;
}

const oneOf = (value, field, allowed, fallback) => {
  if (value == null) return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (!allowed.includes(normalized)) throw new HttpError(400, `"${field}" must be one of ${allowed.join(', ')}`);
  return normalized;
};

export const pipelineController = {
  /** GET /api/sites/:id/pipeline — the review queue, plus what the agent would write next. */
  async report(req, res) {
    const site = await findSite(req.params.id);
    const [queue, next, competitors] = await Promise.all([
      buildQueueReport(site),
      nextUp(site),
      competitorContext(site),
    ]);
    res.json({ ...queue, nextUp: next, competitors });
  },

  /**
   * POST /api/sites/:id/pipeline/drafts `{ queueIndex?, tone?, length? }`
   * Omit `queueIndex` for the one-click path: the agent picks the highest-value gap itself.
   */
  async create(req, res) {
    const site = await findSite(req.params.id);
    const queueIndex =
      req.body?.queueIndex == null ? null : Number.parseInt(req.body.queueIndex, 10);
    if (queueIndex != null && (!Number.isInteger(queueIndex) || queueIndex < 0)) {
      throw new HttpError(400, '"queueIndex" must be a non-negative integer');
    }

    try {
      const draft = await generateDraft(site, {
        queueIndex,
        tone: oneOf(req.body?.tone, 'tone', TONES, 'professional'),
        length: oneOf(req.body?.length, 'length', LENGTHS, 'medium'),
        // A weak first attempt is rewritten once. That is a second paid call, so it can be declined.
        revise: req.body?.revise !== false,
      });
      res.status(201).json({ draft });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      const { status, message } = describeProviderError(err);
      throw new HttpError(status >= 500 ? 502 : status, message);
    }
  },

  /** GET /api/sites/:id/pipeline/drafts/:draftId — one draft in full, with its markdown. */
  async get(req, res) {
    const site = await findSite(req.params.id);
    const draft = await draftStore.get(site.id, req.params.draftId);
    if (!draft) throw new HttpError(404, 'Draft not found');
    res.json({ draft });
  },

  /** PATCH /api/sites/:id/pipeline/drafts/:draftId `{ status, notes? }` — approve or reject. */
  async review(req, res) {
    const site = await findSite(req.params.id);
    res.json({
      draft: await reviewDraft(site, req.params.draftId, {
        status: String(req.body?.status ?? ''),
        notes: req.body?.notes ?? null,
      }),
    });
  },

  /** DELETE /api/sites/:id/pipeline/drafts/:draftId */
  async remove(req, res) {
    const site = await findSite(req.params.id);
    if (!(await draftStore.get(site.id, req.params.draftId))) throw new HttpError(404, 'Draft not found');
    await draftStore.remove(site.id, req.params.draftId);
    res.status(204).end();
  },

  /** GET /api/sites/:id/pipeline/fixes — technical fixes as pasteable code, from the newest crawl. */
  async fixes(req, res) {
    res.json(await buildFixReport(await findSite(req.params.id)));
  },

  /** GET /api/sites/:id/pipeline/published — what is live, and what it was published with. */
  async published(req, res) {
    res.json(await buildPublishReport(await findSite(req.params.id)));
  },

  /**
   * GET /api/sites/:id/pipeline/drafts/:draftId/preview — exactly what would go live, stored nowhere.
   * The Publish button calls this first so nothing is published sight-unseen.
   */
  async preview(req, res) {
    const site = await findSite(req.params.id);
    res.json(await previewPublication(site, req.params.draftId));
  },

  /** POST /api/sites/:id/pipeline/drafts/:draftId/publish `{ force? }` */
  async publish(req, res) {
    const site = await findSite(req.params.id);
    const result = await publishDraft(site, req.params.draftId, { force: req.body?.force === true });
    res.status(201).json(result);
  },

  /**
   * PATCH /api/sites/:id/pipeline/drafts/:draftId/placeholders `{ fills: { id: value } }`
   * The reviewer supplying the facts the generator refused to invent.
   */
  async fill(req, res) {
    const site = await findSite(req.params.id);
    const fills = req.body?.fills;
    if (!fills || typeof fills !== 'object' || Array.isArray(fills)) {
      throw new HttpError(400, '"fills" must be an object of { placeholderId: value }');
    }
    res.json(await fillPlaceholders(site, req.params.draftId, fills));
  },

  /** POST /api/sites/:id/pipeline/published/:publicationId/withdraw — take it off the site. */
  async withdraw(req, res) {
    const site = await findSite(req.params.id);
    res.json({ publication: await withdrawPublication(site, req.params.publicationId) });
  },
};
