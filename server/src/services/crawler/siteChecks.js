import * as cheerio from 'cheerio';
import robotsParser from 'robots-parser';
import { config } from '../../config/index.js';
import { describeFetchError } from '../../utils/errors.js';
import { httpGet } from './httpClient.js';

const MAX_SITEMAP_URLS = 5000;
const MAX_CHILD_SITEMAPS = 5;

/**
 * Site-wide technical checks: HTTPS setup, robots.txt and XML sitemap.
 * Returns serializable results plus the robots parser for the crawler to use.
 */
export async function runSiteChecks(startUrl) {
  const origin = new URL(startUrl).origin;

  const [https, robots] = await Promise.all([checkHttps(startUrl), checkRobots(origin)]);
  const sitemap = await checkSitemap(origin, robots.result.sitemaps);

  return {
    result: {
      https,
      robots: robots.result,
      sitemap: sitemap.result,
      checkedAt: new Date().toISOString(),
    },
    robotsParser: robots.parser,
    sitemapUrls: sitemap.urls,
  };
}

export async function checkHttps(startUrl) {
  const { hostname } = new URL(startUrl);
  const result = {
    usesHttps: false,
    httpsAvailable: false,
    validCertificate: null,
    httpRedirectsToHttps: null,
    hsts: false,
    hstsHeader: null,
    error: null,
  };

  try {
    const res = await httpGet(`https://${hostname}/`, { accept: 'text/html' });
    result.httpsAvailable = true;
    result.validCertificate = true;
    result.usesHttps = new URL(res.finalUrl).protocol === 'https:';
    result.hstsHeader = res.headers['strict-transport-security'] || null;
    result.hsts = Boolean(result.hstsHeader);
  } catch (err) {
    const message = describeFetchError(err);
    result.error = message;
    if (/certificate|ssl|tls/i.test(message)) result.validCertificate = false;
  }

  try {
    const res = await httpGet(`http://${hostname}/`, { accept: 'text/html' });
    result.httpRedirectsToHttps = new URL(res.finalUrl).protocol === 'https:';
  } catch {
    result.httpRedirectsToHttps = null;
  }

  result.passed = result.usesHttps && result.validCertificate !== false && result.httpRedirectsToHttps !== false;
  return result;
}

export async function checkRobots(origin) {
  const url = `${origin}/robots.txt`;
  const result = {
    url,
    exists: false,
    status: null,
    sitemaps: [],
    userAgents: [],
    disallowRules: 0,
    blocksAllCrawlers: false,
    crawlDelay: null,
    content: null,
    error: null,
  };

  let parser = null;
  try {
    const res = await httpGet(url, { accept: 'text/plain' });
    result.status = res.status;
    // Some servers answer 200 with an HTML error page for missing files
    const looksLikeRobots = res.ok && !/^\s*</.test(res.body);
    if (looksLikeRobots) {
      result.exists = true;
      result.content = res.body.slice(0, 20000);
      parser = robotsParser(res.finalUrl, res.body);
      result.sitemaps = parser.getSitemaps();
      result.crawlDelay = parser.getCrawlDelay(config.crawler.robotsAgent) ?? null;
      result.blocksAllCrawlers = parser.isDisallowed(`${origin}/`, '*') === true;
      const lines = res.body.split(/\r?\n/).map((line) => line.replace(/#.*/, '').trim());
      result.userAgents = [
        ...new Set(
          lines.filter((line) => /^user-agent:/i.test(line)).map((line) => line.split(':').slice(1).join(':').trim()),
        ),
      ];
      result.disallowRules = lines.filter((line) => /^disallow:\s*\S/i.test(line)).length;
    }
  } catch (err) {
    result.error = describeFetchError(err);
  }

  return { result, parser };
}

export async function checkSitemap(origin, robotsSitemaps = []) {
  const candidates = robotsSitemaps.length
    ? robotsSitemaps.map((url) => ({ url, foundVia: 'robots.txt' }))
    : [
        { url: `${origin}/sitemap.xml`, foundVia: 'default location' },
        { url: `${origin}/sitemap_index.xml`, foundVia: 'default location' },
      ];

  const result = {
    exists: false,
    url: null,
    foundVia: null,
    type: null,
    urlCount: 0,
    childSitemaps: [],
    sampleUrls: [],
    lastModified: null,
    checked: candidates.map((c) => c.url),
    error: null,
  };
  let urls = [];

  for (const candidate of candidates) {
    try {
      const parsed = await fetchSitemap(candidate.url);
      if (!parsed) continue;

      result.exists = true;
      result.url = candidate.url;
      result.foundVia = candidate.foundVia;
      result.type = parsed.type;
      result.lastModified = parsed.lastModified;

      if (parsed.type === 'index') {
        result.childSitemaps = parsed.children;
        for (const child of parsed.children.slice(0, MAX_CHILD_SITEMAPS)) {
          const childParsed = await fetchSitemap(child).catch(() => null);
          if (childParsed?.type === 'urlset') urls.push(...childParsed.urls);
          if (urls.length >= MAX_SITEMAP_URLS) break;
        }
      } else {
        urls = parsed.urls;
      }
      break;
    } catch (err) {
      result.error = describeFetchError(err);
    }
  }

  urls = [...new Set(urls)].slice(0, MAX_SITEMAP_URLS);
  result.urlCount = urls.length;
  result.sampleUrls = urls.slice(0, 25);
  if (result.exists) result.error = null;

  return { result, urls };
}

async function fetchSitemap(url) {
  if (/\.gz$/i.test(url)) return null; // compressed sitemaps are not supported yet
  const res = await httpGet(url, { accept: 'application/xml,text/xml' });
  if (!res.ok || !res.body) return null;

  const $ = cheerio.load(res.body, { xml: true });
  const locs = (selector) =>
    $(selector)
      .map((_, el) => $(el).text().trim())
      .get()
      .filter(Boolean);

  const lastmods = locs('lastmod').sort();
  const lastModified = lastmods.length ? lastmods[lastmods.length - 1] : null;

  if ($('sitemapindex').length) {
    return { type: 'index', children: locs('sitemapindex > sitemap > loc'), lastModified };
  }
  if ($('urlset').length) {
    return { type: 'urlset', urls: locs('urlset > url > loc'), lastModified };
  }
  return null;
}
