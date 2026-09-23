import { generateInsights } from '../services/ai/orchestrator.js';
import { jobStore } from '../store/jobStore.js';
import { HttpError } from '../utils/errors.js';
import { findJob } from './crawlController.js';

/**
 * AI insights are cached on `job.analysis.ai` so a crawl is never paid for twice.
 * `toAnalysisSummary`/`toAnalysisDetail` only iterate PILLARS (seo/aeo/geo), so this key
 * does not leak into the pillar lists or socket payloads.
 */

async function findAnalyzedJob(jobId) {
  const job = await findJob(jobId);
  if (['queued', 'running'].includes(job.status)) {
    throw new HttpError(409, 'The crawl is still running; AI insights are available once it finishes');
  }
  if (!job.analysis) throw new HttpError(404, 'No analysis for this crawl, so there is nothing to summarize');
  return job;
}

/** Generates insights and caches them on the job. */
async function generateAndCache(job) {
  const insights = await generateInsights(job);
  await jobStore.update(job.id, { analysis: { ...job.analysis, ai: insights } });
  return insights;
}

export const aiController = {
  /** GET /api/ai/insights/:jobId — cached insights, or 404 if none have been generated yet. */
  async getInsights(req, res) {
    const job = await findAnalyzedJob(req.params.jobId);
    if (!job.analysis.ai) throw new HttpError(404, 'No AI insights yet for this crawl; POST to this URL to generate them');
    res.json({ jobId: job.id, url: job.url, insights: job.analysis.ai });
  },

  /**
   * POST /api/ai/insights/:jobId — returns the cached insights, or generates them.
   * `?refresh=true` (or `{ refresh: true }`) regenerates and replaces the cache.
   */
  async createInsights(req, res) {
    const job = await findAnalyzedJob(req.params.jobId);
    const refresh = req.query.refresh === 'true' || req.body?.refresh === true;

    if (job.analysis.ai && !refresh) {
      res.json({ jobId: job.id, url: job.url, cached: true, insights: job.analysis.ai });
      return;
    }

    const insights = await generateAndCache(job);
    res.status(201).json({ jobId: job.id, url: job.url, cached: false, insights });
  },
};
