import { pageAnalyses } from '../services/analysis/runAnalysis.js';
import { crawlPage } from '../services/crawler/crawler.js';
import { runSiteChecks } from '../services/crawler/siteChecks.js';
import { startCrawlJob, toJobDetail, toJobSummary } from '../services/crawlJobService.js';
import { canSeeSite } from '../services/auth/access.js';
import { jobStore } from '../store/index.js';
import { HttpError } from '../utils/errors.js';
import { parseCrawlOptions } from './crawlOptions.js';

export async function findJob(id) {
  const job = await jobStore.get(id);
  if (!job) throw new HttpError(404, 'Crawl job not found');
  return job;
}

export function createCrawlController(io) {
  return {
    /** POST /api/crawl — starts an async crawl job (single page or whole site). */
    async startJob(req, res) {
      const options = await parseCrawlOptions(req.body);
      const job = await startCrawlJob(options, io);
      res.status(202).json({ jobId: job.id, job: toJobSummary(job) });
    },

    /** POST /api/crawl/page — synchronous single-page crawl, handy for API consumers. */
    async crawlSinglePage(req, res) {
      const options = await parseCrawlOptions({ ...req.body, mode: 'page' });
      const [page, siteChecks] = await Promise.all([
        crawlPage(options.startUrl, { render: options.render }),
        runSiteChecks(options.startUrl),
      ]);
      res.json({ page, siteChecks: siteChecks.result });
    },

    async listJobs(req, res) {
      // A site's crawls only for people who may see that site; a crawl of no site (a competitor, a one-off) for anyone
      const access = req.actor?.access;
      const jobs = (await jobStore.list()).filter((job) => !access || !job.siteId || canSeeSite(access, job.siteId));
      res.json({ jobs: jobs.map(toJobSummary) });
    },

    async getJob(req, res) {
      res.json({ job: toJobDetail(await findJob(req.params.id)) });
    },

    async getPage(req, res) {
      const job = await findJob(req.params.id);
      const page = job.pages.find((p) => p.id === req.params.pageId);
      if (!page) throw new HttpError(404, 'Page not found in this crawl');
      res.json({
        page,
        ...pageAnalyses(job.analysis, page.id),
        job: {
          id: job.id,
          url: job.url,
          status: job.status,
          targetKeyword: job.options.targetKeyword ?? null,
          // Lets the page screen ask Search Console what this URL actually ranks for
          siteId: job.siteId ?? null,
        },
      });
    },

    async exportJob(req, res) {
      const job = await findJob(req.params.id);
      const host = new URL(job.url).hostname.replace(/[^a-z0-9.-]/gi, '_');
      const date = (job.finishedAt || job.createdAt).slice(0, 10);
      res.setHeader('Content-Disposition', `attachment; filename="crawl-${host}-${date}.json"`);
      res.json({
        ...toJobSummary(job),
        siteChecks: job.siteChecks,
        skipped: job.skipped,
        analysis: job.analysis,
        pages: job.pages,
      });
    },

    async cancelJob(req, res) {
      const job = await findJob(req.params.id);
      if (['queued', 'running'].includes(job.status)) await jobStore.update(job.id, { cancelRequested: true });
      res.json({ job: toJobSummary(job) });
    },

    async deleteJob(req, res) {
      const job = await findJob(req.params.id);
      job.cancelRequested = true;
      await jobStore.remove(job.id);
      res.status(204).end();
    },
  };
}
