# Progress Tracker

> Single source of truth for "where are we?". Update at the end of every work session.
> Last updated: **2026-09-22**. Phases 1, 2 and 3 are complete.

## Status at a glance

| Phase | Week | Scope | Status |
|-------|------|-------|--------|
| 1 — Foundation / Crawler | 1 | Crawl page & site, extraction, HTTPS/robots/sitemap, basic UI | ✅ **Done** |
| 2 — SEO analysis | 2 | 20+ rule-based checks, keywords, scores, prioritized issues | ✅ **Done** |
| 3 — AEO + GEO | 3 | 10+ AEO checks, 10+ GEO checks, `/api/analysis/full`, 3 scores | ✅ **Done** |
| 4 — AI agent | 4 | GPT-4o summary, prioritized recs, quick wins vs strategic, fallback | ⏭️ **Next** |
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

## Phase 2: Done ✅

Checkpoint (verified against live sites on 2026-09-21: example.com 71/C, python.org 12 pages 88/B, nodejs.org 10 pages 88/B):

- [x] Automated SEO analysis with 20+ rule-based checks: **29 page rules + 10 site rules**
- [x] Keyword density and placement analysis (target keyword or auto-detected from title/H1; 7 placements)
- [x] Score per page and overall (weights high 10 / medium 5 / low 2; site = 70% pages + 30% site rules; grades A–F)
- [x] Issues categorized by priority (high/medium/low), each with a message and a fix
- [x] No AI costs: pure logic

Delivered:
- [x] Shared rule engine `analysis/scoring.js` (`evaluateRules`, `computeScore`, `gradeFor`), ready for AEO/GEO
- [x] Analysis runs automatically when a crawl finishes (also for cancelled crawls), stored at `job.analysis.seo`, `crawl:analysis` socket event
- [x] Site issues aggregated per rule with affected pages ("Affects 9 of 12 pages"); per-page detail served with each page
- [x] Site rules: duplicate titles / descriptions / content (hash), broken internal links, page errors, orphan pages, robots.txt, sitemap, HTTP→HTTPS, SSL certificate, HSTS
- [x] API: `GET /api/analysis/:jobId/seo`, `GET /api/analysis/:jobId/seo/pages/:pageId`, `POST /api/analysis/seo`; `targetKeyword` on `POST /api/crawl`
- [x] UI: SEO audit section on CrawlDetail (score ring, issue counts, lowest pages, issues by priority with fixes + affected pages, passed checks, top keywords), SEO tab (default) on PageDetail with keyword placement + frequency tables, SEO column in pages and jobs tables, target keyword field on the crawl form, `/seo` SEO Audit page with crawl picker, sidebar item enabled
- [x] Robustness: a throwing rule → `na`; a throwing analyzer → `{ error }`, never fails the crawl
- [x] Crawler fixes found while testing: `<title>` inside inline SVG no longer counts as a page title; buttons/labels/form elements no longer glue words together ("javascriptcopy")
- [x] 23 unit tests passing (`seo.test.js` adds 10)

Demo 2 script: *"Now when we crawl, it automatically finds SEO issues. Each one has a priority and a specific fix."*
→ New Crawl → URL + target keyword → Full website → Start crawl → SEO audit section → expand an issue → click an affected page → SEO tab.

---

## Phase 3: Done ✅

Checkpoint (verified on 2026-09-22 against web.dev/articles/vitals (SEO 97 / AEO 43 / GEO 58), theverge.com
(91 / 68 / 77; it really blocks ChatGPT-User, PerplexityBot and Claude-SearchBot) and an 8-page nodejs.org crawl (88 / 18 / 41)):

- [x] AEO analyzer with 10+ checks: **12 page rules + 1 site rule** (schema, FAQ, HowTo, Article, breadcrumb, speakable,
  valid JSON-LD, question headings, 40–60 word direct answers, concise paragraphs, lists, tables, Organization)
- [x] GEO analyzer with 10+ checks: **9 page rules + 4 site rules** (author, citations to authoritative domains,
  quotations, statistics, depth, H2 sections, TL;DR, publish date, freshness, AI crawlers in robots.txt, llms.txt,
  Organization/Person with sameAs, about + contact pages)
- [x] `GET /api/analysis/:jobId/full` + `POST /api/analysis/full`; per-pillar routes generalized to `/:jobId/:pillar`
- [x] Individual SEO / AEO / GEO scores + overall (plain average)
- [x] Still no AI costs

Delivered:
- [x] `analysis/pillarAnalyzer.js`: the page/site scoring and aggregation extracted from `seoAnalyzer.js`, shared by all pillars
- [x] `analysis/signals.js`: shared, pure content signals (question detection, JSON-LD walk, dates, author, stats, sources, editorial pages)
- [x] Extractor: per-heading `answer`/`answerWords`, `blockquoteCount`, `orderedListCount`, `hasBylineMarkup`
- [x] Site checks: `llmsTxt` and `aiCrawlers` (9 bots, search vs training). Also fixed robots checks to use the host
  robots.txt was finally served from (a redirect to `www.` made robots-parser answer `undefined`)
- [x] UI: crawl page "Analysis" section with overall + 3 score rings driving SEO/AEO/GEO tabs (`?tab=`), page detail
  SEO/AEO/GEO tabs (AEO: questions + answer lengths; GEO: citation signals), GEO AI-crawler access card,
  `/aeo-geo` audit page, SEO/AEO/GEO badges in pages and jobs tables, sidebar item enabled
- [x] Components moved from `components/seo/` to `components/analysis/` (`PillarReport`, `PagePillarTab`, `ScoreOverview`);
  `pages/SeoAuditPage.jsx` → `pages/AuditPage.jsx` (exports `SeoAuditPage`, `AeoGeoAuditPage`)
- [x] 39 unit tests passing (`aeo.test.js` 8, `geo.test.js` 8)

Demo 3 script: *"We now analyze for AEO and GEO too. Three separate scores."*
→ New Crawl → Full website → Analysis section → click the AEO ring → expand "Snippet-sized direct answers" → GEO tab → AI crawler access.

---

## Next task: Phase 4 (AI Agent)

Follow [ROADMAP.md § Phase 4](ROADMAP.md#phase-4-ai-agent-week-4). **Needs `OPENAI_API_KEY` in `server/.env`**
(the fallback path must work without it, so build and test that first). Suggested order:

1. `services/ai/fallback.js`: deterministic summary + quick wins / strategic split from `job.analysis` (all three pillars), with tests
2. `npm install -w server openai`; `services/ai/aiClient.js` (60s timeout, 1 retry, JSON output)
3. Agents in `services/ai/agents/` (summarizer, planner, quick-win classifier) fed a compact digest:
   `analysisScores()` + top issues per pillar (`toAnalysisDetail`), never raw HTML; `orchestrator.js` merges them
4. Cache on `job.analysis.ai` (note `toAnalysisSummary`/`PILLARS` only iterate seo/aeo/geo, so `ai` won't leak into lists)
5. `POST /api/ai/insights/:jobId`, `GET /api/ai/insights/:jobId`; `source: 'ai' | 'fallback'`
6. UI: "AI Insights" tab on the crawl page next to SEO/AEO/GEO + enable the sidebar item

---

## Open issues / tech debt

- Jobs are in memory (max 50, finished ones evicted first) and lost on server restart. Fixed in Week 7 (MongoDB).
- `.xml.gz` sitemaps are not parsed (skipped).
- Client bundle is ~575 kB (one chunk). Code-split routes with `React.lazy` in Phase 6.
- AEO/GEO heuristics are regex/markup based: `lists-present` counts nav `<ul>`s, byline detection is best-effort
  (capitalized "By Name" or "written/posted/… by Name"), answers come from the next `<p>`/`<dd>` or, failing that,
  the heading's next sibling block.
  Listing/landing pages score low on AEO by design (no questions, no FAQ). Tune thresholds after Phase 4 demos.
- JS-rendered bylines/dates are only seen with `render: true`.
- Crawls made before Phase 2 (none survive a restart anyway) have no `analysis`; the UI shows "No SEO analysis yet".
- Keyword stats include visible UI text (buttons like "Copy to clipboard", nav labels); boilerplate removal could come later.
- Changing a rule doesn't re-score existing crawls; re-run the crawl (or add a re-analyze endpoint later).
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
| 2026-09-21 | Site report aggregates page issues per rule; full per-page issues served with each page | A 200-page crawl would otherwise return thousands of issue rows |
| 2026-09-21 | Analysis runs before the job flips to `completed` | Client refetches on `crawl:complete` and gets scores in the same request |
| 2026-09-21 | Keyword rules are `na` without a primary keyword / the element they check; density `na` under 100 words | Avoid double-penalizing (e.g. missing description) and noisy density on tiny pages |
| 2026-09-21 | Auto primary keyword: title phrase repeated most in the body, then H1 | The title is the page's declared topic; H1-derived guesses produced misleading "not in title" fails |
| 2026-09-22 | Overall score = plain average of SEO, AEO, GEO | Simple to explain in a demo; no spec for weights |
| 2026-09-22 | Article-only GEO/AEO rules are `na` on non-editorial pages | A home or product page shouldn't fail "no author" / "no publish date" |
| 2026-09-22 | Blocking AI *training* bots = warn, blocking AI *search* bots = fail | Opting out of training is a legitimate policy; opting out of search hides the site from AI answers |
| 2026-09-22 | AI-crawler verdicts computed during the crawl and stored on `siteChecks` | The robots parser isn't serializable; re-parsing later would duplicate logic |

## Session log

- **2026-09-21 (session 1):** Scaffolded the monorepo, built the full Phase 1 crawler + API + dashboard,
  verified with live crawls and Puppeteer screenshots, fixed a redirect-duplicate bug, and wrote the handoff docs.
- **2026-09-21 (session 2):** Client now resyncs a crawl after a socket reconnect (and shows "not found" when a
  server restart dropped it). Built Phase 2: SEO rule engine + 39 rules, keyword analysis, scoring, analysis API,
  and the SEO UI (crawl report, page SEO tab, /seo page). Fixed two extractor bugs found on nodejs.org. Verified on live sites.
- **2026-09-22 (session 3):** Built Phase 3: extracted shared pillar scoring (`pillarAnalyzer.js`), AEO (13) and GEO (13)
  rules, llms.txt + AI-crawler site checks, `/api/analysis/full` + per-pillar routes, overall score, and the
  three-pillar UI (score overview, tabs, AEO questions, GEO signals, AI crawler card, /aeo-geo). Fixed a
  robots-host bug. 39 tests pass; verified on live sites and with desktop/mobile screenshots.
- **2026-09-22 (session 3, accuracy pass):** Audited results against hubspot.com/ai-search-grader and
  insurance.tommyandfurry.com and fixed: (1) crawl scope: link-discovered URLs now always go before sitemap URLs,
  which are ranked by shared path with the start URL (HubSpot crawl went from 22/25 unrelated sitemap pages to the
  product/company pages the start page leads to); (2) FAQ accordion answers in `<div>`s are now found;
  (3) duplicate title/description rules are `na` when < 2 pages have the field (was a false "all unique" pass);
  (4) prose "collected by Acme Insurance" no longer counts as an author byline. Added a page warning for
  JavaScript-app shells (suggests JS rendering). 44 tests pass.
