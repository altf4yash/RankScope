# SEO/AEO/GEO AI Agent — Architecture

## System Overview

A multi-agent AI system that crawls websites, analyzes them for SEO (search engines),
AEO (answer engines) and GEO (generative engines), and generates actionable content.

```
┌──────────────────────────┐      REST (/api)       ┌──────────────────────────────────────────┐
│  React Dashboard (Vite)  │ ─────────────────────▶ │  Express API                             │
│  Tailwind + shadcn/ui    │ ◀───── Socket.io ───── │   ├─ Crawl job service  (async jobs)     │
└──────────────────────────┘   live crawl progress  │   ├─ Crawler engine                      │
                                                    │   │   ├─ HTTP client (redirects, SSRF)   │
                                                    │   │   ├─ Renderer (Puppeteer, optional)  │
                                                    │   │   ├─ Extractor (Cheerio)             │
                                                    │   │   └─ Site checks (HTTPS/robots/map)  │
                                                    │   ├─ Analysis pipeline      [Phase 2-3]  │
                                                    │   ├─ AI agent orchestrator  [Phase 4]    │
                                                    │   └─ Content generation     [Phase 5]    │
                                                    └───────────────┬──────────────────────────┘
                                                                    │
                                              In-memory job store ──┴── MongoDB [Week 7]
```

## Core Components

| # | Component | Status | Location |
|---|-----------|--------|----------|
| 1 | Web Crawler Engine | ✅ Phase 1 | `server/src/services/crawler/` |
| 2 | Analysis Pipeline (SEO + AEO + GEO) | Phase 2–3 | `server/src/services/analysis/` |
| 3 | AI Agent Orchestrator | Phase 4 | `server/src/services/ai/` (planned) |
| 4 | Content Generation Engine | Phase 5 | `server/src/services/content/` (planned) |
| 5 | React Dashboard | ✅ Phase 1 base, full in Phase 6 | `client/` |

## Tech Stack

- **Frontend:** React 19 + Vite, Tailwind CSS v4, shadcn/ui (Radix), React Router, Socket.io-client. Recharts is added in Phase 6.
- **Backend:** Node.js (ESM), Express 5, Socket.io
- **Crawling:** native `fetch` + Cheerio (fast path), Puppeteer (optional JS rendering), robots-parser
- **AI:** OpenAI GPT-4o API (Phase 4)
- **Database:** MongoDB (Week 7). Until then, an in-memory store with the same async interface.
- **External APIs:** Google PageSpeed Insights (Phase 2+)

## Phase 1 — Crawler Engine (implemented)

### Crawl flow

1. `POST /api/crawl` validates the URL (http/https only, SSRF-safe) and creates a job (`202 Accepted`).
2. The job runs in the background:
   1. **Site checks** run in parallel: HTTPS/certificate/HSTS/HTTP→HTTPS redirect, then `robots.txt`
      (rules, crawl-delay, declared sitemaps), then the XML sitemap (urlset or index).
   2. **Breadth-first crawl** with a small worker pool (`CRAWLER_CONCURRENCY`):
      - same site only (`www.` is ignored), max pages, max depth
      - URL de-duplication ignores protocol, `www.`, trailing slash, fragment and tracking params
      - respects `robots.txt` and crawl-delay; skips non-HTML resources
      - sitemap URLs are seeded after the start page settles the canonical host, into a separate fallback
        queue: link-discovered URLs always go first, sitemap URLs (ranked by shared path with the start URL)
        only fill the remaining page budget, and a sitemap URL later found by a link is promoted
      - pages that redirect to an already crawled URL are recorded as skipped
   3. Each page is fetched (redirect chain recorded), optionally rendered in headless Chrome,
      then extracted with Cheerio.
3. Progress is pushed over Socket.io to the room `job:<id>`:
   `crawl:status`, `crawl:site-checks`, `crawl:page`, `crawl:progress`, `crawl:complete`, `crawl:failed`.

### Extracted data (per page)

| Group | Fields |
|-------|--------|
| HTTP | status, final URL, redirect chain, response time, size, selected headers (`x-robots-tag`, cache, server…) |
| Meta | title (+length, count), description (+length, count), canonical, robots, viewport, charset, lang, keywords, author, published/modified dates, Open Graph, Twitter Card, hreflang, favicon |
| Headings | ordered H1–H6 outline, counts per level |
| Content | full text (prefers `<main>`), word count, reading time, paragraphs, lists, tables, text/HTML ratio |
| Images | src, alt (missing vs empty), dimensions, lazy loading, srcset |
| Links | internal/external, anchor text, nofollow/sponsored/ugc, new tab, empty anchors, mailto/tel counts |
| Schema | JSON-LD (incl. `@graph` and nested types, invalid blocks), Microdata, RDFa |
| Indexability | noindex (meta/header), 4xx/5xx, canonicalized elsewhere |

### Security

- **SSRF protection:** every request hop (including redirects and Puppeteer sub-requests) resolves DNS
  and blocks loopback, private, link-local and metadata ranges. `ALLOW_PRIVATE_URLS=true` turns this off for local testing.
- Limits on response size (10 MB), redirects (5), pages (`CRAWLER_MAX_PAGES_LIMIT`) and depth (10).

### API

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/health` | Health check |
| POST | `/api/crawl` | Start a crawl job `{ url, mode: 'page' \| 'site', maxPages, maxDepth, render, respectRobots, useSitemap, targetKeyword? }` |
| POST | `/api/crawl/page` | Synchronous single-page crawl + site checks |
| GET | `/api/crawl/jobs` | List jobs (summaries) |
| GET | `/api/crawl/jobs/:id` | Job detail with page summaries |
| GET | `/api/crawl/jobs/:id/pages/:pageId` | Full extracted data for one page, plus its `seo`, `aeo` and `geo` page analyses |
| GET | `/api/crawl/jobs/:id/export` | Download the full crawl as JSON |
| POST | `/api/crawl/jobs/:id/cancel` | Stop a running crawl |
| DELETE | `/api/crawl/jobs/:id` | Delete a crawl |
| GET | `/api/analysis/:jobId/full` | `{ jobId, url, scores: { seo, aeo, geo, overall }, seo, aeo, geo, overall }`: every pillar's site report (409 while running) |
| GET | `/api/analysis/:jobId/:pillar` | One pillar's report (`seo` \| `aeo` \| `geo`): score, grade, issues aggregated per rule, passed checks, per-page scores (+ SEO keywords, GEO `aiCrawlers`/`llmsTxt`) |
| GET | `/api/analysis/:jobId/:pillar/pages/:pageId` | One page's analysis in that pillar (issues, passed checks, keywords / questions / citation signals) |
| POST | `/api/analysis/full` | Synchronous single-page crawl + all three analyses `{ url, targetKeyword?, render? }` |
| POST | `/api/analysis/:pillar` | Synchronous single-page crawl + one analysis (e.g. `POST /api/analysis/seo`) |
| GET | `/api/ai/insights/:jobId` | Cached AI insights (404 when none generated yet, 409 while the crawl runs) |
| POST | `/api/ai/insights/:jobId` | Generate insights, or return the cache. `?refresh=true` regenerates. Always answers, with `source: 'ai' | 'fallback'` |
| GET | `/api/content/formats` | Formats, tones, lengths, and whether an AI provider is configured |
| POST | `/api/content/:format` | Generate content. `linkedin` | `youtube` | `blog` take `{ topic, keywords?, audience?, tone?, length?, notes? }`; `optimize` takes `{ jobId, pageId, ... }` |

## Phase 4 — AI Agent (implemented)

Insights are generated on demand (never during the crawl) and cached on `job.analysis.ai`, so a crawl is
only ever paid for once. `toAnalysisSummary`/`toAnalysisDetail` iterate `PILLARS` only, so the `ai` key
never leaks into the pillar lists or socket payloads.

```
server/src/services/ai/
  digest.js         buildDigest(job): the token-bounded agent input (scores, top 8 issues/pillar, site facts,
                    weakest pages). Rule results only, never raw HTML or page text
  fallback.js       buildFallbackInsights(job): the deterministic path. Effort comes from the rule category,
                    impact from its priority; quick win = low effort and not low impact
  providers.js      one REST adapter per provider (gemini | anthropic | openai), no vendor SDK. Each rewrites
                    the JSON Schema into the dialect that provider accepts
  aiClient.js       generateJson(): timeout, bounded retries honouring the provider's own Retry-After hint,
                    an overall time budget, and JSON parsing
  agents/           auditSummarizer, recommendationPlanner, quickWinClassifier — one focused prompt each
  orchestrator.js   runs the agents and merges their output with the rule results
```

**Provider choice** is one env var, `AI_PROVIDER` (`gemini` | `anthropic` | `openai` | `perplexity`). Every adapter constrains output to a JSON Schema natively
(Gemini `responseSchema`, Anthropic a forced tool call, OpenAI `json_schema` strict mode, Perplexity the same
`json_schema` shape without `strict`), so parsing is not a gamble. `mapSchema()` rewrites one declared schema into
each provider's dialect, which is why an agent file declares only plain JSON Schema.

**Perplexity is the odd one out** and worth understanding before switching to it. Sonar models are search-grounded:
answers are backed by live web results and the response carries `search_results`. That is valuable for Phase 5 —
`prompts.js` forbids inventing statistics, and `geo/rules.js` grades whether a page cites authoritative sources, so a
grounded model can produce content that passes our own GEO audit instead of leaving `[bracketed placeholders]`. It is
wasted on the Phase 4 audit agents, which reason over a digest we already provide and have nothing to search for.
Two operational notes: there is no free tier (token cost plus a per-request search fee), and the first request using a
new JSON schema spends 10–30s compiling it, which can exceed `AI_TIMEOUT_MS` on a cold start. That cost is per schema,
not per call.

**Degradation is per-agent, not all-or-nothing.** The summarizer and planner run in parallel; if one fails its
section comes from `fallback.js` while the other keeps its AI output, and `warnings[]` says what degraded.
Only when both fail does the whole response become `source: 'fallback'`. The fallback returns the same key set
as the AI path, so the client never branches on `source` to render.

**Rate limits are a first-class concern.** Gemini's free tier enforces two quotas, and they behave differently:

| Quota | Limit (gemini-3.6-flash, free tier) | Can a retry clear it? |
|-------|------------------------------------|-----------------------|
| `GenerateRequestsPerMinute...-FreeTier` | 5 / minute | Yes, after a short wait |
| `GenerateRequestsPerDayPerProjectPerModel-FreeTier` | **20 / day** | **No** |

Both answer with a short `retryDelay` (13s), which is actively misleading for the daily one: waiting cannot help,
and each retry spends another of the 20. `providers.js` therefore reads `quotaId` out of the `QuotaFailure`
detail and marks a `PerDay` violation non-retryable, while `aiClient.js` honours short hints, refuses to retry a
long-window 429 (retrying inside the window only spends more quota) and stops entirely once `AI_BUDGET_MS` (45s)
would be exceeded — a user is watching a spinner, and a deterministic answer now beats a better one a minute later.

One insights generation costs 3 requests, so the free tier allows about **6 generations per day**.

## Phase 5 — Content Generation (implemented)

```
server/src/services/content/
  options.js        parseContentOptions(): request validation per format
  prompts.js        BASE_SYSTEM house rules + briefFor(): the brief, rendered identically for every format
  keywordReport.js  runs the Phase 2 keyword analyzer over generated copy
  generators/       linkedin, youtube, blog, optimize — one prompt + JSON schema + markdown renderer each
  index.js          format dispatch, provider-error mapping, the API payload
```

Three things are worth knowing:

**The generators are graded by our own analyzers.** `prompts.js` tells the model to do exactly what
`aeo/rules.js` and `geo/rules.js` grade: question-shaped H2s, a 40–60 word direct answer opening each section,
a TL;DR near the top, no invented statistics. Every generation then runs back through `analyzePageKeywords`
from Phase 2, so the same code that grades a crawled page grades what we just wrote, and the response
carries a `keywordReport` with density, placement and a verdict band.

**FAQPage JSON-LD is built in code, not asked of the model.** The schema.org shape is fixed, so generating it
from the FAQ items is always valid, costs no tokens, and cannot drift from the FAQ actually rendered.

**There is no fallback here, by design.** Phase 4 can answer deterministically because rule results already
contain the answer; a templated blog article would be worse than none. So an unconfigured provider is a 503 and
a failing one is mapped through `describeProviderError()` — which is also what stops a provider's own HTTP status
from becoming ours (its 400 means *we* built a bad request, so that is a 502 from this API, not a 400).

## Phase 2 — SEO Analysis (implemented)

When a crawl finishes (completed or cancelled), `crawlJobService` calls `runAnalysis(job)` before flipping
the status, stores the result at `job.analysis.seo` and emits `crawl:analysis`. Rules are pure functions
(`{ id, pillar, category, priority, title, check, fix }`) run by the shared engine in `analysis/scoring.js`,
which Phase 3 reuses for AEO/GEO. A throwing rule becomes `na`; a throwing analyzer becomes `{ error }`,
so analysis can never fail a crawl. Page issues are aggregated per rule for the site report
("Affects 9 of 12 pages"); the full per-page list is served with each page.

## Phase 3 — AEO + GEO (implemented)

`analysis/pillarAnalyzer.js` holds the pillar-agnostic flow used by all three analyzers: page rules on every
page, site rules once, 70% page average + 30% site score, per-rule aggregation. `analysis/signals.js` has the
pure content signals AEO and GEO share (question detection, JSON-LD walking, dates, author, statistics,
authoritative sources, editorial-page detection). `runAnalysis` runs `seo`, `aeo` and `geo`; the overall score
is the plain average of the pillar scores that exist. Site checks gained `llmsTxt` (fetch of `/llms.txt`) and
`aiCrawlers` (robots.txt verdict per AI bot, split into search vs training bots), computed during the crawl
because the robots parser is not serialized onto the job.

## Phase 7 — Google Search Console (implemented)

**Auth** is a service account (`services/google/auth.js`): it signs its own JWT with Node's `crypto` and swaps
it for a one-hour token, cached per scope. Chosen over OAuth because the agent runs unattended, so there is no
user to click "Allow" and no refresh token to store; access is granted by adding the account's email as a
user on each Search Console property. There is no `googleapis` dependency. The only scope requested is
`webmasters.readonly`.

**Sync** (`services/gsc/sync.js`): the property is auto-matched to the site's domain (a Domain property wins,
since it covers subdomains; tommyandfurry.com's traffic lands on `insurance.`). The first sync imports 16
months; later syncs re-pull the last 5 days, because GSC revises recent days. Each run makes three pulls
(`date`, `date×query`, `date×query×page`; see DATA_MODEL) and replaces the whole date range in one
transaction. It deletes and re-inserts instead of upserting, because a revised day can lose rows. An
in-process scheduler checks hourly and syncs any site older than `GSC_SYNC_EVERY_HOURS` (24). A
Google-side failure never throws: it is saved as `status: 'error'` with an actionable `lastError`.

**Reports** (`services/gsc/report.js` → pure `metrics.js`): brand vs non-brand (brand spellings come from the
domain label and site name, compared letters-only), striking distance with an estimated gain from an
industry CTR curve, per-query trends, and the page join (`pageKey` normalizes protocol, `www.`, trailing slash
and fragment).

| Method | Route | Purpose |
|--------|-------|---------|
| GET | `/api/gsc/status` | Configured? Which service account? Which properties can it see? |
| GET | `/api/sites/:id/gsc?days=28` | Overview (totals, comparison, brand split, striking distance, queries, pages) |
| POST | `/api/sites/:id/gsc/sync` `{ full? }` | Pull now. Google errors come back as 200 with `state.status = 'error'` |
| GET | `/api/sites/:id/gsc/query?q=&days=90` | One query's daily position/CTR and the pages it lands on |
| GET | `/api/sites/:id/gsc/page?url=&days=90` | What one URL ranks for |

UI: `/search/:siteId` (Search performance), a "Search" tab on the page detail screen, and a link from the site page.

### PageSpeed Insights (with Phase 7)

`services/pagespeed/`: `parse.js` (pure) reads Lighthouse 13, where speed advice moved into "insights" audits
that report `metricSavings` per metric instead of `details.overallSavingsMs`. A run takes about 15s, so runs go
through an in-process queue (2 at a time) and `POST` returns 202. Default targets are the site's top 5 pages
by GSC impressions. URLs must be on the site's own domain, so the endpoint can't be pointed elsewhere. It
retests weekly, and there's no field data (CrUX) until a page has enough Chrome traffic.

| Method | Route | Purpose |
|--------|-------|---------|
| GET | `/api/sites/:id/pagespeed` | Latest run per page + trend, sorted by impressions |
| POST | `/api/sites/:id/pagespeed` `{ urls?, strategy? }` | Queue runs (mobile default; `both` for desktop too) |

## Phase 8 — AI visibility (implemented)

`services/visibility/engine.js` asks Perplexity **directly**, whatever `AI_PROVIDER` is, because Perplexity's own
citations are what is measured. It sends the question as a user would: no system prompt, no schema, only
`user_location.country`. `citations.js` (pure) separates *retrieved* (among the sources read) from *cited*
(an `[n]` marker in the answer), groups sources by registrable domain, and computes share of voice and
lost/gained queries. `index.js` runs sweeps with 2 in parallel. The first live sweep at 3 in parallel lost 4
of 22 questions to 429s, so retries now back off 3s/8s/20s and honour `Retry-After`. Suggested questions
come from the site profile (one model call) or GSC non-brand queries. A person always reviews them before
they're added, because each one is a recurring cost. Weekly sweeps are opt-in (`VISIBILITY_SCHEDULE=weekly`).

| Method | Route | Purpose |
|--------|-------|---------|
| GET | `/api/sites/:id/visibility` | Report: latest sweep, share of voice, per-question history |
| POST | `/api/sites/:id/visibility/questions` `{ questions }` | Track questions |
| DELETE | `/api/sites/:id/visibility/questions/:questionId` | Stop tracking (past checks kept) |
| GET | `/api/sites/:id/visibility/suggestions?from=ai\|gsc` | Candidates to review |
| POST | `/api/sites/:id/visibility/sweep` | Start a sweep (202; poll the report) |
| GET | `/api/sites/:id/visibility/checks/:checkId` | One full answer with its sources |

## Development Phases

Phase 1: Foundation → Phase 2: SEO → Phase 3: AEO/GEO → Phase 4: AI Agent → Phase 5: Content → Phase 6: Dashboard

| Week | Deliverable |
|------|-------------|
| 1 | ✅ Crawler works: crawl data for any URL or site |
| 2 | ✅ SEO analysis: 20+ rule-based checks, keyword analysis, scores, prioritized issues |
| 3 | ✅ AEO + GEO analyzers: three-pillar scores, `/api/analysis/full` |
| 4 | ✅ AI integration: executive summary, prioritized recommendations, graceful fallback |
| 5 | ✅ Content generation: LinkedIn, YouTube, blog, content optimization |
| 6 | Full dashboard: score circles, expandable issues, tabs, export |
| 7–8 | MongoDB persistence, polish, production readiness |

### How later phases plug in

- **Analysis (Phases 2–3)** consumes the page objects produced by `crawlPage()`. They already contain
  everything the rule engines need (meta, headings, full text, images, links, schema, dates, indexability).
  The analyzers become pure functions `analyze(page, siteChecks) → { score, issues[] }`.
- **AI (Phase 4)** receives the rule-based results (not raw HTML) to keep tokens and cost low,
  and falls back to the rule-based output if the API fails.
- **Persistence (Week 7)** swaps `store/jobStore.js` for a MongoDB implementation of the same interface.
