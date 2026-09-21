# Progress Tracker

> Single source of truth for "where are we?". Update at the end of every work session.
> Last updated: **2026-09-21**. Phase 1 is complete.

## Status at a glance

| Phase | Week | Scope | Status |
|-------|------|-------|--------|
| 1 — Foundation / Crawler | 1 | Crawl page & site, extraction, HTTPS/robots/sitemap, basic UI | ✅ **Done** |
| 2 — SEO analysis | 2 | 20+ rule-based checks, keywords, scores, prioritized issues | ⏭️ **Next** |
| 3 — AEO + GEO | 3 | 10+ AEO checks, 10+ GEO checks, `/api/analysis/full`, 3 scores | ⬜ Not started |
| 4 — AI agent | 4 | GPT-4o summary, prioritized recs, quick wins vs strategic, fallback | ⬜ Not started |
| 5 — Content generation | 5 | LinkedIn, YouTube, blog, content optimization | ⬜ Not started |
| 6 — Dashboard | 6 | Score circles, expandable issues, SEO/AEO/GEO/AI tabs, content page, copy/export | ⬜ Not started (base UI exists) |
| 7–8 — DB + polish | 7–8 | MongoDB persistence, integration tests, bug fixes, production readiness | ⬜ Not started |

Detailed specs for each phase: [ROADMAP.md](ROADMAP.md).

---

## Phase 1: Done ✅

Checkpoint (verified against live sites on 2026-09-21):

- [x] Can crawl any single page (example.com, react.dev with JS rendering)
- [x] Can crawl multiple pages of a website (python.org 8 pages, nodejs.org 10 pages, ~6s)
- [x] Extracts meta tags, headings, content, images, links, schema (JSON-LD/Microdata/RDFa)
- [x] Checks HTTPS (+cert, HSTS, HTTP→HTTPS), sitemap (urlset/index), robots.txt (rules, sitemaps, crawl-delay)
- [x] Basic UI shows results (dashboard, new crawl, live progress, crawl detail, page detail tabs, history, JSON export)

Extras delivered:
- [x] Socket.io live progress (`crawl:*` events)
- [x] Optional Puppeteer JS rendering with fallback to raw HTML
- [x] SSRF protection on every hop, including Puppeteer sub-requests
- [x] Respects robots.txt + crawl-delay, URL normalization/dedupe, redirect-duplicate skipping
- [x] Indexability evaluation (noindex meta/header, 4xx/5xx, canonicalized)
- [x] 11 unit tests passing (`npm test`)
- [x] docs: architecture.md, README.md, CLAUDE.md, this file, ROADMAP.md, DATA_MODEL.md
- [x] Sidebar shows Phase 2–5 features as "coming soon" (`/soon/:feature` → `ComingSoonPage`)

Demo 1 script: *"I enter any URL and the system crawls it, extracting all meta tags, headings,
images, links and schema markup automatically."* → Dashboard → paste URL → Full website → Start crawl.

---

## Next task: Phase 2 (SEO analysis)

Follow [ROADMAP.md § Phase 2](ROADMAP.md#phase-2-seo-analysis-week-2). Suggested order:

1. `server/src/services/analysis/seo/rules.js`: rule definitions (id, category, priority, check fn, fix text)
2. `server/src/services/analysis/seo/keywords.js`: tokenizer, stopwords, density, placement
3. `server/src/services/analysis/seo/seoAnalyzer.js`: `analyzePageSeo(page, ctx)` and `analyzeSiteSeo(job)`
4. `server/src/services/analysis/scoring.js`: shared score calculation (reused by AEO/GEO in Phase 3)
5. Site-level checks (duplicate titles/descriptions across pages, broken internal links)
6. Run the analysis automatically at crawl completion and store it on the job (`job.analysis.seo`), and
   expose `GET /api/analysis/:jobId/seo` (+ an on-demand `POST /api/analysis/seo { url }`)
7. Unit tests with HTML fixtures (`server/test/seo.test.js`)
8. UI: SEO tab/section on CrawlDetail (score + issues grouped by priority), per-page issues on PageDetail,
   and enable the "SEO Audit" sidebar item (remove its `P2` badge; route it to the latest crawl's analysis)
9. Update docs (this file, DATA_MODEL.md, architecture.md API table)

---

## Open issues / tech debt

- Jobs are in memory (max 50, finished ones evicted first) and lost on server restart. Fixed in Week 7 (MongoDB).
- `.xml.gz` sitemaps are not parsed (skipped).
- Client bundle is ~550 kB (one chunk). Code-split routes with `React.lazy` in Phase 6.
- Duplicate-page check is by final URL only (no content hashing yet). Consider it for Phase 2 site rules.
- Page IDs can have gaps (IDs are consumed by skipped redirect duplicates). Harmless.
- Not yet committed to git.

## Decisions log

| Date | Decision | Why |
|------|----------|-----|
| 2026-09-21 | npm workspaces monorepo (server + client) | One `npm install` / `npm run dev` |
| 2026-09-21 | Fetch + Cheerio by default, Puppeteer opt-in (`render: true`) | Fast and cheap; JS rendering is ~5s/page |
| 2026-09-21 | In-memory job store with async interface | DB is scheduled for Week 7; swap without touching callers |
| 2026-09-21 | Tailwind v4 + shadcn/ui (radix-nova, JSX), indigo brand | User asked for Tailwind + shadcn; SaaS look |
| 2026-09-21 | Crawl runs as async job + Socket.io events; `POST /api/crawl/page` kept as sync API | Live progress in UI, simple API for scripts |
| 2026-09-21 | Working product name "RankScope" | Placeholder; rename freely (sidebar, index.html, user agent) |

## Session log

- **2026-09-21 (session 1):** Scaffolded the monorepo, built the full Phase 1 crawler + API + dashboard,
  verified with live crawls and Puppeteer screenshots, fixed a redirect-duplicate bug, and wrote the handoff docs.
