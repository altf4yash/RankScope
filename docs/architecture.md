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

## Development Phases

Phase 1: Foundation → Phase 2: SEO → Phase 3: AEO/GEO → Phase 4: AI Agent → Phase 5: Content → Phase 6: Dashboard

| Week | Deliverable |
|------|-------------|
| 1 | ✅ Crawler works: crawl data for any URL or site |
| 2 | ✅ SEO analysis: 20+ rule-based checks, keyword analysis, scores, prioritized issues |
| 3 | ✅ AEO + GEO analyzers: three-pillar scores, `/api/analysis/full` |
| 4 | AI integration: executive summary, prioritized recommendations, graceful fallback |
| 5 | Content generation: LinkedIn, YouTube, blog, content optimization |
| 6 | Full dashboard: score circles, expandable issues, tabs, export |
| 7–8 | MongoDB persistence, polish, production readiness |

### How later phases plug in

- **Analysis (Phases 2–3)** consumes the page objects produced by `crawlPage()`. They already contain
  everything the rule engines need (meta, headings, full text, images, links, schema, dates, indexability).
  The analyzers become pure functions `analyze(page, siteChecks) → { score, issues[] }`.
- **AI (Phase 4)** receives the rule-based results (not raw HTML) to keep tokens and cost low,
  and falls back to the rule-based output if the API fails.
- **Persistence (Week 7)** swaps `store/jobStore.js` for a MongoDB implementation of the same interface.
