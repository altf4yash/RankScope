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
| POST | `/api/content/optimize` | Rewrite one crawled page from its own findings: `{ jobId, pageId, keywords?, tone?, notes? }`. Launched from the page detail screen ("Optimize this page"). Content Studio and its LinkedIn/YouTube/blog formats were retired on 2026-10-02 in favour of Marketing → Content; `services/content` stays as the long-form writer for the drafts pipeline and marketing articles. |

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

## Phase 5 — Content Generation (implemented; the Content Studio screen was retired on 2026-10-02)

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
they're added, because each one is a recurring cost. Scheduled sweeps are opt-in per site in Settings (off by
default). `VISIBILITY_SCHEDULE` is no longer read; "Pause all" in Settings is the emergency stop.

| Method | Route | Purpose |
|--------|-------|---------|
| GET | `/api/sites/:id/visibility` | Report: latest sweep, share of voice, per-question history |
| POST | `/api/sites/:id/visibility/questions` `{ questions }` | Track questions |
| DELETE | `/api/sites/:id/visibility/questions/:questionId` | Stop tracking (past checks kept) |
| GET | `/api/sites/:id/visibility/suggestions?from=ai\|gsc` | Candidates to review |
| POST | `/api/sites/:id/visibility/sweep` | Start a sweep (202; poll the report) |
| GET | `/api/sites/:id/visibility/checks/:checkId` | One full answer with its sources |

## Phase 9 — Competitors and gap intelligence (implemented)

Nothing here is bought. Competitors come from the Phase 8 sweeps (`services/competitors/discovery.js`
ranks the domains cited instead of us, over the last 4 finished sweeps), their content comes from the
Phase 1 crawler, and demand comes from Search Console. The whole phase is a join over data the earlier
phases already pay for, which is why it was scheduled after 7 and 8.

A competitor's crawl is an ordinary `crawl_jobs` row with `site_id = NULL` — a competitor is not one of
our sites — so it streams progress, is analyzed and is browsable like any other crawl. `startCrawlJob`
grew an `onFinish` hook for this; the competitor row keeps `last_job_id` and a cached `profile`, so
building the report never loads a competitor's pages.

`profile.js` (pure) classifies each page into the types in `PAGE_TYPES` (FAQ, About, Contact, comparison,
pricing, guide, blog, glossary, reviews, claims, legal) by URL path first and title second — and counts an
FAQ *block* (3+ question headings, or `FAQPage` markup) as FAQ coverage even without an `/faq` URL,
because that is what actually gets quoted. Topics are the phrases recurring across a site's own headings,
ranked by how many pages carry them rather than by raw count, so nav boilerplate does not become a topic.
The same function builds our baseline, so both sides of every gap are measured identically.

`gaps.js` (pure) needs **two** competitors before calling something a gap: one competitor doing something
is their strategy, most of them doing it is the shape of the market. `prioritize()` scores each gap 0–100
from log-scaled GSC impressions (40%), competitors cited where we are not (35%), competitor coverage (15%)
and a near-miss bonus (10%), and returns `reasons` in words — a priority nobody can argue with is a
priority nobody trusts.

| Method | Route | Purpose |
|--------|-------|---------|
| GET | `/api/sites/:id/competitors` | The gap report: competitors, three gap lists, ranked queue |
| POST | `/api/sites/:id/competitors/discover` | Refresh the list from recent sweeps (free, idempotent) |
| POST | `/api/sites/:id/competitors` `{ domain }` | Track one by hand |
| GET | `/api/sites/:id/competitors/:competitorId` | One competitor's full profile |
| PATCH | `/api/sites/:id/competitors/:competitorId` `{ kind?, status?, name? }` | Reclassify or ignore |
| DELETE | `/api/sites/:id/competitors/:competitorId` | Stop tracking (its crawl is kept) |
| POST | `/api/sites/:id/competitors/:competitorId/crawl` `{ maxPages?, render? }` | Queue a crawl (202) |

## Phase 10 — Autonomous content pipeline (implemented)

The agent picks its own topic, writes against a brief carrying real evidence, scores what it wrote
with our own rules, and leaves it in a review queue. **Nothing in this phase publishes, and there is
no code path that could** — see the guardrail below.

`services/pipeline/briefs.js` (pure) turns a Phase 9 queue entry into a brief. That is the whole of
"the agent picks its topic": Phase 9 already ranks what is worth writing and why, so choosing is a
read from that queue rather than a fresh judgement. What the brief adds is the evidence — the query we
lose, our position for it, who is cited instead, and which of their pages to read — rendered as
*instructions* rather than background, because a model will nod at context and ignore it.
`pickNextGap` skips anything already drafted, matching on the gap's own text since a rebuilt queue has
no stable ids.

`services/pipeline/scoreDraft.js` renders the draft to HTML (`draftHtml.js`) and pushes it through
**the crawler's own extractor and the real page rules**. Nothing reimplements a check, so a draft
scoring 82 means what a crawled page scoring 82 means. The `technical`, `images` and `links` rule
categories are excluded — HTTPS, redirects, canonicals, real assets and real URLs belong to the site,
not the writing — and they are *excluded*, not auto-passed, because a fake pass inflates the number.

`services/content/generators/page.js` is a new format for a Phase 9 **page gap**: a comparison page is
a decision tool built around a table, a pricing page has to carry real figures, an FAQ page is a list
of answers. Running all of those through the article prompt produces a blog post with the wrong title.

`services/pipeline/technicalFixes.js` (pure) emits applicable code per rule id — the actual canonical
tag, the FAQPage JSON-LD built from the questions already on the page, a keep/demote list for two H1s.
Each fix is marked `needsWriting` or paste-ready, so a truncated description never gets shipped as if
it were finished. Issues with no emitter are dropped rather than passed through as prose.

> **Guardrail — insurance is YMYL.** Google holds money/health/insurance pages to a higher accuracy
> bar, and a wrong statement about what a policy covers carries real liability. Drafts are created as
> `draft`; only a person moves one to `approved`, which means *cleared to publish*, not live. The
> review endpoint refuses to set `published` at all. Relaxing this is a Phase 11 decision.

| Method | Route | Purpose |
|--------|-------|---------|
| GET | `/api/sites/:id/pipeline` | Review queue, spend, and what the agent would write next |
| POST | `/api/sites/:id/pipeline/drafts` `{ queueIndex?, tone?, length? }` | Write one draft (omit `queueIndex` for one-click) |
| GET | `/api/sites/:id/pipeline/drafts/:draftId` | One draft in full, with its markdown and brief |
| PATCH | `/api/sites/:id/pipeline/drafts/:draftId` `{ status, notes? }` | Approve / reject (never `published`) |
| DELETE | `/api/sites/:id/pipeline/drafts/:draftId` | Discard |
| GET | `/api/sites/:id/pipeline/fixes` | Technical fixes as pasteable code, from the newest crawl |

## AI Marketing Agent (phases M1–M2 implemented)

A module that runs a business's marketing (research, planning, content, approval, publishing, engagement,
analytics), per site. Full design, decisions and phase plan: [MARKETING_AGENT.md](MARKETING_AGENT.md).

M1 added the plumbing every later phase needs and the brand the agents read:

- **Migrations**: `store/migrate.js` applies `store/migrations/NNN_name.sql` once each, after `schema.sql`.
- **Identity**: `middleware/actor.js` sets `req.actor` from the proxy's Basic auth username (`IDENTITY_MODE`);
  users are recorded in `users` on first sight. `GET /api/me`.
- **Audit trail**: `services/audit` → `audit_events` (append-only, redacted). The pipeline's approve, reject,
  publish and withdraw are audited too.
- **Brand intelligence**: `services/marketing/brand/*` + `/api/sites/:id/marketing/*`. `buildBrandContext`
  joins the brand to the audit, GSC, visibility and gap data the platform already holds; `brandDigest` is the
  bounded prompt block (verified facts only) that every marketing agent will receive.
- **Live check**: `services/publish/liveCheck.js` confirms a published article is really on the website
  (`POST /api/sites/:id/pipeline/published[/:publicationId]/check`, daily `livecheck` automation task).

M2 added research and planning, split so that **the model decides what and code decides when**:

- **Research agent** (`services/marketing/research/`): existing data (GSC, AI visibility, gaps, published articles)
  + a tag-matched seasonal calendar + Perplexity trends that survive a "cited URL was actually retrieved" check →
  one ranked opportunity list, stored whole per run.
- **Planning agent** (`services/marketing/planning/`): the model picks ideas and campaigns from the opportunities and
  every idea must cite one; `cleanPlan` validates its answer; `evidencePlan` covers no-model; `schedule.js` (pure)
  puts ideas on days and times. Plans are drafts until a person accepts them.
- `aiClient.generateJson({ provider })` can now target one provider for one call (trend research → Perplexity).
- `store/tableStore.js` declares a table once for both the memory and MySQL stores; the planning store uses it.

## Messaging (MS1–MS7 implemented)

WhatsApp templates and SMS through each site's own MSG91 company, called directly from the server (not n8n).

- `integrations/msg91/client.js`: the request shapes (template send with `body_1…`, SMS Flow with `recipients`, the
  template list) and error classes: a timeout, 5xx or reset is `ambiguous` (the message may have gone), never retried.
- `services/messaging/rules.js` (pure): `toMsisdn` (Indian mobiles only, 91 added), settings checks, `optChange`
  (STOP/START), `readStatus`/`nextStatus` (a report only moves a message forward), `readWebhook` (any field naming).
- `services/messaging/index.js`: settings with the AuthKey and webhook token sealed by the vault (context
  `messaging:<siteId>`), record-first sends (`sending` → `sent` | `failed` | `unknown` | `blocked`), template cache,
  webhook handling, message list, opt-outs. `store/messagingStore.js`, migration 038.
- AI calling's `advisorAlerts.whatsappVia = 'msg91'` routes every WhatsApp the agent sends, and the missed-call SMS,
  through `viaMessaging` / `followupsViaMessaging`.
- **The inbox (MS3).** A number that wrote to us is a conversation (`messaging_contacts` + migration 039). An incoming
  message updates it (preview, unread, `lastIntent`, open again) and, after the webhook has answered (`later`), follows up:
  "call me" goes to AI calling as an enquiry with `source: 'whatsapp'` under calling's own rules, unless it names a time of
  its own (`mentionsTime`), which a person books; with `autoDraft` on, a draft is written. `services/messaging/inbox.js`
  (pure): `readIntent`, `windowState` (24 hours), `checkReply` (block: banned claim or term, over 4,096 characters; warn:
  a figure or name not in the knowledge, the conversation or the digest, an outside link, a money figure without the
  disclaimer), `withDisclaimers`. `drafts.js`: `writeDraft` searches the calling knowledge (`searchPassages`); a question
  with nothing found gets the holding reply without a model call; otherwise a non-searching model writes from the passages
  and the brand digest and code strips footnotes and appends disclaimers. A person sends (`sendReply`: window open, checks
  re-run on the text as sent, a warning needs `acknowledge`, the draft claimed with `updateIf`), as free text through
  MSG91's session endpoint (`sendWhatsappText`). Notes (a call booked, a draft that failed) are `direction: 'note'` rows,
  kept out of the Messages tab.
- **The template studio (MS4).** `services/messaging/templates.js` (pure): `checkWhatsappTemplate` (name, category,
  1,024 characters, `{{n}}` numbered with none skipped, never first/last or side by side, enough words around them, a
  sample per variable, header/footer 60, buttons: 25-character text, https links on the brand's site, call numbers with
  a country code; promotional words in a Utility template warn), `checkSmsTemplate` (`{#var#}` only, the brand's name, every
  link and number on the CTA whitelist in settings, length in SMS parts, Unicode), `whatsappTemplateRequest` (MSG91's
  `client-panel-template` body: HEADER/BODY with `example.body_text`/FOOTER/BUTTONS). `studio.js`: `draftTemplate`
  (non-searching model from the purpose and the brand digest; code converts placeholders, names it uniquely against the
  studio and MSG91), `addTemplate`, `updateTemplate` (a WhatsApp template with Meta is locked; a rejected one edited becomes
  a new draft under a new name; an SMS one takes its DLT and MSG91 IDs), `submitTemplate` (WhatsApp: refused while a check
  blocks, claimed with `updateIf`, then `createWhatsappTemplate`; SMS: recorded as registered on DLT), `listStudio` (statuses
  read back from MSG91's template list, plus MSG91's own templates the studio does not track). Migration 040.
- **Campaigns (MS5).** `campaignRules.js` (pure): `parseList` (CSV or one number a line), `buildAudience` (91 + 10
  digits, each number once, opted-out left out, with counts of why), `paramsFor` (first name or "there", the enquiry's
  category, a list column, fixed text; a missing value leaves the person out), sending hours (settings, within 10–21),
  `batchSize` (60 a run within the daily limit), `estimateCost` (₹ prices in settings), `campaignHash`. `campaigns.js`:
  create/edit (drafts only; an approved one edited goes back to draft), `previewCampaign`, `approveCampaign` (approve level,
  consent confirmed, template still approved, the audience frozen into `messaging_campaign_recipients`, one row per number),
  pause/resume (resume re-checks the hash)/cancel (pending → skipped), `runCampaigns` (the `campaigns` scheduler task: each
  recipient claimed with `updateIf` before `sendWhatsapp`/`sendSms` with purpose `campaign` and ref `campaign:<id>`; a batch
  that mostly failed pauses the campaign), `getCampaign` (delivery from the messages, replies within 3 days, calls asked for,
  cost per reply). Migration 041.
- **Journeys (MS6).** `journeys.js`: triggers from AI calling's calls (`enquiry` by source/category, `missed`, `outcome`),
  1–5 steps (later steps 12 h+ apart) of approved templates; `eventsToEnrol` (only events after `activatedAt`, each number
  once), `stopReason` (opted out, any inbound since joining, a later call that spoke with us or said no), `journeyHash`.
  `runJourneys` (inside the `campaigns` task, sharing the daily limit and hours) enrols, stops, claims each step with
  `updateIf` on `{ status, stepIndex }`, sends with purpose `journey` and ref `journey:<id>:<step>`. Migration 042.
- **Learning (MS7).** `learning.js`: `measure` (delivered, read, a reply within 48 h; by template, two-hour block, channel,
  journey step; advisor messages left out), `findingsFrom` (30+ messages a side and a clear gap: ½× or 1.5× and 3 points;
  proposals `set-hours` or `draft-template`), `runMessagingLearning` (daily free task `messaginglearn`; a proposal a person
  already decided is not asked again), `decideFinding` (accepting `set-hours` saves the sending hours). Migration 042.

API (`/api/sites/:id/messaging`): `GET /` status (never the key) · `PUT /settings` (manage) · `GET /webhook` (manage; the
address carries the token) · `GET /templates?refresh=1` · `POST /test` (approve; `{ channel, to, template, params }` or
`{ channel: 'sms', to, templateId, variables }`) · `GET /messages?channel=&direction=&status=&number=&limit=&offset=` ·
`GET /opt-outs` · `POST /opt-outs` `{ number, optedOut }` · inbox: `GET /conversations?status=open|done|all&q=&page=` ·
`GET /conversations/:number` · `PUT /conversations/:number` `{ read, conversation }` · `POST /conversations/:number/draft` ·
`POST /conversations/:number/reply` (approve; `{ text, replyId, acknowledge }`, answers `needs-ack` with the checks) ·
`POST /conversations/:number/callback` (approve) · `DELETE /replies/:replyId` · studio: `GET /studio` · `POST /studio/draft`
`{ channel, purpose, category, language }` · `POST /studio` (by hand) · `PUT /studio/:templateId` · `POST /studio/:templateId/submit`
(manage) · `DELETE /studio/:templateId` · campaigns: `GET|POST /campaigns` · `GET|PUT|DELETE /campaigns/:campaignId` ·
`POST /campaigns/:campaignId/{preview, approve (approve), pause, resume (approve), cancel}` · `GET /campaigns/:campaignId/recipients` ·
journeys: `GET|POST /journeys` · `PUT|DELETE /journeys/:journeyId` · `POST /journeys/:journeyId/{approve (approve), pause, resume (approve)}` ·
`GET /journeys/:journeyId/people` · learning: `GET /learning` · `POST /learning/:findingId/accept` (manage) · `POST /learning/:findingId/dismiss`. Hook: `POST /api/hooks/msg91/:siteId/:token` (MSG91's Webhook
(New); constant-time token check, the same 401 for every failure).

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
