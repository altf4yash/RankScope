import { toPillarSummary } from '../services/analysis/pillarAnalyzer.js';
import { PILLARS, analysisScores, runAnalysis, toAnalysisDetail } from '../services/analysis/runAnalysis.js';
import { runCrawl } from '../services/crawler/crawler.js';
import { toPageSummary } from '../services/crawler/summary.js';
import { HttpError } from '../utils/errors.js';
import { findJob } from './crawlController.js';
import { parseCrawlOptions } from './crawlOptions.js';

function parsePillar(value) {
  if (!PILLARS.includes(value)) throw new HttpError(404, `Unknown analysis "${value}" (expected ${PILLARS.join(', ')} or full)`);
  return value;
}

async function findAnalyzedJob(jobId) {
  const job = await findJob(jobId);
  if (['queued', 'running'].includes(job.status)) {
    throw new HttpError(409, 'The crawl is still running; analysis is available once it finishes');
  }
  if (!job.analysis) throw new HttpError(404, 'No analysis for this crawl');
  return job;
}

async function findPillar(jobId, pillar) {
  const job = await findAnalyzedJob(jobId);
  const result = job.analysis[pillar];
  const name = pillar.toUpperCase();
  if (!result) throw new HttpError(404, `No ${name} analysis for this crawl (it was crawled before ${name} analysis existed)`);
  if (result.error) throw new HttpError(500, `${name} analysis failed: ${result.error}`);
  return result;
}

/** Crawls one URL synchronously and analyzes it. */
async function analyzeSinglePage(body) {
  const options = await parseCrawlOptions({ ...body, mode: 'page' });
  const result = await runCrawl(options);
  const [page] = result.pages;
  if (!page) {
    const reason = result.skipped[0]?.reason || 'The page could not be crawled';
    throw new HttpError(422, reason);
  }
  const analysis = runAnalysis({ url: options.startUrl, options, pages: result.pages, siteChecks: result.siteChecks });
  return { page, analysis };
}

/** A pillar's site report plus the one page's detail, for single-page responses. */
const withPageDetail = (result) => (result.error ? result : { ...toPillarSummary(result), page: result.pages[0] ?? null });

export const analysisController = {
  /** GET /api/analysis/:jobId/full — scores + site reports of every pillar. */
  async getFull(req, res) {
    const job = await findAnalyzedJob(req.params.jobId);
    res.json({ jobId: job.id, url: job.url, scores: analysisScores(job.analysis), ...toAnalysisDetail(job.analysis) });
  },

  /** GET /api/analysis/:jobId/:pillar — site score, issues grouped by rule, per-page scores. */
  async getPillar(req, res) {
    const pillar = parsePillar(req.params.pillar);
    res.json(toPillarSummary(await findPillar(req.params.jobId, pillar)));
  },

  /** GET /api/analysis/:jobId/:pillar/pages/:pageId — one page's full issue list and signals. */
  async getPagePillar(req, res) {
    const pillar = parsePillar(req.params.pillar);
    const result = await findPillar(req.params.jobId, pillar);
    const page = result.pages.find((analysis) => analysis.pageId === req.params.pageId);
    if (!page) throw new HttpError(404, `No ${pillar.toUpperCase()} analysis for this page (it failed to load or is not in this crawl)`);
    res.json(page);
  },

  /** POST /api/analysis/full { url, targetKeyword?, render? } — single-page crawl + every analysis. */
  async analyzeUrlFull(req, res) {
    const { page, analysis } = await analyzeSinglePage(req.body);
    res.json({
      page: toPageSummary(page),
      scores: analysisScores(analysis),
      ...Object.fromEntries(PILLARS.map((pillar) => [pillar, withPageDetail(analysis[pillar])])),
    });
  },

  /** POST /api/analysis/:pillar { url, targetKeyword?, render? } — single-page crawl + one analysis. */
  async analyzeUrl(req, res) {
    const pillar = parsePillar(req.params.pillar);
    const { page, analysis } = await analyzeSinglePage(req.body);
    const result = analysis[pillar];
    if (result.error) throw new HttpError(500, `${pillar.toUpperCase()} analysis failed: ${result.error}`);
    res.json({ page: toPageSummary(page), [pillar]: withPageDetail(result) });
  },
};
