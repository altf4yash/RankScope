# Progress Tracker

> Single source of truth for "where are we?". Update at the end of every work session.
>
> **The product changed direction on 2026-09-24**: from a tool that audits any site, to an agent that
> operates our own three sites (tommyandfurry.com, regtechapi.in, docboyz.in). Phases 6–11 in
> [ROADMAP.md](ROADMAP.md) were rewritten around that. Phases 1–5 are unaffected and still stand.
> Last updated: **2026-10-03**. Phases 1 to 10 are complete, plus 11a (content API). A new **AI Marketing Agent**
> module started on 2026-10-02 ([MARKETING_AGENT.md](MARKETING_AGENT.md)); phases M1–M4 are done. Work is focused
> on **tommyandfurry.com only** for now; regtechapi.in and docboyz.in are parked (neither is verified in Search Console yet).

## Status at a glance

| Phase | Week | Scope | Status |
|-------|------|-------|--------|
| 1 — Foundation / Crawler | 1 | Crawl page & site, extraction, HTTPS/robots/sitemap, basic UI | ✅ **Done** |
| 2 — SEO analysis | 2 | 20+ rule-based checks, keywords, scores, prioritized issues | ✅ **Done** |
| 3 — AEO + GEO | 3 | 10+ AEO checks, 10+ GEO checks, `/api/analysis/full`, 3 scores | ✅ **Done** |
| 4 — AI agent | 4 | AI summary, prioritized recs, quick wins vs strategic, fallback | ✅ **Done** |
| 5 — Content generation | 5 | LinkedIn, YouTube, blog, content optimization | ✅ **Done** (all 4 formats verified live) |
| 6 — Multi-site foundation | — | MySQL persistence, `sites` entity, score history per site | ✅ **Done** |
| 7 — Google Search Console | — | Real ranking queries, impressions, position, striking-distance report | ✅ **Done** (1 of 3 sites connected) |
| 8 — AI visibility tracker | — | Which queries cite us vs competitors, share of voice, trends | ✅ **Done** (+ PageSpeed Insights) |
| 9 — Competitor & gap intelligence | — | Discover + crawl competitors, content/page/keyword gaps | ✅ **Done** |
| 10 — Autonomous content pipeline | — | Agent picks its own topic, draft → review → publish | ✅ **Done** |
| 11 — Publishing & scheduling | — | Per-site publish adapters, daily/weekly/monthly playbooks | ✅ **Done** (11a content API; 11b adapters, alerts, agent report) |
| M1 — Marketing: foundation & brand | — | Migrations, identity, audit trail, brand profile, context digest | ✅ **Done** |
| M2 — Marketing: research & planning | — | Ranked opportunities, grounded trends, ideas, campaigns, editable calendar | ✅ **Done** |
| M3 — Marketing: campaign & content engine | — | Campaign builder, one engine across 21 formats, quality + compliance | ✅ **Done** |
| M4 — Marketing: approval & social publishing | — | Hash-bound approvals, vault, Zoho Social connector, scheduling, post by hand | ✅ **Done** (Zoho Social removed 2026-10-06) |
| MS1 — Messaging: MSG91 connection | — | Per-site AuthKey (sealed), WhatsApp templates + SMS, test send, delivery reports and replies, opt-outs, Messaging screen | ✅ **Built** 2026-10-27 (live run needs the AuthKey and the webhook on the deployed server) |
| MS2 — Messaging: the calling agent sends through it | — | Missed-call WhatsApp + SMS, details after a call, advisor alerts, callback reminders through MSG91 | ✅ **Built** 2026-10-27 (switch AI calling → WhatsApp route to MSG91) |
| MS5 — Messaging: bulk campaigns | — | Audiences (enquiries, conversations, a list), consent, preview with cost, approval bound to a hash, batches within sending hours and the daily limit, report | ✅ **Built** 2026-10-27 (sending switch `campaigns` starts off) |
| MS6 — Messaging: journeys | — | Triggered by enquiries, missed calls or call outcomes; up to 5 steps; stop on a reply, a call, a no or an opt-out | ✅ **Built** 2026-10-27 |
| MS7 — Messaging: learning loop | — | Delivered/read/replied by template, hour and channel; suggestions a person accepts (sending hours, a new template version) | ✅ **Built** 2026-10-27 |
| MS4 — Messaging: template studio | — | The agent drafts WhatsApp and SMS templates; code checks Meta's and DLT's rules; WhatsApp submitted through MSG91 with approval read back; SMS pasted on DLT, IDs pasted back | ✅ **Built** 2026-10-27 (submitting not yet run against live MSG91) |
| MS3 — Messaging: inbox with AI replies | — | Conversations, drafts from the calling knowledge + brand digest, code checks, a person sends inside the 24-hour window, "call me" → AI calling | ✅ **Built** 2026-10-27 (free-text send not yet run against live MSG91) |
| M5 — Marketing: live publishing via Zapier | — | Server-side Zapier connector (FB, IG, YouTube), final check | ✅ **Done** (Zapier removed 2026-10-06; the final check stays) |
| M6 — Marketing: n8n hub, dashboard & growth | — | n8n connector + inbound webhooks, workflow templates, dashboard & targets, Growth Planner | ✅ **Done** (n8n not yet run against a real instance) |
| M7 — Marketing: Postroom toolkit | — | 18 more Postroom tools (19 in all), leads pipeline with rule-bound follow-ups, crawler-checked link tracker | ✅ **Done** (no live AI run of the new tools yet) |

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
## Phase 7: Done ✅

Checkpoint (verified live on 2026-09-26 against `sc-domain:tommyandfurry.com`, verified in GSC on 2026-09-23):

- [x] Search Console access through a **service account** (JWT signed with Node `crypto`, no `googleapis`), not OAuth
- [x] Daily pull of query, page, impressions, clicks, position; first sync imports 16 months, later ones re-pull the last 5 days
- [x] GSC queries joined to crawled pages: a "Search" tab on every page of a site-linked crawl
- [x] Striking-distance report (#8–#20, ≥3 impressions) with an estimated click gain
- [x] Position and CTR trend per query (expand any query row)
- [x] 92 tests pass (`gsc.test.js` adds 8); desktop + 390px screenshots with no console errors or overflow

**What the first real data says:** 3 days, 75 impressions, 15 clicks, all clicks from brand searches. Non-brand
is 5 impressions at an average of #18. Two of them are real signals: "term life insurance comparison" (#14) and
"compare term life" (#8), both landing on `/comparison/`, a page our crawler never found. The striking-distance
list is empty, which is expected at this volume. The code works; the data needs time.

**Three bugs found by checking against the live data, not by tests:**

1. **Per-query numbers were wrong when pulled with pages split out.** One search that shows two of our URLs
   counts one impression per URL, and the position became the average of both URLs. "tommy and furry
   insurance" read 22 impressions at #1.8; the truth is 10 at #1.0. On a real site this would have put top-3
   queries into striking distance. Fixed with a third pull by `date × query` into `gsc_queries`.
2. **Every MySQL timestamp was 5h30 off** (all crawl times too, not only GSC). Datetimes were written as UTC
   strings but read back as local time. Fixed with `timezone: 'Z'` on the pool. Existing rows are correct as stored.
3. A stored `status: 'syncing'` outlived a server restart. "Syncing" is now in memory only.

**Also caught:** `server/.env.example` (committed) had the real PageSpeed API key pasted into it, and the
service-account JSON sat in the repo root without being ignored. Neither was ever committed. The example is
scrubbed and `.gitignore` now covers `secrets/` and Google key filenames.

**Demo 7:** *"Here is every query Google shows us for, split into brand and non-brand. These are the ones on page
two, and this is what moving them up is worth."* → Sites → Tommy & Furry → Search performance → expand a query.

---
## PageSpeed Insights: Done ✅ (added alongside Phase 7)

- [x] Lighthouse runs through the PageSpeed API: scores, lab Core Web Vitals, fixes ranked by time saved, failed checks, CrUX field data when it exists
- [x] Background queue (about 15s per run); default targets are the top 5 pages by GSC impressions; weekly retest
- [x] "Page speed" panel on Search performance, sorted by impressions, with the trend and an expandable fix list

**Finding:** `/tommyandfurry/` is the site's second most-seen page (31 impressions), and it scores **55 with a 10.8s
mobile LCP**. The top fix is unused JavaScript (−3.2s). The home page's top fix is render-blocking requests (−2.4s).
There's no field data for any page, not even for the whole domain, because traffic is too low for Chrome to report.
One page scored 77 and then 83 on consecutive runs, so the UI says to trust the trend and not a single run.

## Phase 8: Done ✅

Checkpoint (verified live on 2026-09-26, Tommy & Furry, 22 questions, 2 sweeps, $0.22 total):

- [x] Question sets per site and category, seeded from the site profile (AI) or GSC non-brand queries, always reviewed before adding
- [x] Sweeps record cited (the answer's `[n]` markers) vs retrieved (among the ~20 sources read), rank, and every competing domain
- [x] Share of voice, per-category breakdown, lost/gained vs the previous sweep, near misses (read but not cited)
- [x] Per-question history dots and the full answer with its numbered sources
- [x] Weekly sweeps are opt-in (`VISIBILITY_SCHEDULE=weekly`) because they cost money; each run shows its estimate first
- [x] 105 tests pass (`pagespeed.test.js` 6, `visibility.test.js` 7)

**Baseline:** Tommy & Furry is **cited in 0 of 22** buyer questions and isn't even among the sources read. Across the
same questions the answers cite Policybazaar, HDFC ERGO and **joinditto.in (41% each)**. Ditto is an advisory
broker, the closest like-for-like competitor, so it's the one Phase 9 should study first.

**Things the live runs taught, all fixed:**

1. Perplexity reads ~20 sources but cites ~12 in the answer. Counting "among the sources" as a win would have
   overstated visibility, so the two are tracked separately.
2. Three requests in parallel hit Perplexity's rate limit (4 of 22 questions failed). Now it runs 2 at a time with
   3s/8s/20s backoff that honours `Retry-After`: the second sweep got 22 of 22.
3. Questions imported from GSC ("term life insurance comparison") returned US sources (wsj.com, statefarm.com). Google
   localises those searches; the answer engine does not, even with `country: IN`. The import note now says to add the market.

---
## Phase 9: Done ✅

Checkpoint (verified live on 2026-09-28 against tommyandfurry.com, with hdfcergo.com, acko.com and joinditto.in
crawled at 25 pages each):

- [x] Discover and rank the top 10–20 competitors per site/category — **30 domains from 2 sweeps / 40 questions**,
      ranked by citations, with a `reference` class (Wikipedia, regulators, Forbes, Moneycontrol) split off from real competitors
- [x] Crawl them with the existing crawler; store their structure, topics and schema coverage
- [x] Content gap: topics and page types they cover and we do not
- [x] Page gap, with what each page must contain (`PAGE_TYPES[].needs`, written as a brief, not a label)
- [x] Keyword gap: questions where a tracked competitor is cited and we are not, joined to GSC impressions
- [x] Prioritised by impressions (GSC) and citation share (Phase 8), with `reasons` in words on every row
- [x] 126 tests pass (`competitors.test.js` adds 20, plus a page-ordering regression test)

Delivered:
- [x] `competitors` table; a competitor's crawl is an ordinary `crawl_jobs` row with `site_id = NULL`, so the whole
      extractor/analysis/UI stack works on them unchanged. `startCrawlJob` grew an `onFinish` hook for it.
- [x] `services/competitors/`: `discovery.js` (rank + classify), `profile.js` (page types, topics, schema),
      `gaps.js` (three gaps + `prioritize` + a merged queue), `index.js` (discovery, crawl queue, report)
- [x] Rows are **upserted**: discovery refreshes citation stats only, so a `kind`/`status` corrected by hand survives
- [x] API: `GET/POST /api/sites/:id/competitors`, `POST …/discover`, `GET/PATCH/DELETE …/:competitorId`, `POST …/:competitorId/crawl`
- [x] UI: `/competitors/:siteId` with three tabs (What to do first / Gaps / Competitors), sidebar item, desktop + mobile verified (no overflow, no console errors)

**Baseline:** all three crawled competitors have a **comparison page and a pricing page**; Tommy & Furry has
neither. Their scores are 85–88 overall (joinditto.in 88, and it is the only one with guides, a blog and a claims
section). Ours is 46. 22 of 22 tracked questions are lost to a competitor.

**Things the live run taught, all fixed:**

1. **A queued competitor crawl could deadlock.** `execute()` marked the crawl running *after* awaiting
   `startCrawlJob`, but `onFinish` can fire first on a small site — the poll loop then waited on a key that was
   deleted before it was set and held the concurrency slot forever. It now marks running first and waits on a
   promise instead of polling. joinditto.in was the row that exposed it (stuck at `queued`, never started).
2. **The first content gap was noise.** "Frequently asked questions" came top (the page gap saying the same thing
   twice), and "insurance plan"/"insurance plans"/"health insurance plan" were three rows for one subject. Plurals
   now merge, a phrase contained in a nearly-as-common longer one is dropped (the n-gram collapse `keywords.js`
   already does), and page-type/legal boilerplate is filtered out.
3. **Ten gaps scored exactly 50 and sat unordered.** `prioritize()` gained a small log-scaled `reach` term
   (competitor pages behind a topic, citations behind a page type) purely to break ties.
4. **A one-page crawl is not a profile.** zurichkotak.com and icicilombard.com are JavaScript shells that serve a
   crawler nothing, and counting them as competitors that "do not have a pricing page" pushed Pricing down to 67%
   when all four competitors we can actually see have one. Profiles under 3 pages are now excluded from both sides
   of every gap (`MIN_PROFILE_PAGES`) and named on the screen as "too thin to use" rather than dropped silently.
   The same crawls put "access denied" and "quick links" in the content gap; error pages and nav furniture are
   filtered out too.
5. **Opening a big competitor crawl returned a 500** ("Could not load crawl"). `MySqlJobStore.get()` asked MySQL to
   `ORDER BY` the pages, and `crawl_pages.data` holds each page's full extracted text — several megabytes for a
   content-heavy 25-page site — so the sort buffer overflowed (`ER_OUT_OF_SORTMEMORY`). bajajgeneralinsurance.com
   was the first crawl large enough to trip it. Ordering moved into Node (`orderPageRows`, numeric, with a
   regression test). This is a **Phase 6 bug**, not a Phase 9 one: Phase 9 only made it reachable by pointing the
   crawler at sites far heavier than our own. It is the second place the same failure has appeared, after the
   jobs list.

**Known limitation, not a bug:** the content gap is generic ("insurance plan", "insurance policy") because our
baseline crawl is **5 pages and mostly legal text**. It will sharpen on its own once the site's links are
crawlable — the gap is measured against whatever our newest crawl found, and the screen names that crawl and its date.

---
## Phase 10: Done ✅

Checkpoint (verified live on 2026-09-28 against tommyandfurry.com):

- [x] **One-click generate**: no topic or keyword input — the agent reads the Phase 9 queue, picks the highest-value
      gap it has not drafted, and shows what it chose and why *before* anyone spends a model call
- [x] **Briefs carry real data**: target query, our Google position and impressions, who is cited instead, and the
      competitor URLs to read first — rendered as instructions, not background
- [x] **Page-gap content**: a new `page` format writes the actual page (FAQ, comparison, pricing, about, contact,
      claims, glossary, guide, reviews), each with its own rules
- [x] **Technical fixes as applicable code**: real canonical tags, FAQPage JSON-LD built from the questions already
      on the page, breadcrumbs from the URL path, a keep/demote list for duplicate H1s
- [x] **Draft → review queue → publish**: drafts start as `draft`; the review endpoint refuses `published` outright
- [x] **Every draft scored by our own rules** before it reaches the queue
- [x] 148 tests pass (`pipeline.test.js` adds 21)

Delivered:
- [x] `drafts` table + `store/draftStore.js`; `list()` never selects `content`/`markdown`
- [x] `services/pipeline/`: `briefs.js` (gap → brief, pure), `draftHtml.js` (draft → HTML, pure),
      `scoreDraft.js` (score with the real extractor + real rules), `technicalFixes.js` (issue → code, pure),
      `index.js` (choose, write, review, fix report)
- [x] `services/content/generators/page.js` + `schema.js` (FAQPage / HowTo / Article JSON-LD built in code)
- [x] API: `GET/POST /api/sites/:id/pipeline*`, `GET …/pipeline/fixes`
- [x] UI: `/pipeline/:siteId` (Next up / Review queue / Technical fixes) and `/pipeline/:siteId/drafts/:draftId`
      (Content / Why this / Scoring), sidebar item, desktop + mobile verified with no overflow and no console errors

**The scoring decision worth keeping:** a draft is rendered to HTML and pushed through the crawler's own
extractor and the real page rules, so a draft scoring 82 means exactly what a crawled page scoring 82 means.
The `technical`, `images` and `links` categories are excluded (a draft controls none of them) and are excluded
rather than auto-passed, because a fake pass inflates the number instead of removing it.

**Live proof:** the agent chose the Pricing page gap, wrote a 1,983-word page against it, and scored itself
**SEO 98 / AEO 94 / GEO 70** for **$0.057** on perplexity/sonar-pro. It marked six things it refused to invent
(broker licence number, live quote URLs, GST treatment, support phone), which is the YMYL guardrail working as
intended. The technical-fix report emits **29 fixes across 5 pages, 11 of them paste-ready**, including valid
FAQPage JSON-LD built from the homepage's own 7 question headings.

**Things the live runs taught, all fixed:**

1. **The brief handed a pricing page the keyword "Motor".** A page gap has no target phrase, so `keywordsFor`
   was falling through to the site's first category, and the draft then failed `keyword-in-title` for not being
   about motor insurance. Page gaps now carry no primary keyword and the analyzer detects the real one from the
   title and H1 — it found "insurance pricing". SEO went 88 → 98.
2. **`normalizeSources` had been dead code since Phase 5.** It was defined in `blog.js`, never called, and
   `content.sources` was never set, so the Sources section in the blog markdown had never once rendered. Sources
   are now attached to the content and rendered as real outbound links, which is what GEO's `citations` rule
   grades and what makes a figure in the copy checkable.
3. **The seeded meta description was the navigation menu.** `content.text` starts with the nav on most sites and
   the first full stop lands after it, so the "first sentence" was the whole menu. Seeds now come from fields
   that are prose by construction (Open Graph description, then the first paragraph under a heading); with
   neither, there is no seed and the placeholder stands. The homepage now seeds
   *"Compare top insurance plans for Health, Motor, Travel, Marine, Pet & Business."*
4. A stray token (`several`) left in an emitter parsed as a valid identifier, so `node --check` passed and it
   would have thrown only at runtime. Caught by reading the file, not by the syntax check.

---
## Next task

**SMS works (2026-10-28).** The 4 Service Implicit templates are approved on SmartPing (variables tagged `{#alp#}`) and
Verified by DLT in MSG91 novacred3 (NOVATF shows "Duplicate" there but sends); a test SMS from MSG91 arrived. The local
RankScope holds them with their DLT and MSG91 IDs and the missed-call SMS text; repeat on production after deploy (the
list is in the messaging memory and the session log). Fixed the same day: tagged DLT variables, and the brand check
(the site is "TommyAndFurry Insurance", the texts say "TommyAndFurry": the domain's name counts too).

**Messaging MS5–MS7 built (2026-10-27) on `feature/msg91`: the whole messaging roadmap.** Campaigns (approve level; the
scheduler task "Send messaging campaigns" starts off), journeys and the learning loop (daily, free). All of it is tested
against a stand-in MSG91 only. **Next:** deploy and the live checks (template send, webhook, inbox reply, template
submit, a small campaign to your own numbers), then RCS once MSG91 enables it, automatic replies for chosen intents, and
the Regtech site.

**Messaging MS4 (the template studio) built (2026-10-27) on `feature/msg91`.** Messaging → Templates: "Draft with the
agent" (WhatsApp or SMS), code's checks under each template, Submit to Meta (through MSG91's `client-panel-template`, not
yet run live), SMS copy → DLT portal → IDs pasted back; Settings → SMS: DLT whitelist. TommyAndFurry's DLT side, done the
same day on SmartPing: CTA whitelisted (`https://tommyandfurry.com`, `8470067555`, both Active) and 4 Service Implicit
templates on NOVATF submitted (missed_call_followup, call_details, enquiry_received, callback_reminder; Work In Progress).
Add them in the studio with **Add by hand** once their DLT IDs come. **Next phase:** MS5, bulk campaigns.

**Messaging MS3 (the inbox) built (2026-10-27) on `feature/msg91`, on top of MS1 + MS2.** Messaging → Inbox: conversations,
"Draft a reply" from the calling knowledge, code checks, a person sends inside the 24-hour window; "call me" books an AI
call unless it names its own time. Automatic drafts are off until turned on (Settings → Inbox). After deploy, check a real
reply goes out: the free-text send uses MSG91's session endpoint (`whatsapp-outbound-message/`, JSON body), not yet run
live. **Next phase:** MS4, the template studio.

**Messaging MS1 + MS2 built (2026-10-27), on `feature/msg91`.** WhatsApp and SMS go through each site's own MSG91 company
(TommyAndFurry = MSG91 company **novacred3**, WhatsApp `917758832655`, WABA 2397877287697739, 5 Utility templates approved
and a test delivered from MSG91's panel; SMS header `NOVATF`, DLT PE ID 1701177580533375689 on SmartPing, chain to MSG91
active). See [ROADMAP.md](ROADMAP.md#messaging-agent-phases-ms1ms7). **Next:** deploy; in Messaging → Settings paste
novacred3's "RankScope" AuthKey, the number and sender; paste the webhook address into MSG91 → WhatsApp → Webhook (New)
(Outbound Report + Inbound Request) and check a test moves Sent → Delivered → Read; then set AI calling → Settings → WhatsApp
route to MSG91 with the template names. Still waiting on MSG91: NOVATF added to novacred3 (SMS), moving 917757904575,
RCS, deleting novacred4. The request shapes follow MSG91's documented API but were not run live (tests stub MSG91): if the
first send is refused, compare with the template's "Code (JSON)" in MSG91 → Manage Templates.

**Marketing learning loop (M12) built (2026-10-19), not committed.** The agent predicts every planned post, judges it at day 2
and day 7, learns what works, and changes the posts nobody has approved (see [MARKETING_AGENT.md](MARKETING_AGENT.md#phase-m12-the-learning-loop-what-exists)).
Posts a week can now be set per channel (Brand → Channels). **Next:** set TommyAndFurry's rhythm per channel (Use recommended
is 7 Instagram, 5 Facebook, 3 LinkedIn, 3 YouTube a week); the loop runs on its own daily (on by default, can be turned off in Settings → Automation),
and let the daily results collection build up 3 measured posts per platform; lessons and re-planning start from there.

**Help center (`/docs`) built (2026-10-14), not committed.** 27 guides with 22 screenshots and 7 walkthrough videos
captured from the real app, narrated in Indian English by Sarvam (captions kept on screen) ([HELP_CENTER.md](HELP_CENTER.md)).
**Next:** review the guides and videos with the team, then commit.

**AI calling: Muktam engine (2026-10-15), on `feature/muktam-calling`.** While Tata enables the Smartflo VOICE Bot,
Muktam AI is the dialler and the voice (Settings → AI calling → engine `muktam`); RankScope still decides when to call and
records the result. Tested locally: calls go out with the name and insurance type, but results cannot come back to
localhost. **Next:** deploy; on production set the engine, key and agent ID, then point Muktam's Webhook node at Calling →
Setup's address with the site secret; restore "AI assistant" in Muktam's greeting; ask Muktam for the disposition variable
(answered / hung up / no answer) and the per-minute price on our account.

**AI calling agent: connected to the panel's backend (2026-10-14).** Scope for the pilot: enquiry → AI
call (from 7965801284 or another existing Smartflo number, the senior's choice, not a 1600-series number) → result as a
panel remark, with missed calls retried; WhatsApp/SMS follow-ups are later work and off by default. `tommyfury-backend`
branch `feature/ai-calling-hook` (from `server`, for the senior to review and deploy): `utils/aiCalling.js` posts each new
enquiry to n8n after `/quote` and the 13 per-type forms save (background, 5 s timeout, never affects the response, skips a
refused IRDAI consent, no KYC fields), and `POST /api/calling/remark` saves the AI's remark against the right table's row;
both use `N8N_CALLING_URL` / `N8N_CALLING_SECRET` (+ optional `N8N_CALLING_REMARK_USER_ID`). RankScope: the n8n remark step
posts `{ source_table, source_id, remark }` with the workflow's Header Auth; AI calling shown again. **Next:** Tata enables
the VOICE Bot (asked by the senior), Click to Call Support and webhooks; deploy both; keys in `voice-agent/.env`; test calls.

**AI calling agent: Phases 1b and 3a done (2026-10-13), committed in e69f16a.** The n8n workflow has a calling branch
(enquiry → RankScope; missed-call WhatsApp via Meta's WhatsApp Cloud API + SMS to a provider URL; result → panel remark;
addresses in its "Calling settings" node; one-click setup marks `features: 'calling'`). The voice agent is `voice-agent/`
(Node, `npm run voice`, its own `.env`): Smartflo's VOICE Bot connects to `/smartflo`; **pipeline is the primary engine**
(senior's decision 2026-10-13: Sarvam STT translate→English + RankScope lookup before every answer + Claude streamed
sentence by sentence + Sarvam TTS µ-law 8 kHz, `[END]` hangs up, outcome worked out at the end) and **realtime stays** as the
alternative (OpenAI Realtime GA, `audio/pcmu` both ways, tools record_outcome/end_call). Neither has run against the real
services yet. **Next:** Smartflo VOICE Bot + keys (Phase 0), then a test call to our own phone on each engine.

**AI calling agent, Phase 1 done (2026-10-12), not committed.** The voice agent that calls each new enquiry (Tata
Smartflo), answers only from a knowledge base built from the site's own crawl, retries missed calls within calling hours and
sends a WhatsApp + SMS follow-up through n8n. Leads stay in the TommyAndFurry panel; n8n writes each result back as a remark.
RankScope side is built and tested (`services/calling`, migration 024, `/calling/:siteId`, Settings → AI calling with the
`realtime` | `pipeline` engine toggle, Automation task "AI calling", off by default). **Next:** Phase 0 with Tata/Meta (VOICE
Bot, the AI Click-to-Call Support key, webhooks, WhatsApp number, WhatsApp and DLT SMS templates, a 1600-series caller ID);
Phase 1b the n8n calling branch (`event: 'calling'`, `type: followup | result`; mark `settings.n8n.features` with 'calling');
Phase 3a the voice agent itself (Pipecat on the VOICE Bot websocket: µ-law 8 kHz, 160-byte chunks, `start/media/stop/mark/clear`)
calling `/api/hooks/voice/:siteId/{session,lookup,result}` with `X-RankScope-Agent-Token`. Needs the panel backend's source
(insuranceapi.tommyandfurry.com) to post new enquiries to n8n.

**M11 AI assistant done (2026-10-12), on `feature/content-tidy`, not committed.** The chat button at the bottom right of every
screen: answers from the app's data, the website, Search Console and the web (cited); fills on-screen fields with Apply / Apply all;
asks for facts it cannot know and saves them to Brand → Facts; runs tools, crawls, syncs, inbox drafts, lead qualifying and ideas
after a confirmation card; opens with "Needs you". Answers appear word by word out of a soft blur (Copilot-style). Live-tested at $0.002–0.008 an answer. Since then: the fact, offering, persona, idea, campaign, site and brand kit forms are fillable too, with fact-only fields guarded in code. **Next:** commit
and PR the branch (when asked); unpublish the four old n8n workflows (only `jLF1jTC8nww6mTu6` is used).

**Self-filling toolkit and Brand fixes (2026-10-12), on `feature/content-tidy`, not committed.** To try: Settings → Automation →
"Run the marketing tools" (off by default; it spends). **Rebuild the n8n workflow** (Publishing) so Social Profile SEO reads the live
Facebook, Instagram and YouTube profiles. **M10 is done** (every tool; see MARKETING_AGENT.md). The rebuilt n8n workflow also brings comments in and posts approved replies.
Turn on **Answer the inbox** and **Run the marketing tools** in Settings → Automation for hands-off running. **Next:** M11, the AI assistant. Earlier plan: ROADMAP M10 in its order (Backlink Planner, then Social
Profile SEO merged with Profile Optimizer, then Reply Handler and Lead Qualifier on inbound), and M11 (the AI assistant). Comment-driven recommendations need n8n to send comments to
`/api/hooks/n8n/:siteId/comment` (the payload's `text`/`message`, `platform`, `author` are read).

**Free AI photos (Cloudflare) and content fixes (2026-10-09), on `feature/content-tidy`.** M9 is merged and live
(seo-ai.regtechapi.in). Next: (1) add the Cloudflare account ID and token (Settings → Marketing → Media) and choose free AI
photos in the brand kit; (2) sign in to LinkedIn in the production n8n (personal profile now; the page after Community
Management approval); (3) Google Business Profile API access was requested for project 243951631364: after approval,
enable the APIs, add the location `accounts/…/locations/…` and its n8n sign-in; remove the duplicate profile in the account;
(4) optional: a rendered backlink check (JavaScript-built links, e.g. Tumblr), free music, GA4 referral visits. Also fixed:
the model's repeated CTA/hashtags inside a body (`tidyRepeats`), and a doubled default in three status selects. M8 is merged (PR #7).

**M8 media studio (2026-10-07), merged.** The agent draws carousel slides and post cards in each
site's brand kit, with Pixabay photos. **Results back from the platforms done too** (daily, through n8n).
**The video engine, the media agent and Approve & publish are built too**, and premium media (fal.ai, ElevenLabs), the AI
spend ledger, Facebook Reels as Reels, Instagram/Facebook Stories, LinkedIn PDF carousels, YouTube thumbnails and Google
Business Profile posts. **Next:** (1) rebuild the n8n workflow (Publishing → Set up n8n) so the new steps exist, then test a
Story, a Facebook Reel, a LinkedIn carousel and a YouTube thumbnail live; (2) Google Business Profile: API access request,
then its sign-in in n8n; (3) turn on Cloud Text-to-Speech and add the fal.ai/ElevenLabs keys (the card); (4) deploy
(`apt install ffmpeg`; Facebook/Instagram/Google need the public address for media). Waiting on others: LinkedIn Community
Management approval, YouTube API audit, Google Business Profile API access.

**Plan changed on 2026-10-03** (meeting with the senior): build to parity with **Postroom**, the senior's reference
Claude artifact, for a demo; WhatsApp/SMS/RCS messaging is out of scope. See [ROADMAP.md](ROADMAP.md) for M5–M10.

**M5 done (2026-10-03): the Zapier connector** (removed on 2026-10-06, see below).

**M5, part 2 done: the final check** (before approval, since approval binds the exact words).

**Plan condensed on 2026-10-05: the marketing agent ends at M7, and n8n is added.** M4 and M5 were merged (PR #4).

**M6 part 1 done (2026-10-05): the n8n hub** (branch `feature/marketing-m6-n8n`, not committed yet). One n8n
instance serves every site (`N8N_URL`); each site connects with a webhook path, a shared secret and the platforms its
workflow posts to. **To use it (you, not code):** run n8n (self-hosted beside the app is the recommendation: free for
the 4–5 own businesses), set `N8N_URL` and `N8N_APP_URL` in `server/.env`, download the starter workflow from
Publishing → Channels, import it, add the Header Auth credential and each platform's node, activate, then Connect.

Server setup for n8n: [N8N_SETUP.md](N8N_SETUP.md).

**M6 part 2 done: Marketing → Performance** (dashboard against targets, monetisation readiness, posts against target).

**M6 part 3 done: the tool framework and the Growth Planner** (Marketing → Tools). **M6 is complete.**

**M6 part 4 done: several accounts per platform.** A piece is approved once and sent to any or all of its platform's
accounts (Facebook Pages, Instagram accounts, LinkedIn profiles); other platforms are covered by repurposing. Each
destination is a **delivery** (migration 013) with its own status, post id, link and failure; the piece's status is
their summary. **To use it (you, not code):** re-download the starter workflow, import it in place of the old one, give
"Get the Page token" and the Instagram nodes a "Meta access token" Query Auth credential (a system user token on the
server; your long-lived user token while testing), Save + Publish, then add each Page with its ID under Publishing →
Channels → n8n → Accounts. Steps: [N8N_SETUP.md](N8N_SETUP.md) §6.

**M7 done (2026-10-06): the Postroom toolkit, the leads pipeline and the link tracker** (branch
`feature/marketing-m7`, cut from `feature/marketing-m6-n8n` because M6 is not merged yet; not committed). **The
marketing agent's planned phases are complete.** Marketing → Tools has 19 tools in four groups; Marketing → Leads and
Marketing → Links are new screens. **To try it (you, not code):** run a couple of tools on real material (each run is
one AI call, about a cent; the provider is chosen non-grounded when one is configured), save a Lead Qualifier result
to Leads, add a Directory Kit's list to Links and paste a live listing URL to see the crawler check it.

**Still to do outside code:** merge M6 (PR open), then M7; deploy both on the server (migrations 010–014 run on start;
the steps are on the shared setup page and in [N8N_SETUP.md](N8N_SETUP.md)); Instagram live test.

**Built on top of M7 (2026-10-06, same branch, not committed): user management, one-click n8n, more workflow
branches, Send to Content.** M6 is merged (PR #5) and `main` was pulled. **To switch sign-in into the app (you, not
code):** in `server/.env` set `IDENTITY_MODE=app` and an https `PUBLIC_BASE_URL`; restart; **sign in at once as
Admin / Admin@123** and choose a new password (the app allows nothing else until you do); add the team under
**Users**; then take Basic auth out of Apache's config for the app (keep HTTPS, keep :5000 bound to localhost).
**Keys** go in **App settings** (admins): AI, Google, the n8n API key, the blog ping, limits. See [CONFIG.md](CONFIG.md).

**Zoho Social and Zapier were removed on 2026-10-06** (asked for: n8n is the one route). Their connectors, the OAuth
callback, brand choice, data centres, the MCP client, their settings in `.env.example` and their tests are gone; the
code is in git history (last present in commit `cf1de84`) if either is ever wanted again. The database never held a Zoho or Zapier
connection, so nothing needed migrating. `ZOHO_*` and `ZAPIER_MCP_URL` can be deleted from any `server/.env`.
"Post by hand" still works for every platform: approve → schedule without a channel → copy → mark posted.

**Found on 2026-10-02 (you, not code):**

1. **The website's blog route is broken: `https://insurance.tommyandfurry.com/blog` answers 500** (and `/blog/`
   redirects to it). Any published article will show "Check failed (500)" until the site is fixed.
2. **The deployed RankScope (seo-ai.regtechapi.in) answers 404 on `/api/public/...`**, so it predates the
   content API; deploy the current main before relying on publishing there.
3. **A Google service-account private key is committed on `main`** (`ai-agent-509805-9eaf10532f8c.json`, commit
   9a5d1cf). Rotate the key in Google Cloud, remove the file from the repo and keep keys in `server/secrets/`.
4. Fill in Marketing → Brand for Tommy & Furry ("Draft from website" gives a first version), including
   **"tommy insurance" under other names** so Search Console counts it as a brand search.

**Scope right now: tommyandfurry.com only.** regtechapi.in and docboyz.in are parked until they are verified in
Search Console; nothing in the code prevents them, they just have no data behind them.

**Outside the codebase (you, not code):**

1. **Deploy the SEO changes already made to the Tommy & Furry site**, then re-crawl it. Until then the audit, the
   gap lists and the pipeline's baseline all read the old 5-page crawl. One crawl refreshes all three.
2. **Review the approved pricing-page draft** and supply the six things the generator refused to invent (broker
   licence number, live quote URLs, GST treatment, support phone, insurer names, real worked examples).
3. **The 11 paste-ready technical fixes** on `/pipeline` → Technical fixes are safe to apply as-is: canonical tags,
   FAQPage JSON-LD, breadcrumbs. The other 18 need a sentence written first.
4. **Sitemap and robots.txt, still outstanding.** The 30-page crawl found only 5 pages because the links need
   JavaScript, yet Google already shows `/comparison/`. Then submit the sitemap in GSC → Sitemaps.
5. **The site's domain is `tommyandfurry.com` but the real site is `insurance.tommyandfurry.com`.** "Crawl now" on
   the site page crawls the one-page root. Either change the crawl start URL or add a crawl default.
6. **Decide on weekly AI-visibility sweeps** (~$0.12/week). Settings → AI visibility sweep → Weekly.

**In code:** [Phase 11](ROADMAP.md#phase-11-publishing-and-scheduled-autonomy) — per-site publish adapters and
scheduled playbooks. The draft store already has a `published` status that nothing can set; Phase 11 is what earns
the right to set it, and the YMYL guardrail says the approval gate stays.

Small open items carried forward: brand detection misses "tommy insurance" (a per-site brand-terms field would fix
it); re-queuing PageSpeed runs lost to a restart relies on the weekly scheduler; a competitor crawl queued when the
server restarts is orphaned as a `queued` job row; the client bundle is ~740 kB in one chunk and should be
code-split with `React.lazy`.

**Still open, not blocking:** `AI_PROVIDER=perplexity` globally. Measured cost says Claude Sonnet 5 is roughly
half the price for the audit agents and the LinkedIn/YouTube generators (no per-request search fee), while
Perplexity earns its premium on blog, page and optimize where live citations are real — the pricing page draft
came back with 15 real sources including irdai.gov.in. The per-purpose override (~15 lines in `aiClient.js`) was
proposed and not built.

## Open issues / tech debt

- ~~Jobs are in memory and lost on restart~~: fixed in Phase 6 (MySQL); in memory only when MySQL is unreachable.
- GSC striking-distance gain uses an industry CTR curve and ignores the extra impressions page one brings, so it is a
  conservative estimate rather than a forecast.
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
- **Real API keys are committed in `server/.env.example`** again (PageSpeed, Gemini, Perplexity, commit 7949a95). Rotate all three and put placeholders back.
- The app has no login. The deployed copy (https://seo-ai.regtechapi.in, Shree server) is behind Apache Basic auth.

## Decisions log

| Date | Decision | Why |
|------|----------|-----|
| 2026-10-23 | Messaging calls MSG91 directly from the server, not through n8n | MSG91 already routes the channels; bulk sends and delivery reports are high volume. n8n stays the route for social posts |
| 2026-10-26 | One MSG91 company per site; TommyAndFurry uses novacred3, not docboyz | docboyz is billed to Zapfin Teknologies; Novacred needs invoices in its own name. Login OTPs stay in docboyz |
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
| 2026-09-26 | GSC via a service account, not OAuth | The agent runs unattended: no consent screen, no refresh tokens per site. Access is one "Add user" per property |
| 2026-09-26 | Three GSC pulls (day, day×query, day×query×page) | Each finer split undercounts or misstates the coarser number; per-query position must come from the query-only pull |
| 2026-09-26 | AI visibility asks Perplexity directly, as a plain user question | It measures Perplexity's own citations; a system prompt or schema would change the answer being measured |
| 2026-09-26 | "Cited" means the answer text links us, not "among the sources" | The engine reads ~20 sources and cites ~12; only the cited ones reach the reader |
| 2026-09-26 | Weekly visibility sweeps are opt-in | They spend money unattended; a person should turn that on |
| 2026-09-26 | Keep our own copy of GSC data | Google deletes data after 16 months; our copy keeps it, and reports never wait on the API |
| 2026-10-02 | Retire Content Studio; keep "Optimize this page" on the crawled page | Marketing → Content writes its formats in the brand voice with a review; rewriting an existing page had no equivalent, so it moved to where the page and its issues are |
| 2026-10-02 | AI Marketing Agent as a module of RankScope, per site, industry-agnostic | Each site is a business, and the product will serve other businesses; rules are data, not code |
| 2026-10-02 | Identity from the proxy's Basic auth username, no in-app login yet | Approvals and the audit trail need a name now; login and enforced roles come before approvals carry weight (M4) |
| 2026-10-02 | Numbered SQL migrations after the `schema.sql` baseline | "Tables, never columns" was a workaround for having no migrations; production changes must be migrations |
| 2026-10-02 | Marketing blog/website items publish through the existing drafts pipeline | One scorer, one fact gate, one content API |
| 2026-10-02 | Social publishing through Zoho Social behind a connector interface | Avoid rebuilding social infrastructure; nothing outside `integrations/zoho-social` may know about Zoho |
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

- **2026-09-26 (session 6):** Built Phase 7. MySQL80 had failed to start at boot (a 45s service timeout), so the
  fix was to start it and set it to Automatic (Delayed Start). tommyandfurry.com was verified in GSC on 2026-09-23;
  set up a Google Cloud service account plus a PageSpeed key and verified both live before writing code. Built the
  service-account auth, a sync with a daily scheduler, three GSC tables, reports (brand split, striking
  distance, per-query trends, page join) and the Search performance UI. Checking the numbers against the live data
  caught a per-query double-count and a 5h30 timezone shift across every MySQL timestamp; both fixed. Also
  scrubbed a real API key out of the committed `.env.example`. 92 tests pass.

- **2026-09-26 (session 6, continued):** Added PageSpeed Insights, with the parser built against a real Lighthouse 13
  response (its advice moved into `metricSavings` insights), a background queue, and a panel ordered by GSC
  impressions. Built Phase 8: question sets (suggested from the site profile or GSC, reviewed before adding),
  Perplexity sweeps that separate cited from retrieved, share of voice, lost/gained, and the AI visibility screen.
  Two live sweeps ($0.22): 0 of 22 cited, with Policybazaar, HDFC ERGO and joinditto.in leading. Fixed a rate-limit
  loss (4 of 22 failed, then 22 of 22 after the fix) and a table-widening bug on mobile. 105 tests pass.

- **2026-09-28 (session 7):** Deploying to the Shree server (https://seo-ai.regtechapi.in, pm2 `seo-dashboard` on :5000, Apache Basic auth; runbook kept outside the repo). Found and fixed a crash: `index.js` attached Socket.io before the Express listener, so Express also answered every `/socket.io/` long-polling request with a 404 and Socket.io's reply then threw `ERR_HTTP_HEADERS_SENT`, killing the process. Now `new Server(opts)` + `io.attach(server)` after Express. Verified by a polling handshake + long-poll against the built app; 105 tests pass on Node 22.

- **2026-09-28 (session 7, Phase 9):** Built Phase 9, scoped to tommyandfurry.com. The design decision worth keeping is
  that a competitor's crawl is an ordinary `crawl_jobs` row with `site_id = NULL` — a competitor is not one of our
  sites — so the extractor, the analyzers, the socket progress and the crawl UI all work on them with no new code;
  `startCrawlJob` only grew an `onFinish` hook. Discovery is free and re-runnable because it reads sweeps we have
  already paid for, and it upserts, so a `kind` or `status` corrected by hand survives the next run. Three live
  competitor crawls (hdfcergo.com, acko.com, joinditto.in at 25 pages each) found the same two missing page types
  on our side — comparison and pricing — and caught three real bugs: a deadlock in the crawl queue when `onFinish`
  fired before the running state was set, a content gap dominated by plurals and page-type names, and ten gaps
  tied at exactly 50. A fourth arrived when you crawled three more competitors: two were JavaScript shells whose one-page profiles were dragging every coverage figure down. All four fixed and covered by tests. 125 tests pass; desktop and mobile verified with no
  overflow and no console errors.

- **2026-09-28 (session 7, Phase 10):** Built Phase 10. The decision that shaped it: a draft is rendered to HTML
  and scored by the crawler's own extractor and the real page rules, so a draft's 82 means what a page's 82 means
  — with `technical`/`images`/`links` excluded rather than auto-passed, since a draft controls none of them and a
  fake pass would inflate the number. Choosing a topic is a read from the Phase 9 queue rather than a new
  judgement, and the brief carries the evidence as instructions instead of background. The live run wrote the
  pricing page Phase 9 had identified: 1,983 words, SEO 98 / AEO 94 / GEO 70, $0.057, with six things it refused
  to invent. Three real defects surfaced and were fixed: a page gap was being handed a category as its primary
  keyword (SEO 88 → 98), `normalizeSources` had been dead code since Phase 5 so no generated article had ever
  rendered its sources, and the seeded meta description was the navigation menu. 148 tests pass; desktop and
  mobile verified with no overflow and no console errors.

- **2026-09-30 (session 8, optimisations 4/6/3):** Three of the six requested optimisations. **(4)** The Crawls tab
  now names who each crawl belongs to: `mysqlJobStore.list()` joins `sites` and `competitors`, and `ownerOf(row)`
  returns site / competitor / ad-hoc, so a competitor crawl stops looking like one of ours. **(6)** Facts the
  generator refuses to invent are now inline `[[tokens]]` with a reviewer form behind them. The publish gate reads
  the tokens **out of the copy**, not out of the generator's own list, so a fact it forgot to declare still blocks —
  that is the case that would otherwise reach a live page as literal `[[licence-number]]`. Proven end to end: fill
  one of two → publish 409, fill the second → publish 201, published article has no tokens left. **(3)** A fourth
  pillar, **voice**, scored by the same rule engine as the other three: sentence-length variance, short/long
  sentence share, paragraph rhythm, stock phrases, tired phrasing, stock openers, hedging, passive voice, em-dash
  rate and specificity. A weak draft now gets **one rewrite**, instructed with our own rule messages verbatim, and
  the rewrite is kept only if it beats the first attempt on `overall + voice` together — so prose bought with
  structure loses. Thresholds were calibrated against the drafts we have and 77 crawled competitor pages; the
  phrase list is split into tells (fail on sight) and tics (judged by rate) on that evidence. **No deliberate
  errors**: Google does not penalise AI authorship, detectors are not a ranking signal, and typos on an
  IRDAI-licensed broker's pages are a compliance problem, not a humanising trick.

  The live run rewrote a 2,760-word guide: voice 75 → 82, overall 85 → 83, kept ($0.147 for two calls). It also
  surfaced a real pre-existing bug: `isAuthoritativeHost` matched `.gov.uk` and `.gov.au` but nothing for India, so
  every `irdai.gov.in` citation scored as an ordinary link and drafts citing the regulator fifteen times *failed*
  "cites authoritative sources". Now matched by pattern (`gov`/`edu`/`ac`/`nic`/`res` + country), worth **+7 to +8
  GEO on every draft we have**. 210 tests pass; desktop and mobile verified with no overflow and no console errors.

- **2026-09-30 (session 8, optimisation 1):** The **focus category** — compete in one category first, widen
  later. Stored per site in a new `site_focus` table (a table, not a column: the schema is applied with
  `CREATE TABLE IF NOT EXISTS` and nothing runs migrations). It tilts four things: the gap queue (+20 on a gap in
  the focus category, ×0.5 on one belonging to another of *this site's* categories, untouched for a gap that names
  no category), the brief (the writer is told to lead with that category, and the focus becomes the only secondary
  keyword), the crawl (a 25-page competitor crawl now spends its budget on focus URLs first — still breadth-first,
  so it never digs down one branch), and the UI.
  **Nothing about it is insurance-specific.** A category is whatever is in `sites.categories`, and the vocabulary
  that identifies one is derived from that label at runtime, so docboyz.in's "Verification" works with no code
  change — verified against all three sites. `CATEGORY_LEXICON` is an additive head start for the insurance
  categories we run today ("IDV" and "mediclaim" identify a category where the label alone does not), and any site
  can add its own terms. Labels made only of generic words ("Insurance plans") contribute nothing, or they would
  match every page on the site.
  Three-way rather than on/off, which is the part a naive filter gets wrong: "add a pricing page" is not
  off-focus, it is the page the focus needs. Nothing is ever dropped from the queue and `basePriority` is kept, so
  widening is a setting change rather than a re-crawl, and the tilt is arguable rather than hidden.
  Live on tommyandfurry.com: 5 gaps in Pet, 16 neutral, 18 held back, and "dog insurance vs cat insurance" went
  from priority 30 — buried below eight generic queries — to 50 and first in line. Two defects caught while
  verifying: "Motor" was being attached as a secondary keyword on a dog-versus-cat page, and singular category
  terms missed plural page text ("documents" never reached "document"). 228 tests pass; desktop and mobile
  verified with no overflow and no console errors.

- **2026-09-30 (session 8, optimisation 2):** The **Settings tab**, and with it one scheduler in place of three.
  GSC sync, PageSpeed and visibility sweeps each had their own timer, their own staleness rule and their own
  environment variable, which meant one answer for every site, set at deploy time and invisible from the app. All
  three now go through a single `services/automation` runner driven by a `site_automation` table. The important
  property is that the runner and the Settings screen both read the *same* `planFor()` — a screen that predicts
  the runner by reimplementing it is a screen that eventually lies.
  Six tasks with recommended defaults and a stated reason for each: Search Console daily (it publishes once a
  day), crawl weekly (every other screen is measured against the last crawl), PageSpeed weekly, competitors
  monthly, sweeps weekly, **drafting off** — the one task that both spends money and creates work for a reviewer,
  so turning it on is a decision rather than a default. The environment variables survive as global kill switches,
  so an upgrade cannot quietly start spending on a deployment that had sweeps switched off.
  The **spend cap** is real, not decorative: month-to-date spend is summed from `drafts.cost_usd` and
  `visibility_sweeps.cost_usd` — what providers actually charged — and a run is refused when it *would* cross the
  cap rather than after it has. Verified live: with $0.6749 spent and the cap at $0.70, drafting reported
  "would exceed the $0.70 monthly cap" and the run spent nothing; at $5 it became due again.
  Three defects found by running it rather than by reading it: the first tick queued **26 competitor crawls** in
  one go (650 page fetches at other people's servers from a task nobody watched start — now capped at 8 per run,
  stalest first, so a newly discovered competitor is still profiled on the next run); the monthly estimate counted
  a sweep the deployment has disabled; and a task with nothing to do (no tracked questions) was being logged as a
  failure every fifteen minutes, so skips are now distinct from failures and leave `lastRunAt` alone.
  Deleted the three dead schedulers and the helpers only they used, rather than leaving a second unreachable
  scheduler behind. `crawlDefaults` finally has its first consumer — it has been stored on every site since Phase
  6 and never read, which is why a site whose content lives on a subdomain kept being crawled at its apex domain.
  248 tests pass; desktop and mobile verified with no overflow and no console errors.

- **2026-09-30 (session 8, optimisation 5):** **Site autofill.** "Read the site" on the add form fetches the home
  page once (rendered, because a React site serves almost nothing without it) and fills the name, industry,
  audience, categories and crawl start URL. Two rules shaped it: *suggestions, never silent writes* — every field
  comes back with where it came from, the badge is shown next to the label, and only fields that are still **empty**
  are filled, because what someone typed is a decision; and *markup beats inference* — an Organization JSON-LD
  `name` is what the site calls itself, so it wins over anything a model would infer, and the model is asked only
  for what markup cannot say (audience, categories). The deterministic half stands alone: with no AI provider, or
  when the provider fails, it still returns the name, the industry from the schema type, and the start URL, with a
  warning rather than a 502.
  `startUrl` is the quietly useful one — it records where a domain actually redirects to, which is the standing
  open item about a site whose content lives on a subdomain being crawled at its apex domain and coming back with
  one page. The scheduled crawl task reads it.
  Verified live on two real domains: joinditto.in → "Ditto Insurance" (from its Organization schema) / "Insurance
  advisory" / Term + Health Insurance; tommyandfurry.com → "Tommy & Furry" / "Insurance broker" / six categories,
  two more than are configured today. Four real bugs found by the tests and the screenshot rather than by reading:
  a title like "Acme Corp: Better widgets" was not split (the separator needed spaces on both sides), an empty
  page suggested `''` instead of nothing (`??` does not catch an empty string), `InsuranceAgency` humanised to
  "Insurance Agency" instead of sentence case, and the "filled N fields" toast always said zero because it counted
  inside a `setState` updater that runs after the check. 263 tests pass; no overflow, no console errors.

- **2026-10-02 (session 9, Marketing M1):** Started the **AI Marketing Agent** module after an architecture review
  ([MARKETING_AGENT.md](MARKETING_AGENT.md)). Decisions: identity from the proxy's Basic auth, one brand per site,
  real migrations, blog/website through the existing drafts pipeline, Zoho Social behind a connector later.
  Built the plumbing every later phase needs: a **migration runner** (ordered, checksummed with CRLF normalised,
  serialised with `GET_LOCK`, never falls back to memory on a failed migration), **identity** (`req.actor`, users
  recorded on first sight, the current user in the topbar), and an **append-only audit trail** that redacts
  secret-looking keys and records exactly which fields changed — now also on the pipeline's generate, approve,
  reject, fill, publish (including refused publishes) and withdraw. Then **brand intelligence**: profile (voice,
  objectives, channels, compliance, other names), offerings, personas and verified facts, a completeness
  checklist, "Draft from website" (suggests, never writes), and a **brand context** that joins the brand to the
  audit, Search Console, AI visibility and gap queue, with a bounded digest (verified facts only) for future agents.
  Also the requested **"is it live on the website?"** indicator: a published article's real URL is fetched after
  publishing, daily, and on demand; a 200 that does not show the article's title is "not showing yet", not live.
  Verified on real pages (live / mismatch / still on website / missing all correct) and on MySQL with a throwaway
  site. Two real problems surfaced: the website's `/blog` route answers 500, and **brand detection had silently
  broken** when the site's domain became `new.tommyandfurry.com` — the brand key was read from the first label
  ("new"), so "tommy and furry" counted as non-brand. It now uses the registrable name plus the brand's other
  names: all 21 clicks in the last 28 days are brand, not 8. 298 tests pass; desktop and 390px screenshots with no
  console errors and no overflow.

- **2026-10-02 (session 9, Marketing M2):** Research and planning, built on one split: **the model decides what,
  code decides when**. The research agent turns everything the platform already knows (non-brand searches, striking
  distance, lost and near-miss AI citations, the competitor gap queue, published articles) plus a seasonal calendar
  matched to each business by its own vocabulary, plus live trends, into one ranked opportunity list with reasons in
  words. Trends come only from Perplexity and survive only if a URL they cite is among the pages the engine actually
  retrieved; every dropped item is recorded with why. The planning agent picks ideas and campaigns from those
  opportunities and must cite one per idea; its answer is validated like untrusted input, and with no model an
  evidence-only plan is built instead. A pure scheduler spreads posts across the week with default times per
  platform. Plans are drafts until accepted; removing anything returns its idea to the backlog; regenerating
  archives the old draft. A weekly `marketingplan` automation task exists, off by default, and its spend counts
  toward the cap. Added `tableStore.js` (one spec drives the memory and MySQL stores) and a per-call provider
  override in `generateJson`. Live on Tommy & Furry: free research found 23 opportunities; trend research ($0.012)
  kept the IRDAI distribution-reset proposal, sourced to Reuters, All India Radio and CNBC-TV18, and dropped 3 it
  could not verify; the AI plan ($0.021) wrote three evidence-traced, compliance-careful posts. It also used World
  Animal Day as a hook for a week that started the day after — so moments over by the plan's start are now withheld
  from the planner. 318 tests pass; desktop and 390px screenshots with no console errors and no overflow.
- **2026-10-02:** Settings now owns the AI visibility schedule. The sweep defaults to off per site (like every
  task that spends), and `VISIBILITY_SCHEDULE` is only an emergency stop when set to `off` (unset follows Settings);
  a blocked task names the variable to change. Crawl pickers on SEO, AEO & GEO and AI Insights now group our sites
  apart from competitors and default to ours (shared `CrawlPicker`); keyword-gap questions wrap instead of truncating.
  318 tests pass.
- **2026-10-02:** Own-site crawls now cover the whole site. The scheduled re-crawl used a 50-page default and was
  replacing a 177-page audit with a third of the site; it now defaults to `CRAWLER_MAX_PAGES_LIMIT` (200), and a
  site can set "Pages per crawl" in the Sites form (`crawlDefaults.maxPages`, validated 1..limit, blank = whole site).
  "Crawl now" opens the form as a full-site crawl at that setting and the site's start URL. A crawl that stops at its
  page limit says so on its report. Settings moved to the pinned sidebar footer (New crawl stays in the top bar).
  336 tests pass.
- **2026-10-02:** `VISIBILITY_SCHEDULE` is no longer read at all. Settings is the only control for scheduled sweeps
  (off by default) and "Pause all" is the emergency stop; `GSC_SYNC=off` remains as the whole-scheduler test switch.

- **2026-10-02 (session 9, Marketing M3):** The plan was revised to seven phases (campaign & content engine, approval
  & social publishing, PR & outreach, off-page SEO & links, analytics); engagement is deferred. Built M3 around one
  engine rather than a generator per platform: a registry of 21 platform/formats (schema, rules, limits, aspect,
  editable fields, rendering), one prompt builder, and code that does what code should — required disclaimers
  appended verbatim, verified facts filling `[[tokens]]`, hashtags normalised and capped. A deterministic quality &
  compliance review (banned terms/claims, disclaimers, platform limits, stock phrases, emoji policy, facts to supply,
  unsourced figures; page rules + voice for landing pages) decides `pending_approval` vs `draft`, with one rewrite
  from its own findings. Blog articles go through the existing drafts pipeline. Writing is queued and polled; edits
  and regenerations are versioned. A campaign builder turns an objective and goals into a brief and a dated content
  plan whose pieces the weekly planner schedules in their own weeks. Content is written from accepted plans only.
  Live on Tommy & Furry: a campaign ($0.027) and its 7 pieces ($0.221) all passed the review; the run exposed a
  repeated call to action and a video length check counting the script, both fixed. Also caught and fixed: my new
  controller had overwritten the existing `controllers/contentController.js` (restored from git; mine is
  `marketingContentController.js`), and the content dialog's tabs collapsed to zero height on phones. 336 tests
  pass; desktop and 390px screenshots with no console errors and no overflow.

- **2026-10-02 (session 9):** Retired Content Studio at the user's request: its LinkedIn, YouTube and blog formats are
  covered by Marketing → Content. Its one unique capability, rewriting an existing page from that page's own
  SEO/AEO/GEO findings, moved to an "Optimize this page" button on the crawled page's detail screen
  (`OptimizePageDialog`, `POST /api/content/optimize`). `/content` redirects to Marketing → Content. Removed the
  screen, its components, `lib/content.js`, the LinkedIn/YouTube generators and their two tests; kept
  `services/content` (the drafts pipeline and marketing articles write through it). 334 tests pass; a real boot,
  the redirect and the dialog verified at desktop and 390px.
- **2026-10-02 (session 9):** Hid the Brand screen's Activity tab at the user's request (one user today). The audit
  trail is still recorded server-side (`audit_events`, `GET /api/sites/:id/marketing/audit`) because the approval
  phase needs it; `components/marketing/ActivityLog.jsx` is kept, unused, to bring the tab back when there are more users.
- **2026-10-03 (session 10):** Marketing phase **M4 — approval & social publishing**. Decided with the user: **anyone
  signed in may approve** (an anonymous request may not), and with no Zoho credentials yet, build a manual
  "post by hand" connector beside Zoho Social. Migration 009 (approval columns on `marketing_content`,
  `marketing_approvals`, `marketing_connections`, `marketing_channels`, `marketing_publish_attempts`). Approval engine
  (`approval/rules.js` pure state machine + SHA-256 content hash; approve sends the hash the screen showed; edit,
  regenerate or attaching an image voids an approval; scheduled pieces are locked). AES-256-GCM vault bound to the
  connection id. Connector interface (`integrations/connector.js`), manual connector, Zoho Social connector
  (7 data centres, offline OAuth with a whitelisted callback accounts server, token cached in the sealed credentials,
  network + brand addressing, epoch-ms schedules, image upload with dimensions measured on attach, status polling).
  Publishing engine with compare-and-set claims (`tableStore.updateIf`), idempotency keys, ambiguous-vs-retryable
  failures, and a `publishing` automation task on a new `continuous` (every tick) frequency. UI: approval/publishing
  panel and history tab in the content dialog, image attach, Marketing → Publishing (queue + channels), Settings shows
  each task only its own frequencies. 364 tests pass (30 new); migration applied to the real MySQL; two racing
  claims on MySQL → one winner; full by-hand flow verified live on a throwaway piece (then deleted with its history);
  desktop + 390px screenshots with no console errors or overflow. Zoho itself is **not** verified live.
- **2026-10-03 (session 10, later):** Plan changed after the senior's meeting: parity with **Postroom**, messaging out
  of scope, demo first (ROADMAP M5–M10). **M5 part 1:** Zapier connector called from the server through Zapier MCP
  (connection token, `https://mcp.zapier.com/api/v1/connect`): a dependency-free MCP client (JSON and SSE answers,
  session id), `integrations/zapier/` (pure `shape.js`: what can go where, the exact `execute_zapier_write_action`
  calls for Facebook post/video, Instagram photos/carousel/Reel, YouTube upload, reading answers and channel lists;
  `index.js`: verify, list channels read-only, publish). Zapier cannot hold a time, so the engine now **holds**
  scheduled posts and publishes them when due on the automation tick. Posts send the **caption** (`checkText`), not a
  Reel's shooting script (Zoho fixed the same way). Attachments accept videos (identified from their first 64 KB).
  Channels screen: "Connect Zapier" with a token; Zoho is hidden until configured. 376 tests pass (12 new, including
  an end-to-end run against a fake Zapier MCP server). Live: the real Zapier endpoint rejected a fake token with a
  clear message; nothing posted, because no social accounts are connected in Zapier yet.
- **2026-10-03 (session 10, M5 part 2):** The **final check** (`quality/reach.js`, `optimizeForReach`,
  `POST /content/:id/optimize`): one AI call proposes keywords, hashtags and a tighter hook; **code** scores reach before
  and after (hook in the visible first line, keyword early, one CTA, hashtag range, length, a reason to save/share)
  and keeps the rewrite only if reach rises, the compliance review still passes, and it adds no figures **and no
  names or "according to" sources**. Runs before approval; a kept rewrite is a new version (`optimised`) and voids
  any approval; a rejected one leaves the copy and approval untouched and records the attempt. Live run 1 (Perplexity,
  $0.018) found the flaw: the grounded model added insurer names and policy-document attributions, which the figure
  guard missed — fixed with the name guard, a no-research system prompt, and a non-search provider when one is
  configured. Live run 2: 65 → 100, facts intact. Review tab shows the reach signals on every piece (free) and the last
  final check. 387 tests pass (11 new). Throwaway pieces deleted.
- **2026-10-05 (session 11):** PR #4 (M4–M5) merged. Plan condensed to **M7**, n8n added. **M6 part 1, the n8n hub:**
  `integrations/n8n/` — a connector (publish event to the site's workflow with `X-RankScope-Secret`, which n8n's Webhook
  node checks with Header Auth; answers `{ok}` / `{accepted}` / `{ok:false,error}`), a generated starter workflow
  (webhook → ping branch → Switch per platform → answer nodes, instructions in a sticky note, no secret in the file).
  `/api/hooks/n8n/:siteId/:kind` (result, metrics, lead, comment, event), authenticated by the site's secret in
  constant time; every call kept in `marketing_inbound`. Late results apply only to the exact piece and approval
  (idempotency key); a workflow silent for an hour flags the post for a person. Migration 010
  (`marketing_inbound`, `marketing_metrics` per platform/day, `marketing_post_metrics` per post, matched to pieces by
  id or link). `N8N_URL` is a server setting so the screen cannot aim the app at internal addresses. Zoho is now
  `parked`. 400 tests pass (13 new, against a stand-in n8n); live: migration applied, workflow download valid, wrong
  secret refused, n8n-down gives a clear message. Not verified: a real n8n (no Docker or n8n on this machine).
- **2026-10-05 (session 11, M6 part 2):** **Marketing → Performance** (`services/marketing/dashboard/`: pure
  `metrics.js` + service; `GET /dashboard`, `PUT /dashboard/targets`, `POST /dashboard/numbers`). Followers against a
  100,000 target, 28-day views/likes/watch minutes, per-platform table with a 30-day followers trend, monetisation
  readiness (YouTube Partner Programme and earlier tier, Instagram Gifts/Subscriptions, Facebook by invitation) with a
  caution naming the brand's own regulator, this week's output, and every published post against its per-post targets
  (typed in inline). Typed numbers and n8n's pushes share `parseMetrics`/`recordMetrics`. Migration 011
  (`marketing_targets`, `marketing_metrics.extra`). 407 tests pass (7 new); sample numbers entered live, screenshots
  at 1440 and 390 clean, samples deleted. n8n server guide written: `docs/N8N_SETUP.md`.
- **2026-10-05 (session 11, M6 part 3):** The **tool framework** (`services/marketing/tools/`: `fields.js` validates any
  tool's inputs; `index.js` runs a spec — brand digest + declared context → one AI call on a non-searching provider when
  one is configured → the spec's code `finish` → a stored run with cost, counted in the monthly spend; actions on a run)
  and the **Growth Planner** as its first tool: code sets "now" from Performance, orders ranges, flags a 90-day gain over
  3× today as ambitious, always adds the never-do list (matched per rule, after the test caught "followers" matching
  "follow/unfollow"), and offers "use as the follower target". Marketing → Tools renders any tool from its fields, with a
  generic result view for tools without their own. Migration 012 (`marketing_tool_runs`). 414 tests pass (7 new). Live:
  one real plan for Tommy & Furry (Gemini, 13 s): Instagram +300–750 on 1,340, a one-hour routine, ₹7k/₹3k paid split,
  lead-first scorecard; layout fixes after screenshots; the run and sample numbers were deleted.
- **2026-10-05 (session 11):** Decided with the user: **n8n is the one publishing route** (free, LinkedIn/X too, numbers
  and leads come back); **Zapier is parked** like Zoho (code and tests kept, hidden from Channels unless already
  connected). The server is Linux with pm2, so `docs/N8N_SETUP.md` now uses npm + pm2 (no Docker).
- **2026-10-05 (session 11, local test with a real n8n):** n8n 2.x installed on this machine; Meta app (Pages +
  Instagram use cases, Development mode, no App Review) and a "RankScope Test" Page. **First real posts:** "Publish now"
  through n8n reached the Page and came back Published with its link; a **scheduled** post went out on its own at the
  predicted 15-minute check. Fixed on the way: the starter workflow now has **ready-built Facebook and Instagram
  branches** (HTTP Request + Query Auth "Facebook Page token", IDs in a Set node; expressions unit-tested by running them),
  "Save, then Publish" in its note and the guide (n8n runs the published version), a clearer "less than 2 minutes away"
  message, and **`quality/names.js`**: footnote markers (`[1]`) stripped from everything the engine writes and warned on,
  and a warning when copy names companies the brand profile does not mention (both found in the scheduled post). 419
  tests pass. Instagram not yet tested live.
- **2026-10-05 (session 11, multi-account publishing):** Asked by the senior: post one piece to several Pages and profiles,
  all or a chosen few. **Deliveries** (`marketing_deliveries`, migration 013, backfilled from scheduled/published pieces):
  one row per destination with its own state, time, idempotency key (`content|hash|channel`), post id, link and error;
  `summarize()` (pure) derives the piece's status (publishing > scheduled > published, "2 of 3 posted, 1 failed: …").
  Schedule / publish now take `channelIds` (all targets resolved before anything is claimed); retry, unschedule and
  mark-posted take an optional `deliveryId`; metrics match deliveries first. **n8n accounts:** a connection holds
  `settings.accounts` (`{ platform, name, targetId }`, several per platform, an ID required when there is more than one),
  one channel each (`n8n:<platform>:<id>`; an account without an ID keeps the old `n8n:<platform>` id). PUT
  `/connections/:id/accounts` refuses to remove an account with posts waiting; a removed account's channel is marked
  `details.gone` and comes back on if re-added. Every publish event carries `account.targetId`. The starter workflow
  fetches the Page's own token (`GET /{page}?fields=access_token`) with one "Meta access token" credential, so adding a
  Page needs no n8n change; other platforms get a Switch on the account with one answer each. UI: a checkbox list with
  "All N connected accounts" and by hand, "Schedule to 3" / "Publish now to 3"; a per-destination list with Retry,
  Posted… and Take off on each line; queue rows show "3 destinations · 1 failed" and partly failed pieces under Needs
  attention; an accounts editor on the n8n connection. 424 tests pass (n8n accounts, workflow routing, update/remove).
  Checked live on :5055 (MySQL): the backfill gave both real Facebook posts a delivery; screenshots at 1440/390 with
  mocked multi-Page answers. Not yet live: posting to two real Pages (needs the new workflow + a user/system token).

- **2026-10-06 (session 11, M7):** Built to Postroom's own source (its 25 modules read from the artifact; Post Writer,
  Reel Scripter, Content Planner, Trend Watcher and Search Page Writer already exist as Content, Plan and the pipeline;
  WhatsApp & RCS out of scope). **18 new tools** on the M6 framework, 19 in all, grouped Create / Engage & leads / Plan &
  grow / Search & PR. Most answer in one shared shape (`tools/sections.js`: summary + sections of text, bullets, a table
  and ready-to-paste `copy`); code measures every copy block (length against the platform's limit from the content
  registry, `humanTells()` for AI-sounding phrases) and each tool's `finish` owns what the model must not: Humaniser and
  Virality Engine are **scored by code** (`naturalScore`, the final check's `reachScore` on a pasted post read by
  `bodyFromText`), and every rewrite is checked for added/dropped figures, names and links (`rewriteGuards`); hooks and
  press releases flag figures nobody gave, comments lose links, stories keep only stickers the platform has, the grid
  replaces unreadable colour pairs (WCAG contrast) and flags side-by-side Reels, personas drop sensitive traits, the
  qualifier always flags commission/guarantee/discount/ID topics, the Directory Kit takes name/address/phone from
  verified facts and keeps one row per real domain, Social Profile SEO builds the Organization JSON-LD itself.
  Actions: save a lead, add directories/backlinks/PR outlets to Links, save personas to the brand. **Leads**
  (`leads/rules.js` pure + `leads/index.js`): stages, activity both ways, STOP opts out and skips every follow-up, a
  reply skips "no reply" ones; an AI plan (stored as a tool run so its cost counts) proposes follow-ups and code places
  them 10:00–21:00 brand time, one a day, four in 30 days; n8n's lead hook now creates leads (same phone/email/handle =
  same lead). **Links** (`links/shape.js` pure + `links/index.js`): statuses, types, CSV, and a crawler check
  (`httpGet` + cheerio: followed / nofollow incl. ugc and sponsored, subdomains, the right page, unlinked mentions); a
  weekly `linkcheck` task re-checks at most 20 per run. Migration 014 (`marketing_leads`, `marketing_links`). 457 tests
  pass (toolkit, leads-links, updated n8n and tools). Live on :5055 (MySQL): migration ran; a link and a lead made the
  round trip and were deleted. Screenshots at 1440/390 with sample outputs run through the real `finish` code caught a
  day name flagged as an added name, a stock opener counted twice, a Highlight name cut mid-word and a tool list cut
  off on phones (now a dropdown); all fixed. No live AI run of the new tools yet.

- **2026-10-06 (session 11, after M7):** M6 merged (PR #5), `main` pulled into the M7 branch. Four more, asked for before
  committing: **Send to Content** (`importPiece`: a tool's ready-to-paste post becomes a piece with no AI call, read
  into the platform's shape by `bodyFromText`, finished with verified facts and the brand's disclaimers in code,
  reviewed, waiting for approval; only blocks in "post" sections, marked by each tool's `postsIn`). **Workflow
  branches**: Facebook several photos (uploaded unpublished, then one /feed post), Instagram carousels (items →
  CAROUSEL container), LinkedIn (Posts API as `urn:li:organization` or `urn:li:person`, "little text" escaping), X
  (text, one credential per account) and YouTube (download → upload, per channel); `.first()` instead of `.item` after
  split/aggregate; `supports()` refuses at scheduling what the workflow cannot post (Stories, X threads/images,
  LinkedIn images). **One-click n8n** (`integrations/n8n/setup.js`, `N8N_API_KEY`): credentials and workflow created
  through n8n's API with the credentials on their nodes, published, pinged, connected; a rebuild updates the same
  workflow, keeps the secret and swaps a new Meta token in (the token is never stored by RankScope); tested against a
  stand-in n8n whose webhook checks the credential's secret. **User management** (`IDENTITY_MODE=app`, migration 015):
  scrypt passwords, sessions as SHA-256'd random tokens in an HttpOnly SameSite cookie, 5 wrong passwords lock for 15
  minutes plus 20 attempts per address, first admin by `SETUP_TOKEN`, invite and reset links (one use, shown once),
  roles enforced by one policy table (`services/auth/policy.js`: viewer reads, editor writes, approver approves and
  publishes, admin manages people, connections and settings), Origin check on changes, socket sign-in, Users page,
  user menu, approve buttons explained to non-approvers. Proxy modes unchanged and still the default. 477 tests pass;
  migration 015 ran on MySQL; screenshots of setup, sign-in, join, Users, the menu and one-click n8n at 1440/390 on
  an in-memory server (no account written to the real database).

- **2026-10-06 (session 11, cleanup):** Zoho Social and Zapier removed, as asked (n8n is the one route). Deleted
  `integrations/zoho-social/`, `integrations/zapier/`, `integrations/mcp/`, `routes/integrationRoutes.js` and
  `test/zapier.test.js`; the OAuth start/callback, brand choice, pasted-token path and data centres left
  `publishing/connections.js`; `config.zohoSocial` / `config.zapier` and their `.env.example` lines went; the Channels
  screen lost the Zapier and Zoho forms and the channel switches only they used. The engine is unchanged (the
  `schedule` capability is still how "post by hand" holds a time). Checked the real MySQL first: only an n8n
  connection exists. 459 tests pass (the 18 removed were Zoho/Zapier's); the client builds.

- **2026-10-06 (session 11, settings):** `.env.example` cut to five lines; everything else moved to **App settings**
  (migration 016 `app_settings`; `services/settings/registry.js` lists 23 settings whose key is their `config` path,
  so no reader changed; `loadSettings()` writes saved values over config at startup, a save applies at once; secrets
  sealed with the vault, shown as "ends in 4f2a" or a service account's email; a saved value wins, `.env` is the
  fallback, "Use the .env value" removes it). The Search Console key can be pasted instead of a file path. App
  settings exist only in app mode and for admins (the proxy modes have no roles). **Default admin** replaces
  `SETUP_TOKEN`: while nobody can sign in, startup creates "Admin" / "Admin@123" with `must_change_password`; the
  server refuses every request but `/api/auth` until it is changed (`password_change_required`), and the client shows
  only "Choose your password". Admins can now **add a user with a password** and **set anyone's password** (it works
  at once and their sessions end; only the default admin is forced to change its password). New [CONFIG.md](CONFIG.md). 470 tests pass; migration 016
  ran on MySQL; screenshots at 1440/390 on an in-memory server (default admin → forced change → App settings → Users
  → an editor sees neither page). Caught there: saving one settings group wiped another group's unsaved edits (fixed).

- **2026-10-06 (session 11, roles on screen):** buttons a role cannot use are disabled with the reason on hover,
  instead of failing with "Your role (viewer) cannot make changes". `<Button needs="write|approve|admin">` and
  `useBlockedReason()` (lib/auth.jsx); levels copied from the server policy per API call, about 120 controls across 50
  files. Only the default admin is forced to change its password; users an admin adds or sets a password for are
  not. "Change password" left the user menu (admins change theirs on their own Users row). Checked by signing in as
  viewer, editor and approver on an in-memory server (AI keys blanked) and clicking every enabled control on 22
  screens: no request was refused.

- **2026-10-06 (session 11, Phase 11b and reset-admin):** **`npm run reset-admin`** on the server puts Admin back on
  Admin@123 (must be changed at sign-in), lifts a lockout and ends its sessions (`--user=`, `--password=`); it refuses
  without a database. **Per-site publishing** (`services/publish/adapters.js`, Site → Publishing, admins): content API
  (as before, with an optional per-site ping), a signed webhook (HMAC-SHA256 of "timestamp.body"), a GitHub commit
  (JSON or Markdown with front matter) and by hand (download .md/.json from the pipeline). A push method must succeed
  before anything is recorded as published; a withdraw it refuses leaves the article live here. The secret is sealed
  in `sites.publish_secret` (migration 017), never in the site object, and dropped when the method changes.
  **Alerts** (`services/alerts`, daily task `alerts`, free): ranking drops (3+ places on queries with 30+ impressions,
  brand left out), clicks down 30%+, lost AI citations, new competitors cited 2+ times; each raised once (fingerprint),
  dismissing is final. **Agent report** (/report): what it did on its own (audit rows of the scheduler, which now logs
  every run with the task's reason), what was published, what moved (clicks, position, citation share, site score),
  what waits for a person, open alerts; week or month. 486 tests pass (13 new); browser check of Site → Publishing
  (webhook test reached a stand-in endpoint with a valid signature) and the report at 1440/390; the report and a
  dry run of the alerts on the real database (nothing to raise yet: one Search Console week, one sweep).

- **2026-10-06 (session 11, publishing to LinkedIn and YouTube):** LinkedIn images in the n8n workflow (register → download
  → upload → one post, `media` or `multiImage` up to 20); every multi-image branch posts only if every image uploaded.
  Rebuilds keep the LinkedIn/X/YouTube sign-ins chosen in n8n (`keepSignIns`, including the Community Management type a
  Page app needs). One-click setup waits for n8n to listen and removes what a failed attempt made. YouTube uploads are
  plain requests (n8n 2.x will not publish its YouTube node without a sign-in). HttpError messages now show for 5xx.
  **Uploads from the computer** (Content → a piece → Media: Upload from computer, with progress; or add media a piece did
  not describe), kept in MEDIA_DIR and served at /api/public/media. Pixabay key in App settings → Media. Live: LinkedIn
  personal posting works; Page posting waits for LinkedIn's Community Management approval; YouTube audit to apply for.

- **2026-10-07 (session 12, M8 media studio step 1):** Brand → **Brand kit** (logo upload, four colours with a contrast
  check, heading/body font from three bundled OFL fonts, footer line, handle; live preview drawn by the server from the
  unsaved kit). On a piece: **Draw slides** (a carousel's slides, one 4:5/1:1 JPEG each, cover photo optional) and **Make a
  card** (photo with headline, bold colour, light, or the stock photo alone; headline starts from the piece's opening),
  with **Pixabay** search (cached 24h; only the chosen photo is downloaded and kept). Drawn by code from HTML in the
  crawler's Chrome, so the words are exact; free. Uploads of PNG/WebP/GIF are kept as JPEG (Instagram). Migration 018.
  The TommyAndFurry kit was set from its website's design tokens and logo. 506 tests (10 new); browser check at 1440/390
  (found and fixed: the logo dropped on read-back, a short hex code expanded mid-typing, a card drawn with the previous
  piece's headline); live Pixabay search and download with the real key.

- **2026-10-07 (session 12, results back from the platforms):** branch `feature/marketing-m8`. A daily `socialmetrics` task (free)
  and Performance → **Collect now** ask the site's n8n workflow for numbers over the signed publish webhook
  (`event: 'metrics'`, the accounts and the posts published in the last 30 days, at most 60); the workflow's new
  "Metrics:" branch reads Facebook (Page followers; a post's reactions, comments, shares, with the Page's own token),
  Instagram (followers; likes, comments, views, shares) and YouTube (subscribers, channel views; each video's views,
  likes, comments) and answers at once. Only a workflow RankScope built is asked (`features: ['metrics']`). Errors come
  back in words ("not found (deleted?)"). Live: the TommyAndFurry workflow was rebuilt (sign-ins kept) and collected
  Facebook 23 followers, Instagram 304, YouTube 45 subscribers and 1,940 views; the three test posts read as deleted.
  514 tests (8 new); browser check of Performance at 1440/390.

- **2026-10-07 (session 12, the video engine and one-click publishing):** `services/marketing/video`: a Reel, Short or
  YouTube video made from the approved script, free. Each scene is spoken (Google Text-to-Speech through the service
  account; Google's most natural voice for the brand kit's language and gender), lasts as long as its words, gets Pixabay
  footage searched from what it says is filmed (a new clip every ~7s, ranked by tag matches; the brand backdrop when none),
  the logo, its on-screen line and timed captions (drawn in Chrome, transparent PNGs), then ffmpeg encodes and joins the
  scenes and the end card (H.264 1080×1920 or 1920×1080, 30 fps, AAC). Background jobs with progress on the piece
  (**Make the video**); the MP4 attaches to the piece's video slot. **The media agent** (`media/auto.js`) makes each newly
  written piece's video, slides or card (stock photo + headline) at once (brand kit switch, on). **Approve & publish now**
  on a piece: approve this version and send it to every account that can take it. ffmpeg 9.0.2 installed on this PC
  (winget). A sample 14-second Reel with three Pixabay clips rendered in 44 seconds. 525 tests (11 new, one a real ffmpeg
  render). **Waiting:** the Cloud Text-to-Speech API is not on yet in project 243951631364 (ai-agent-509805).

- **2026-10-07 (session 12, afternoon):** voice and captions optional per video (brand kit defaults); photos suggested
  for a card without typing (the slot's brief, direction words dropped, the writer's new `search` words first, accepted
  only when Pixabay tags match, fallbacks from the categories the piece is about) and shown via Pixabay's CDN thumbnails;
  Facebook/Instagram refused in words for media on this computer, and our media links rewritten to the current public
  address at publish time; LinkedIn video (register → parts → finalize → post), Google Business Profile and LinkedIn
  articles refused up front (audit of every format against the workflow). **Premium media** (`services/marketing/premium`,
  migration 019): fal.ai AI photos (Seedream 5.0 Lite) and AI opening clips (Veo 3.1 Fast), ElevenLabs voice and
  background music, all within the brand kit's monthly budget (0 = off), estimated and checked before spending, recorded
  after. 536 tests; browser checks at 1440/390. Waiting on the card: Text-to-Speech, fal.ai and ElevenLabs keys.
- **2026-10-07 (session 12, evening):** every delete/remove asks first (`components/confirm.jsx`, one popup, no
  `window.confirm`). **AI spend ledger** (`ai_spend`, migration 020): "Spent" and the monthly budget were sums of the
  rows still there, so deleting pieces lowered them ($0.31 shown as $0.09). `generateJson` now records every charged call
  with its site and feature; `spendSince` and the Content card ("Spent on writing", all time + this month) read the
  ledger; the migration backfilled from existing rows and the audit trail. 541 tests.
- **2026-10-07 (session 12, night):** the five formats that went by hand now post through n8n. Facebook Reels through the
  Reels upload; Instagram and Facebook Stories from drawn 9:16 frames (`drawStory`, the media agent draws them) or a video,
  every frame created before any is posted; LinkedIn carousels as a PDF document made from the slides at publish time
  (`media/pdf.js`, `storePdf`); a long YouTube video's custom thumbnail (drawn by the media agent from the first title, set
  after the upload, a refusal is a warning); Google Business Profile posts (text, photo, button) on its own sign-in.
  `supports()` updated, the format audit re-run (only LinkedIn articles and X media are refused), sign-ins carried onto the
  new steps on rebuild, Reels measured without `shares`, Stories not measured. 552 tests; browser check of Story drawing.

- **2026-10-08 (session 13): M9 Off-page SEO, and one Settings screen.** Backlinks from Bing Webmaster Tools, a Search
  Console Links export (upload) and the link tracker, each opened by our crawler (live / lost / unreachable, followed or
  nofollow, anchor); a lost or nofollowed link raises an alert. Open PageRank strength (free), the backlink profile
  (linking sites, follow share, anchor mix, most linked pages, new and lost in 30 days, notes), sites AI answers cite as
  outreach targets (one click to the tracker), GDELT news mentions (linking articles become backlinks, unlinked ones go to
  the tracker), contact and follow-up dates on tracked links. Weekly `backlinks` and `mentions` tasks (free, capped).
  Off-page page (/offpage), a site-page card and a report metric. Settings, App settings and Users are one screen with
  sections (Automation, SEO, Marketing, AI, Users). Migration 021. 565 tests; browser checks at 1440/390.

- **2026-10-08 (session 13, later):** first real collection: Bing accepted the key and holds four verified TommyAndFurry sites,
  with no link data yet. Off-page now works on the brand's whole domain (links to any *.tommyandfurry.com count; Bing read for
  every brand site in the account). Directory listings checked for the same name, address and phone as Brand → Facts (tracker
  check + Off-page → Listings, "Check listings"). Settings tab row no longer shows a scrollbar. 568 tests.

- **2026-10-08 (session 13, evening):** M9 committed (f72ffc1, not pushed). TommyAndFurry facts saved (registered address,
  phone); the Search Console export gave 14 linking pages from 6 sites: 3 live (tracxn, indianstartupmap, pinterest), 2 sites
  block automated visits, 9 Tumblr tag pages build their links with JavaScript. Kinetic captions (word by word, the spoken word
  highlighted, brand kit style choice) and the Sarvam voice (Bulbul v3, eleven Indian languages, budget-checked) built.
- **2026-10-09 (session 14):** `feature/offpage-m9` merged and deployed. Content fixes from live pieces: reworded repeats
  of the CTA/hook inside a body (`tidyRepeats` + `restates`), and an interrupted Regenerate now returns the piece to its earlier
  state (`brief.previousStatus`) instead of "Needs changes". Driving free AI websites with a bot was ruled out (terms of
  service, CAPTCHAs, watermarks, no commercial licence); instead **free AI photos through Cloudflare Workers AI** (FLUX.2
  klein 4B, ~40 a day on the free plan): "AI photo (free)" on a card, and the brand kit's `autoPhotoSource` for the media agent,
  with a stock fallback when the day's allowance is used up. Then the **Brand poster** card (the look of the brand's
  designed Instagram posts: two-colour headline, rounded photo, sticker, phone/website strip; kit `phone`), now the default,
  and long headlines end with "…" instead of being cut (found on a live LinkedIn card). AI photo quality: a live poster
  showed a crowded clinic with a merged dog; the cause was the designer-style slot description. Now a photographer's brief
  (one moment, one person and the pet, natural anatomy, no text), the writer's own `photo` prompt per slot, the photo made
  at the poster frame's shape, and free photos one at a time with the earlier ones kept to pick from. A model comparison on
  the free allowance kept FLUX.2 klein 4B as the default. Content list: a platform filter (chips with counts, filtered in the
  browser) and a running video's progress on its row (the list endpoint adds `video` from the in-memory job). **Free music
  library** for videos: licensed tracks uploaded in the brand kit with a mood, picked by the script's mood, mixed under the
  voice; ElevenLabs stays as the paid choice; trending songs left to posting by hand (no API, and a hit in our file is muted).
  **Automatic scene choice for videos** (`video/scenes.js`): stock clips only on a strong whole-word match, else a matching
  Pixabay stock photo, else a free AI photo of the scene's line, else a photo of the piece's subject, else the brand
  background; photos move with a slow zoom/pan. A real run on the local Reel replaced the tailor/bird/book clips the old
  matching chose with matching clips and dog photos. A storyboard for checking and swapping scenes by hand was built the same
  day and **removed** at the user's request (the app should run on its own); its migration 022 was deleted and the dev
  database's table and migration record dropped.
- **2026-10-10 (session 15):** A **Cloudflare backup account** (Settings → Marketing → Media), used only when the main
  account's daily allowance is used up, the main one then skipped until 00:00 UTC (added at the user's direction). App
  settings: model settings are a list of known models with "Other" for a typed id, and a group with unsaved changes shows
  a Save bar stuck to the bottom of the screen. AI photo fixes from live photos: a cat on the desk of an IRDAI post (the
  brief asked for "the animal clearly visible" every time), two dogs and a third hand on a Reel ("at most one pet" and a
  sentence naming hands and legs), and director lines ("Film a home scene with …", "… holds a phone showing a checklist")
  passed to the model. Now the counts are plain, body parts are never listed, director lines are cut to their subject, and
  **the agent leaves the person out whenever there is an animal** (a person touching an animal is the small model's worst
  case), with one bright commercial look; a slot naming nothing gets what the piece is about. A brand-kit "AI photo style"
  form was built and removed the same day: the agent decides. Noted for every future change: the dashboard serves any
  business on any domain; TommyAndFurry is only the test site.
- **2026-10-12:** **The toolkit fills itself in** (`tools/suggest.js`): each tool's fields are pre-filled from the
  app's own data (brand, plan ideas, drafts waiting for approval, posts just published, comments and leads from n8n,
  Search Console queries, verified facts, brand kit colours), each with "Filled from …"; a person is asked only for what the
  app cannot know (someone else's post for Comment Drafter, the news for Press Release). **Recommended now** ranks the tools
  with something new to work on, with the reason, one-click Run / Run all. New scheduler task `toolkit` (off by default,
  ~$0.03 a run, at most 3 tools, never the same input twice) runs them alone; Directory/Backlink finds go to the link
  tracker automatically (`auto: true` actions), personas/targets stay a click. **Brand fixes:** the completeness chips
  (Business basics, Positioning, Brand voice…) now scroll to their section (they only switched tab before); Facts moved
  next to Overview and turn red with a banner until something is verified; each tab's purpose is a line under the tabs.
  A small "i" (`components/InfoTip.jsx`) explains tools and form sections; it opens only on a deliberate hover or a tap
  (hover pop-ups on every tab and nav item were tried and removed the same day at the user's direction as noise, as was
  a ring flashed around the section after a jump).
  **Then app-wide:** one help glossary (`client/src/lib/help.js`) gives every screen an "i" on its title (24 screens checked) and
  explains known terms wherever they appear (SEO/AEO/GEO, clicks, impressions, CTR, position, striking distance, share of
  voice, LCP/CLS, link strength, nofollow…) through `PanelHeader`, `Metric`, `StatCard` and `Th`; about 90 screen-specific panels,
  metrics, columns and older cards got their own text. The sidebar's hover hint reads the same glossary.
  **Clicks show their result** (`lib/reveal.js`): Tools → Review, results, earlier runs, fact/offering/persona/campaign
  editors and the site form scroll into view (found: Review changed a form below the fold). **Directory Kit rebuilt** as
  real automation (catalog of 62 checked directories + grounded discovery, each listing's own fields and sign-up link,
  tracker status, pagination); see MARKETING_AGENT.md. **Planned:** ROADMAP M10 (every tool to the same standard, in order)
  and M11 (the AI assistant: a floating chat on every screen that answers, fills fields with one click and acts).
- **2026-10-12:** **AI calling agent, Phase 1** (RankScope side). `services/calling/`: `rules.js` (pure: Indian mobile
  numbers, calling hours 10:00–19:00 Mon–Sat by default and never outside 09:00–21:00, duplicate window, retries, Smartflo
  webhook parsing, follow-up messages from the profile only), `knowledge.js` (passages from the latest crawl with repeated
  menus dropped, verified Brand → Facts, BM25 search where "found" = half the question's words), `checks.js` (figures and
  names not in the knowledge base, the agent claiming to be a person), `prompt.js` (greeting that says it is an AI assistant,
  rules, realtime instructions with numbered knowledge), `smartflo.js` (Click-to-Call Support; a timeout or 5xx is
  ambiguous and never retried), `index.js` (enquiry → decide → dial with compare-and-set; Smartflo event → retry/follow-up;
  voice agent session/lookup/result; scheduler `runCalling`, 5 calls a tick, dialling with no report for 20 minutes ends
  "unknown"). Migration 024 (`calling_profiles`, `calling_calls`, `calling_knowledge`). Hooks: `/api/hooks/calling/:siteId/
  {enquiry,smartflo}` (the site's n8n secret) and `/api/hooks/voice/:siteId/{session,lookup,result}` (the agent token).
  Settings → AI calling (engine toggle, Smartflo token and key, caller ID, agent token, models); Automation task `calling`
  (off | every 15 min, off by default). Screen `/calling/:siteId`: calls with transcript and checks, knowledge (build, test a
  question, add a fact, switch passages off), settings, setup guide. 34 tests; 702 in all pass. Planned with the user: both
  engines behind the toggle, realtime (OpenAI) for the pilot and pipeline (Sarvam + forced lookup + Claude) after it.
- **2026-10-13:** **AI calling, Phases 1b and 3a.** n8n: `callingBranch` in `integrations/n8n/workflow.js` ("Is it AI
  calling?" after the metrics check): forwards `type: enquiry` to `/api/hooks/calling/:siteId/enquiry` with the workflow's own
  Header Auth, sends the follow-up (WhatsApp template through Graph `/{phone number id}/messages`, then SMS to the provider
  URL; both carry errors on as data and a Code node answers `{ ok, sent: { whatsapp, sms }, errors }`), and posts the remark
  to the panel. RankScope records each channel as n8n reports it. **Voice agent** (`voice-agent/`, a third workspace, `ws` +
  `dotenv` only): `call.js` (shared: Smartflo stream, whole-frame playback, barge-in, transcript in speech order, ending
  after the goodbye has played, hard time limit, the report), `engines/pipeline.js` and `engines/realtime.js`; Node rather
  than Pipecat because no Python on this machine, the server runs Node under pm2, and both engines speak µ-law or need only a
  table decode. The senior chose **Approach 2 (pipeline) as primary** with Approach 1 kept: `calling.engine` defaults to
  `pipeline`; engine keys live in the voice agent's `.env`. 708 server + 16 voice-agent tests pass.
- **2026-10-13:** **Scout can do more (for the demo).** New actions (`assistant/actions.js`): `plan_week` (the planner, a
  draft to accept), `accept_plan` (the soonest draft), `write_content` (every planned post of an accepted plan, or one piece
  from a title), `remove_content` (found by id or title, refuses to guess between matches; the card names the exact piece
  and is red), `set_automation` (a task's frequency, or pause/resume; `needs: 'admin'`, enforced in `runAction`). The agent
  report takes any period 1–90 days (`agent_report(days)`; "last 24 hours" → 1, the month → 30). The AI calling task is
  hidden from Scout (`HIDDEN_TASKS`) and from the screens (`client/src/lib/features.js`, `FEATURES.calling = false`).
  Checked live on TommyAndFurry: the 24-hour report, "content that will go viral" (proposed a Reel to write) and removing
  the landing page (red card for the exact page); $0.019 for the three. 717 server + 16 voice-agent tests pass.
- **2026-10-13:** The assistant is renamed **Coffee** (was Scout), and its name is now one App setting (Settings → AI → Assistant name, `config.assistant.name`): the server uses it in the prompt and messages, and the screen reads it from `/api/me` (`hooks/useAssistantName.js`). The mark is `components/assistant/AssistantMark.jsx`.
- **2026-10-13:** **Coffee fills the brand from the website.** "Fill the brand" (any Brand tab) is handled by code
  (`assistant/brandFill.js`): the answer opens with the 10 sections filled / still to fill, one `fill_brand` card
  drafts every empty field (fixed schema, only missing sections; never overwrites; numbers only if a verified fact holds
  them; market and time zone from the app's defaults), Review lists each value and Apply saves. Facts the site states
  (email, phone, licence / registration number, CIN) are found by exact patterns (`assistant/siteFacts.js`: the crawl
  plus the live home page of the site and of its main domain, footers included) and arrive filled in, with their page,
  to Confirm. The brand kit's **logo and colours** come from the site too (`assistant/brandAssets.js`): logo from JSON-LD,
  the header logo, then the icons; downloaded under the SSRF guard, SVG/ICO drawn to PNG in the renderer, stored like an
  upload (`applyKitFromWebsite`); colours from theme-color, named CSS variables, SVG fills and the logo's own pixels
  (`imagePalette` in `media/render.js`, buckets by hue and lightness); only an unset logo and colours still at the
  neutral default are replaced. TommyAndFurry: logo from its JSON-LD, primary #0a773c, accent #d82813 (the logo's red).
  Also: the reveal plays once, answered cards stay done (`data.done` on the message), the chat opens at the latest
  message, Coffee fills the Publishing accounts and reads the publishing setup.
- **2026-10-14:** Built the in-app help center at `/docs` (sidebar "Help center", a "?" in the top bar that opens the guide
  for the current screen): 27 guides in `client/src/lib/docs.js` (getting started, every screen, roles, the assistant, a
  glossary generated from `help.js` TERMS, Q&A), real screenshots and 7 walkthrough videos with a visible cursor and captions,
  captured by `client/scripts/capture-guide.cjs` against a basic-mode server on :5055. Videos are built from Chrome's
  screencast frames with their timestamps (Puppeteer's recorder drifted up to 1s). Narrated by Sarvam
  (Bulbul v3, speaker priya, en-IN; `server/scripts/guide-voice.js`, $0.08 for all 39 lines; Google TTS wanted a
  prepayment), captions kept, each caption timed to its spoken line. The assistant may link to `/docs`.
- **2026-10-14 (media agent finishes what it starts):** Found live: two pieces reached approval with no media and no
  trace (failures were only logged; a dev-server restart killed the video job). The media agent now records each
  attempt on the piece (migration 025 `media_agent`), a free `media` scheduler task (continuous) remakes what is
  missing, and the piece's media shows "Ready to publish" / "Being made" / why it failed, with "Try again now".
  A voice that is not set up (or a paid one with no budget) is skipped and the video captioned instead; video scenes
  use free AI photos only when the brand kit chose them. A Reel written with a slot per scene now keeps one video slot.
  Pixabay photo downloads retry on 429; a card falls back to the poster without a photo. UI: the piece's media
  section is compact cards with the make tools folded away once ready; Brand kit is four tabs (Look, Automatic media,
  Video, Premium), with the voice choice moved from Premium to Video. 741 + 16 tests pass; screenshots at 1440 and 390.
- **2026-10-14 (as posted):** A piece's Preview now shows it as its network will: Instagram feed and carousel (swipe,
  counter, dots, caption cut at 125 characters), Facebook, LinkedIn (document carousel with a page bar), YouTube (player,
  title, channel, description), X, Google Business, a Reel/Short phone screen and a Story, built from the exact posted
  caption (`caption` in the content view) and the brand kit's logo and handle (`identity`). "Full text" / "Script and
  text" still shows everything. Compact: under the preview, ready media folds to one line, three or more pictures show
  as a thumbnail grid, and "Written from" folds to one line. Checked at 1440 and 390 with no sideways scroll.
- **2026-10-14 (compact preview, no empty scenes):** The network preview is compact (smaller cards, text and icons);
  the media section is back as it was (the one-line fold was reverted at the user's request; the thumbnail grid stays).
  A video scene with nothing of its own now borrows an unused clip or photo from a nearby scene, else the nearest
  scene's picture, instead of 14 seconds of bare background. 742 + 16 tests pass.
- **2026-10-14 (AI calling to the panel's backend):** `tommyfury-backend` gets `utils/aiCalling.js` (new enquiries to n8n
  from `/quote` and the shared per-type store, in the background) and `POST /api/calling/remark` (n8n's secret; the remark
  on the row's own table), checked with http and db stubbed (10 checks). RankScope's n8n remark step uses the workflow's
  secret and sends `{ source_table, source_id, remark }`; WhatsApp/SMS follow-ups off by default; AI calling shown again.
  742 + 16 tests pass.
- **2026-10-14 (the backend's .env from RankScope):** AI calling → Setup step 5, "Your panel's backend: two lines for its .env":
  admins press Show and copy `N8N_CALLING_URL` (n8n's public address + the site's webhook path; null when that address is
  localhost) and `N8N_CALLING_SECRET` (the site's sealed n8n secret, also Smartflo's webhook header). Each reveal is audited
  and the answer is `no-store`. Checked at 1440/390. 743 + 16 tests pass.
- **2026-10-15 (Muktam as a calling engine):** Settings → AI calling → Voice engine = `muktam` (+ Muktam API key, agent ID).
  `calling/muktam.js` places the call through Muktam's API with our call id, name and insurance type in `initial_context`;
  `receiveMuktam` (hook `/api/hooks/calling/:siteId/muktam`) closes an answered call (outcome, summary, QA rule tags as
  checks, callback time and transcript link on the attempt) and writes the panel remark through n8n, or treats a silent call as
  missed (retry). Calling → Setup shows Muktam's steps (variables to extract, Webhook URL and payload). Also: the knowledge
  file for Muktam's dashboard (80 pages of tommyandfurry.com, no prices). Checked at 1440/390; 753 + 16 tests pass.
- **2026-10-15 (Muktam calls, after the first live one):** the first answered call on prod came back with duration, recording and
  transcript links but no outcome or summary (Muktam's Variable Extraction not set). `receiveMuktam` now downloads the
  transcript into the call (`fetchMuktamTranscript`: https only, SSRF-checked per redirect hop, the API key to `*.muktam.online`
  only), reads the language from the customer's script (`languageOf`), names the payload fields that came empty (`missing` on
  the attempt) and, only for what Muktam left empty, writes outcome/summary/callback time from the transcript
  (`calling/summary.js`, spend feature `calling`, recorded as `writtenByRankScope`). "Read again from Muktam"
  (`POST …/calling/calls/:callId/refresh`) does the same for a finished call. Calls: a Listen action and a dialog that plays
  the recording and shows the transcript, each downloadable; length as "1 min 53 s" (was "1.9 min"); "Billed in Muktam",
  "Test call (no enquiry)". The calls table now fits 390px (icon-only row buttons, the date wraps). 758 + 16 tests pass.
- **2026-10-16 (website leads, intro line, voice):** RankScope: calls keep `context` (migration 026: source, journey step,
  reference, intro line, gender guess, voice). The greeting introduces the agent by name, then an English intro line from the
  source (`calling/intro.js`); Muktam gets `intro_line`, and a second (male-voice) agent calls names read as a woman's
  (`calling/gender.js`: salutation, else a cached AI guess, unsure → main agent). Calls → From / How the call opened / Voice;
  Setup shows the greeting to paste. Panel backend (`feature/website-leads-calling`): `/api/applications` (saved website
  journeys, encrypted), the OTP proof token, abandoned journeys and sales support tickets → `quotes` + n8n with `source`,
  tested end to end on a scratch database (13 checks). Website (`feature/saved-journeys-live`): `applications` switched on.
  763 + 16 tests pass.
- **2026-10-16 (uploads and agents' leads):** panel Upload Excel gets "Call these leads with the AI agent" (off by default);
  the backend sends ticked uploads (signed-in uploader as reference) and insuranceapi agents' leads (agent as reference) to n8n
  one at a time; RankScope queues `upload`/`agent` leads and dials up to Calls at a time (2), starting the next when a call
  ends, within calling hours. Backend checked end to end on a scratch database (5 checks); panel builds and was checked at
  1440/390; 768 + 16 tests pass. The partner portal (insuranceapp) is out of scope by the senior's direction.
- **2026-10-16 (better free AI photos, HyperFrames trial):** Settings → Marketing → Media offers FLUX.2 klein 9B as a Cloudflare
  photo model (about 7 a day per account: priced per megapixel, ~1,420 neurons a 1280px photo). Same seed and brief: 9B drew clean
  anatomy and hands where 4B drew a malformed dog, in 3–4s instead of 17–37s; FLUX.2 dev and Lucid Origin (about 2 a day) looked
  no better, so they are not offered. 4B stays the default. HyperFrames (HeyGen's Apache 2.0 HTML → MP4 renderer, v0.8.164) was
  tried in the scratchpad only: a 12s three-scene Reel rendered in 96s on the dev laptop; its `check` caught a headline at 2.3:1
  contrast. Nothing of it is in the repo.
- **2026-10-17 (Motion video trial):** the Reel "Comprehensive or third-party cover? Start here." (9 scenes, 75s, silent with
  captions) was remade with HyperFrames from the engine's own plan, scene picks and caption timing (scratchpad only). HyperFrames'
  lint caught that a `<video>` inside a timed scene shows the wrong frames and that one without an id renders frozen; its check
  passed 23/23 contrast. 12m52s to render on the dev laptop (the ffmpeg engine is far faster); 42 MB at CRF 21 against the
  original's 27 MB. Not built into the app yet: waiting on the user's verdict.
- **2026-10-17 (posts deleted on the platform):** a published post deleted on Facebook (or Instagram/YouTube) stayed
  "Published" in RankScope. The daily results check (`socialmetrics`, or Performance → Collect now) already read every post;
  `postsGone` (n8n/shape.js) now turns its "not found (deleted?)" lines into a new delivery status `removed`, counted only
  when the post's own account was read in the same run (Facebook says "does not exist" for a missing permission too).
  A person can mark any platform's post "Deleted there" (LinkedIn, X, by hand are not read), undo with "Still live", and
  "Post again" (a new delivery whose idempotency key carries `again:N`, so the old success is not adopted). A piece whose
  every post was taken down is approved again (`summarize` ignores `removed`), so the usual schedule/publish-now applies.
  No migration (status is VARCHAR) and no workflow rebuild needed. Tests: 788 pass.
- **2026-10-17 (publishing failures explained):** a failed destination showed n8n's raw Facebook JSON. `publishing/explain.js`
  (`explainPublishError`, pure) reads the platform's message and codes and returns a title, why and numbered steps (Meta token
  cancelled/expired, a personal profile or unassigned Page, missing permission, wrong ID, rate limit, spam block, duplicate,
  media download, Instagram shape/processing, YouTube quota, an expired LinkedIn/YouTube/X sign-in in n8n, n8n 404/401/unreachable,
  unsure whether it went out). Deliveries carry it as `help`; the screen shows it with the raw words under Details. The piece's
  `error` uses the short title only when the original was raw JSON. Unrecognised messages are shown as before. Tests: 795 pass.
- **2026-10-19 (AI calling: scheduled calls never dialled with Muktam):** on prod a website-journey enquiry at 20:14 was scheduled
  for 10:00 the next day (default hours 10:00–19:00, Mon–Sat) and never called. The scheduler's `calling` task required Smartflo
  (`availableIntegrations().calling = isSmartfloConfigured()`), so with engine `muktam` it was blocked: calls placed at once worked,
  but every scheduled call, retry after a miss and queued upload waited forever. It now requires the current engine's dialler
  (`canDial()`, exported from calling/index.js). Smartflo VOICE Bot testing (local, Cloudflare and ngrok tunnels) is on hold:
  Click-to-Call answers and hangs up after 1 s without ever opening the stream (endpoint Test connects); raised with Tata.
  Tests: 780 + 16 pass.
- **2026-10-19 (M12, the marketing learning loop):** asked for an agent that sees trends, searches, competitors and its own
  results every day, sets targets and acts when it misses them. Every calendar item now gets a prediction by code
  (`learning/forecast.js`: the platform's typical measured post × format, evidence-source and hour multipliers; the Performance
  targets until 3 measured posts), judged at day 2 (against 70%) and day 7. The daily task `marketinglearn` (on by default at the user's
  direction although it spends, and can be turned off; skips a site with no channels; ~$0.06 a run) reuses or refreshes the day's research with trends, judges posts, learns, and changes posts
  nobody approved (better hour, better format, stronger topic; a second take for a post behind at day 2), then writes what it
  changed in accepted plans for approval. Lessons also feed research ranking, the planner's prompt and posting times.
  Performance → "The agent's targets" shows the coming week's target, predicted vs actual, lessons and each run's changes.
  The user also noticed 3 posts a week across all channels against an agency posting daily: posts a week is now **per
  channel** (Brand → Channels, "Use recommended" = Instagram 7, Facebook 5, LinkedIn 3, YouTube 3, blog 1), and a plan over 25
  ideas is planned a week per AI call. Migration 027 (`marketing_forecasts`, `marketing_loop_runs`). Run live on the dev DB:
  research reused ($0), 3 posts predicted from targets, no changes (no measured posts yet). Tests: 799 pass (19 new).
- **2026-10-19 (AI calling: call purposes, the panel's upload dialog):** the senior wants the agent to call lists that are
  not enquiries (vet clinics to partner with, say) with a different pitch. Decided with the user: purposes are saved once in
  RankScope (AI calling → Settings → Call purposes: name, who we call, opening line, brief ≤1,500; at most 20, kept in the
  calling profile JSON, no migration), the same Muktam agent gets the brief as `{{call_brief}}` (Setup shows the lines to add to
  its prompt), and the leads stay on the panel's Enquiry page with the purpose's name as insurance type. Flow: panel Upload
  Excel → a dialog (drag and drop, template, "Call these leads", purpose list) → backend `GET /api/calling/purposes` (signed-in
  panel users; reads RankScope's `GET /api/hooks/calling/:siteId/purposes` with the n8n secret, `RANKSCOPE_CALLING_PURPOSES_URL`,
  shown as a third line in Setup step 5) → upload with `purpose_id` (checked against RankScope first) → n8n passes `purpose`
  through unchanged → RankScope keeps it on the call (`context.purpose`/`purposeName`), skips the categories filter for it, opens
  with the purpose's line (`introLine`), and sends `call_brief` (`callBrief`, read at dial time) to Muktam, or puts it in our own
  agent's instructions. A purpose deleted before its leads are called: the lead is recorded as skipped, never pitched wrongly.
  Test call can use a purpose. Panel and backend: branch `feature/calling-purposes` in each (from `feature/upload-ai-calling`
  and `feature/agent-upload-calling`), uncommitted. RankScope 806 + 16 tests pass; panel builds,
  dialog checked at 1440/390. **Muktam's prompt must get the `{{call_brief}}` lines before a purpose list is uploaded.**
  Then: **Write with AI** on each purpose (`calling/purposeDraft.js`, `POST …/calling/purposes/draft`, admin, spend feature
  `calling`): opening line + brief from the name, who is called, what is typed (kept as notes) and `brandDigest`; never from a
  search; anything the profile and notes do not give (the offer, a fee) comes back as a `[placeholder]` and `parsePurposes`
  refuses to save one; figures not in the sources are listed to check (list numbering ignored); the brief is cut at a sentence
  (`clipAtSentence`: a live draft came back 1,500+ characters and was sliced mid-word). Live draft on the dev DB: 13s, complete,
  the offer left as a placeholder. Also: Settings panels had no space under their headers, and the page's last button (Save
  settings) sat under the assistant's floating button: `<main>` now has `pb-24` app-wide. 809 + 16 tests pass. The Settings tab
  then got Settings' own save pattern (`AppSettingsPage`): no Save button until something changes, then a bar stuck to the bottom
  (`bottom-20`, clear of the assistant) with "N unsaved changes", Discard and Save; the form restarts from what the server kept.
- **2026-10-19 (AI calling: Sync, a draft that always saves, and the call review agent)**, branch `feature/calling-sync`:
  - **Sync.** A panel remark was sent once, when an answered call closed; when n8n refused it ("No panel remark address…") it
    was never sent again. Calling's "Refresh" is now **Sync** (`syncPending`: every recent remark not `sent`, oldest first, at most
    20, stopping at the first refusal every other would share), and a call's "Read again from Muktam" is **Sync** too
    (`syncCall`: rereads what Muktam left empty, then resends the remark). A remark that arrived is never sent twice
    (`remarkPending`); remarks now name the call purpose. `/calls/:id/refresh` stays as an alias.
  - **Write with AI never blocks saving.** It used to leave `[gaps]` for the offer, which `parsePurposes` refuses, so a fresh
    draft could not be saved (the user's words: "flaws and bugs"). The draft now stays general where a fact is unknown ("our team
    will share the details") and lists the gaps as "You may want to add"; a bracket the model writes anyway is removed by code
    (`unbracket`) and listed. Brackets typed by a person are still refused.
  - **The call review agent** (`calling/review.js`, migration 028: `calling_suggestions`, `calling_calls.reviewed_at`): it reads
    up to 40 answered calls not read yet (14 days; calls come every hour), 8 to an AI call, and proposes fixes on AI calling → **Suggestions**: a
    purpose's brief (before/after, **Accept** saves it, refused if the brief was edited since), a rule for Muktam's prompt (copy,
    paste, Mark as done: Muktam has no API for its prompt) or a hint. Code owns the checks (`cleanFindings`): evidence lines are
    copied from the stored transcript by number (a finding without real lines is dropped), a new brief must pass
    `parsePurposes` and add no figure that is in neither the old brief nor the brand digest. What was said before (30 days,
    `sameProblem`): still open → the new proof is added to it with a count ("Seen in 9 calls", `mergeProof`); accepted/done →
    raised again only with proof from calls made after the fix ("Still happening after the fix of …", `change.recurring`: the
    fix did not work, or a Muktam rule marked done was never published); dismissed → quiet 7 days, then back only with proof from
    later calls. One open brief per purpose; a Muktam rule for a problem an open brief fixes goes onto the brief, and one answer
    raising a problem as both keeps the brief (found live). Each call is read once. "Review now" and a daily Automation task
    `callingreview` (off by default, ~$0.05). Accept is admin (policy). Live: one call, 9s, two findings (the fallback line
    misused, the misheard "बताइए"); nine calls, 27s in two AI calls, five cards merged to "seen in 9 calls", and "talked to the
    vet as a pet owner" found this time.
  - Migration 028 first ran on the dev DB with a column named `change` (reserved in MySQL; the table store does not quote
    column names) and was then edited, so the dev DB's table, column and `schema_migrations` row were dropped and it reapplied
    as `change_data`. It had run nowhere else. 821 + 16 tests pass.
- **2026-10-19 (publishing and setup fixes)**: the Automation task "Write a draft" threw "No gaps to write for yet" on "Run what
  is due" (and would log a failure every 15 minutes); it now checks `nextUp()` and returns `skip()`, and the screen names the
  skipped tasks. One-click n8n: the first click of a rebuild failed and the second worked (the local n8n event log showed an
  update and re-activation with no ping run). `untilListening()` now waits for a real ping to answer `{ ok: true }`, `publish()`
  retries a refused activate, `TIMEOUT_MS` is 45s (idle n8n took 20s+ for its first call), and a failed rebuild restores the
  previous version before deleting the new Meta credential (`restore`). Diagnosed, not code: LinkedIn page posts wait for the
  Community Management API review (the app requests `w_organization_social`; "Review in progress" since 2026-10-19), and the
  "Ashok Kumar · profile" Facebook destination is a personal profile, which no API can post to. 823 + 16 tests pass; a live
  rebuild against local n8n connected first time (7.6s).
- **2026-10-21 (AI-designed posts and carousels):** Brand kit → Photos gets "AI-designed posts (premium)": fal draws the artwork
  band with its headline, a short line and icon labels (Seedream 5.0 Lite, $0.035; Nano Banana Pro backup, $0.15), a vision model
  (Gemini/Claude/OpenAI, new `images` in `generateJson`) transcribes it and code checks every word, the logo area, blades, blood
  and malformed bodies; failures go to the backup, then the brand poster. Code stamps the logo and the new kit **tagline**, the
  slide number, a carousel slide's body text and a white contact bar (agency references). Card maker gets "AI-designed
  (premium)". Animal counting fixed in `animalsIn` (a beagle puppy is one animal; more breeds). Live tests: ~$0.88 of fal
  credit in all (two final slides passed first time at $0.035 each). 839 tests pass; client builds. Not committed.
- **2026-10-21 (AI-made background music):** Brand kit → Music gets "An original track made by AI (fal.ai Lyria, ~$0.10 a
  video)": `musicPrompt(mood)` from the script's mood, vocals kept out (`MUSIC_NEGATIVE`), one 30-second 48 kHz WAV looped
  and ducked by the existing mix, budget-checked up front (`estimateVideo` `falMusic`), recorded as paid and AI-made
  (`drawn.music`). Asked for music with no library, fal comes before ElevenLabs. One live track checked ($0.10). Carousels
  stay silent (no API can add music to them).
- **2026-10-21 (Motion video style):** Brand kit → Video style: Standard | Motion. The video job now gathers every scene first
  (voice, length, footage/still/backdrop, the fal opening clip), then assembles it: `assembleStandard` (the ffmpeg route, moved
  unchanged) or, for vertical videos with Motion chosen, `assembleMotion`: one HyperFrames composition (`video/motion.js`)
  rendered by `video/hyperframes.js` (hyperframes 0.8.164 and gsap 3.14.2 pinned; telemetry and update checks off; GSAP from
  the project folder). Any Motion failure is made in Standard from the same scenes (`styleFallback`). Found live: HyperFrames
  refuses a configured ffmpeg/ffprobe that is not a real file path, and also searches PATH (winget's ffmpeg is not on it), so
  only absolute paths are passed and their folder goes first on PATH. A real 3-scene Reel: 24.6 s rendered in 5 min 15 s on the
  dev laptop, sound track present. 848 tests pass; client builds.
- **2026-10-21 (AI designs show the headline's scene):** on production "Diwali traffic is no joke." came out as a lone car
  key on a pale background: the writer's photo idea was the hero, and hand-written scenes had been what made the test
  designs premium. Now an art director step (`sceneBrief`, a text model, well under a cent) describes the hero photograph
  from the headline, the piece's theme, its occasion and the setting; code checks it (`sceneProblem`) and otherwise builds a
  scene of the headline around an object idea (`isScene`), with the occasion's look (`occasionOf`: Diwali → diyas, marigolds,
  warm lights). The check fails a `plain` picture; Seedream is tried twice before the backup. No live test (the user's
  call: credits). 851 tests pass; client builds.
- **2026-10-22 (AI calling: the advisor after the agent):** Settings → Advisors (name, mobile, email; Ashok Kumar first).
  After a Muktam call worth acting on (interested / callback / needs_human) the advisor gets a WhatsApp template alert
  through n8n and an email through the panel backend (`POST /api/calling/notify`, its mailer). A callback time the customer
  agreed is read by AI into a slot in calling hours (`calling_callbacks`, migration 031): a reminder 10 minutes before, then
  Smartflo Click-to-Call rings the advisor first and connects the customer (`POST /api/calling/advisor-call`); a slot over
  30 minutes late is marked missed and emailed; "Connect now" / "Cancel" on the call. WhatsApp details go to the customer
  only on an explicit yes from Muktam's `whatsapp_consent` variable, kept with the transcript lines as proof. The n8n
  calling branch gained a `panel` route (Set up n8n again). Backend: `feature/calling-advisor`. 860 tests pass; client builds.
- **2026-10-21/22 (AI designs: the art director plans, code places the brand, nothing paid is lost, it learns):**
  The art director (Claude) writes the whole prompt and chooses the format (starting points, never limits), told the
  frame code adds (logo corner it picks, contact strip, a slide's text card) so one request usually does it. It must
  show the post's point at a glance (a prop that names the topic or the relatable moment, the hero big and close) and
  may add 2–3 badge labels in the post's own words (`postLabels`). Code places the logo and contact bar from the
  picture's own pixels (`detailMap` → `brandPlacement`; the logo moves into the bar when no top corner is free).
  Found live: 104 of 121 paid designs on 12 pieces were refused, 42 by a placement bug on slides, and redraws plus an
  automatic $0.15 Nano Banana backup emptied the fal balance. Now only a real defect (misspelt or invented words,
  garbled, unsafe, malformed) pays for one more drawing; judgement calls are notes for the approver; no automatic
  backup model. Every paid drawing is kept on the piece (`design_options`, migration 029) and "Use this" puts one on;
  the 104 refused designs were re-branded for free and 92 of 121 are usable. Design memory and lessons
  (`media/lessons.js`, weekly free task `designlearn`, migration 030): best designs by real results become the art
  director's examples, rejections / weak results / passed-over drawings / repeated defects become "avoid" lines, and a
  change is in the agent report. Market design trends (`media/designTrends.js`, task `designtrends`, off by default,
  ~$0.01): one Perplexity search a week, notes kept only with a source the engine read; first live run kept 5 notes from
  Indian insurance campaigns. Style A/B tests wait for published designs with results. 864 tests pass; client builds.
- **2026-10-22 (AI calls in the panel; advisor WhatsApp through MSG91):** The advisor's WhatsApp messages can go through
  the panel's MSG91 (Advisors → "Send these WhatsApp messages through", backend `POST /api/calling/whatsapp`). The panel
  had no screen that showed remarks, and its Latest call column reads only Smartflo, so Muktam calls were invisible there:
  the remark now carries the call (`ai_call`), the backend keeps it (`ai_call_results`, with `GET /api/calling/enquiry-history`
  and `/api/calling/ai-calls` for signed-in panel users), and the Enquiry page shows an AI call chip with the recording and
  summary, and earlier remarks in the Remark dialog. Refusals read as words ("Panel refused it (422): …"); a test call
  gets no remark; "NA" from Muktam's extraction is empty. Backend `feature/calling-panel-history`, panel
  `feature/ai-call-history`; n8n needs Set up n8n again for `ai_call` and `whatsapp`.
- **2026-10-23 (Call purposes in a dialog):** AI calling → Settings → Call purposes is a list; Add a purpose and Edit open a
  dialog with Write with AI beside the name, which now also drafts who is called when it is empty (`draftAudience`: what
  the person typed always wins). The dialog saves that purpose on its own, against the settings as last saved, so other
  unsaved edits on the screen stay unsaved.
- **2026-10-22/23 (Manual tab, plan themes, agency lettering, reference designs):** A piece's Manual tab writes polished
  prompts (one AI call) for every picture, slide and video scene, lists free tools with their business-use catch, and takes
  a dropped, dragged or pasted upload; code stamps the logo and contact strip, and a video is joined from the person's own
  scene clips by our engine (migration 032). Plans and pieces take a theme, chosen by the agent when none is typed
  (migrations 033, 034), and the reference-category share blends a category into other posts (`planning/blend.js`).
  The content list shows media being made. Prompt quality: given an agency post, ChatGPT and Gemini wrote sectioned
  prompts that matched it, so the art director now writes labelled sections; Brand kit → Design references reads an
  agency post once (~2¢) into its recipe, which the art director and the Manual prompts follow; code lettering is set
  like an agency's (serif / rounded / sans, a light word over a big coloured word, a divider with an icon; Playfair
  Display and Fredoka bundled). First paid test ($0.105): both posts agency-level; a left-out badge label is now a note,
  not a redraw, and a code-lettered picture draws no divider. The fal bill: 39 Nano Banana Pro images ($5.85) from the
  old automatic fallback (removed 2026-10-22) cost more than 97 Seedream ones ($3.40). 892 tests pass; client builds.
- **2026-10-23 (Who calls: voice, name and language):** AI calling → Settings → Voice, name and language. The voice stays
  the opposite of the customer's (built 2026-10-16); the business lists its agent names (e.g. 4 female, 4 male), each with
  its voice, the groups it suits (suggested by AI from the name, editable), an "everyone else" switch and its own Muktam agent; a cached AI guess from the customer's full name picks
  the name (`calling/persona.js`; the guess is never stored or shown) and the call goes through that name's agent, sent as
  `{{agent_name}}`; with "Open in the customer's regional language" on, the lead's PIN code picks the language
  (`calling/locale.js`: India Post prefixes, metros in English, only ticked languages), sent as Muktam's `language` and
  `{{call_language}}`. The call shows the name and "Opened in … (why)"; a test call takes a PIN code. Backend
  `feature/calling-pincode` sends `pincode` with each enquiry. Muktam: greeting with `{{agent_name}}` and the language line
  (Setup step 1) in every agent copy.
- **2026-10-23 (Videos: Stop, versions, own clips fitted):** A video can be stopped (`DELETE …/content/:id/video`; a per-job
  stop signal kills its ffmpeg/HyperFrames process; it ends as `stopped`, which the media task never remakes). A video
  keeps going when its dialog closes: the Manual tab and the video maker pick it up on open, and the content list shows
  its progress. A piece has one video: a new one replaces it and the old one is kept (`videoOptions`, migration 035),
  switched in "Versions of the video" (also for a piece that already carried two). A person's own clip is fitted to its
  scene (slow motion up to 1.4×, then its last frame held), never looped: 18 s of clips had made a 27 s video. The
  Manual tab asks for clips as long as each voice line takes (`sceneSeconds`).
- **2026-10-24 (Voice agent: fixes from the first live Smartflo calls):** Voice Streaming connected after Tata's side was
  sorted. Fixed from two test calls: every agent line written twice (a finished answer stayed `current`), the call hanging
  up after the person talked over a goodbye (`[END]` stuck on; now per answer, and `cancelEnd`), Hindi/English flipping each
  line (`nextLanguage`: 3+ words), answers to "Hmm" (`isFiller`), "2. 5 years", a male voice for a female call (speaker per
  session `voice`), the fallback line on a callback request (rule narrowed), "you sent us a test call enquiry" (test calls
  send no message), and the customer's own name flagged as unknown. The session now carries `voice`, `language` and the
  chosen `agentName`; our own agent also gets the opposite-gender voice and the business's names. 915 + 18 tests pass.
- **2026-10-24 (AI calling knowledge: cleaned, reviewed by exception, one file for Muktam):** The Knowledge tab had 1,260
  passages (glued words, footers in every page, careers and privacy pages, heading answers stored twice). The build now
  cleans them (711 on the dev site, median 600 characters) and the screen shows Needs a look (20: figures and promises),
  Used on calls (from each finished call's transcript, every engine), By page with one switch each, and Switched off;
  "Download for Muktam" exports the checked knowledge as Muktam's file. Migration 036. Voice settings moved to Settings
  → AI calling the same day.
- **2026-10-26 (Modules and access):** RankScope is now four modules (SEO, AEO & GEO; Digital marketing; AI calling;
  Messaging, coming) and a person gets a level per module (View, Edit, Approve, Manage) for all sites or chosen ones, or is a
  super admin (people, keys, sites, automation). The sidebar is grouped by module and shows only a person's modules; a module
  they lack shows No access; the site and crawl lists are filtered by site. Users → Access edits it; existing users keep their
  old role on every module (migration 037, users.access / user_invites.access). Calling settings, publishing and marketing
  connections moved from admin to the module's Manage level. Change password is in the user menu.
- **2026-10-26 (Panel staff sign in with their panel email and password):** RankScope checks the email and password with
  the panel backend (new /rankscope/login, the AI calling secret) and never stores the password; the panel holds each person's
  modules (Assign Permissions → RankScope: a level per module) and RankScope reads them at sign-in and every hour, so switching
  someone off in the panel signs them out here within the hour. A super admin can also change a panel person's modules on
  Users; it is written to the panel. Settings → Users → Panel sign-in (address, secret, the site they see).
- **2026-10-27 (Crawl lists: our sites vs one-off):** "Our sites" counted every crawl that was not a competitor's, so test
  crawls (motion-test-….invalid) and crawls of URLs with no site (old new.tommyandfurry.com, bimakavach, adityabirlacapital)
  sat in it, and the SEO screen opened on a 42 for a test crawl. Crawls now has Our sites (attached to a site) / Competitors /
  One-off / All, with a "one-off" badge. The SEO, AEO & GEO and AI Insights picker is Website (latest crawl, grouped) then
  Crawl date (only when that website has several), and opens on our site's latest crawl (`CrawlPicker.jsx`).
- **2026-10-27 (A loader, not a blank page):** every screen loading its data showed one bare `Skeleton` block, so faint it
  read as a blank page on each switch. `Loading` in `components/shell.jsx` (spinner + "Loading tools…", fades in after
  150ms so a quick load does not flash it; `inset` inside panels, rows and dialogs) replaces them on 36 screens and panels.
- **2026-10-27 (Messaging MS1 + MS2):** WhatsApp and SMS through each site's MSG91 company. `integrations/msg91/client.js`
  (template send as body_1…, SMS Flow, template list; timeouts are ambiguous and never retried), `services/messaging/` (record-first
  sends, sealed AuthKey + webhook token, reports that only move a message forward, STOP/START opt-outs), migration 038, the
  `/api/hooks/msg91/:siteId/:token` webhook, the Messaging screen (`/messaging`, Messages, Send a test, Opted out, Settings)
  and a help guide. AI calling's WhatsApp route gained `msg91`: missed-call WhatsApp + SMS, details, advisor alerts and
  reminders go through Messaging. Phase 0 done alongside: novacred3's WhatsApp number live with 5 approved templates.
- **2026-10-27 (Messaging MS3, the inbox):** migration 039 (conversation state on `messaging_contacts`, `messaging_replies`),
  `services/messaging/inbox.js` (pure: intent, 24-hour window, reply checks, disclaimers, `mentionsTime`), `drafts.js`
  (knowledge search first; a question with no answer gets the holding reply without a model call), conversation functions
  in `index.js`, free-text send `sendWhatsappText`, AI calling enquiry source `whatsapp`, the Inbox tab
  (`components/messaging/InboxPanel.jsx`) and Settings → Inbox. Found while checking the screen: "call me after 5" would
  have been called at once, so a "call me" naming its own time is left to a person.
- **2026-10-27 (Messaging MS4, the template studio):** migration 040 (`messaging_templates`), `services/messaging/templates.js`
  (pure: Meta's and DLT's rules, the MSG91 submit body, statuses), `studio.js` (draft, add, edit, submit, list with statuses
  read back from MSG91), `createWhatsappTemplate` in the MSG91 client, settings `ctaUrls`/`ctaNumbers`, the Templates tab
  (`components/messaging/TemplatesPanel.jsx`). Found by the screenshots: three header buttons squeezed the panel's title to
  nothing on a phone, so the actions sit in their own row.
- **2026-10-27 (Messaging MS5–MS7):** campaigns (`campaignRules.js`, `campaigns.js`, migration 041), journeys (`journeys.js`),
  learning (`learning.js`, migration 042), scheduler tasks `campaigns` (continuous, off by default) and `messaginglearn`
  (daily, free), settings `dailyLimit`/`prices`/`sendingHours`, the Campaigns, Journeys and Learning tabs. Migration 041 had
  run on the dev DB before a column rename (`fields` → `row_fields`, the table store does not quote names): its two empty
  tables and `schema_migrations` row were dropped and it ran again.
- **2026-10-28 (Messaging: less to type):** Send a test is a dialog from the page's header (templates picked from the
  app's lists, sample values filled from the words around each variable, the message shown as it reads, the last number
  remembered); an approved SMS template is added to MSG91 by the app (`createSmsTemplate`, `linkSmsToMsg91`, automatic when
  its DLT ID is saved, or **Add to MSG91**); AI calling's missed-call SMS is a choice of those templates and fills itself.
  The user's direction: the dashboard is meant to run this, not to mirror MSG91's panel.
