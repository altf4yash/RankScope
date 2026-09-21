import { config } from '../config/index.js';
import { crawlPage } from '../services/crawler/crawler.js';
import { runSiteChecks } from '../services/crawler/siteChecks.js';
import { startCrawlJob, toJobDetail, toJobSummary } from '../services/crawlJobService.js';
import { jobStore } from '../store/jobStore.js';
import { HttpError } from '../utils/errors.js';
import { assertPublicUrl } from '../utils/ssrf.js';
import { normalizeInputUrl } from '../utils/url.js';

const clampInt = (value, min, max, fallback) => {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
};

async function parseCrawlOptions(body = {}) {
  let startUrl;
  try {
    startUrl = normalizeInputUrl(body.url);
    await assertPublicUrl(startUrl);
  } catch (err) {
    throw new HttpError(400, err.message);
  }

  const mode = body.mode === 'site' ? 'site' : 'page';
  return {
    startUrl,
    mode,
    maxPages: mode === 'page' ? 1 : clampInt(body.maxPages, 1, config.crawler.maxPagesLimit, 25),
    maxDepth: mode === 'page' ? 0 : clampInt(body.maxDepth, 0, config.crawler.maxDepthLimit, 3),
    render: Boolean(body.render),
    respectRobots: body.respectRobots !== false,
    useSitemap: body.useSitemap !== false,
  };
}

async function findJob(id) {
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

    async listJobs(_req, res) {
      const jobs = await jobStore.list();
      res.json({ jobs: jobs.map(toJobSummary) });
    },

    async getJob(req, res) {
      res.json({ job: toJobDetail(await findJob(req.params.id)) });
    },

    async getPage(req, res) {
      const job = await findJob(req.params.id);
      const page = job.pages.find((p) => p.id === req.params.pageId);
      if (!page) throw new HttpError(404, 'Page not found in this crawl');
      res.json({ page, job: { id: job.id, url: job.url, status: job.status } });
    },

    async exportJob(req, res) {
      const job = await findJob(req.params.id);
      const host = new URL(job.url).hostname.replace(/[^a-z0-9.-]/gi, '_');
      const date = (job.finishedAt || job.createdAt).slice(0, 10);
      res.setHeader('Content-Disposition', `attachment; filename="crawl-${host}-${date}.json"`);
      res.json({ ...toJobSummary(job), siteChecks: job.siteChecks, skipped: job.skipped, pages: job.pages });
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
