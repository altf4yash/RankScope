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
import { checkAllPublications, checkPublication } from '../services/publish/liveCheck.js';
import { recordEvent } from '../services/audit/index.js';
import { draftStore } from '../store/draftStore.js';
import { publicationStore } from '../store/publicationStore.js';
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

/** Audit action names for a review, keyed by the status it moved the draft to. */
const REVIEW_ACTION = { approved: 'draft.approve', rejected: 'draft.reject', draft: 'draft.reopen' };
const REVIEW_VERB = { approved: 'Approved', rejected: 'Rejected', draft: 'Reopened' };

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
      recordEvent({
        actor: req.actor,
        agent: 'content-pipeline',
        siteId: site.id,
        action: 'draft.generate',
        entityType: 'draft',
        entityId: draft.id,
        platform: 'website',
        summary: `Drafted "${draft.title}"`,
        details: { format: draft.format, kind: draft.kind, costUsd: draft.costUsd ?? null, overall: draft.scores?.overall ?? null },
      });
      res.status(201).json({ draft });
    } catch (err) {
      recordEvent({
        actor: req.actor,
        agent: 'content-pipeline',
        siteId: site.id,
        action: 'draft.generate',
        entityType: 'draft',
        platform: 'website',
        summary: 'Drafting failed',
        error: err,
      });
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
    const status = String(req.body?.status ?? '');
    const draft = await reviewDraft(site, req.params.draftId, { status, notes: req.body?.notes ?? null });
    recordEvent({
      actor: req.actor,
      siteId: site.id,
      action: REVIEW_ACTION[status] ?? 'draft.review',
      entityType: 'draft',
      entityId: draft.id,
      platform: 'website',
      summary: `${REVIEW_VERB[status] ?? 'Reviewed'} "${draft.title}"`,
      details: req.body?.notes ? { notes: String(req.body.notes).slice(0, 500) } : null,
    });
    res.json({ draft });
  },

  /** DELETE /api/sites/:id/pipeline/drafts/:draftId */
  async remove(req, res) {
    const site = await findSite(req.params.id);
    const draft = await draftStore.get(site.id, req.params.draftId);
    if (!draft) throw new HttpError(404, 'Draft not found');
    await draftStore.remove(site.id, req.params.draftId);
    recordEvent({
      actor: req.actor,
      siteId: site.id,
      action: 'draft.delete',
      entityType: 'draft',
      entityId: draft.id,
      platform: 'website',
      summary: `Deleted "${draft.title}"`,
    });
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
    const force = req.body?.force === true;
    let result;
    try {
      result = await publishDraft(site, req.params.draftId, { force });
    } catch (err) {
      // A refused publish is worth a line too: it is the gate doing its job, and someone tried
      recordEvent({
        actor: req.actor,
        siteId: site.id,
        action: 'draft.publish',
        entityType: 'draft',
        entityId: req.params.draftId,
        platform: 'website',
        summary: 'Publish refused',
        error: err,
      });
      throw err;
    }
    recordEvent({
      actor: req.actor,
      siteId: site.id,
      action: 'draft.publish',
      entityType: 'publication',
      entityId: result.publication.id,
      platform: 'website',
      summary: `Published /blog/${result.publication.slug}`,
      details: { draftId: req.params.draftId, url: result.url, force, warnings: result.warnings?.length ?? 0 },
    });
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
    const result = await fillPlaceholders(site, req.params.draftId, fills);
    recordEvent({
      actor: req.actor,
      siteId: site.id,
      action: 'draft.fill_facts',
      entityType: 'draft',
      entityId: req.params.draftId,
      platform: 'website',
      summary: `Filled ${result.applied.length} fact(s), ${result.remaining.length} left`,
      details: { applied: result.applied },
    });
    res.json(result);
  },

  /** POST /api/sites/:id/pipeline/published/:publicationId/withdraw — take it off the site. */
  async withdraw(req, res) {
    const site = await findSite(req.params.id);
    const publication = await withdrawPublication(site, req.params.publicationId);
    recordEvent({
      actor: req.actor,
      siteId: site.id,
      action: 'publication.withdraw',
      entityType: 'publication',
      entityId: publication.id,
      platform: 'website',
      summary: `Withdrew /blog/${publication.slug}`,
    });
    res.json({ publication });
  },

  /**
   * POST /api/sites/:id/pipeline/published/check — fetch every published article's real URL and
   * record whether the website is serving it. Reads someone else's server, so it is a POST.
   */
  async checkAll(req, res) {
    const site = await findSite(req.params.id);
    res.json({ checks: await checkAllPublications(site) });
  },

  /** POST /api/sites/:id/pipeline/published/:publicationId/check — the same, for one article. */
  async checkOne(req, res) {
    const site = await findSite(req.params.id);
    const publication = await publicationStore.get(site.id, req.params.publicationId);
    if (!publication) throw new HttpError(404, 'Publication not found');
    res.json({ check: await checkPublication(site, publication) });
  },
};
