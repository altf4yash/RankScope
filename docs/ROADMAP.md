# Roadmap: Detailed Phase Specs

Each phase lists its **goal**, **checkpoint** (acceptance criteria from the original plan),
**implementation spec** and **demo script**. Status lives in [PROGRESS.md](PROGRESS.md).
Input data shapes are in [DATA_MODEL.md](DATA_MODEL.md).

Development flow: Phase 1 Foundation → Phase 2 SEO → Phase 3 AEO/GEO → Phase 4 AI Agent → Phase 5 Content → Phase 6 Dashboard → Weeks 7–8 DB + polish

### Daily deliverable checklist (original plan)

- [x] Day 1–3: Architecture doc + basic setup
- [x] Day 4–5: Crawler extracts data from any URL
- [x] Day 6–7: SEO issues detected automatically
- [ ] Day 8–9: AEO analyzer working
- [ ] Day 10: GEO analyzer working
- [ ] Day 11–12: AI service connected, insights generating
- [ ] Day 13–14: Content generation endpoints working
- [ ] Day 15–18: React dashboard built
- [ ] Day 19–20: Integration testing + bug fixes

---

## Phase 1: Foundation / Crawler (Week 1) ✅ DONE

See [architecture.md](architecture.md#phase-1--crawler-engine-implemented).

---

## Phase 2: SEO Analysis (Week 2) ✅ DONE

**Checkpoint**
- [x] Automated SEO analysis with 20+ rule-based checks
- [x] Keyword density and placement analysis
- [x] Score calculation per page and overall
- [x] Issues categorized by priority (high/medium/low)
- [x] No AI costs yet: pure logic-based analysis

### Shared analysis framework (reuse in Phase 3)

```
server/src/services/analysis/
  scoring.js            computeScore(results) → 0–100
  pillarAnalyzer.js     analyzePageRules / analyzeSitePillar / buildSiteAnalysis / toPillarSummary (all pillars)
  signals.js            shared AEO/GEO content signals + pass/warn/fail/na helpers
  runAnalysis.js        runs seo, aeo, geo over a finished job; overall score; API views
  aeo/, geo/            rules.js, siteRules.js, <pillar>Analyzer.js
  seo/rules.js          page-level rules
  seo/siteRules.js      cross-page rules
  seo/keywords.js       keyword extraction/density/placement
  seo/seoAnalyzer.js    analyzePageSeo(page, ctx), analyzeSiteSeo(job)
```

**Rule shape**, used identically by SEO, AEO and GEO:

```js
{
  id: 'title-length',               // stable kebab-case id
  pillar: 'seo',                    // 'seo' | 'aeo' | 'geo'
  category: 'meta',                 // meta | content | headings | images | links | technical | schema | ...
  priority: 'high',                 // high | medium | low  (also drives the score weight)
  title: 'Title length',
  check: (page, ctx) => ({ status: 'pass' | 'warn' | 'fail' | 'na', value, message }),
  fix: 'Keep the title between 30 and 60 characters and put the primary keyword first.',
}
```

**Issue shape** (what the API returns for each non-passing rule):

```js
{ ruleId, pillar, category, priority, status, title, message, fix, value, pageId?, url? }
```

**Scoring:** weights high=10, medium=5, low=2. pass = full weight, warn = half, fail = 0, and `na` is excluded.
`score = round(100 × earned / possible)`. Site score = average of page scores (70%) + site-level rules (30%).
Grades: A ≥ 90, B ≥ 75, C ≥ 60, D ≥ 40, F < 40.

### SEO rules (at least 20)

| id | pri | Check (fields from DATA_MODEL) |
|----|-----|------|
| title-missing | high | `meta.title` present |
| title-length | medium | `meta.titleLength` 30–60 |
| title-multiple | medium | `meta.titleCount === 1` |
| description-missing | high | `meta.description` present |
| description-length | medium | `meta.descriptionLength` 70–160 |
| h1-missing | high | `headings.counts.h1 >= 1` |
| h1-multiple | medium | `headings.counts.h1 === 1` |
| heading-hierarchy | low | no skipped levels (h2→h4) in `headings.items` |
| canonical-missing | medium | `meta.canonical` present |
| canonical-mismatch | medium | canonical points elsewhere (`indexability.reasons`) |
| noindex | high | `indexability.indexable` |
| http-status | high | `status` 200–299 |
| redirect-chain | low | `redirectChain.length <= 1` |
| thin-content | high | `content.wordCount >= 300` (warn at 150–299) |
| text-html-ratio | low | `content.textToHtmlRatio >= 10` |
| images-alt | high | `images.missingAlt === 0` (warn if ≤ 20% missing) |
| images-dimensions | low | `images.missingDimensions === 0` (helps CLS) |
| internal-links | medium | `links.uniqueInternal >= 3` |
| empty-anchors | low | `links.emptyAnchor === 0` |
| viewport | high | `meta.viewport` includes `width=device-width` |
| lang | medium | `meta.lang` present |
| open-graph | low | og:title, og:description, og:image present |
| https | high | `finalUrl` is https (+ site `https.passed`) |
| response-time | medium | `responseTimeMs < 800` (warn < 2000) |
| url-structure | low | path length < 100, lowercase, no `_`, ≤ 3 query params |
| keyword-in-title | medium | primary keyword in title |
| keyword-in-h1 | medium | primary keyword in H1 |
| keyword-in-description | low | primary keyword in description |
| keyword-density | low | primary keyword density 0.5–3% (fail > 4%: stuffing) |

**Site-level rules** (`siteRules.js`): duplicate titles, duplicate descriptions, broken internal links
(internal link targets that were crawled with status ≥ 400), robots.txt present, sitemap present,
HTTP→HTTPS redirect, HSTS, orphan-ish pages (crawled pages with 0 incoming internal links from other crawled pages).

### Keyword analysis (`keywords.js`)
- Tokenize `content.text` (lowercase, strip punctuation, English stopword list), producing top 1-grams and 2-grams/3-grams by count
- `density = occurrences / wordCount × 100`
- Primary keyword = user-supplied `targetKeyword` (optional input on the crawl form), else the top n-gram that also appears in the title/H1
- Placement map: in title, description, H1, first 100 words, URL slug, image alts, H2s
- Output: `{ primary, topKeywords: [{ term, count, density }], placement: {...} }`

### API
- Run automatically when a crawl completes, stored at `job.analysis.seo`, and emit a `crawl:analysis` socket event
- `GET /api/analysis/:jobId/seo` → `{ score, grade, issues[], counts: {high, medium, low}, pages: [{ pageId, score, issues }] , keywords }`
- `POST /api/analysis/seo { url, targetKeyword? }` → single-page crawl + analysis (sync)
- Add optional `targetKeyword` to `POST /api/crawl`

### UI
- CrawlDetail: SEO score card + issues grouped by priority (High / Medium / Low), with counts
- PageDetail: an "SEO" tab with that page's issues + keyword table
- Enable the "SEO Audit" sidebar item

**Demo 2:** *"Now when we crawl, it automatically finds SEO issues. See these 15 issues? Each has a priority and specific fix."*

---

## Phase 3: AEO + GEO (Week 3)

**Checkpoint**
- [x] AEO analyzer with 10+ checks (schema, FAQ, featured snippets): 13 rules
- [x] GEO analyzer with 10+ checks (authority, citability, freshness): 13 rules
- [x] Combined analysis endpoint: `/api/analysis/full`
- [x] Individual scores for SEO, AEO, GEO (+ overall = their average)
- [x] Still NO AI costs: all rule-based

Same rule/score framework, in `analysis/aeo/` and `analysis/geo/`. **Implemented (2026-09-22).** Deviations from the
tables below: `organization-schema` and `entity-clarity` are site-level (Organization markup usually lives only on
the home page); author / publish-date / article-schema / speakable apply to editorial pages only (`na` elsewhere);
freshness is `na` without a date (publish-date already reports it); AI crawlers are split into search bots
(blocking = fail) and training bots (blocking = warn); `direct-answer` passes at 40–60 words, warns at 25–90.

### AEO rules (Answer Engine Optimization: featured snippets, voice, AI answers)

| id | pri | Check |
|----|-----|-------|
| schema-present | high | `schema.hasSchema` |
| faq-schema | high | `FAQPage` in `schema.types` or Q&A heading pattern present |
| question-headings | high | ≥ 2 headings phrased as questions (who/what/when/where/why/how/can/does…, or ending in `?`) |
| direct-answer | high | the paragraph after a question heading is 40–60 words (snippet-sized answer) |
| lists-present | medium | `content.listCount >= 1` (list snippets) |
| tables-present | low | `content.tableCount >= 1` (table snippets) |
| howto-schema | medium | `HowTo` schema on step/instructional content |
| article-schema | medium | `Article`/`BlogPosting`/`NewsArticle` for editorial pages |
| breadcrumb-schema | low | `BreadcrumbList` |
| organization-schema | medium | `Organization`/`LocalBusiness` (site-level) |
| speakable | low | `speakable` property in JSON-LD |
| concise-paragraphs | medium | `content.avgParagraphWords <= 80` |
| valid-jsonld | medium | `schema.invalidJsonLdCount === 0` |

### GEO rules (Generative Engine Optimization: being cited by ChatGPT, Perplexity, AI Overviews)

| id | pri | Check |
|----|-----|-------|
| author-present | high | `meta.author` or Person author in JSON-LD, or a byline pattern |
| publish-date | medium | `meta.publishedTime` or `datePublished` in schema |
| freshness | high | modified/published within 12 months (warn < 24 months) |
| statistics | high | numbers/percentages in text (≥ 3 data points) |
| citations | high | ≥ 2 external links to authoritative domains (.gov, .edu, known publishers) |
| quotations | medium | quoted statements / `<blockquote>` |
| content-depth | high | `wordCount >= 800` for articles |
| entity-clarity | medium | Organization/Person schema with `sameAs` links |
| about-contact-pages | medium | site has /about and /contact (site-level, from crawled URLs/links) |
| structured-sections | medium | ≥ 3 H2 sections |
| summary-tldr | low | "summary", "key takeaways" or "TL;DR" section near the top |
| llms-txt | low | `/llms.txt` exists (site-level, fetch like robots.txt) |
| ai-crawlers-allowed | high | robots.txt doesn't disallow GPTBot, ClaudeBot, PerplexityBot, Google-Extended (use `robotsParser.isAllowed`) |

### API
- `GET /api/analysis/:jobId/full` → `{ scores: { seo, aeo, geo, overall }, seo, aeo, geo }`
- `POST /api/analysis/full { url }`: single-page crawl + all three analyses

**Demo 3:** *"We now analyze for AEO and GEO too. Three separate scores."*

---

## Phase 4: AI Agent (Week 4)

**Checkpoint**
- [ ] AI generates executive summary
- [ ] AI provides prioritized recommendations
- [ ] AI identifies quick wins vs strategic tasks
- [ ] Rule-based + AI analysis combined
- [ ] Works even if the AI API fails (graceful fallback)

### Spec
- `npm install -w server openai`, env `OPENAI_API_KEY`, `REDACTED_SECRET`
- `server/src/services/ai/aiClient.js`: a thin wrapper (timeout 60s, 1 retry, JSON mode / structured output)
- `server/src/services/ai/agents/`: the "multi-agent" orchestration. Each agent is one focused prompt:
  - `auditSummarizer`: executive summary (3–5 sentences, business language)
  - `recommendationPlanner`: prioritized recommendations `{ title, why, how, impact: high/med/low, effort: low/med/high, pillar }`
  - `quickWinClassifier`: split into quick wins (high impact, low effort) vs strategic tasks
- `server/src/services/ai/orchestrator.js`: runs the agents (in parallel where independent), merges with rule results
- **Input = compact rule results** (scores, top issues, site facts), never raw HTML. Keep it under ~6k tokens
- **Fallback:** if there's no key, a timeout or bad JSON, build a deterministic summary from rule results
  (templated text; quick wins = issues with priority high + low-effort categories like meta/alt/headings).
  The response includes `source: 'ai' | 'fallback'`
- Cache AI results per job (`job.analysis.ai`) so we don't pay twice
- API: `POST /api/ai/insights/:jobId` (generate or return cached), `GET /api/ai/insights/:jobId`
- UI: "AI Insights" tab with summary, quick wins, strategic tasks, and a regenerate button

**Demo 4:** *"The AI agent generates an executive summary and prioritized recommendations, quick wins vs strategic."*

---

## Phase 5: Content Generation (Week 5)

**Checkpoint**
- [ ] LinkedIn post generation
- [ ] YouTube script generation
- [ ] Blog article generation
- [ ] Existing content optimization
- [ ] All content is keyword-optimized

### Spec
- `server/src/services/content/` with one generator per format and shared prompt builders
- Input: `{ topic, keywords[], audience?, tone?, length?, sourceJobId?/pageId? }`
- LinkedIn: hook line, 150–300 words, line breaks, 3–5 hashtags, CTA
- YouTube: title options, hook (0–15s), chapters with timestamps, script body, description, tags
- Blog: SEO title, meta description, slug, H1/H2/H3 outline, FAQ section + FAQPage JSON-LD, key-takeaways box, internal link suggestions
- Optimize existing: take a crawled page (`jobId`, `pageId`) plus its SEO/AEO/GEO issues, and return a rewritten title/description/H1, improved intro, and added FAQ
- Post-check the generated content with the Phase 2 keyword analyzer (density/placement) and return `keywordReport`
- Optional streaming via Socket.io (`content:chunk`) for long blog articles
- API: `POST /api/content/linkedin | youtube | blog | optimize`
- UI: "Content Studio" page with format picker, inputs, output with copy/download (Markdown)

**Demo 5:** *"Enter a topic and keywords and get LinkedIn posts, YouTube scripts or full blog articles, already optimized."*

---

## Direction change (2026-09-24)

Phases 1–5 built a **tool that audits any site**. From here the product becomes an **agent that operates
our own sites**: tommyandfurry.com (insurance, B2C), regtechapi.in (RegTech API, B2B developer) and
docboyz.in (financial document verification, B2B fintech).

The goal is an agent that finds ranking opportunities, writes and publishes content against them, tracks
whether AI answer engines cite us, and runs on a daily/weekly/monthly cadence without being asked.

### The constraint that shapes everything

Most of what the agent needs **cannot be derived from crawling**. The phases below are ordered by
value-per-effort of unlocking each data source:

| Data | Source | Cost |
|------|--------|------|
| Our ranking queries, impressions, position, CTR | **Google Search Console API** (we own the sites) | Free |
| Are we cited by AI engines for a query? | **Perplexity API** — `search_results` names its sources | ~$0.006/query |
| Competitor content, structure, gaps | **Our own crawler** (already built) | Free |
| Competitor ranking keywords, precise | DataForSEO / Ahrefs / Semrush | $50–200/mo |
| Publishing | Per-site repo or API | Build cost |

### Portfolio facts (checked 2026-09-24)

| Site | robots.txt | sitemap.xml | Platform |
|------|-----------|-------------|----------|
| tommyandfurry.com | ❌ 404 | ❌ missing | Not WordPress |
| regtechapi.in | ✅ 200 | ❌ 404 | Not WordPress |
| docboyz.in | ❌ 404 | ❌ 404 | React SPA |

**None of the three has a sitemap, and two have no robots.txt.** No agent sophistication compensates for a
site search engines cannot crawl properly — fix this before Phase 7 data collection starts, or the baseline
measures a handicapped site.

**They are three different businesses**, not one niche. Keyword strategy, competitors and content types
differ completely between a B2C insurance site and a B2B developer API. Every site therefore carries its own
profile (industry, audience, categories, competitors) that the agent reads — one generic prompt will not
serve all three.

---

## Phase 6: Multi-site foundation (persistence)

Everything downstream needs history and scheduling, and neither works on an in-memory store. This supersedes
the old "Weeks 7–8 MongoDB" plan — **MySQL**, because `DATABASE_URL` already points at a local MySQL and the
access pattern is key-value with JSON blobs, not document queries.

**Checkpoint**
- [ ] `store/mysqlJobStore.js` implements the same `create/get/list/update/remove` interface as `InMemoryJobStore`
- [ ] Store chosen by env, falling back to memory when the DB is unreachable
- [ ] `sites` table: domain, name, industry, audience, categories (e.g. Motor/Life/Health/Pet), competitors, publish config
- [ ] Crawls belong to a site; score history per site over time
- [ ] Pages in their own table keyed by job (a 200-page crawl is megabytes; the jobs list must not drag it)
- [ ] Promoted scalar columns (`seo_score`, `aeo_score`, `geo_score`, `overall_score`) so lists and charts never parse JSON

**Demo:** *"Three sites, each with score history since we started tracking."*

---

## Phase 7: Google Search Console (real ranking data)

The single biggest unlock, and free. Turns "we should target pet insurance" into "we rank #14 for
*pet insurance india* with 2,400 impressions at 0.8% CTR."

**Checkpoint**
- [x] Search Console API access. Done with a **service account**, not OAuth: nothing to refresh, and it works unattended
- [x] Daily pull: query, page, impressions, clicks, position, CTR
- [x] Join GSC queries to crawled pages, so a page shows what it actually ranks for
- [x] "Striking distance" report: positions 8–20 with real impressions — the cheapest wins on the site
- [x] Position and CTR trend per query

> Verify all three domains in Search Console **now**, before building this. GSC collects from the day of
> verification and cannot backfill, so every week of delay is a week of history permanently lost.

**Demo:** *"These 12 keywords sit on page 2 with real traffic behind them. Push them and here is the expected gain."*

---

## Phase 8: AI visibility tracker (the AEO/GEO answer)

Answers "which queries are we cited for by answer engines, and who beats us". Perplexity returns
`search_results` — the sources behind its answer — so asking it a question and checking whether our domain
appears is a direct, repeatable AEO/GEO rank measurement. The adapter already captures `sources`.

**Checkpoint**
- [x] Query sets per site and category, seeded from GSC queries and from the agent (suggestions are reviewed, never auto-added)
- [x] Sweep: run each query, record whether we are cited, at what position, and which domains are (weekly schedule is opt-in: it costs money)
- [x] Share-of-voice: how often we appear vs each competitor, plus a per-category cited/asked breakdown
- [x] Trend over time, and alerting when we drop out of a query we used to hold (lost / gained vs the previous sweep)
- [ ] Later: the same sweep against other answer engines for cross-engine comparison

**Cost:** ~$0.006 per query. A 50-query weekly sweep per site is about $0.30.

**Demo:** *"We are cited for 8 of 50 pet-insurance questions. Competitor X holds 31. Here are the 12 worth attacking."*

---

## Phase 9: Competitor and keyword-gap intelligence ✅ (implemented)

Competitors come free from Phases 7–8 — whoever outranks us in GSC and whoever gets cited instead of us.
Then the existing crawler does the rest at no cost.

**Checkpoint**
- [x] Discover and rank the top 10–20 competitors per site/category
- [x] Crawl them with the existing crawler; store their structure, topics and schema coverage
- [x] Content gap: topics and page types they cover and we do not
- [x] Page gap: "no FAQ page, no About, no comparison pages" — with what each should contain
- [x] Keyword gap: queries where they are cited or ranking and we are absent
- [x] Prioritise gaps by impressions (GSC) and citation share (Phase 8), not by gut feel

**Demo:** *"Competitors all have a pet-insurance claims FAQ. We do not, and it is cited in 14 of our tracked queries."*

---

## Phase 10: Autonomous content pipeline ✅ (implemented)

The Phase 5 generators already work; what changes is that **the agent chooses the topic itself** from the
Phase 9 gaps instead of asking for one. Manual fields stay for when a human wants to drive.

**Checkpoint**
- [x] One-click generate: no topic or keyword input — the agent picks the highest-value gap and explains why
- [x] Briefs carry real data: target query, current position, competitor coverage, the citations to beat
- [x] Page-gap content: "you need an FAQ page" plus a button that produces the actual page content
- [x] Technical fixes emitted as applicable code, not prose (meta tags, JSON-LD blocks, heading restructures)
- [x] **Draft → review queue → publish.** Nothing reaches a live site unreviewed (see the guardrail below)
- [x] Every draft scored by our own SEO/AEO/GEO rules before it reaches the queue

> **Guardrail: insurance is YMYL content.** Google holds money/health/insurance pages to a higher accuracy bar,
> and a wrong statement about what a policy covers carries real liability. The pipeline is built
> draft-then-approve; relaxing the gate later is a config change, and it is not reversible after publication.

**Demo:** *"One button. The agent picked the topic, wrote the article against a real ranking gap, and it is waiting for approval."*

---

## Phase 11: Publishing and scheduled autonomy

None of the three sites is WordPress, so there is no ready-made CMS API. Publishing is per-site integration —
likely a Git commit for the React sites, or a small endpoint each site exposes.

**Checkpoint** (11a 2026-10-02, 11b 2026-10-06)
- [x] Per-site publish adapter behind one interface, so each site plugs in without touching the pipeline
      (`services/publish/adapters.js`: content API, signed webhook, GitHub commit, by hand; Site → Publishing)
- [x] Scheduled playbooks: daily (GSC pull, rank alerts), weekly (AI visibility sweep, competitor recrawl,
      content drafts), monthly (full audit, strategy review). The per-site scheduler (`services/automation`) runs
      them at each task's frequency; the monthly strategy review is the agent report's month view
- [x] Alerts on ranking drops, lost citations and new competitors (the daily `alerts` task, free; plus clicks falling 30%+)
- [x] Every autonomous action logged with its reasoning, and reversible (each scheduled run is an audit row with
      the task's "why"; drafts, plans and posts wait for a person; publications can be withdrawn)
- [x] LinkedIn posts and YouTube scripts generated from the same calendar, on the same cadence (the marketing agent)

**Demo:** *"It ran all week on its own. Here is what it published, what moved, and what it wants approved next."*

---

## AI Marketing Agent (phases M1–M6)

Added 2026-10-02: a marketing module that researches, plans, creates, and (after human approval)
publishes across social, search and AI answers, then measures and improves. Social publishing goes
through Zoho Social behind a connector interface. Design, decisions and per-phase scope live in
[MARKETING_AGENT.md](MARKETING_AGENT.md).

- [x] **M1 — Foundation & brand intelligence** (migrations, identity, audit trail, brand profile, context digest)
- [x] **M2 — Research & planning** (ranked opportunities, grounded trends, ideas, campaigns, editable calendar)
- [x] **M3 — Campaign & content engine** (campaign builder, one engine over a platform registry, quality + compliance, repurposing, versions)
- [x] **M4 — Approval & social publishing** (hash-bound approvals, credential vault, Zoho Social, post by hand, scheduling, retries; roles recorded, not enforced). Zoho Social removed 2026-10-06.
- [x] **M5 — Live publishing through Zapier** (server-side Zapier connector: Facebook, Instagram, YouTube; pre-publish "final check"). Zapier removed 2026-10-06; the final check stays.
- [x] **M6 — n8n hub, dashboard & growth** (n8n connector: signed webhook out to an n8n workflow that posts, signed
      callback in with the result; inbound webhooks for metrics, leads and comments; importable n8n workflow templates;
      dashboard & targets fed by n8n/Zapier or typed in; Growth Planner)
- [x] **M7 — Postroom toolkit** (one tool registry, then: Create & viral — Viral Kit, Virality Engine, Hook Extractor,
      Humaniser, Comment Drafter, Story/Reel; Engage & leads — Reply Handler, Engagement Loop, Lead Qualifier, Lead
      Magnet, leads pipeline, Persona Builder; Plan & grow — Grid Planner, Profile Optimizer, Keyword Mapper, Social
      Profile SEO; Search & PR — Press Release, Directory Kit, Backlink Planner, crawler-verified link tracker)
- [x] **M8 — Media studio & video engine** (brand kit, drawn slides/cards/Story frames, Reels/Shorts/videos from the
      script, media agent, one-click publish, results back, Reels/Stories/LinkedIn PDF/YouTube thumbnails/Google Business,
      premium fal.ai + ElevenLabs behind a budget, AI spend ledger)
- [x] **M9 — Off-page SEO** (2026-10-08; free sources first; GA4 referral traffic and the paid competitor gap not built): see "M9 — Off-page SEO" below
- [ ] **Later — Economical media** (started 2026-10-08: kinetic word-by-word captions and the Sarvam voice are built; free music,
      2026-10-09: free AI photos through Cloudflare Workers AI and the free music library; cheaper clip models remain) (decided 2026-10-08: the senior found fal.ai too costly; ~85% of a premium Reel's
      ≈₹90 was the Veo opening clip). Free path as the default: Google Text-to-Speech (1M chars/month free on Chirp 3 HD,
      4M on WaveNet), Pixabay footage, kinetic word-by-word captions, a free royalty-free music library. Cheap extras only
      where they add real value: Sarvam AI Bulbul for Hindi/regional voices (₹30 per 10,000 chars), Cloudflare Workers AI
      FLUX schnell for AI photos (free daily allocation, ~150 images/day), Imagen 4 Fast ($0.02/image) as backup, cheap
      clip models (Wan 2.2 / Kling turbo / Seedance, ~$0.02–0.025/sec) in place of Veo; ElevenLabs dropped. CapCut (banned
      in India, no API), Canva (API needs Enterprise), InVideo (no official API) and OpusClip (repurposing only) were
      reviewed and do not fit an automated pipeline.

### M9 — Off-page SEO (free first)

Rule for this phase: free data sources; a paid source only when its impact is significant and nothing free does the job.

1. **Backlinks you have:** Bing Webmaster Tools API (GetLinkCounts / GetUrlLinks, free key; site imported from Search
   Console) plus an upload of Search Console's Links export (no API). Every discovered link is checked by our crawler
   (still there, follow/nofollow, anchor, target) and lands in the link tracker as `discovered`.
2. **Link health:** weekly re-check; new / lost / changed-to-nofollow links raise alerts (existing alerts system) and
   appear in the agent report.
3. **Authority:** Open PageRank (free: 100 domains per request) scores referring domains and prospects 0–10, so
   outreach starts with the strongest sites and the profile's strength is tracked over time.
4. **Profile:** referring domains, follow share, anchor mix (brand / exact / generic / URL), most-linked pages, links
   per month, and pages with no links that deserve some.
5. **Opportunities, free:** domains AI engines cite for our questions (from AI visibility) as priority outreach; news
   mentions of the brand from GDELT (free, no key) checked for a missing link (unlinked mentions); a NAP consistency
   check of directory listings by the crawler.
6. **Outreach pipeline:** contact, pitch from the Backlink Planner, follow-up dates and reminders in the tracker (the app
   sends nothing).
7. **Off-page card** on the dashboard and a weekly line in the report.
8. **Referral traffic (if the site has GA4):** the free GA4 Data API, through the same service account as Search
   Console, shows visits each linking site sends, which is the proof a link matters.
9. **Paid, only if decided later:** competitor link gap (needs a backlink index such as DataForSEO).

**Condensed 2026-10-05:** the marketing agent ends at **M7**, and **n8n** joins Zapier as a publishing and data hub.
The former M7–M10 are one phase built on a single tool registry (each Postroom module is a spec, not a screen).

**Revised 2026-10-03** after a meeting with the senior: the reference is **Postroom** (a Claude artifact the senior's team
built: 25 AI modules, approval queue, Zapier publishing, leads, link tracker, dashboard); every Postroom feature lands in
this app except WhatsApp/SMS/RCS messaging, which is **out of scope** for the DM agent. The goal is a demo first; scale
(n8n self-hosted hub, video/media generation, messaging, multi-tenant login) is decided after the senior sees it.
The earlier M5–M7 (PR, links, analytics) are folded into M6 and M10.

---

## Phase M10: Toolkit 2, real automation ✅ (done 2026-10-12)

(The numbers M10 and M11 were free: the old plan's M7–M10 were condensed into M7 on 2026-10-05.)

**Why.** The toolkit still behaves like a set of prompts: a person types inputs, the AI writes generic advice, and the
person does the work elsewhere. The product is an agent that needs almost no human input, so every tool is rebuilt to the
standard the Directory Kit now meets (done 2026-10-12, see M7 in [MARKETING_AGENT.md](MARKETING_AGENT.md)).

**The standard a tool must meet**

1. **Real targets, not advice.** Actual places, pages, people and posts, from a code-owned catalog or a grounded web search.
   Every link is opened by the crawler before it is shown. Never a list a model wrote from memory.
2. **Each target's own requirements, filled.** Fields, limits and rules per target (a directory's form, a platform's bio
   limit, a journalist's beat), filled from verified data. A missing fact links to where it is added, never guessed.
3. **One click to act, then tracked and verified.** Open the exact page, copy everything, mark done. The app records the
   status and confirms the outcome itself (crawler, platform data through n8n, Search Console).
4. **Long lists page and filter.** No arbitrary cap of 20; search, filters and pagination.
5. **Inputs from the app's own data** (done 2026-10-12, `tools/suggest.js`) and **runs on a schedule** (the `toolkit` task).

**Each tool against the standard** (in the recommended order)

| Tool | Today | Real automation |
|---|---|---|
| Directory Kit | ✅ Done 2026-10-12 | Catalog of 62 checked directories by country and industry, plus grounded search (city and industry); each listing's own fields within its limits; sign-up link; tracker status; crawler checks the live listing and its name, address and phone |
| Backlink Planner | ✅ Done 2026-10-12 | Opportunities from data: sites AI answers cite (visibility), unlinked mentions (the `mentions` task), resource and partner pages by grounded search, each page opened; the contact found on the page; outreach email written from that page's content; follow-ups scheduled; crawler confirms the link |
| Social Profile SEO + Profile Optimizer (merge) | ✅ Done 2026-10-12 (live read needs the n8n workflow rebuilt) | Reads each connected profile's live bio and fields (n8n / public page), scores them against the keyword, gives each platform's fields within its limits like a directory listing, and re-reads after the change to confirm |
| Reply Handler | ✅ Done 2026-10-12 (the Inbox) | An inbox of comments and DMs from n8n; a draft per item; approve, and the reply is posted through n8n; risky ones escalated |
| Lead Qualifier | ✅ Done 2026-10-12 | Runs on every inbound lead automatically (n8n lead hook): scores, writes the next message, sets follow-ups by the leads rules |
| Keyword Mapper | ✅ Done 2026-10-12 | Keywords from Search Console, AI-visibility questions and competitor gaps, with impressions; mapped to real pages (crawl) and planned posts; one click adds them to the plan |
| Humaniser, Virality Engine | ✅ Done 2026-10-12 | Run inside the content review; **Apply** writes the rewrite onto the piece (approval cleared, audited) |
| Viral Kit, Story Builder, Grid Planner, Hook Extractor | ✅ Done 2026-10-12 (Add to the plan) | Output becomes calendar items in the content engine and the media agent draws them; Grid Planner reads the account's last nine posts (n8n) before planning the next |
| Growth Planner | ✅ Done 2026-10-12 (live progress) | Real follower numbers (`socialmetrics`), weekly progress against the plan, an alert when it falls behind |
| Persona Builder | ✅ Done 2026-10-12 (recommended after 5 new leads) | Rebuilt from leads, comments and search queries when the evidence changes; proposes updates |
| Lead Magnet | ✅ Done 2026-10-12 (branded PDF; landing page draft and DM flow in n8n not built) | Builds the asset (a branded PDF checklist with the media renderer), a landing-page draft through the pipeline, and the comment-keyword DM flow in n8n |
| Engagement Loop | ✅ Done 2026-10-12 (pinned comment posted; started by the toolkit task) | Starts when a post is published (publish result): pinned comment posted where the API allows, reply reminders as tasks |
| Press Release | ✅ Done 2026-10-12 | Outlets and desks by grounded search, each page opened; wire services with their submit links and cost; coverage tracked by the `mentions` task |
| Comment Drafter | ✅ Done 2026-10-12 | Finds recent posts worth commenting on (grounded search, platform search where an API allows) with links; a draft per post; tracked |

Not possible, and said so in the app: anything that needs a person's identity or a captcha (creating accounts, posting
under a personal profile, directory phone/postcard verification). The app prepares everything up to that step.

## Phase M11: Coffee (named Scout until 2026-10-13), the AI assistant, a floating chat on every screen (✅ A1–A4 done 2026-10-12)

**As built.** `services/assistant/` (tools.js: 18 read tools; actions.js: 8 confirmed actions; prompt.js: the step schema,
`chooseLookups` prefetch, `cleanAnswer`; index.js: the loop, at most 4 lookups a turn, daily cap), migration 023
(`assistant_messages`), `/api/sites/:id/assistant` (GET, POST ask, POST act, DELETE), live steps over the socket room
`assistant:<requestId>`. Client: `lib/assistant.jsx` (`AssistantProvider`, `useAssistantFields`, `useDataChanged`) and
`components/assistant/AssistantWidget.jsx` (mounted in AppLayout; "Needs you" brief with no AI call, fill/question/action
cards, links to app screens only, sources, follow-ups; a new answer appears word by word out of a soft blur with a brand-colour glow, Copilot-style, in about two seconds, then its cards appear; "Thinking…" shimmers).
Fields registered: Brand profile (19), the Tools form, the fact, offering, persona, idea and campaign editors, the site form and the brand kit text (a dialog cannot be filled: it blocks the page behind it). A field marked `fact: true` (a fact value, a page URL, a handle, a phone) keeps a fill only when the value is in a verified fact or the person's own messages (`cleanAnswer` `known`). Spend: feature `assistant`, Settings → AI → daily cap (default $2). The assistant is named **Scout** (`ASSISTANT_NAME` and its reticle-and-spark mark in `components/assistant/ScoutMark.jsx`; the prompt introduces it by name). A field label is "Name (instructions for the model)": the card shows only the part before the bracket. A list of rows declares `columns` (name, options + `match` words, `fact`, `fallback`): `rows.js` `tidyRows` shapes every line in code whatever layout the model used, and empties a `fact` column (an objective's target) the person did not give. Comma lists of choices go through `pickChoices` ("Google Business Profile" → google_business, "Stories" → story).

**The idea (from the user).** A chat button on every screen that knows everything the app knows, answers any question and
does things. Example: on the Brand page, ask "what should I put in Positioning?" and get a ready answer to review and apply
with one click. When it cannot know (a licence number), it says so and gives an example. Because it is connected to
everything, it can act anywhere.

**How it works**

- **The widget.** A floating button at the bottom right of every screen; a side panel on desktop and a full-height sheet on a
  phone. It always knows the current screen, site and selection, and shows suggested questions for that screen.
- **Knows everything, like Claude, ChatGPT or Gemini (user, 2026-10-12).** Not just the open screen: general knowledge,
  **live web search** (Perplexity, cited; the user's "Google, everywhere"), **the website itself** (crawled pages, and any URL read
  live through the SSRF-safe fetch), **Google data** (Search Console, PageSpeed) and **everything in the app**. The brand digest
  plus what the screen registers (`useAssistantContext({ screen, siteId, selection })`) start each turn; the rest comes from
  tools, not from stuffing everything into the prompt.
- **Works with any provider.** Perplexity has no native tool calls, so the loop is structured JSON: each step the model answers
  in one schema, a tool call or a final answer. The same loop runs on Gemini, Claude or OpenAI when their keys are added.
- **Asks for what it cannot know, then uses it (user, 2026-10-12).** For a fact only the business has (a licence number), it
  shows an example and asks: "Can you give me yours? I'll save it to Brand → Facts." The answer is saved as a verified fact
  (stamped with the person's name, as Facts does), the screen refreshes, and every agent uses it from then on.
- **Tools, not a second implementation.** A server endpoint `/api/sites/:id/assistant` runs the step loop over a registry
  that maps to the existing services:
  search performance, visibility, crawls and audits, competitors and gaps, content, plan, leads, links, off-page, the
  toolkit. Each tool declares its policy level (`services/auth/policy.js`); a viewer's assistant is read-only.
- **Filling fields.** A screen registers its fields: `useAssistantFields([{ id, label, value, set, limit }])`. The assistant
  answers with a `propose_fill` card per field (the value, why, its source) with **Apply** and **Apply all**; Apply puts the
  value in the form and the person still saves (or "Apply and save" where the screen allows it). It never fills a fact
  from nothing: facts come from verified facts or the crawled site, otherwise it gives an example and says what is needed.
- **Acting.** Run a tool, start a crawl, draft a plan, write a piece, schedule: each shows a confirmation card first, uses the
  same API and role checks as the screen, and is recorded in the audit trail as the `assistant` agent. Publishing still
  needs an approval; anything destructive uses `confirmAction`.
- **Cost and history.** Every call goes in the AI spend ledger (feature `assistant`) with a daily cap in Settings →
  AI; conversations are kept per user (a migration), and a user can clear them.

**Phases**

1. **A1 Ask:** read-only answers over all data, linking to the screen where each answer lives.
2. **A2 Fill:** propose-and-apply on the Brand, Facts, Site and Settings forms.
3. **A3 Act:** run tools, crawls, plans and content with a confirmation card.
4. **A4 Proactive:** opens with what needs attention (alerts, approvals waiting, missing facts) and offers to do it.

## Phase M12: The learning loop (✅ built 2026-10-19)

The marketing agent sets its own targets, checks them, and changes course. Spec and files: [MARKETING_AGENT.md](MARKETING_AGENT.md#phase-m12-the-learning-loop-what-exists).

| Piece | Status | What |
|---|---|---|
| Predictions | ✅ | Every calendar item gets predicted views and engagement, by code, from the site's own results (targets until 3 measured posts per platform) |
| Verdicts | ✅ | Day 2 (against 70% of the prediction) and day 7: ahead / on track / behind / unmeasured |
| Lessons | ✅ | Format, evidence source, hour, hook and length against the platform's typical post; feed research ranking, the planner's prompt and posting times |
| Acting on them | ✅ | Daily (`marketinglearn`): better hour, better format, stronger topic for posts nobody approved; a second take for a post that is behind; what changed in accepted plans is written for approval |
| Posting rhythm per channel | ✅ | Brand → Channels: posts a week per platform, with a recommended cadence |
| Later | — | Hooks and lengths that work passed to the writer as examples; more posts suggested on a platform that keeps beating its typical result; LinkedIn once its metrics are read |

## Messaging agent (phases MS1–MS7)

A fourth agent beside SEO, digital marketing and calling: WhatsApp, SMS and (next) RCS through **MSG91**, per site,
industry-agnostic. **The server calls MSG91 directly, not n8n** (decided 2026-10-23: MSG91 already routes the channels,
and bulk sends and delivery reports are high volume). **One MSG91 company per site**, each with its own AuthKey, wallet,
numbers, sender IDs and invoices. As everywhere here: the model writes, code decides who, when, which channel and whether
consent exists; nothing goes out in bulk without an approval.

| Phase | Scope | Status |
|-------|-------|--------|
| 0 — Paperwork | DLT (entity, header, CTA whitelist, templates, PE-TM chain to MSG91 TM 1302157225275643280), Meta business verification + WABA, RCS agent registration | TommyAndFurry: WhatsApp live (novacred3, 917758832655, 5 Utility templates); DLT on SmartPing (PE 1701177580533375689, header NOVATF, chain active); RCS and NOVATF in novacred3 waiting on MSG91 |
| MS1 — Connection | `integrations/msg91/client.js`, `services/messaging/`, migration 038, Messaging screen: sealed AuthKey, WhatsApp template + SMS sends (record first; a timeout is `unknown`, never retried), templates read from MSG91, delivery reports and replies at `/api/hooks/msg91/:siteId/:token`, STOP/START opt-outs | ✅ Built 2026-10-27 |
| MS2 — Calling agent | AI calling → WhatsApp route `msg91`: missed-call WhatsApp + SMS (MSG91 SMS template, `##var1##` name, `##var2##` enquiry), details after a call, advisor alerts and callback reminders, each kept on the call and in Messaging | ✅ Built 2026-10-27 |
| MS3 — Inbox with AI replies | Replies become conversations; the AI drafts answers from the site's knowledge (the calling knowledge base + brand digest), code checks figures, names and disclaimers; STOP by code; "call me" goes to the calling queue; suggest-first, chosen intents automatic later. Inside WhatsApp's 24-hour window only | ✅ Built 2026-10-27 (suggest-first; automatic sending for chosen intents later) |
| MS4 — Template studio | The AI drafts templates per channel (WhatsApp categories, DLT `{#var#}`, RCS cards); code checks lengths, variables, categories; WhatsApp/RCS submitted through the API with approval tracked; DLT text to paste by hand (no API), its ID pasted back | ✅ Built 2026-10-27 (WhatsApp; RCS cards wait for RCS on the account) |
| MS5 — Bulk campaigns | Audiences from calling enquiries, panel leads or CSV; code filters consent, DND, quiet hours (promotional SMS 10:00–21:00) and Meta's marketing caps; cost estimate against the wallet; approval; throttled sending by the one scheduler with a per-run cap; idempotent per contact; reports to cost per lead | ✅ Built 2026-10-27 (panel leads come as a list; DND scrubbing is MSG91's, for promotional SMS) |
| MS6 — Journeys | Triggers (new enquiry, missed call, callback due, renewal date, unfinished website journey) into multi-step, multi-channel sequences that stop on a reply, a conversion or an opt-out | ✅ Built 2026-10-27 (enquiry, missed call, call outcome; renewal dates wait for a source of renewal data) |
| MS7 — Learning loop | As M12: code measures which template, time and channel works, and proposes changes for approval | ✅ Built 2026-10-27 (template, hours, channel, journey steps) |

Gotchas found in Phase 0: a number typed without 91 is read as another country (9665… is Saudi Arabia's 966) and refused
as a blocked prefix, so `toMsisdn` accepts only Indian mobiles and adds the 91; MSG91's WhatsApp balance is separate from
the main wallet (messages fail at ₹0 there); and an insurance broker's service calls must come from 1600-series numbers
(TRAI, from 2026-02-15), which matters for the calling agent, not for messaging.

## Open questions blocking specific phases

1. **What are the three sites built on?** docboyz.in is React; the other two are unidentified and not WordPress.
   Blocks Phase 11 only.
2. **Is Search Console verified for all three domains?** Blocks Phase 7, and every week of delay loses history.
3. **Budget for competitor keyword data?** The free path approximates via Perplexity plus crawling; DataForSEO
   (~$50/mo) is materially more precise. Changes how good Phase 9 can be, not whether it ships.

---

## Folded in from the old plan

The original Phase 6 (dashboard polish) and Weeks 7–8 (MongoDB, Docker, rate limiting) are not dropped, but
they are no longer standalone phases:

- **Persistence** moved into Phase 6 above, as MySQL rather than MongoDB.
- **Charts and score history** land with Phase 6/7, when there is finally history worth charting.
- **Recharts, `React.lazy` code-splitting (the bundle is 608 kB in one chunk), dark mode, Markdown/PDF export,
  CSV issue export** stay as UI work, done alongside whichever phase needs them.
- **PageSpeed Insights, rate limiting, Docker, integration tests** move to a hardening pass before the agent
  is allowed to publish unattended.
