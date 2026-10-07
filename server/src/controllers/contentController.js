import { pageAnalyses } from '../services/analysis/runAnalysis.js';
import { generateContent } from '../services/content/index.js';
import { parseContentOptions } from '../services/content/options.js';
import { HttpError } from '../utils/errors.js';
import { findJob } from './crawlController.js';

/**
 * `/api/content/optimize` — rewrite one crawled page from its own SEO/AEO/GEO findings.
 *
 * This is what remains of Content Studio. Its other formats (LinkedIn, YouTube, blog) were replaced
 * by the marketing content engine, which writes them in the brand voice and reviews them; optimising
 * an existing page has no equivalent there, so it lives on, launched from the crawled page itself.
 */

/** Loads the crawled page and its three pillar analyses. */
async function findPageContext(jobId, pageId) {
  const job = await findJob(jobId);
  const page = job.pages.find((candidate) => candidate.id === pageId);
  if (!page) throw new HttpError(404, 'Page not found in this crawl');
  if (page.error || !page.meta) throw new HttpError(422, 'That page failed to load during the crawl, so there is nothing to optimize');
  return { page, analyses: pageAnalyses(job.analysis, pageId), siteId: job.siteId ?? null };
}

export const contentController = {
  /** POST /api/content/optimize `{ jobId, pageId, keywords?, tone?, notes? }` */
  async optimize(req, res) {
    const options = parseContentOptions('optimize', req.body);
    const context = await findPageContext(options.jobId, options.pageId);
    res.status(201).json(await generateContent(options, { ...context, spend: { siteId: context.siteId, feature: 'content-studio' } }));
  },
};
