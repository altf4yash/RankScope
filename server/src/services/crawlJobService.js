import { jobStore } from '../store/index.js';
import { logger } from '../utils/logger.js';
import { PILLARS, runAnalysis, toAnalysisDetail, toAnalysisSummary } from './analysis/runAnalysis.js';
import { runCrawl } from './crawler/crawler.js';
import { toPageSummary } from './crawler/summary.js';

export const jobRoom = (jobId) => `job:${jobId}`;

/** Creates a crawl job and runs it in the background, streaming progress over Socket.io. */
export async function startCrawlJob(options, io) {
  const job = await jobStore.create({ url: options.startUrl, options, siteId: options.siteId ?? null });
  const emit = (event, payload = {}) => io.to(jobRoom(job.id)).emit(event, { jobId: job.id, ...payload });

  queueMicrotask(async () => {
    await jobStore.update(job.id, { status: 'running', startedAt: new Date().toISOString() });
    emit('crawl:status', { status: 'running' });
    logger.info(`Crawl ${job.id} started: ${options.startUrl} (${options.mode})`);

    try {
      const result = await runCrawl(options, {
        isCancelled: () => job.cancelRequested,
        onSiteChecks: (siteChecks) => {
          job.siteChecks = siteChecks;
          emit('crawl:site-checks', { siteChecks });
        },
        onPage: (page) => {
          job.pages.push(page);
          emit('crawl:page', { page: toPageSummary(page) });
        },
        onProgress: (progress) => {
          job.progress = progress;
          emit('crawl:progress', { progress });
        },
      });

      const status = result.cancelled ? 'cancelled' : 'completed';
      // Analyze before flipping the status, so a client refetching on `crawl:complete` gets the scores too.
      // Cancelled crawls are analyzed as well: partial results are still useful.
      const analysis = runAnalysis({ ...job, pages: result.pages, siteChecks: result.siteChecks });
      await jobStore.update(job.id, {
        status,
        pages: result.pages,
        skipped: result.skipped,
        summary: result.summary,
        analysis,
        progress: { ...job.progress, inFlight: 0, queued: 0, percent: 100 },
        finishedAt: new Date().toISOString(),
      });
      emit('crawl:analysis', { analysis: toAnalysisSummary(analysis) });
      emit('crawl:complete', { status, summary: result.summary });
      logger.info(`Crawl ${job.id} ${status}: ${result.pages.length} page(s)`);
    } catch (err) {
      await jobStore.update(job.id, { status: 'failed', error: err.message, finishedAt: new Date().toISOString() });
      emit('crawl:failed', { error: err.message });
      logger.error(`Crawl ${job.id} failed:`, err);
    }
  });

  return job;
}

export function toJobSummary(job) {
  return {
    id: job.id,
    siteId: job.siteId ?? null,
    url: job.url,
    status: job.status,
    options: job.options,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    progress: job.progress,
    // A persisted store lists jobs without their pages, so it supplies the count separately
    pagesCrawled: job.pagesCrawled ?? job.pages.length,
    summary: job.summary,
    siteChecks: job.siteChecks
      ? {
          https: job.siteChecks.https.passed,
          robots: job.siteChecks.robots.exists,
          sitemap: job.siteChecks.sitemap.exists,
        }
      : null,
    analysis: toAnalysisSummary(job.analysis),
    error: job.error,
  };
}

/** pageId → score for one pillar */
const pageScores = (result) => new Map((result?.pages || []).map((page) => [page.pageId, page.score]));

export function toJobDetail(job) {
  const [seo, aeo, geo] = PILLARS.map((pillar) => pageScores(job.analysis?.[pillar]));
  return {
    ...toJobSummary(job),
    siteChecks: job.siteChecks,
    skipped: job.skipped,
    analysis: toAnalysisDetail(job.analysis),
    pages: job.pages.map((page) => ({
      ...toPageSummary(page),
      seoScore: seo.get(page.id) ?? null,
      aeoScore: aeo.get(page.id) ?? null,
      geoScore: geo.get(page.id) ?? null,
    })),
  };
}
