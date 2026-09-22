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

## Phase 6: Dashboard (Week 6)

**Checkpoint**
- [ ] Professional dashboard with sidebar navigation (base exists)
- [ ] Score circles with animations (SVG ring, animate stroke-dashoffset, color by grade)
- [ ] Expandable issue cards with fix instructions (shadcn Collapsible/Accordion)
- [ ] Tabbed view for SEO/AEO/GEO/AI
- [ ] Content generation page
- [ ] Copy/export functionality (JSON exists; add a Markdown/PDF report and CSV of issues)

Also: Recharts (`npm i -w client recharts`) for score history and issue distribution charts, `React.lazy`
route code-splitting, dark mode toggle (tokens already defined under `.dark`), empty/loading states.

**Demo 6:** *"Here's the full dashboard. Everything in one place."*

---

## Weeks 7–8: Database + Polish

- `npm i -w server mongoose`, `MONGODB_URI`
- `store/mongoJobStore.js` implementing the same interface as `InMemoryJobStore`
  (`create/get/list/update/remove`). Pick the store via env and fall back to memory if Mongo is unreachable
- Store pages in a separate collection (`pages`, indexed by `jobId`) because jobs can exceed 16 MB with pages embedded
- Collections: `jobs`, `pages`, `analyses`, `contents`
- Google PageSpeed Insights (`PAGESPEED_API_KEY`) for Core Web Vitals on the start page
- Integration tests (supertest against the app with a local fixture site and `ALLOW_PRIVATE_URLS=true`)
- Rate limiting (express-rate-limit), request logging, Dockerfile + docker-compose (api, client, mongo)
- Optional auth/workspaces if needed for production
