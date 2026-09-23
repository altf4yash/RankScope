import { pageAnalyses } from '../services/analysis/runAnalysis.js';
import { generateContent } from '../services/content/index.js';
import { FORMATS, LENGTHS, TONES, parseContentOptions } from '../services/content/options.js';
import { isAiConfigured, aiDescription } from '../services/ai/aiClient.js';
import { HttpError } from '../utils/errors.js';
import { findJob } from './crawlController.js';

/** Loads the crawled page and its three pillar analyses for the `optimize` format. */
async function findPageContext(jobId, pageId) {
  const job = await findJob(jobId);
  const page = job.pages.find((candidate) => candidate.id === pageId);
  if (!page) throw new HttpError(404, 'Page not found in this crawl');
  if (page.error || !page.meta) throw new HttpError(422, 'That page failed to load during the crawl, so there is nothing to optimize');
  return { page, analyses: pageAnalyses(job.analysis, pageId) };
}

export const contentController = {
  /** GET /api/content/formats — what the Content Studio form offers, and whether generation is available. */
  async getFormats(_req, res) {
    res.json({
      formats: FORMATS,
      tones: TONES,
      lengths: LENGTHS,
      ai: { configured: isAiConfigured(), ...aiDescription() },
    });
  },

  /** POST /api/content/:format — generate one piece of content. */
  async create(req, res) {
    const options = parseContentOptions(req.params.format, req.body);
    const context = options.format === 'optimize' ? await findPageContext(options.jobId, options.pageId) : {};
    res.status(201).json(await generateContent(options, context));
  },
};
