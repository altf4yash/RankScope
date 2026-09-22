import { createHash } from 'node:crypto';
import { urlKey } from '../../../utils/url.js';

/**
 * Cross-page SEO rules. Each check gets
 * site = { pages (analyzable pages), allPages (every crawled page, incl. failures), siteChecks, options }.
 * Results may carry `pages: [{ pageId, url, detail? }]` listing the affected pages.
 */

const MAX_AFFECTED = 50;

const pass = (message, value = null) => ({ status: 'pass', message, value });
const warn = (message, value = null, pages) => ({ status: 'warn', message, value, pages });
const fail = (message, value = null, pages) => ({ status: 'fail', message, value, pages });
const na = (message = null) => ({ status: 'na', message, value: null });

const rule = (definition) => ({ pillar: 'seo', scope: 'site', ...definition });

const ref = (page, detail) => ({ pageId: page.id, url: page.finalUrl || page.url, ...(detail ? { detail } : {}) });

const safeKey = (url) => {
  try {
    return urlKey(url);
  } catch {
    return null;
  }
};

/** Groups indexable 2xx pages by a normalized field and returns the groups with more than one page. */
function duplicateGroups(pages, pick) {
  const groups = new Map();
  for (const page of pages) {
    if (!page.indexability?.indexable || page.status < 200 || page.status >= 300) continue;
    const value = pick(page);
    if (!value) continue;
    const key = value.toLowerCase();
    if (!groups.has(key)) groups.set(key, { value, pages: [] });
    groups.get(key).pages.push(page);
  }
  return [...groups.values()].filter((group) => group.pages.length > 1);
}

function duplicateRule({ id, title, label, pick, fix, priority = 'medium', describe = (group) => `"${group.value}"` }) {
  return rule({
    id,
    category: 'meta',
    priority,
    title,
    fix,
    check: ({ pages }) => {
      if (pages.length < 2) return na('Needs at least two pages');
      // Pages without the field can't be duplicates; its absence is reported by the page rules
      if (pages.filter((page) => pick(page)).length < 2) return na(`Fewer than two pages have a ${label}`);
      const groups = duplicateGroups(pages, pick);
      if (!groups.length) return pass(`Every page has a unique ${label}`);
      const affected = groups.flatMap((group) => group.pages.map((page) => ref(page, describe(group))));
      return fail(
        `${affected.length} pages share ${groups.length} duplicate ${label}(s)`,
        groups.length,
        affected.slice(0, MAX_AFFECTED),
      );
    },
  });
}

export const seoSiteRules = [
  duplicateRule({
    id: 'duplicate-titles',
    title: 'Unique page titles',
    label: 'title',
    pick: (page) => page.meta?.title,
    fix: 'Give every page its own title that describes that specific page.',
  }),
  duplicateRule({
    id: 'duplicate-descriptions',
    title: 'Unique meta descriptions',
    label: 'meta description',
    pick: (page) => page.meta?.description,
    fix: 'Write a distinct meta description for each page instead of reusing a template one.',
  }),
  duplicateRule({
    id: 'duplicate-content',
    title: 'Unique page content',
    label: 'body text',
    priority: 'low',
    // Hash the text so identical pages under different URLs are caught without storing the text twice
    pick: (page) =>
      page.content?.wordCount >= 50 ? createHash('sha1').update(page.content.text).digest('hex').slice(0, 12) : null,
    describe: (group) => `Same text as ${group.pages.length - 1} other page(s)`,
    fix: 'Consolidate duplicate pages with a 301 redirect, or point them at one version with a canonical tag.',
  }),
  rule({
    id: 'broken-internal-links',
    category: 'links',
    priority: 'high',
    title: 'Broken internal links',
    fix: 'Update or remove links that point to pages returning 4xx/5xx errors, or redirect those URLs to live pages.',
    check: ({ pages, allPages }) => {
      // Status of every crawled URL, keyed by both the requested and the final URL
      const statusByKey = new Map();
      for (const page of allPages) {
        const broken = page.status == null || page.status >= 400;
        for (const url of [page.url, page.finalUrl]) {
          const key = url && safeKey(url);
          if (key) statusByKey.set(key, { broken, status: page.status, url: page.finalUrl || page.url });
        }
      }

      const affected = [];
      const brokenTargets = new Set();
      for (const page of pages) {
        const targets = new Map();
        for (const link of page.links.items) {
          if (link.type !== 'internal') continue;
          const key = safeKey(link.url);
          const target = key && statusByKey.get(key);
          if (target?.broken) targets.set(key, target);
        }
        if (!targets.size) continue;
        for (const key of targets.keys()) brokenTargets.add(key);
        const list = [...targets.values()].map((t) => `${t.url} (${t.status ?? 'no response'})`);
        affected.push(ref(page, list.slice(0, 5).join(', ') + (list.length > 5 ? ` +${list.length - 5} more` : '')));
      }

      if (!affected.length) return pass('No links to broken pages were found among the crawled pages');
      return fail(
        `${affected.length} page(s) link to ${brokenTargets.size} broken URL(s)`,
        brokenTargets.size,
        affected.slice(0, MAX_AFFECTED),
      );
    },
  }),
  rule({
    id: 'page-errors',
    category: 'technical',
    priority: 'high',
    title: 'Pages load without errors',
    fix: 'Fix URLs that fail to load or return 4xx/5xx errors, or redirect them to working pages.',
    check: ({ allPages }) => {
      const failed = allPages.filter((page) => page.status == null || page.status >= 400);
      if (!failed.length) return pass(`All ${allPages.length} crawled page(s) loaded`);
      return fail(
        `${failed.length} of ${allPages.length} crawled page(s) failed or returned an error`,
        failed.length,
        failed.slice(0, MAX_AFFECTED).map((page) => ref(page, page.status ? `HTTP ${page.status}` : page.error)),
      );
    },
  }),
  rule({
    id: 'orphan-pages',
    category: 'links',
    priority: 'low',
    title: 'Pages linked internally',
    fix: 'Link to these pages from relevant pages (navigation, hubs or related content) so users and crawlers can find them.',
    check: ({ pages, options }) => {
      if (options?.mode !== 'site' || pages.length < 2) return na('Only checked on multi-page crawls');
      const incoming = new Map();
      for (const page of pages) {
        const self = safeKey(page.finalUrl || page.url);
        const targets = new Set(page.links.items.filter((l) => l.type === 'internal').map((l) => safeKey(l.url)));
        for (const key of targets) if (key && key !== self) incoming.set(key, (incoming.get(key) || 0) + 1);
      }
      const orphans = pages.filter(
        (page) =>
          page.depth > 0 &&
          page.status >= 200 &&
          page.status < 300 &&
          !incoming.get(safeKey(page.url)) &&
          !incoming.get(safeKey(page.finalUrl)),
      );
      if (!orphans.length) return pass('Every crawled page has at least one internal link pointing to it');
      return warn(
        `${orphans.length} page(s) have no internal links from other crawled pages (found only via the sitemap)`,
        orphans.length,
        orphans.slice(0, MAX_AFFECTED).map((page) => ref(page)),
      );
    },
  }),
  rule({
    id: 'robots-txt',
    category: 'crawlability',
    priority: 'medium',
    title: 'robots.txt',
    fix: 'Publish a robots.txt at the site root that allows crawling of public pages and lists your sitemap.',
    check: ({ siteChecks }) => {
      const robots = siteChecks?.robots;
      if (!robots) return na();
      if (!robots.exists) return warn('No robots.txt found');
      if (robots.blocksAllCrawlers) return fail('robots.txt blocks all crawlers from the whole site', robots.url);
      return pass('robots.txt is present and allows crawling', robots.url);
    },
  }),
  rule({
    id: 'sitemap',
    category: 'crawlability',
    priority: 'medium',
    title: 'XML sitemap',
    fix: 'Publish an XML sitemap (e.g. /sitemap.xml), reference it in robots.txt and submit it in Google Search Console.',
    check: ({ siteChecks }) => {
      const sitemap = siteChecks?.sitemap;
      if (!sitemap) return na();
      return sitemap.exists
        ? pass(`Sitemap found${sitemap.urlCount != null ? ` with ${sitemap.urlCount} URLs` : ''}`, sitemap.url)
        : fail('No XML sitemap found');
    },
  }),
  rule({
    id: 'https-redirect',
    category: 'security',
    priority: 'high',
    title: 'HTTP redirects to HTTPS',
    fix: 'Redirect every http:// URL to its https:// version with a 301.',
    check: ({ siteChecks }) => {
      const https = siteChecks?.https;
      if (!https || https.httpRedirectsToHttps == null) return na('Could not test the HTTP version');
      return https.httpRedirectsToHttps ? pass('HTTP redirects to HTTPS') : fail('The HTTP version does not redirect to HTTPS');
    },
  }),
  rule({
    id: 'ssl-certificate',
    category: 'security',
    priority: 'high',
    title: 'Valid SSL certificate',
    fix: 'Install a valid, unexpired TLS certificate that covers this hostname.',
    check: ({ siteChecks }) => {
      const https = siteChecks?.https;
      if (!https?.usesHttps || https.validCertificate == null) return na();
      return https.validCertificate ? pass('The TLS certificate is valid') : fail('The TLS certificate is invalid or expired');
    },
  }),
  rule({
    id: 'hsts',
    category: 'security',
    priority: 'low',
    title: 'HSTS header',
    fix: 'Send a Strict-Transport-Security header (e.g. max-age=31536000; includeSubDomains) so browsers always use HTTPS.',
    check: ({ siteChecks }) => {
      const https = siteChecks?.https;
      if (!https?.usesHttps) return na('Site is not on HTTPS');
      return https.hsts ? pass('HSTS is enabled', https.hstsHeader) : warn('No Strict-Transport-Security header');
    },
  }),
];
