import { config } from '../../config/index.js';
import { describeFetchError } from '../../utils/errors.js';
import { isCrawlableUrl, isSameSite, matchesTerms, normalizeUrl, urlKey } from '../../utils/url.js';
import { extractPageData } from './extractor.js';
import { httpGet } from './httpClient.js';
import { renderPage } from './renderer.js';
import { runSiteChecks } from './siteChecks.js';
import { summarizeCrawl } from './summary.js';

const HTML_ACCEPT = 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8';
const HTML_CONTENT = /text\/html|application\/xhtml\+xml/i;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Fetches (and optionally JS-renders) one URL and extracts its SEO data.
 * Never throws: failures are returned as a page result with `error` set.
 */
export async function crawlPage(url, { render = false, depth = 0, id = '0' } = {}) {
  const base = { id, url, depth, fetchedAt: new Date().toISOString(), warnings: [] };

  let response;
  try {
    response = await httpGet(url, { accept: HTML_ACCEPT });
  } catch (err) {
    return { ...base, finalUrl: url, status: null, ok: false, error: describeFetchError(err) };
  }

  const page = {
    ...base,
    finalUrl: response.finalUrl,
    status: response.status,
    ok: response.ok,
    contentType: response.contentType,
    responseTimeMs: response.responseTimeMs,
    sizeBytes: response.sizeBytes,
    headers: response.headers,
    redirectChain: response.redirectChain,
    renderedWithJs: false,
    error: null,
  };

  if (response.contentType && !HTML_CONTENT.test(response.contentType)) {
    return { ...page, error: `Not an HTML page (${response.contentType.split(';')[0]})` };
  }
  if (!response.body) {
    return { ...page, error: response.ok ? 'Empty response body' : `HTTP ${response.status}` };
  }

  let html = response.body;
  if (render) {
    try {
      const rendered = await renderPage(response.finalUrl);
      html = rendered.html;
      page.renderedWithJs = true;
      page.renderTimeMs = rendered.renderTimeMs;
    } catch (err) {
      page.warnings.push(`JavaScript rendering failed, used raw HTML instead (${err.message})`);
    }
  }

  const data = extractPageData(html, response.finalUrl);
  if (page.renderedWithJs) {
    page.rawWordCount = extractPageData(response.body, response.finalUrl).content.wordCount;
  } else if (looksClientRendered(html, data.content.wordCount)) {
    page.warnings.push(
      `Only ${data.content.wordCount} words in the raw HTML: this looks like a JavaScript app. ` +
        'Search and AI crawlers that don\'t run JavaScript see the same; enable JS rendering to analyze what browsers show.',
    );
  }

  return {
    ...page,
    ...data,
    indexability: evaluateIndexability(page, data.meta),
  };
}

const APP_ROOT = /<(div|main)[^>]+id=["'](root|app|__next|__nuxt|svelte|q-app)["'][^>]*>\s*<\/\1>|<app-root[\s>]/i;

/** Near-empty HTML with an empty SPA mount point (React/Vue/Next/Angular) and scripts. */
export function looksClientRendered(html, wordCount) {
  return wordCount < 50 && /<script[^>]+src=/i.test(html) && (APP_ROOT.test(html) || wordCount === 0);
}

function evaluateIndexability(page, meta) {
  const reasons = [];
  if (page.status >= 400) reasons.push(`Returns HTTP ${page.status}`);
  if (/noindex/i.test(meta.robots || '')) reasons.push('noindex in meta robots tag');
  if (/noindex/i.test(page.headers?.['x-robots-tag'] || '')) reasons.push('noindex in X-Robots-Tag header');
  if (meta.canonical) {
    try {
      if (urlKey(meta.canonical) !== urlKey(page.finalUrl)) reasons.push('Canonical points to a different URL');
    } catch {
      reasons.push('Canonical URL is invalid');
    }
  }
  return { indexable: reasons.length === 0, reasons };
}

const pathSegments = (url) => {
  try {
    return new URL(url).pathname.toLowerCase().split('/').filter(Boolean);
  } catch {
    return [];
  }
};

/**
 * Orders sitemap URLs by how close they are to the start URL's section: most shared leading path
 * segments first (/blog/x before /about when starting at /blog/y), sitemap order otherwise.
 * Starting at the home page keeps the sitemap order.
 */
export function rankBySection(urls, startUrl) {
  const start = pathSegments(startUrl);
  if (!start.length) return urls;
  const shared = (url) => {
    const segments = pathSegments(url);
    let count = 0;
    while (count < start.length && segments[count] === start[count]) count += 1;
    return count;
  };
  return urls
    .map((url, index) => ({ url, index, score: shared(url) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((entry) => entry.url);
}

/**
 * Sitemap order for a crawl that has a focus category: focused URLs first, section order within.
 *
 * A competitor crawl stops at 25 pages. Which 25 decides whether we end up with a profile of their
 * pet offering or a profile of their home page, so when a focus is set it chooses.
 */
export function rankForCrawl(urls, startUrl, inFocus) {
  const ranked = rankBySection(urls, startUrl);
  if (!inFocus) return ranked;
  const focused = ranked.filter(inFocus);
  return focused.length ? [...focused, ...ranked.filter((url) => !inFocus(url))] : ranked;
}

/**
 * Which queued URL to crawl next: still breadth-first, but a focused URL wins among equals.
 *
 * Depth order is preserved rather than overridden — a focus should decide which of the pages at this
 * level to spend the budget on, not send the crawler three levels deep down one branch.
 *
 * @param {{url: string, depth: number}[]} queue
 * @param {(url: string) => boolean} [inFocus]
 * @returns {number} index to take, or -1 when the queue is empty
 */
export function nextIndex(queue, inFocus) {
  if (!queue.length) return -1;
  if (!inFocus) return 0;
  const depth = queue[0].depth;
  for (let i = 0; i < queue.length && queue[i].depth === depth; i += 1) {
    if (inFocus(queue[i].url)) return i;
  }
  return 0;
}

/**
 * Crawls a single page or a whole site (breadth-first, same host only).
 *
 * @param {object} options { startUrl, mode: 'page'|'site', maxPages, maxDepth, render, respectRobots, useSitemap }
 * @param {object} hooks   { onSiteChecks, onPage, onProgress, isCancelled }
 */
export async function runCrawl(options, hooks = {}) {
  const { startUrl, mode, render, respectRobots, useSitemap } = options;
  // Set for a crawl that belongs to a site with a focus category; undefined otherwise, and then the
  // crawl behaves exactly as it always did.
  const inFocus = options.focusTerms?.length ? (url) => matchesTerms(url, options.focusTerms) : null;
  const maxPages = mode === 'page' ? 1 : options.maxPages;
  const maxDepth = mode === 'page' ? 0 : options.maxDepth;
  const isCancelled = hooks.isCancelled || (() => false);

  const siteChecks = await runSiteChecks(startUrl);
  hooks.onSiteChecks?.(siteChecks.result);

  const robots = respectRobots ? siteChecks.robotsParser : null;
  const crawlDelayMs = Math.min((siteChecks.result.robots.crawlDelay || 0) * 1000, 10000);
  const delayMs = Math.max(config.crawler.delayMs, crawlDelayMs);

  let siteHost = new URL(startUrl).hostname;
  // Pages linked from crawled pages always go first; sitemap URLs only fill the remaining budget.
  // Otherwise a large sitemap (seeded at depth 1) buries everything the start page links to.
  const queue = [{ url: startUrl, depth: 0 }];
  const sitemapQueue = [];
  const sitemapPending = new Set(); // keys still waiting in sitemapQueue
  const seen = new Set([urlKey(startUrl)]);
  const pages = [];
  const skipped = [];
  const crawledKeys = new Set();
  let scheduled = 0;
  let nextId = 0;
  let active = 0;

  const enqueue = (url, depth, { fromSitemap = false } = {}) => {
    if (depth > maxDepth || !isCrawlableUrl(url) || !isSameSite(url, siteHost)) return;
    const normalized = normalizeUrl(url);
    const key = urlKey(normalized);
    if (seen.has(key)) {
      // Found by a link after the sitemap listed it: promote it to the link queue
      if (!fromSitemap && sitemapPending.delete(key)) queue.push({ url: normalized, depth });
      return;
    }
    seen.add(key);
    if (fromSitemap) {
      sitemapPending.add(key);
      sitemapQueue.push({ url: normalized, depth, key });
    } else {
      queue.push({ url: normalized, depth });
    }
  };

  const nextItem = () => {
    if (queue.length) return queue.splice(nextIndex(queue, inFocus), 1)[0];
    while (sitemapQueue.length) {
      const item = sitemapQueue.shift();
      if (sitemapPending.delete(item.key)) return item;
    }
    return null;
  };

  const progress = () => ({
    crawled: pages.length,
    queued: queue.length + sitemapPending.size,
    inFlight: active,
    skipped: skipped.length,
    maxPages,
    percent: Math.min(100, Math.round((pages.length / maxPages) * 100)),
  });

  const worker = async () => {
    while (!isCancelled() && scheduled < maxPages) {
      const item = nextItem();
      if (!item) {
        if (active === 0) return;
        await sleep(100);
        continue;
      }

      if (robots && robots.isAllowed(item.url, config.crawler.robotsAgent) === false) {
        skipped.push({ url: item.url, reason: 'Disallowed by robots.txt' });
        continue;
      }

      scheduled += 1;
      active += 1;
      nextId += 1;
      const page = await crawlPage(item.url, { render, depth: item.depth, id: String(nextId) });
      active -= 1;

      // Two queued URLs can redirect to the same page (/learn -> /en/learn); keep only the first
      const finalKey = page.finalUrl ? urlKey(page.finalUrl) : null;
      if (finalKey && crawledKeys.has(finalKey)) {
        scheduled -= 1;
        skipped.push({ url: item.url, reason: `Redirects to already crawled ${page.finalUrl}` });
        continue;
      }
      if (finalKey) crawledKeys.add(finalKey);

      // Follow the site's canonical host if the start URL redirected (e.g. a.com -> www.a.com)
      if (item.depth === 0 && page.finalUrl) siteHost = new URL(page.finalUrl).hostname;
      if (finalKey) seen.add(finalKey);

      pages.push(page);
      hooks.onPage?.(page);

      if (!page.error && page.links && item.depth < maxDepth) {
        for (const link of page.links.items) {
          if (link.type === 'internal' && !link.nofollow) enqueue(link.url, item.depth + 1);
        }
      }
      // Sitemap URLs are seeded only once the start page settled the site host.
      // This runs synchronously after `active` dropped, so idle workers can't exit early.
      if (item.depth === 0 && mode === 'site' && useSitemap) {
        for (const url of rankForCrawl(siteChecks.sitemapUrls, startUrl, inFocus)) enqueue(url, 1, { fromSitemap: true });
      }
      hooks.onProgress?.(progress());
      if (delayMs) await sleep(delayMs);
    }
  };

  const workerCount = mode === 'page' ? 1 : config.crawler.concurrency;
  await Promise.all(Array.from({ length: workerCount }, worker));

  pages.sort((a, b) => Number(a.id) - Number(b.id));
  return {
    pages,
    skipped,
    siteChecks: siteChecks.result,
    summary: summarizeCrawl(pages),
    cancelled: isCancelled(),
  };
}
