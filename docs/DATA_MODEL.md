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
    targetKeyword: string | null,          // optional, ≤ 100 chars (Phase 2)
  },
  createdAt, startedAt, finishedAt,        // ISO strings
  progress: { crawled, queued, inFlight, skipped, maxPages, percent },
  siteChecks: SiteChecks | null,
  pages: Page[],                           // full page objects (sorted by id when finished)
  skipped: [{ url, reason }],              // robots.txt disallowed / redirect duplicates
  summary: CrawlSummary | null,            // set on completion
  error: string | null,
  cancelRequested: boolean,
  analysis: { seo: SeoAnalysis, aeo: AeoAnalysis, geo: GeoAnalysis } | null,   // set when the crawl finishes; Phase 4 adds ai
}
```

API views: `toJobSummary(job)` (lists; `analysis` reduced to `{ seo|aeo|geo: { score, grade, counts }, overall: { score, grade } }`)
and `toJobDetail(job)` (pages reduced to `PageSummary` + `seoScore`/`aeoScore`/`geoScore`; each pillar without per-page
detail, plus `overall`). Overall score = plain average of the pillar scores that exist (`runAnalysis.overallScore`).

## SeoAnalysis (`analysis/seo/seoAnalyzer.js → analyzeSiteSeo`)

A slot becomes `{ pillar, error }` if its analyzer throws.

```js
{
  pillar: 'seo', analyzedAt,
  score: 0–100 | null, grade: 'A'–'F' | null,       // 70% page average + 30% site rules
  breakdown: { pageAverage, siteChecks },
  counts: { high, medium, low, total },              // of `issues`
  issues: Issue[],                                   // one per rule, sorted high→low, fail before warn
  passed: [{ ruleId, category, priority, title, message }],   // rules that applied and never failed
  pagesAnalyzed, pagesSkipped,                       // pages with `error` are skipped
  pages: PageSeo[],                                  // API summary view keeps only { pageId, url, score, grade, counts }
  keywords: { primary: string | null, source: 'target' | 'auto' | null, topKeywords, topPhrases },
  targetKeyword,
}

Issue = {
  ruleId, pillar, category, priority: 'high' | 'medium' | 'low', status: 'fail' | 'warn',
  title, message, fix, value,
  scope: 'page' | 'site',
  pageCount,                                         // affected pages
  pages: [{ pageId, url, status, detail }],          // ≤ 100 (page rules) / ≤ 50 (site rules)
}

PageSeo = {
  pageId, url, score, grade, counts,
  issues: [{ ruleId, pillar, category, priority, status, title, message, fix, value }],
  passed: [...],
  keywords: {
    wordCount,
    topKeywords: [{ term, count, density }],         // single words, stopwords excluded, top 10
    topPhrases:  [{ term, count, density }],         // 2–3-grams seen ≥ 2×, top 10
    primary: null | {
      term, source: 'target' | 'auto', count, density,   // density = count / wordCount × 100
      placement: { title, description, h1, h2, firstWords, url, imageAlt },   // booleans
    },
  },
}
```

Auto-detected primary keyword: the title phrase (else word) repeated most in the body (≥ 2×), else the same from the H1s.

## AeoAnalysis / GeoAnalysis (`analysis/aeo/aeoAnalyzer.js`, `analysis/geo/geoAnalyzer.js`)

Same shape as SeoAnalysis (built by `pillarAnalyzer.buildSiteAnalysis`) without `keywords`/`targetKeyword`:
`{ pillar, analyzedAt, score, grade, breakdown, counts, issues, passed, pagesAnalyzed, pagesSkipped, pages }`.

```js
// AEO: 12 page rules + 1 site rule (organization-schema)
PageAeo = { pageId, url, score, grade, counts, issues, passed,
  questions: [{ tag, text, answer /* ≤300 chars */ | null, answerWords }] }   // question headings, ≤ 20

// GEO: 9 page rules + 4 site rules (ai-crawlers-allowed, llms-txt, entity-clarity, about-contact-pages)
GeoAnalysis += { aiCrawlers: SiteChecks.aiCrawlers | null, llmsTxt: SiteChecks.llmsTxt | null }
PageGeo = { pageId, url, score, grade, counts, issues, passed,
  signals: { editorial, author, published, modified /* YYYY-MM-DD */, statistics: [string] /* ≤10 */,
             authoritativeSources: [host], externalSources /* unique non-social hosts */ } }
```

"Editorial" pages (`signals.isEditorial`: Article-type schema, `og:type=article`, a publish date, a blog/news path, or a
long `<article>`; never the home page) are the only ones held to author / publish-date / article-schema / speakable
rules and to the 800-word depth bar (other pages: 300). GEO freshness uses `ctx.now` (injectable for tests).

## Page (`crawler.js → crawlPage`)

```js
{
  id: '1',                   // string, sequential per job (may have gaps)
  url, finalUrl, depth, fetchedAt,
  status: 200 | null,        // null = network failure
  ok: boolean,
  error: string | null,      // set when the page couldn't be analyzed; extraction fields are then absent
  warnings: string[],        // e.g. JS rendering fell back to raw HTML, or raw HTML looks like an empty JS-app shell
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
    items: [{ level: 1..6, tag: 'h1', text, answer, answerWords }],   // document order; answer = first <p>/<dd>
                                                 // after the heading, before the next one, else the heading's (or its
                                                 // wrapper's) next sibling block without headings (≤600 chars) or null
    counts: { h1, h2, h3, h4, h5, h6 },
    total,
  },
  content: {
    wordCount, characterCount, readingTimeMinutes,
    paragraphCount, avgParagraphWords, listCount, orderedListCount, tableCount,
    blockquoteCount, hasBylineMarkup,     // byline = rel=author / itemprop=author / .author / .byline …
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
  llmsTxt: { url, exists, status, sizeBytes, title, linkCount, error },          // Phase 3
  aiCrawlers: {                                                                   // Phase 3
    checked,                       // false = no robots.txt (everything allowed)
    bots: [{ agent: 'GPTBot', owner: 'OpenAI', purpose: 'search' | 'training', allowed }],
    blocked: [agent],
  },
  checkedAt,
}
```

`runSiteChecks()` also returns (not serialized): `robotsParser` (robots-parser instance) and `sitemapUrls` (≤ 5000).
AI-crawler verdicts are computed from it during the crawl (`checkAiCrawlers`), against the origin robots.txt was
finally served from. Crawls made before Phase 3 lack `llmsTxt`/`aiCrawlers`; those GEO rules return `na`.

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

## AI insights (`job.analysis.ai`, Phase 4)

Written by `POST /api/ai/insights/:jobId`. The same key set is returned whether the answer came from a
model or the deterministic fallback, so the client renders it identically.

```js
{
  source: 'ai' | 'fallback',
  generatedAt, provider, model,              // provider/model are null on the fallback path
  durationMs,                                 // AI path only
  usage: { input, output, thoughts, total } | null,
  scores: { seo, aeo, geo, overall },
  headline,                                   // one short sentence; null on the fallback path
  summary,                                    // 3-5 sentences of plain prose
  recommendations: [{
    title, why, how,
    impact: 'high' | 'medium' | 'low',
    effort: 'low' | 'medium' | 'high',
    pillar: 'seo' | 'aeo' | 'geo',
    ruleIds: [string],                        // AI path: the input rules this covers
    ruleId, pageCount,                        // fallback path: the single rule it came from
    rationale,                                // added by the classifier agent
  }],
  quickWins: [Recommendation],                // every recommendation appears in exactly one list
  strategic: [Recommendation],
  warnings: [string],                         // present only when an agent failed and its part degraded
  reason,                                     // fallback only: why there is no AI output
}
```

The agents never see a page object. They see `buildDigest(job)`: site facts, the three scores, the top 8
issues per pillar (id, priority, title, message, fix, reach) and the five weakest pages by URL.

## Generated content (`POST /api/content/:format`, Phase 5)

Not persisted: content is returned to the caller and never stored on the job.

```js
{
  format: 'linkedin' | 'youtube' | 'blog' | 'optimize',
  generatedAt, durationMs, provider, model,
  usage: { input, output, thoughts, total } | null,
  options: { topic, keywords, audience, tone, length },
  content: { ... },        // format-specific, see below
  markdown,                // what the copy and download buttons use
  keywordReport: {         // from the Phase 2 analyzer, run on the generated copy
    primary: { term, source, count, density, placement: { title, description, h1, h2, firstWords, url, imageAlt } } | null,
    topKeywords, topPhrases, wordCount,
    band: 'low' | 'ok' | 'high' | 'none',   // density under 0.5% / 0.5-2.5% / over 2.5% / no keyword given
    verdict,               // one sentence of plain advice
  },
}
```

`content` per format:

| Format | Fields |
|--------|--------|
| `linkedin` | `hook`, `body`, `callToAction`, `hashtags[]` (no `#`), `hookAlternatives[]` |
| `youtube` | `titles[]` (5), `hook`, `chapters[{ timestamp, title, script, bRoll }]`, `description`, `tags[]` |
| `blog` | `title`, `h1`, `slug`, `metaDescription`, `keyTakeaways[]`, `intro`, `sections[{ heading, directAnswer, body, subheadings[] }]`, `faq[{ question, answer }]`, `faqJsonLd`, `conclusion`, `internalLinks[{ anchorText, target }]` |
| `optimize` | `before: { url, title, metaDescription, h1 }`, `title`, `metaDescription`, `h1`, `intro`, `headingSuggestions[{ current, suggested, why }]`, `faq[]`, `changes[{ what, addresses }]` |

`faqJsonLd` is built in code from `faq`, not returned by the model, so it is always valid schema.org.

## Socket.io events

Client → server: `crawl:subscribe` (jobId), `crawl:unsubscribe` (jobId). Room = `job:<id>`.

Server → client (every payload includes `jobId`):

| Event | Payload |
|-------|---------|
| `crawl:status` | `{ status }` |
| `crawl:site-checks` | `{ siteChecks }` |
| `crawl:page` | `{ page: PageSummary }` |
| `crawl:progress` | `{ progress }` |
| `crawl:analysis` | `{ analysis: { seo, aeo, geo: { score, grade, counts }, overall: { score, grade } } }` (sent just before `crawl:complete`) |
| `crawl:complete` | `{ status: 'completed' \| 'cancelled', summary }` |
| `crawl:failed` | `{ error }` |

The client (`useCrawlJob`) patches state from these events and refetches the full job on complete/failed.
