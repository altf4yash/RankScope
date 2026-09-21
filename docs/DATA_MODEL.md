# Data Model Reference

The exact shapes produced by the Phase 1 crawler. Analyzers (Phases 2–4) consume these.
Source of truth: `server/src/services/crawler/*.js` and `server/src/services/crawlJobService.js`.
**Keep this file in sync when shapes change.**

## Crawl job (`store/jobStore.js`)

```js
{
  id: 'uuid',
  url: 'https://example.com/',            // normalized start URL
  status: 'queued' | 'running' | 'completed' | 'cancelled' | 'failed',
  options: {
    startUrl, mode: 'page' | 'site', maxPages, maxDepth,
    render: boolean, respectRobots: boolean, useSitemap: boolean,
  },
  createdAt, startedAt, finishedAt,        // ISO strings
  progress: { crawled, queued, inFlight, skipped, maxPages, percent },
  siteChecks: SiteChecks | null,
  pages: Page[],                           // full page objects (sorted by id when finished)
  skipped: [{ url, reason }],              // robots.txt disallowed / redirect duplicates
  summary: CrawlSummary | null,            // set on completion
  error: string | null,
  cancelRequested: boolean,
  // Phase 2+: analysis: { seo, aeo, geo, ai }
}
```

API views: `toJobSummary(job)` (lists) and `toJobDetail(job)` (pages reduced to `PageSummary`).

## Page (`crawler.js → crawlPage`)

```js
{
  id: '1',                   // string, sequential per job (may have gaps)
  url, finalUrl, depth, fetchedAt,
  status: 200 | null,        // null = network failure
  ok: boolean,
  error: string | null,      // set when the page couldn't be analyzed; extraction fields are then absent
  warnings: string[],        // e.g. JS rendering fell back to raw HTML
  contentType, responseTimeMs, sizeBytes,
  headers: { 'content-type', 'x-robots-tag', 'cache-control', 'last-modified', server, 'strict-transport-security', ... },
  redirectChain: [{ url, status, location }],
  renderedWithJs: boolean, renderTimeMs?, rawWordCount?,   // raw* only when rendered

  meta: {
    title, titleLength, titleCount,
    description, descriptionLength, descriptionCount,
    keywords, robots, googlebot, canonical, viewport, charset, lang,
    author, generator, favicon, publishedTime, modifiedTime,
    openGraph: { title, description, image, type, url, ... },   // keys without 'og:'
    twitter:   { card, title, description, image, ... },        // keys without 'twitter:'
    hreflang:  [{ lang, href }],
  },
  headings: {
    items: [{ level: 1..6, tag: 'h1', text }],   // document order
    counts: { h1, h2, h3, h4, h5, h6 },
    total,
  },
  content: {
    wordCount, characterCount, readingTimeMinutes,
    paragraphCount, avgParagraphWords, listCount, tableCount,
    hasMainElement, hasArticleElement, textToHtmlRatio,   // ratio in %
    excerpt,          // first 400 chars
    text,             // up to 30,000 chars; from <main> if present, else <body>
    textTruncated,
  },
  images: {
    items: [{ src, alt, hasAlt, altEmpty, title, width, height, loading, hasSrcset }],   // max 500
    total, missingAlt, emptyAlt, missingDimensions, lazyLoaded,
  },
  links: {
    items: [{ url, text, type: 'internal' | 'external', nofollow, sponsored, ugc, newTab, emptyAnchor }],  // max 1000
    total, internal, external, uniqueInternal, uniqueExternal, nofollow, emptyAnchor,
    other: { mailto, tel, javascript, fragment },
  },
  schema: {
    hasSchema, types: ['Article', 'FAQPage', ...],   // short names, includes nested/@graph types
    jsonLd: [{ valid: true, data } | { valid: false, error, raw }],
    jsonLdCount, invalidJsonLdCount,
    microdata: [type], rdfa: [type],
  },
  indexability: { indexable: boolean, reasons: string[] },
}
```

## PageSummary (`summary.js → toPageSummary`)

Used in tables and in the `crawl:page` socket event:
`{ id, url, finalUrl, depth, status, error, title, wordCount, h1Count, imageCount, imagesMissingAlt, internalLinks, externalLinks, schemaTypes, indexable, responseTimeMs, renderedWithJs }`

## SiteChecks (`siteChecks.js → runSiteChecks().result`)

```js
{
  https: {
    usesHttps, httpsAvailable, validCertificate: bool | null,
    httpRedirectsToHttps: bool | null, hsts, hstsHeader, error, passed,
  },
  robots: {
    url, exists, status, sitemaps: [url], userAgents: [string], disallowRules,
    blocksAllCrawlers, crawlDelay, content /* ≤20k chars */, error,
  },
  sitemap: {
    exists, url, foundVia: 'robots.txt' | 'default location', type: 'urlset' | 'index' | null,
    urlCount, childSitemaps: [url], sampleUrls /* ≤25 */, lastModified, checked: [url], error,
  },
  checkedAt,
}
```

`runSiteChecks()` also returns (not serialized): `robotsParser` (robots-parser instance, use
`.isAllowed(url, ua)` for GEO "AI crawlers allowed" checks) and `sitemapUrls` (≤ 5000).

## CrawlSummary (`summary.js → summarizeCrawl`)

```js
{
  pagesCrawled, pagesSucceeded, pagesFailed,
  statusCodes: { '200': n, failed: n },
  avgResponseTimeMs, totalWords, avgWordCount,
  images: { total, missingAlt },
  links: { internal, external },
  pagesMissingTitle, pagesMissingDescription, pagesMissingH1,
  pagesWithSchema, nonIndexablePages,
  schemaTypes: { Article: n, ... },
}
```

## Socket.io events

Client → server: `crawl:subscribe` (jobId), `crawl:unsubscribe` (jobId). Room = `job:<id>`.

Server → client (every payload includes `jobId`):

| Event | Payload |
|-------|---------|
| `crawl:status` | `{ status }` |
| `crawl:site-checks` | `{ siteChecks }` |
| `crawl:page` | `{ page: PageSummary }` |
| `crawl:progress` | `{ progress }` |
| `crawl:complete` | `{ status: 'completed' \| 'cancelled', summary }` |
| `crawl:failed` | `{ error }` |

The client (`useCrawlJob`) patches state from these events and refetches the full job on complete/failed.
