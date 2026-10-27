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

## Search Console (`store/gscStore.js`, Phase 7)

Three MySQL tables hold the same numbers at three levels of detail, each pulled separately, because each
finer split makes the coarser numbers less accurate:

| Table | Grain | Used for |
|-------|-------|----------|
| `gsc_daily` | site × day | True totals. The only level that includes anonymized queries |
| `gsc_queries` | site × day × query | Per-query clicks, impressions and **position**. With pages split out, one search that shows two of our URLs counts two impressions and averages their positions |
| `gsc_rows` | site × day × query × page | Which URL served which query (`topPage`), page views, and the join to crawled pages via `page_key` |

`gsc_properties` holds sync state per site: `{ property, permission, status: 'never'|'ok'|'error', lastSyncedAt,
lastError, dataFrom, dataTo }`. "Syncing" is in memory only (`isSyncing(siteId)`), so a restart cannot leave it stuck.
CTR is never stored; it is always recomputed from summed clicks ÷ impressions. Position is always weighted by impressions.

`GET /api/sites/:id/gsc?days=28` returns:

```js
{
  configured, serviceAccount, state,          // state includes `syncing`
  coverage: { from, to },                     // days we hold; the period is anchored on `to`, not today (GSC lags 2–3 days)
  period: { from, to, days, previous: { from, to } },
  hasPrevious,                                // false until we hold data for the previous window
  totals, previousTotals,                     // { clicks, impressions, ctr, position } from gsc_daily
  brandSplit: { brand, nonBrand },            // from gsc_queries; sums to less than totals (anonymized queries)
  daily: [{ day, clicks, impressions, ctr, position }],
  queries: [{ query, clicks, impressions, ctr, position, brand, topPage, pageCount }],   // top 200
  queryCount,
  pages: [{ page, clicks, impressions, ctr, position, queryCount }],                    // top 200
  strikingDistance: [{ ...query, estimatedGain }],   // #8–#20, ≥3 impressions; gain = impressions × CTR(#3) − clicks
}
```

`period` is `null` when nothing has been synced. `/gsc/query?q=` returns `{ query, brand, coverage, period, totals,
daily, pages }`; `/gsc/page?url=` returns `{ url, coverage, period, totals, queries, strikingDistance }`, and the
positions there are that page's own, not the site's best result.

## PageSpeed runs (`store/pagespeedStore.js`)

`pagespeed_runs`, one row per finished Lighthouse run (`status: 'done' | 'error'`; queued/running is in memory):

```js
{ id, siteId, url, strategy: 'mobile' | 'desktop', status, createdAt, durationMs, error,
  scores: { performance, seo, accessibility, bestPractices },           // 0–100
  lab: { lcpMs, fcpMs, tbtMs, cls, siMs },
  finalUrl, lighthouseVersion,
  field: null | { scope: 'url' | 'origin', overall, metrics: { lcp|inp|cls|fcp|ttfb: { p75, category } } },
  opportunities: [{ id, title, displayValue, savingsMs, score }],       // biggest saving first, max 10
  failedAudits: [{ category, id, title }] }                             // binary fails outside performance
```

`GET /api/sites/:id/pagespeed` → `{ configured, pending[], pages: [{ url, strategy, impressions, latest, lastGood,
previousPerformance, trend[], runs }] }`, sorted by GSC impressions (28 days).

## AI visibility (`store/visibilityStore.js`, Phase 8)

| Table | Row |
|-------|-----|
| `visibility_queries` | `{ id, siteId, query, category, source: 'gsc'|'ai'|'manual', createdAt }` (unique per site, case-insensitive) |
| `visibility_sweeps` | `{ id, siteId, engine: 'perplexity/sonar', startedAt, finishedAt, total, succeeded, cited, retrieved, mentioned, costUsd }` |
| `visibility_checks` | `{ id, sweepId, queryId, query, category, status, cited, citedRank, retrieved, retrievedRank, mentioned, costUsd, error, answer, sources[], domains[], ourUrls[], citedCount }` |

**Cited** = the answer text has a `[n]` marker pointing at one of our URLs, and `citedRank` is our position in the
answer's citation order. **Retrieved** = our URL is among the ~20 `search_results` the engine read. `domains` groups
sources by registrable domain (`get.pawcover.in` → `pawcover.in`, `sbi.co.in` stays whole).

`GET /api/sites/:id/visibility` → `{ configured, engine, schedule, estimate: { questions, usd, cap }, running,
sweeps[] (oldest first), latest: { sweep, shareOfVoice: { queries, rows[] }, lost[], gained[], nearMisses[],
categories[] }, queries: [{ ...question, latest: { id, status, cited, citedRank, retrieved, retrievedRank,
mentioned, topCited[] }, history: [{ sweepId, status, cited, citedRank, retrieved }] }] }`.

## Competitors and gaps (`store/competitorStore.js`, Phase 9)

| Table | Row |
|-------|-----|
| `competitors` | `{ id, siteId, domain, name, kind: 'competitor'|'reference', status: 'tracked'|'ignored', source: 'citation'|'manual', firstSeenAt, updatedAt, cited, retrieved, queries, bestCitedRank, lastJobId, crawledAt, profile }` (unique per site+domain) |

Rows are **upserted**: discovery refreshes `cited`/`retrieved`/`queries`/`bestCitedRank` and nothing else, so a
`kind` or `status` someone corrected by hand survives the next sweep. A competitor's crawl is a normal
`crawl_jobs` row with `site_id = NULL`; `lastJobId` points at the newest one.

`profile` (built by `services/competitors/profile.js` from a finished crawl, and cached so the report never
loads pages):

```js
{
  pagesCrawled, pagesSucceeded, avgWordCount,
  pageTypes: [{ type: 'faq', label: 'FAQ', count, pages: [{ url, title }] }],  // max 5 example pages
  schemaTypes: { FAQPage: 3, Organization: 1 },
  topics: [{ phrase: 'pet insurance claim', count, pages }],   // `pages` = how many pages carry it
  scores: { seo, aeo, geo, overall },
}
```

`GET /api/sites/:id/competitors` →

```js
{
  baseline: { jobId, url, finishedAt, pagesCrawled } | null,   // our crawl the gaps are measured against
  ourProfile,                                                   // same shape as a competitor profile
  sources: { citations: { sweepId, startedAt, questions } | null,
             searchConsole: { from, to, queries } | null },
  competitors: [{ ...row, profile: <counts only>, running: { jobId, startedAt } | null }],
  counts: { tracked, crawled, total, thin: [{ domain, pages }] },  // `thin` = crawled but under 3 pages
  gaps: {
    pages:    [{ type, label, needs, competitors: [{ domain, cited, example }], coverage, citedBy }],
    content:  [{ topic, competitors: [{ domain, pages }], pages, citedBy, coverage }],
    keywords: [{ query, category, nearMiss, retrievedRank, competitors: [domain],
                 impressions, clicks, position, evidence: ['citations'|'search-console'] }],
  },
  queue: [{ kind: 'page'|'topic'|'query', title, detail, priority: 0-100, reasons: [string] }],  // max 50
}
```

A gap needs **two or more** competitors to appear. `coverage` is the share of *usable* competitor profiles that
have it — a competitor whose crawl produced fewer than 3 pages (a JavaScript shell) is excluded from both sides
rather than counted as not having it, and is listed in `counts.thin`. `citedBy` sums the citations held by the competitors who have it — what the gap is plausibly costing.

## Drafts and the review queue (`store/draftStore.js`, Phase 10)

| Table | Row |
|-------|-----|
| `drafts` | `{ id, siteId, kind: 'page'|'topic'|'query', format: 'page'|'blog'|'linkedin'|'youtube', status: 'draft'|'approved'|'rejected'|'published', title, topic, brief, content, markdown, scores, priority, provider, model, costUsd, reviewNotes, reviewedAt, createdAt, updatedAt }` |

`topic` stores the **gap's own key** (the page type, the query, or the topic phrase), not a display
title — it is what `pickNextGap` compares against so the agent never drafts the same gap twice.
`list()` never selects `content` or `markdown`: a queue of 40 drafts is megabytes of article text the
list view shows none of.

`brief` (from `services/pipeline/briefs.js`) is kept alongside the content so "why did we write this?"
is answerable from the row months later, after the gap report has moved on:

```js
{
  kind, format, topic, keywords: [string],   // [] for a page gap: it has no phrase to rank for
  audience, pageType, priority,
  rationale: [string],                        // the Phase 9 `reasons`, verbatim
  evidence: {                                 // shape varies by kind
    targetQuery, category, googlePosition, googleImpressions, googleClicks,
    nearMiss,                                 // read by the engine, cited elsewhere
    citedInstead: [domain],
    competitorPages: [url],                   // page gaps: the URLs to read first
    pageType, mustContain, coverage,          // page gaps
    topic, competitorPageCount,               // topic gaps
  },
  notes,                                      // the evidence rendered as instructions for the model
}
```

`scores` (from `services/pipeline/scoreDraft.js`) is each pillar exactly as `analyzePageRules`
returns it, plus `overall`, `wordCount` and `excluded`:

```js
{ seo: { score, grade, counts, issues[], passed[] }, aeo: {…}, geo: {…},
  overall, wordCount, excluded: ['technical', 'images', 'links'] }
```

`GET /api/sites/:id/pipeline` → `{ configured, counts: { draft, approved, rejected, published },
costUsd, drafts[], competitors[], nextUp: { baseline, counts, queueSize, alreadyDrafted, next, alternatives[] } }`.
`next` is a queue entry plus its `brief` and a `queueIndex`; the queue is rebuilt per request, so
position is how a caller names a gap. `next` is null when every gap already has a draft.

`GET /api/sites/:id/pipeline/fixes` → `{ job: { id, url, finishedAt }, totalFixes, readyToPaste,
pages: [{ pageId, url, title, fixes: [{ ruleId, pillar, priority, title, problem, language, code,
needsWriting, note }] }] }`. `needsWriting` marks a fix that still needs a human sentence (a seeded
meta description) as opposed to one that can be pasted unchanged (a canonical tag).

## Publications and the live check (`store/publicationStore.js`, Phase 11a + M1)

A publication is the snapshot the website's build reads (`article` is exactly what `/api/public` serves).
Migration 002 added the last look at the real page:

```js
{
  id, siteId, draftId, slug, status: 'live' | 'withdrawn', article, warnings, publishedAt, updatedAt, withdrawnAt,
  live: null | {                     // GET …/pipeline/published returns it as `liveCheck`, plus the checked `url`
    status: 'live' | 'mismatch' | 'missing' | 'removed' | 'still_live' | 'error',
    url,                             // site.publish.articleUrl template, else <crawl start URL origin>/blog/<slug>
    httpStatus, detail, checkedAt,
  },
}
```

`mismatch` = the URL answers 200 but the page does not show the article's title (an SPA shell, or no rebuild
yet). `still_live` = withdrawn here but still served by the website.

## Identity and audit (`store/userStore.js`, `store/auditStore.js`, migration 001)

```js
// req.actor, set by middleware/actor.js on every /api request except /api/public
{ type: 'user' | 'anonymous', id, username, name, role }   // role is recorded now, enforced from M4

// audit_events row: append-only, no foreign keys, so it outlives what it describes
{
  id, siteId, actorType: 'user' | 'agent' | 'system', actorId, actorName, agent,
  action,            // dotted: 'brand.profile.update', 'draft.approve', 'draft.publish', 'publication.withdraw'
  entityType, entityId, platform, summary,
  details,           // e.g. { changes: [{ field, before, after }] }; secret-looking keys become '[redacted]'
  result: 'ok' | 'error', error, createdAt,
}
```

## Brand intelligence (`store/marketingStore.js`, migration 003)

```js
// marketing_profiles: one per site. version 0 means never saved (emptyProfile)
{
  siteId, summary, positioning,
  voice: { tone /* one of the content TONES */, traits[], do[], dont[], preferredTerms[], bannedTerms[],
           emoji: 'none' | 'sparing' | 'natural' | null, languages[] },
  objectives: [{ goal, metric /* awareness|traffic|leads|engagement|conversions|retention|authority */, target, priority }],
  contentPreferences: { platforms[] /* facebook|instagram|linkedin|youtube|x|google_business|blog|website */,
                        formats[] /* post|carousel|reel|short|story|video|article|page */,
                        postsPerWeek, ctas[], hashtags[] /* without # */, topicsToPrioritize[], topicsToAvoid[] },
  compliance: { regulator, disclaimers[], bannedClaims[], reviewNotes },
  brandTerms[],      // other names; they also count as brand searches in the GSC reports
  version, updatedBy, createdAt, updatedAt,
}

// marketing_offerings
{ id, siteId, name, category /* one of sites.categories, or null */, description, benefits[], audience, url, active, sortOrder }

// marketing_personas
{ id, siteId, name, description, goals[], pains[], objections[], channels[] /* platforms */ }

// brand_facts, keyed (siteId, key). The key uses the [[token]] grammar: /^[a-z0-9][a-z0-9-]{0,48}$/
{ siteId, key, label, value, source, verifiedBy, verifiedAt }   // changing the value clears verification
```

`GET /api/sites/:id/marketing/context` returns `{ context, digest, digestChars }`. `context` is
`{ site, brand, focus, audit, search, visibility, gaps, generatedAt }`, and each evidence section is either
`{ available: true, … }` or `{ available: false, reason }`. The digest carries verified facts only.

## Research and planning (`store/planningStore.js`, migration 004)

Declared with `store/tableStore.js` (`defineTable`): one spec per table, read by both the memory and the MySQL
implementation. Every table is scoped by `siteId`; lists sort in Node, never with `ORDER BY` next to JSON.

```js
// marketing_research_runs: one run of the research agent, stored whole
{
  id, siteId, status: 'done' | 'error', includeTrends, opportunityCount,
  signals: { today, market, search, visibility, gaps, performance: { published[] }, moments[], excluded[] },
  trends: { available, reason?, items: [{ topic, whyNow, momentum, category, questions[], sources[{ title, url }] }],
            events: [{ name, date, daysAway, why, source }], dropped: [{ name, reason }] },
  opportunities: [{
    id,                 // sha1(source + title), stable across runs
    source, sources[],  // search | striking | visibility | gap | performance | season | trend
    title, score /* 0–100 */, reasons[], focus: 'on' | 'off' | 'neutral',
    timing: null | { date, endDate }, evidence,
  }],
  costUsd, provider, model, error, createdBy, createdAt, finishedAt,
}

// marketing_plans
{ id, siteId, researchRunId, periodStart /* a Monday */, periodEnd, status: 'draft' | 'accepted' | 'archived',
  summary, warnings[], source: 'ai' | 'evidence', provider, model, costUsd, createdBy, acceptedBy, acceptedAt }

// marketing_ideas: backlog → planned → done (M3), or rejected
{ id, siteId, planId /* null in the backlog */, campaignId, researchRunId, title, angle, platform, format,
  personaId, offeringId, cta, rationale,
  opportunity: { id, source, sources, title, score, reasons, timing },   // the evidence, copied
  priority: 'high' | 'medium' | 'low', status: 'backlog' | 'planned' | 'rejected' | 'done',
  source: 'ai' | 'evidence' | 'manual', createdBy }

// marketing_plan_items: the calendar
{ id, siteId, planId, ideaId, scheduledDate, scheduledTime /* 'HH:MM' */, timezone /* IANA */,
  platform, format, title, notes, status: 'planned' | 'cancelled' }

// marketing_campaigns
{ id, siteId, planId /* the plan that proposed it, or null */, name, objective, description, offeringId, personaId,
  startDate, endDate, status: 'draft' | 'active' | 'completed' | 'archived', source: 'ai' | 'manual' }
```

Platforms and the formats each can carry (`planning/schedule.js` `PLATFORM_FORMATS`): facebook post/carousel/reel/
story/video · instagram post/carousel/reel/story · linkedin post/carousel/article/video · youtube video/short ·
x post/video · google_business post · blog article · website page/article.

`contentPreferences` on the brand profile gained `market` (ISO country, e.g. `IN`) and `timezone` (IANA). Unset, the
market is `VISIBILITY_COUNTRY` and the zone follows the market (`IN` → `Asia/Kolkata`).

## Marketing content (`store/contentStore.js`, migrations 005–008)

```js
// marketing_content: one piece for one platform
{
  id, siteId, planId, planItemId, ideaId, campaignId,
  parentId,              // repurposed from this content item
  sourcePublicationId,   // or from this published article
  draftId,               // blog/website articles: the draft in the content pipeline (its review is the approval)
  platform, format,      // a key of content/platforms.js, e.g. instagram/carousel, website/page
  topic, title,
  body,                  // the platform's own shape (the spec's JSON schema)
  text,                  // rendered copy, what a person would paste
  media: [{ type, description, aspectRatio, altText }],
  hashtags: [],          // without '#'
  quality: { score, passed, issues: [{ id, severity: 'fail' | 'warn', message, fix }], scores? /* landing pages: seo/aeo/geo/overall/voice */ },
  brief,                 // what it was written from: title, angle, rationale, evidence, campaign, persona, offering, cta, source?, instruction?
  status: 'generating' | 'draft' | 'pending_approval' | 'failed',   // M4 adds approved, rejected, scheduled, published
  approvalStatus: 'not_requested' | 'pending',                      // M4 adds approved, rejected
  scheduledDate, scheduledTime, timezone,
  profileVersion,        // the brand profile version it was written to
  version, provider, model, costUsd /* every call, rewrites included */, error, createdBy,
}

// marketing_content_versions: every generation, revision, regeneration and edit
{ id, siteId, contentId, version, body, text, quality, reason: 'generated' | 'revised' | 'regenerated' | 'edited', createdBy, createdAt }
```

Added to existing marketing tables: `marketing_plan_items.contentId` (the content written for that post),
`marketing_ideas.plannedDate` (a campaign piece's date; the weekly planner takes a dated idea only in its own week),
`marketing_campaigns.goals` (`[{ metric, target }]`), `.channels` and `.brief` (`{ summary, keyMessage, audienceInsight,
proofPoints[], hooks[], cta, landingPage: { needed, purpose }, costUsd, provider, model }`).

## Deliveries (`store/publishingStore.js`, migration 013)

One approved piece goes to any or all of its platform's accounts. Each destination is a delivery:

```js
// marketing_deliveries
{
  id, siteId, contentId,
  channelId,             // null = posted by hand
  connector,             // n8n | manual  (zapier / zoho-social rows were possible before 2026-10-06)
  status,                // scheduled | publishing | published | publish_failed | cancelled | removed (taken down on the platform)
  publishAt,             // UTC instant
  idempotencyKey,        // sha256(contentId | approvedHash | channelId or 'manual' [| again:N]); N = earlier posts there taken down
  externalId, publishedUrl, publishedAt, error, createdBy, createdAt, updatedAt,
}
```

The piece's `status` is `summarize(deliveries)`: any publishing → `publishing`; else any scheduled → `scheduled`; else
any published → `published` (with `error` "2 of 3 destinations posted, 1 failed: …"); else `publish_failed`; none
active → `approved`. Its `channelId` / `externalId` / `publishedUrl` keep the first published delivery.

An n8n connection's `settings` hold `{ webhookPath, accounts: [{ platform, name, targetId }] }` (older ones:
`platforms` + `names`). Each account is a channel, `externalId` `n8n:<platform>:<targetId>` (or `n8n:<platform>`
without an id); a removed account's channel is kept with `details.gone = true`. The publish event carries
`account: { name, targetId }`.

## Leads and links (`store/metricsStore.js`, migration 014)

```js
// marketing_leads
{
  id, siteId, name, contact, phone /* +<country><number> */, email, platform, segment,
  intent,                // hot | warm | cold
  stage,                 // new | contacted | qualified | won | lost
  need, nextStep, notes, source /* Lead Qualifier | n8n | by hand */,
  activity: [{ at, dir: 'in' | 'out', channel, text }],                     // last 100
  followups: [{ id, due, channel, purpose, text, onlyIf, status: 'pending' | 'sent' | 'skipped', doneAt?, note? }],
  plan: { profile, person, closing, cadence, stopWhen, dropped, plannedAt, replanNeeded? },
  optedOut, lastInboundAt, nextDue, createdBy, createdAt, updatedAt,
}

// marketing_links
{
  id, siteId, siteName, siteUrl /* bare domain */, type /* Directory | Press release | News coverage | … */,
  status,                // todo | submitted | live | rejected
  url, target, linkType /* check | dofollow | nofollow | none */, notes, source,
  checkResult: { ok, httpStatus, finalUrl, found, linkType, links: [{ href, text, nofollow }], toTarget, mention, verdict },
  checkedAt, createdBy, createdAt, updatedAt,
}
```

## Accounts (`store/accountStore.js`, migration 015; IDENTITY_MODE=app)

```js
// users (from migration 001, plus): passwordHash ('scrypt$N$r$p$salt$hash'), status ('active' | 'disabled'),
//   failedLogins, lockedUntil, passwordChangedAt. role: 'admin' | 'approver' | 'editor' | 'viewer'
// user_sessions
{ id, tokenHash /* sha256 of the cookie's token */, userId, ip, userAgent, createdAt, lastSeenAt, expiresAt }
// user_invites (invites and password resets: one-use links)
{ id, tokenHash, kind: 'invite' | 'reset', userId /* a reset's user */, email, role, createdBy, createdAt, expiresAt, usedAt }
```

`req.actor` in app mode: `{ type: 'user', id, username, name, role, abilities: { read, write, approve, admin } }`.

## App settings (`store/settingsStore.js`, migration 016)

```js
// app_settings: one row per setting saved on the App settings screen; no row = server/.env, then the default
{ key /* 'ai.perplexity.apiKey' = its config path */, value /* JSON, or vault-sealed when secret */, secret, updatedBy, updatedAt }
// users.must_change_password (016): the default admin, or a password an admin set; cleared by changing it
```

## Publishing and alerts (Phase 11b, migration 017)

```js
// sites.publish.adapter: how a site receives what it publishes (Site → Publishing)
{ type: 'content-api' | 'webhook' | 'github' | 'manual', pingUrl?, url?, repo?, branch?, path?, format?: 'json' | 'markdown' }
// sites.publish_secret: the webhook secret or GitHub token, vault-sealed ('site-publish:<siteId>'); not in the site object
// site_alerts
{ id, siteId, kind: 'rank_drop' | 'traffic_drop' | 'lost_citation' | 'new_competitor', severity: 'high' | 'medium' | 'low',
  fingerprint /* raised once per site */, title, detail /* the evidence */, status: 'open' | 'dismissed', dismissedBy, dismissedAt, createdAt }
```

Webhook request: `POST <url>` with `{ event: 'publish' | 'withdraw' | 'test', site, slug, article? }` and headers
`X-RankScope-Event`, `X-RankScope-Timestamp`, `X-RankScope-Signature: sha256=HMAC_SHA256(secret, "<timestamp>.<body>")`.
Any 2xx is success; a JSON `{ url }` in the answer is kept.

## Media studio (M8, migration 018)

```js
// marketing_brand_kits: one per site
{ id, siteId, kit: { colors: { primary, accent, dark, light } /* #rrggbb */, fonts: { heading, body } /* keys of FONTS */,
  footer, handle, logo: { url, width, height, name } | null /* a stored upload */ }, updatedBy, createdAt, updatedAt }
// A media item on a piece, once it has a picture (attached, uploaded or drawn)
{ type, description, aspectRatio, altText,               // what the piece described
  kind: 'image' | 'video', url, name, size, format, width, height,
  drawn?: { template: 'slide' | 'photo' | 'bold' | 'light' | 'plain', index?, heading?, body?, photo? /* Pixabay id */ },
  credit?: { source: 'Pixabay', user, pageUrl } }
```

Uploaded and drawn files live in `MEDIA_DIR` (default `server/uploads/media`) as `<32 hex>.<ext>`, served at
`/api/public/media/<name>` (public: Meta and n8n fetch them by link).

## Off-page SEO (M9, migration 021)

```js
// offpage_backlinks: one row per page that links (or linked) to the site; never deleted, a gone link is `lost`
{ id, siteId, sourceHash /* sha256 of normalizeUrl(sourceUrl) */, sourceUrl, sourceDomain, targets: [ourUrl],
  anchor, origin: 'bing' | 'gsc' | 'tracker' | 'news', status: 'unchecked' | 'live' | 'lost' | 'unreachable',
  linkType: 'check' | 'dofollow' | 'nofollow' | 'none', checkResult: { ok, httpStatus, finalUrl, found, links, failures },
  checkedAt, firstSeenAt, lastReportedAt, lostAt /* set only when a live link went away */, createdAt, updatedAt }
// offpage_domains: Open PageRank per site and domain, refreshed after 30 days
{ id, siteId, domain, pageRank /* 0–10 or null */, globalRank, referringDomains, checkedAt, createdAt, updatedAt }
// marketing_links (the link tracker) gains outreach fields
{ …, contact, followUpAt /* YYYY-MM-DD */ }
```

`GET /api/sites/:id/offpage` returns `{ setup: { bing, openPageRank }, profile, backlinks (≤500, with pageRank and band),
total, cited: { sweeps, rows: [{ domain, kind, cited, retrieved, queries, linksHere, tracked, pageRank }] }, outreach:
{ tracked, unlinkedMentions, followUpsDue }, listings: { nap: { name, address, phone }, rows: [{ id, siteName, url, status,
linkType, nap: { name, phone, address: 'match'|'partial'|'missing', consistent } | null, checkedAt }] } }`. `profile` is `buildProfile()` in `services/offpage/shape.js`: referringDomains,
followedDomains, liveLinks, nofollowLinks, unchecked, unreachable, lost30, newDomains30, averageStrength, bands, anchorKinds,
topAnchors, topPages, months (new domains per month, 12), notes. POST `/sync`, `/check { ids? }`, `/import` (CSV as
text/csv, 5 MB), `/mentions`, `/track { domains }`; GET `/summary`, `/backlinks.csv`.

## Spend ledgers (migrations 019, 020)

```js
// marketing_media_spend: premium media (fal.ai, ElevenLabs), checked against the brand kit's premiumMonthlyUsd
{ id, siteId, contentId, kind: 'photo' | 'clip' | 'voice' | 'music', provider, model, units, costUsd, createdBy, createdAt }
// ai_spend: every charged AI text call, written by generateJson; never deleted
{ id, siteId /* null before a site exists */, feature: 'content' | 'draft' | 'plan' | 'research' | 'campaign' | 'tool' |
  'lead' | 'brand' | 'visibility' | 'insights' | 'content-studio' | 'site-inspect', provider, model, label,
  entityType, entityId, costUsd, source: 'call' | 'backfill', createdAt }
```

The monthly AI budget (`automationStore.spendSince`) is `ai_spend` plus `visibility_sweeps`. `GET …/marketing/content`
returns `spent: { totalUsd, monthUsd }` (feature `content`, deleted pieces included).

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

## Messaging (migration 038)

A message (`messaging_messages`, `messagingStore.messages`):

```js
{ id, siteId, channel: 'whatsapp' | 'sms', direction: 'outbound' | 'inbound', number: '91XXXXXXXXXX',
  template, params: ['Rahul', 'pet insurance'], body /* an incoming message's text */,
  status: 'sending' | 'sent' | 'delivered' | 'read' | 'failed' | 'unknown' | 'blocked' | 'received',
  requestId /* MSG91's reference */, error, purpose: 'test' | 'missed-call' | 'details' | 'advisor-alert' | 'callback-reminder',
  ref: 'calling_call:<id>', reports: [{ at, status, reason }], createdBy, createdAt, updatedAt }
```

Settings (`messaging_settings`): `settings = { whatsappNumber, whatsappLanguage, smsSender, optOutWords, autoDraft,
callbacks: 'calling' | 'off', holdingReply }` and `secret`, the vault-sealed `{ authkey, webhookToken }`. Contacts
(`messaging_contacts`): `{ number, name, conversation: 'open' | 'done', unread, optedOut, optedOutAt, optNote, lastInboundAt,
lastMessageAt, lastPreview, lastDirection, lastIntent, handledBy, handledAt }`; an opted-out number is never sent to, and
a number with `lastInboundAt` is a conversation in the inbox (migration 039). A message may also be `direction: 'note'`
(`status: 'note'`, `purpose: 'callback'`, `params: [action, when]`): a line in the conversation, not a message.

A reply (`messaging_replies`, migration 039):

```js
{ id, siteId, number, inboundId, intent: 'question' | 'callback' | 'human' | 'greeting' | 'media',
  body, checks: [{ code, level: 'block' | 'warn', words }], sources: [{ id, title, url }],
  status: 'draft' | 'replaced' | 'discarded' | 'sending' | 'sent' | 'failed' | 'unknown' | 'blocked',
  messageId, error, draftedBy: 'agent' | '<username>', edited, costUsd, sentBy, createdAt, updatedAt }
```

A studio template (`messaging_templates`, migration 040; settings gain `ctaUrls`, `ctaNumbers`):

```js
{ id, siteId, channel: 'whatsapp' | 'sms', name, language, category: 'UTILITY' | 'MARKETING' | 'service-implicit',
  purpose, body /* {{1}}… for WhatsApp, {#var#} for SMS */, header, footer,
  buttons: [{ type: 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER', text, url, phone }], samples: ['Rahul'], meanings: ["customer's first name"],
  checks: [{ code, level: 'block' | 'warn', words }],
  status: 'draft' | 'submitting' | 'submitted' | 'registered' | 'approved' | 'rejected' | 'paused',
  providerId /* MSG91's id */, dltTemplateId /* 19 digits */, msg91TemplateId, rejectedReason,
  draftedBy, submittedBy, submittedAt, approvedAt, createdAt, updatedAt }
```

Campaigns (migration 041; settings gain `dailyLimit`, `prices { whatsappUtility, whatsappMarketing, sms }` in ₹,
`sendingHours { from, to }`):

```js
// messaging_campaigns
{ id, siteId, name, channel, templateName, templateRef /* MSG91 SMS template ID */, language, category, variableCount,
  variableMap: [{ source: 'name' | 'category' | 'column' | 'text', value }],
  audience: { source: 'enquiries' | 'conversations' | 'list', filters: { sinceDays, categories, outcomes }, list },
  estimate: { recipients, excluded: { invalid, duplicate, optedOut, missingValue }, perMessage, costInr, days, at },
  status: 'draft' | 'approving' | 'sending' | 'paused' | 'done' | 'cancelled', approvalHash, consentNote,
  approvedBy, approvedAt, startedAt, finishedAt, pausedReason, createdBy, createdAt, updatedAt }
// messaging_campaign_recipients (unique per campaign + number)
{ id, siteId, campaignId, number, name, fields, params, status: 'pending' | 'sending' | 'sent' | 'failed' | 'unknown' | 'blocked' | 'skipped',
  messageId, error, sentAt }
```

Journeys and learning (migration 042):

```js
// messaging_journeys
{ id, siteId, name, trigger: { type: 'enquiry' | 'missed' | 'outcome', categories, sources, outcomes },
  steps: [{ delayHours, channel, templateName, templateRef, language, category, variableCount, variableMap }],
  consentNote, status: 'draft' | 'active' | 'paused' | 'removed', approvalHash, approvedBy, approvedAt, activatedAt, pausedReason }
// messaging_enrolments (unique per journey + number)
{ id, siteId, journeyId, number, name, fields: { category, source }, stepIndex, nextAt,
  status: 'active' | 'sending' | 'done' | 'stopped', stopReason, history: [{ step, at, status, messageId, error }], lastSentAt }
// messaging_findings
{ id, siteId, kind: 'template' | 'hours' | 'channel' | 'journey', subject, words, evidence,
  proposal: { action: 'set-hours' | 'draft-template', value } | null, status: 'open' | 'accepted' | 'dismissed' | 'outdated', decidedBy, decidedAt }
```
