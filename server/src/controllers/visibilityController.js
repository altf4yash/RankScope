import { buildVisibilityReport, questionsFromGsc, startSweep, suggestQuestions } from '../services/visibility/index.js';
import { describeProviderError } from '../services/ai/providers.js';
import { siteStore } from '../store/siteStore.js';
import { normalizeQuery, visibilityStore } from '../store/visibilityStore.js';
import { HttpError } from '../utils/errors.js';

/** `/api/sites/:id/visibility` — which answer-engine questions cite us, and who they cite instead. */

const SOURCES = new Set(['gsc', 'ai', 'manual']);

async function findSite(id) {
  const site = await siteStore.get(id);
  if (!site) throw new HttpError(404, 'Site not found');
  return site;
}

export const visibilityController = {
  /** GET /api/sites/:id/visibility */
  async report(req, res) {
    res.json(await buildVisibilityReport(await findSite(req.params.id)));
  },

  /** POST /api/sites/:id/visibility/questions { questions: [{ query, category?, source? }] | string[] } */
  async addQuestions(req, res) {
    const site = await findSite(req.params.id);
    const raw = req.body?.questions;
    if (!Array.isArray(raw) || !raw.length) throw new HttpError(400, '"questions" must be a non-empty array');
    if (raw.length > 100) throw new HttpError(400, 'At most 100 questions at a time');

    const items = raw.map((item) => {
      const entry = typeof item === 'string' ? { query: item } : item ?? {};
      const query = normalizeQuery(entry.query);
      if (query.length < 3 || query.length > 500) throw new HttpError(400, 'Each question must be 3–500 characters');
      return {
        query,
        category: entry.category ? String(entry.category).slice(0, 100) : null,
        source: SOURCES.has(entry.source) ? entry.source : 'manual',
      };
    });
    const added = await visibilityStore.addQueries(site.id, items);
    res.status(201).json({ added, skipped: items.length - added.length });
  },

  /** DELETE /api/sites/:id/visibility/questions/:questionId — past checks are kept for history. */
  async removeQuestion(req, res) {
    const site = await findSite(req.params.id);
    await visibilityStore.removeQuery(site.id, req.params.questionId);
    res.status(204).end();
  },

  /**
   * GET /api/sites/:id/visibility/suggestions?from=gsc|ai — candidates to track, not yet added.
   * `ai` spends one model call; `gsc` is free.
   */
  async suggestions(req, res) {
    const site = await findSite(req.params.id);
    if (req.query.from === 'gsc') return res.json({ suggestions: await questionsFromGsc(site) });
    try {
      res.json({ suggestions: await suggestQuestions(site) });
    } catch (err) {
      if (err instanceof HttpError) throw err;
      const { status, message } = describeProviderError(err);
      throw new HttpError(status >= 500 ? 502 : status, message);
    }
  },

  /** POST /api/sites/:id/visibility/sweep — 202; poll the report for progress. */
  async sweep(req, res) {
    res.status(202).json({ sweep: await startSweep(await findSite(req.params.id)) });
  },

  /** GET /api/sites/:id/visibility/checks/:checkId — one answer in full, with its sources. */
  async check(req, res) {
    const site = await findSite(req.params.id);
    const check = await visibilityStore.getCheck(site.id, req.params.checkId);
    if (!check) throw new HttpError(404, 'Check not found');
    res.json({ check });
  },
};
