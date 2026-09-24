# Progress Tracker

> Single source of truth for "where are we?". Update at the end of every work session.
>
> **The product changed direction on 2026-09-24**: from a tool that audits any site, to an agent that
> operates our own three sites (tommyandfurry.com, regtechapi.in, docboyz.in). Phases 6–11 in
> [ROADMAP.md](ROADMAP.md) were rewritten around that. Phases 1–5 are unaffected and still stand.
> Last updated: **2026-09-24**. Phases 1 to 5 are complete.

## Status at a glance

| Phase | Week | Scope | Status |
|-------|------|-------|--------|
| 1 — Foundation / Crawler | 1 | Crawl page & site, extraction, HTTPS/robots/sitemap, basic UI | ✅ **Done** |
| 2 — SEO analysis | 2 | 20+ rule-based checks, keywords, scores, prioritized issues | ✅ **Done** |
| 3 — AEO + GEO | 3 | 10+ AEO checks, 10+ GEO checks, `/api/analysis/full`, 3 scores | ✅ **Done** |
| 4 — AI agent | 4 | AI summary, prioritized recs, quick wins vs strategic, fallback | ✅ **Done** |
| 5 — Content generation | 5 | LinkedIn, YouTube, blog, content optimization | ✅ **Done** (all 4 formats verified live) |
| 6 — Multi-site foundation | — | MySQL persistence, `sites` entity, score history per site | ✅ **Done** |
| 7 — Google Search Console | — | Real ranking queries, impressions, position, striking-distance report | ⏭️ **Next** |
| 8 — AI visibility tracker | — | Which queries cite us vs competitors, share of voice, trends | ⬜ Not started |
| 9 — Competitor & gap intelligence | — | Discover + crawl competitors, content/page/keyword gaps | ⬜ Not started |
| 10 — Autonomous content pipeline | — | Agent picks its own topic, draft → review → publish | ⬜ Not started |
| 11 — Publishing & scheduling | — | Per-site publish adapters, daily/weekly/monthly playbooks | ⬜ Not started |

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

## Phase 4: Done ✅

Checkpoint (verified on 2026-09-23 against a 6-page nodejs.org crawl, SEO 93 / AEO 25 / GEO 45, overall 54):

- [x] AI generates an executive summary (3–5 sentences, business language, plus a one-line headline)
- [x] AI provides prioritized recommendations (`title, why, how, impact, effort, pillar, ruleIds`)
- [x] AI identifies quick wins vs strategic tasks
- [x] Rule-based + AI analysis combined (agents only ever see rule results, never HTML)
- [x] Works even if the AI API fails — verified live, not just in tests

Delivered:

- [x] **Provider-agnostic**, one env var (`AI_PROVIDER` = gemini | anthropic | openai). Plain `fetch` adapters in
  `providers.js`, no vendor SDK added. Each rewrites the JSON Schema into that provider's dialect
  (Gemini rejects `additionalProperties`; OpenAI strict mode requires it plus all-keys-required).
- [x] `digest.js`: token-bounded agent input (~3k tokens/call) — scores, top 8 issues per pillar, site facts,
  5 weakest pages by URL. A test asserts no markup can reach it.
- [x] `fallback.js`: deterministic summary + recommendations from rule results alone. Effort comes from the rule
  category, impact from its priority; quick win = low effort and not low impact. Same key set as the AI path.
- [x] Three agents (`summarizer`, `planner`, `classifier`). Summarizer and planner run in parallel; the classifier
  depends on the planner. **Degradation is per-agent**: one failing falls back for its section only, `warnings[]`
  says what degraded, and only an all-agent failure makes the whole response `source: 'fallback'`.
- [x] Cached on `job.analysis.ai`; `?refresh=true` regenerates. `POST` returns the cache rather than paying twice.
- [x] API: `GET`/`POST /api/ai/insights/:jobId`.
- [x] UI: "AI Insights" tab on the crawl page (fetched only when the tab is opened), `/ai` page with a crawl picker,
  sidebar item promoted out of the roadmap list. Quick wins and strategic tasks render as impact/effort cards;
  a badge always says whether the report came from a model or the rule engine.
- [x] 55 unit tests pass (`ai.test.js` adds 11).

**Measured on gemini-3.6-flash:** ~15–28s and ~13k tokens for the three agents. `thinkingLevel: low` was worth it —
same output quality at 4.4s vs 10.9s and 510 vs 1707 tokens on the summarizer, because the input is already a
distilled rule digest with little left to reason about.

Demo 4 script: *"The AI agent generates an executive summary and prioritized recommendations, quick wins vs strategic."*
→ New Crawl → Analysis section → AI Insights tab → Generate insights → quick wins → Regenerate.

---
## Phase 5: Done ✅

Checkpoint:

- [x] LinkedIn post generation (hook, body, CTA, hashtags, 2 alternative hooks to A/B test)
- [x] YouTube script generation (5 title options, 0–15s hook, timestamped chapters with b-roll, description, tags)
- [x] Blog article generation (SEO title/slug/description, key takeaways, question-shaped H2s with 40–60 word
  direct answers, FAQ, FAQPage JSON-LD, internal link suggestions)
- [x] Existing content optimization (rewrites a crawled page from its own SEO/AEO/GEO issues, with before/after)
- [x] All content is keyword-optimized — and *checked*: every generation runs back through the Phase 2
  `analyzePageKeywords`, returning density, placement and a verdict band

**Verified live on 2026-09-24** (perplexity/sonar-pro), all four formats, with measured cost:

| Format | Time | Cost | Structural checks |
|--------|------|------|-------------------|
| LinkedIn | 9.5s | $0.0124 | hook carries no hashtag, 4 hashtags (3–5), keyword density in band |
| YouTube | 14.4s | $0.0231 | 5 titles all ≤60 chars, first chapter at 0:00, 10 tags (8–12) |
| Blog | 23.9s | $0.0399 | 17 cited sources, keyword band ok, FAQPage JSON-LD valid |
| Optimize | 29.5s | $0.0354 | kept only figures present on the page, 12 changes each mapped to a ruleId |

The grounded provider earns its premium here: the LinkedIn post cited Bajaj General and HDFC ERGO by name
on what they actually exclude, and `optimize` explicitly stated it added no unsupported market figure.

**One flaw found and fixed while verifying.** Given a general-insurance homepage and the keyword
"pet insurance india", `optimize` rewrote the title to "Pet Insurance India Plans" — bending a
whole-portfolio page towards a keyword that does not belong on it. A consultant would push back. The
generator now returns `keywordFit`, refuses to bend the page, and the markdown leads with the mismatch
warning before any rewrite.

Delivered:

- [x] `services/content/`: `options.js` (validation), `prompts.js` (house rules + brief), `keywordReport.js`,
  `generators/{linkedin,youtube,blog,optimize}.js`, `index.js` (dispatch + provider-error mapping)
- [x] **The generators are written to pass our own analyzers.** `prompts.js` asks for exactly what `aeo/rules.js`
  and `geo/rules.js` grade, and forbids inventing statistics (it asks for `[bracketed placeholders]` instead).
- [x] **FAQPage JSON-LD is built in code from the FAQ items**, not requested from the model, so it is always
  valid schema.org, costs no tokens, and cannot drift from the FAQ rendered on the page.
- [x] **No fallback, deliberately.** A templated article would be worse than none, so an unconfigured provider is a
  503 and a failing one goes through `describeProviderError()` — which also stops the provider's HTTP status from
  becoming ours (its 400 means *we* built a bad request: that is a 502 from this API, not a 400).
- [x] API: `GET /api/content/formats`, `POST /api/content/:format`
- [x] UI: `/content` Content Studio — format picker, brief form (`optimize` swaps topic for crawl+page pickers),
  per-format preview, raw Markdown tab, copy + download, and the keyword check. Sidebar gained a "Create" group;
  the roadmap nav list is now empty because every phase-gated item has shipped.
- [x] 74 unit tests pass (`content.test.js` adds 18)

Demo 5 script: *"Enter a topic and keywords and get LinkedIn posts, YouTube scripts or full blog articles, already optimized."*
→ Content Studio → Blog article → topic + keywords → Generate → preview → Markdown tab → copy → keyword check.

---
## Phase 6: Done ✅

Checkpoint (verified against live MySQL 8.0.46 on 2026-09-24, surviving a full server restart):

- [x] `store/mysqlJobStore.js` exposes the same `create/get/list/update/remove` interface as `InMemoryJobStore`
- [x] Store chosen at boot by `DATABASE_URL`, falling back to memory when MySQL is unreachable
- [x] `sites` table with domain, name, industry, audience, categories, competitors, publish config
- [x] Crawls belong to a site (`siteId`); score history per site
- [x] Pages in `crawl_pages`, keyed by job
- [x] Promoted score columns so lists and charts never parse JSON
- [x] `/api/sites` CRUD + `/history`; Sites list, site detail with trend chart, add/edit form, crawl-form site picker
- [x] 84 tests pass; 20 screenshots at 1440×900 and 390×844 with no page errors and no horizontal overflow

**Two bugs found by screenshotting rather than by tests**, both introduced by the MySQL store:

1. `pagesCrawled` always 0 — `toJobSummary` computed it as `job.pages.length`, but `list()` deliberately
   returns no page objects. It now reads the `pages_crawled` column and falls back to `pages.length`.
2. `ER_OUT_OF_SORTMEMORY` on the jobs list. The scores were promoted to columns precisely so lists would
   not read JSON, and then `list()` was written as `SELECT *`, pulling the multi-megabyte `analysis` blob
   into the sort buffer. It only surfaced once a 100-page crawl existed — small test data would have
   shipped it. `list()` now selects named columns and rebuilds the scores from them.

**UI rebuilt around data density** after feedback that it looked generated. What actually caused that, and
what replaced it: an empty topbar with a floating CTA → breadcrumbs with clickable parents; everything a
padded `Card` → dense tables in bordered panels (36px rows, 13px text, tabular numerals); colour everywhere
→ colour only for scores, states and deltas; a centred `max-w-7xl` column → `max-w-[1600px]`; oversized stat
cards with tinted icon tiles → bordered metric strips. Mobile gets stacked card lists, because a ten-column
table at 390px hides the scores behind a horizontal scroll.

`recharts` was installed and then dropped: ~400 kB for four polylines on a bundle already flagged at 633 kB.
`ScoreTrend` is plain SVG with hover, crosshair and tooltip, and its Y axis is pinned to 0–100 so a flat
quarter looks flat instead of being auto-scaled into a fake climb.

**Demo 6:** *"Three sites, each with its own scores, history and agent context — and the dashboard says which one needs attention."*

---
## Next task: Phase 7 (Google Search Console)

**Two things outside the codebase come first, and one of them is losing value every day:**

1. **Verify all three domains in Google Search Console.** It records from the day of verification and cannot
   backfill, so every week of delay is a week of ranking history gone permanently. Phase 7 is the single
   biggest data unlock in the plan and it is free.
2. **Give all three sites a sitemap.xml, and robots.txt where missing.** A 100-page crawl of
   turtlemintinsurance.com next to a 1-page crawl of tommyandfurry.com shows the cost: a competitor exposes
   100 crawlable pages, we expose one. Google sees what our crawler sees. Starting GSC collection before
   this is fixed means the baseline measures a handicapped site.

Then [ROADMAP.md § Phase 7](ROADMAP.md#phase-7-google-search-console-real-ranking-data): OAuth, daily pull of
query/page/impressions/clicks/position, joined to crawled pages, plus the striking-distance report.

**Still open, not blocking:** `AI_PROVIDER=perplexity` globally. Measured cost says Claude Sonnet 5 is roughly
half the price for the audit agents and the LinkedIn/YouTube generators (no per-request search fee), while
Perplexity earns its premium on blog and optimize where live citations are real. The per-purpose override
(~15 lines in `aiClient.js`) was proposed and not built.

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
- Gemini free tier returns `503 UNAVAILABLE` ("high demand") on roughly 1 in 3 calls; the AI client needs 2–3 retries
  with backoff, not 1. `gemini-2.5-*` 404s for new keys ("no longer available to new users").
- **Portfolio health (checked 2026-09-24): none of the three sites has a sitemap.xml**, and
  tommyandfurry.com and docboyz.in have no robots.txt. docboyz.in is a React SPA; none is WordPress, so
  publishing (Phase 11) has no ready-made CMS API and will be per-site integration.
- Quick wins in the AI Insights UI can carry a "medium effort" badge while the section promises low-effort
  work — the classifier agent overrides the impact/effort grid without revising the labels it shows.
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
| 2026-09-23 | AI layer will be provider-agnostic: `AI_PROVIDER` = gemini, anthropic or openai | Gemini free tier for dev, stronger model for demos; switching is one env line |
| 2026-09-23 | Gemini `thinkingLevel: low` for the audit agents | Input is already a distilled rule digest: same output, 4.4s vs 10.9s, 510 vs 1707 tokens |
| 2026-09-23 | Perplexity added as a provider, and selected globally | Sonar is search-grounded, so generated content can carry real cited statistics instead of `[placeholders]` — which is what `geo/rules.js` grades. Costs search fees on the audit agents, which was accepted as a tradeoff for one simple config |
| 2026-09-24 | Product pivots from general audit tool to an agent operating our own 3 sites | The sites are the customer; ranking them is the goal, not selling an auditor |
| 2026-09-24 | Persistence is MySQL, not MongoDB | `DATABASE_URL` already points at MySQL; access is key-value with JSON blobs, not document queries, and Phase 6/7 want indexed score history |
| 2026-09-24 | Phases reordered around data unlocks, not features | Crawling cannot produce ranking or citation data; GSC (free) and Perplexity citations are the two unlocks that make an agent possible |
| 2026-09-24 | Content publishes through draft → review → publish, not straight to live | Insurance is YMYL: Google holds it to a higher accuracy bar and wrong coverage claims carry liability. Relaxing the gate later is a config change; publishing wrong content is not reversible |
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

- **2026-09-23 (session 4):** Built Phase 4. Chose a provider-agnostic AI layer (`AI_PROVIDER`) over hard-wiring one
  vendor, with plain `fetch` adapters instead of an SDK dependency. Built the deterministic fallback and its tests
  first, so the no-key path was proven before any API call. Found and worked around two real Gemini free-tier
  behaviours: `503 "high demand"` on roughly 1 in 3 calls, and two quotas (5/minute and **20/day**) whose 429 carries an
  exact `retryDelay` even for the daily one, where waiting cannot possibly help. The client honours short hints, treats a
  `PerDay` violation as non-retryable, and gives up once `AI_BUDGET_MS` would be exceeded, which cut
  a rate-limited request from 79s to 37s. Verified end to end on live nodejs.org crawls in both states (AI and
  fallback) plus desktop/mobile screenshots. 55 tests pass.

- **2026-09-23 (session 4, continued):** Built Phase 5. Reused the Phase 4 `generateJson()` plumbing, so the
  generators are just prompts plus JSON schemas. Two decisions worth keeping: the prompts ask for exactly what our
  own AEO/GEO rules grade (so generated content should pass our own audit), and FAQPage JSON-LD is built in code
  rather than requested from the model. Also corrected a Phase 4 mistake found while testing: the Gemini quota that
  keeps firing is **20 requests/day**, not 5/minute as first recorded, and it returns a misleading 13s `retryDelay`
  — the client now reads `quotaId` and refuses to retry a `PerDay` violation, which would only spend more quota.
  Provider errors are now mapped to our own status and wording instead of leaking Google's prose and URLs to users.
  74 tests pass; the Content Studio was verified live at desktop and mobile widths, including its error state.

- **2026-09-24 (session 5):** Direction change. The product becomes an agent that operates tommyandfurry.com,
  regtechapi.in and docboyz.in rather than a general-purpose auditor, so ROADMAP phases 6–11 were rewritten
  around unlocking data the crawler cannot produce: Google Search Console (free, our own ranking queries),
  Perplexity citations as a real AEO/GEO visibility measure, and the existing crawler pointed at competitors.
  Checked all three sites: none has a sitemap, two have no robots.txt, none is WordPress (docboyz.in is a React
  SPA), and they are three different businesses needing per-site profiles rather than one generic prompt.
  Also shipped this session: Perplexity's exact per-request `cost` is now captured instead of discarded and
  renders in both AI Insights and Content Studio, so provider cost is measured rather than estimated. 75 tests pass.

- **2026-09-24 (session 5, continued):** Closed Phases 5 and 6. Ran the three unverified content generators
  against the live model and measured each one's cost; all four formats now verified. Found and fixed a real
  judgement gap in `optimize`: it bent a general-insurance homepage towards a keyword that did not belong on
  it rather than pushing back, so it now returns `keywordFit` and leads with the mismatch. Completed the UI
  density pass across every screen and migrated all pages off `PageHeader`. Fixed two MySQL-store regressions
  the screenshots caught (`pagesCrawled` always 0, and `SELECT *` blowing the sort buffer on the jobs list).
  84 tests pass.
