# AI Marketing Agent

A module of RankScope that runs a business's marketing across social media, search and AI answers:
**Research → Plan → Create → Quality check → Human approval → Publish → Measure → Improve.**

Nothing is published without human approval. The agents decide *what* should be done; controlled
backend services do it. Credentials never reach a model.

The platform is used by several businesses, so the marketing agent is per **site** (one site = one
business) and nothing in it is specific to an industry. Compliance rules, banned claims and disclaimers
are data a business enters, never code.

## Decisions (2026-10-02)

| Decision | Choice | Why |
|---|---|---|
| Identity | The reverse proxy authenticates; the app records the username (`IDENTITY_MODE=basic` reads it from Apache's Basic auth header). | No login exists. Approvals need a name now; in-app login comes before approvals carry legal weight (Phase M4). |
| Brand scope | One brand per site. | Each site is a different business, and the product will serve other businesses. |
| Schema changes | Numbered migrations (`server/src/store/migrations/NNN_name.sql`, runner in `store/migrate.js`). `schema.sql` stays as the baseline. | Production data must change by migration, and later phases need real columns. |
| Blog / website content | Marketing items for blog or website link to the existing `drafts` pipeline and publish through it. | The draft scorer, fact gate and content API already exist; a second pipeline would drift. |
| Social publishing | Zoho Social behind a connector interface (`server/src/integrations/zoho-social/`), added in M4. Direct platform APIs can be added beside it. | Avoid rebuilding social publishing. The plan may change, so nothing outside the connector knows about Zoho. |

## Architecture

```
                 Marketing orchestrator — sequences agents, records proposed actions
   Brand intelligence · Research agent · Planning agent · Content agent · Quality/compliance agent
                 reads ▲ existing: sites, focus, competitors + gaps, GSC, visibility, crawls, drafts
                                         │
                       Approval engine (state machine + audit trail)
     DRAFT → AI_REVIEW → PENDING_APPROVAL → APPROVED → SCHEDULED → PUBLISHED   (FAILED / REJECTED / CANCELLED)
                                         │ only APPROVED, and only if the content still matches the approved hash
                       Publishing engine (attempts, retries, idempotency)
            integrations/website (wraps publish/)  ·  integrations/zoho-social  ·  direct APIs later
                                         │
           services/automation TASKS (the one scheduler): plan, dispatch, poll status, pull metrics
```

Rules that hold in every phase:

- **Approval is bound to content.** An approval records a hash of what was approved; publishing refuses
  when the current content no longer matches. Editing after approval sends it back for approval.
- **The model only proposes.** Agents return proposed actions. The approval engine and backend services
  change state and call connectors.
- **Credentials live in an encrypted vault** (AES-256-GCM, key from env) and are decrypted only inside
  `integrations/*`. They never appear in prompts, logs, audit rows or API responses.
- **Precise publishing times are delegated.** Approved posts go to the connector with their scheduled
  time. The 15-minute automation tick only dispatches and polls; no second scheduler.
- **Connectors declare capabilities.** Zoho Social's API covers publishing, scheduling, media and
  published-post metrics; its docs do not mention comments, messages or reviews, so engagement (M5)
  will likely need direct platform APIs. The app asks a connector what it can do, never assumes.
- **Every marketing AI call counts toward the site's monthly spend cap.**

## Phases

| Phase | Scope | Status |
|---|---|---|
| M1 — Foundation & brand intelligence | Migrations, identity, audit trail, brand profile / offerings / personas / verified facts, brand context + digest, "Draft from website", Brand screen | ✅ Done |
| M2 — Research & planning | Research agent (GSC, visibility, gaps, Perplexity trends, seasonal calendar), ideas, campaigns, weekly plan + calendar the user can edit | ✅ Done |
| M3 — Campaign & content engine | Campaign builder (goals, brief, dated content plan), one content engine over a platform spec registry (social posts, carousels, Reels/Shorts/video scripts, stories, LinkedIn articles, YouTube, Google Business, landing pages; blogs through the drafts pipeline), hashtags, repurposing, the quality & compliance review, versions | ✅ Done |
| M4 — Approval & social publishing | Approval engine and inbox (review/edit/regenerate already exist), in-app roles, credential vault, Zoho Social OAuth (data-centre aware), channel sync, scheduling, publishing engine with retries and history | Next |
| M5 — PR & outreach | Relevant publications (seeded from the publications answer engines cite), PR angles, media lists (public contact pages; no scraped emails), personalised pitches through approval, outreach tracking | |
| M6 — Off-page SEO & link acquisition | Relevant sites, guest-post and resource-page opportunities, outreach content, acquired backlinks verified by the crawler (follow/nofollow, still live). A backlink index (e.g. DataForSEO) is a budget decision | |
| M7 — Analytics & continuous optimisation | Campaign and per-post metrics, backlinks, referral traffic, conversions; recommendations fed into the next plan | |

The plan was revised on 2026-10-02 to seven phases. Engagement (comments, messages, reviews, leads) from the
first plan is not in it; it is deferred, not built.

## Phase M3: what exists

**Campaign builder** (`services/marketing/campaigns/`): an objective, up to five measurable goals (metric + target),
dates (≤ 92 days), channels, an offering and an audience in; a brief out — key message, audience insight, proof
points (only what the brand can show), hooks, call to action, whether a landing page is needed — plus a dated
content plan sized to the brand's cadence (3–20 pieces, awareness → consideration → conversion). `cleanCampaign`
(pure) keeps pieces on the campaign's channels and dates and adds the landing page the brief asks for. The pieces
become dated backlog ideas; the weekly planner schedules a dated idea only in its own week.

**Content engine** (`services/marketing/content/`)

| File | What |
|---|---|
| `platforms.js` | The registry: 21 platform/formats, each with its JSON schema, rules, limits, aspect ratio, editable fields, and how it renders. `route: 'draft'` (blog/website articles) goes through the existing drafts pipeline instead. A test asserts every format the planner can schedule has a spec. |
| `engine.js` | One prompt builder and one call for every platform. Then code: **required disclaimers appended verbatim**, **verified facts fill `[[tokens]]`**, hashtags normalised and capped (the brand tag kept), media given the platform aspect ratio. |
| `index.js` | Writing is queued (`generating` rows, one background worker, the screen polls; a row orphaned by a restart becomes `failed`). Write an accepted plan or one of its posts, a campaign's plan, one ad-hoc piece, or repurpose a piece or a published article. Edit (a new version, re-reviewed), regenerate with an instruction (previous status restored if it fails), delete, versions. Blog articles become drafts in the content pipeline, whose review queue is their approval. |

**Quality & compliance review** (`services/marketing/quality/`): deterministic rules, not a second model — banned
terms and claims (fail), required disclaimers (fail), platform limits (characters, hook, title, hashtags, slides,
video seconds, X thread), stock phrases (shared with `voice.js`), emoji policy, missing call to action, facts still
to supply and unsourced figures (warn). Landing pages are also scored by the SEO/AEO/GEO page rules and `voice.js`.
A piece that fails gets one rewrite, instructed with the fixable findings, kept only if it scores better. Passing →
`pending_approval`; failing → `draft` ("Needs changes").

**Rules worth knowing:** content is written from **accepted** plans only, including campaigns the planner proposed
(a built campaign can be written directly); a campaign piece already written is linked, not rewritten, when its week
is planned; spend from content and campaign builds counts toward the monthly cap (articles once, through `drafts`).

**API** (under `/api/sites/:id/marketing`): `POST /campaigns/build`, `POST /campaigns/:id/write`,
`POST /plans/:planId/write { itemId? }`, `GET /content/formats`, `GET|POST /content`, `POST /content/repurpose`,
`GET|PATCH|DELETE /content/:id`, `POST /content/:id/regenerate { instruction? }`, `GET /content/:id/versions/:versionId`.

**Client:** `/marketing/:siteId/content` (list with filters and live progress; a dialog with Preview, an Edit form
generated from the spec, AI review, History; Regenerate, Repurpose, Copy, Delete). Campaigns gained "Build with AI",
goals, the brief, Write content and View content. Accepted plans gained "Write this week's content" and a
per-post "Write this post"; written posts are marked on the calendar.

**Verified live on 2026-10-02 (Tommy & Furry):** a two-week campaign for dog-insurance enquiries ($0.027) whose
proof points came only from the brand profile and which explicitly refused to promise claim settlement; its 7 pieces
(landing page, two carousels, a Reel, a LinkedIn video, a Story, a LinkedIn post) all passed the review, for
$0.221 in total — the landing page ($0.066) and a Reel that was rewritten once ($0.052) cost most. The run found
two real faults, both fixed: captions repeated the call to action that `cta` adds again, and the length check
counted a video's spoken script against its caption limit.

## Phase M2: what exists

**The split that shapes it: the AI decides *what*, code decides *when*.** The research agent ranks evidence,
the planning agent picks ideas from it, and a pure scheduler puts them on days. A person edits and accepts.

**Research agent** (`services/marketing/research/`)

| File | What |
|---|---|
| `seasonal.js` | Pure. Fixed and rule-based observances plus seasons, each tagged (`pet`, `health`, `finance`, `compliance`…). A business gets the moments whose tags match its own vocabulary (industry, categories, offerings), in its market. Lunar-calendar festivals are deliberately absent: their dates come from grounded research with a source, never a guess. |
| `trends.js` | Perplexity only (`generateJson({ provider: 'perplexity' })`), whatever `AI_PROVIDER` is. A trend is kept only when a URL it cites is among the pages the engine actually retrieved; a dated event only inside the window. Every dropped item is recorded with its reason. No key → skipped with a reason, never guessed. |
| `opportunities.js` | Pure. Search demand, striking distance, lost/near-miss AI citations, competitor gaps, published articles (repurpose), calendar moments and trends → one 0–100 ranked list with reasons. One subject from two sources merges; the focus category tilts (+10 / ×0.7); `topicsToAvoid` are excluded *and listed*; `topicsToPrioritize` +10. |
| `index.js` | `runResearch(site, { includeTrends })` stores the whole run (signals, trends, opportunities). Free unless trends are included (~$0.012 on sonar-pro). |

**Planning agent** (`services/marketing/planning/`)

| File | What |
|---|---|
| `planner.js` | `planWithAi` asks for ideas + up to 3 campaigns; `cleanPlan` (pure) drops an idea that names no real opportunity or repeats earlier work, corrects platforms/formats, maps persona/offering names to ids, drops campaigns no idea joined. `evidencePlan` (pure) builds a plain plan with no model. |
| `schedule.js` | Pure. Posts spread across Mon–Sat by cadence (3/week → Mon, Wed, Fri), high priority first, a dated idea in the run-up to its date, no platform twice a day when avoidable. Default times per platform until M6 learns real ones. |
| `inputs.js` | Pure validation for plans, items, ideas, campaigns. A plan always starts on a Monday and never in a past week. |
| `index.js` | `generatePlan`: research (the newest within 7 days, or a fresh *free* run) → backlog ideas first → planner (AI or evidence) → schedule → store, audited. Also accept/reopen/archive/delete, calendar items, ideas, campaigns. |

Rules worth knowing:

- **One live plan per week.** A second draft for the same days is refused unless `replace: true`, which archives the
  old draft (never deletes it). An accepted plan can only be replaced after it is reopened.
- **Work is never silently lost.** Removing a calendar item returns its idea to the backlog; deleting a plan returns
  hand-added ideas to the backlog; deleting a campaign keeps its ideas.
- **Moments that are over by the plan's start never reach the planner** (`stillAhead`): research looks ahead from
  the day it ran, a plan may start days later.
- **Automation:** `marketingplan` task (weekly, **off by default**) researches with trends and drafts next week's plan
  unless one exists. Research and planning spend count toward the site's monthly cap.

**API** (under `/api/sites/:id/marketing`)

| Method | Path | |
|---|---|---|
| GET · POST | `/research` | runs (summaries) + `trendsConfigured`; POST `{ includeTrends? }` runs the agent |
| GET | `/research/:runId` | a whole run |
| GET · POST | `/plans` | list (+ platform formats and default times); POST `{ weekStart?, weeks? (1–4), researchRunId?, replace? }` |
| GET · PATCH · DELETE | `/plans/:planId` | plan + items + ideas + campaigns + research; PATCH `{ status: accepted\|draft\|archived, summary? }` |
| POST · PATCH · DELETE | `/plans/:planId/items[/:itemId]` | calendar entries (date, time, platform, format, title, notes, status) |
| GET | `/calendar?from&to` | items across plans that are not archived |
| GET · POST · PATCH · DELETE | `/ideas[/:ideaId]` | POST adds to the backlog; PATCH `status` may only be `backlog` or `rejected` |
| GET · POST · PATCH · DELETE | `/campaigns[/:campaignId]` | |

**Client:** `/marketing/:siteId/plan` (`pages/MarketingPlanPage.jsx`): Calendar (week grid, post editor with
"why this post"), Ideas (backlog first), Campaigns, Research (opportunities, verified trends and what was dropped,
calendar moments). Brand gained market and time zone.

**Verified live on 2026-10-02 (Tommy & Furry):** free research found 23 opportunities; trend research ($0.012) kept
one trend — IRDAI's proposed distribution reset, sourced to Reuters, All India Radio and CNBC-TV18 — and dropped 3
it could not support. The AI plan ($0.021) put an IRDAI explainer on LinkedIn, a dog-cover checklist carousel on
Instagram and a comparison guide on the blog, each traced to its evidence, labelling the IRDAI paper "a proposal,
not a final rule" and refusing to rank insurers or claim "cheapest". It also used World Animal Day (4 Oct) as a hook
in a week starting 5 Oct, which is what `stillAhead` now prevents.

## Phase M1: what exists

**Server**

| Path | What |
|---|---|
| `store/migrate.js`, `store/migrations/` | Migration runner (ordered, checksummed, `GET_LOCK`-serialised) and migrations 001–003 |
| `store/userStore.js`, `middleware/actor.js` | Users recorded on first sight; `req.actor` on every `/api` request except `/api/public` |
| `store/auditStore.js`, `services/audit/` | Append-only audit trail; `recordEvent()` never throws and redacts secret-looking keys |
| `store/marketingStore.js` | Profile, offerings, personas, facts |
| `services/marketing/brand/profile.js` | Pure validation + completeness |
| `services/marketing/brand/index.js` | Reads/writes with audit; `withBrandTerms(site)` |
| `services/marketing/brand/context.js` | `buildBrandContext(site)` joins the brand to audit, GSC, visibility and gaps; `brandDigest()` is the ≤6,000-char prompt block every later agent uses |
| `services/marketing/brand/suggest.js` | Reads home + about pages and suggests a profile; saves nothing |
| `controllers/marketingController.js`, `routes/marketingRoutes.js` | `/api/sites/:id/marketing/*` |

**API** (all under `/api/sites/:id/marketing`)

| Method | Path | |
|---|---|---|
| GET | `/brand` | profile, offerings, personas, facts, tracked competitors, completeness, form options |
| PATCH | `/brand/profile` | any subset of `summary, positioning, voice, objectives, contentPreferences, compliance, brandTerms`; bumps `version` |
| POST | `/brand/suggest` | suggestions from the website, never saved |
| POST · PATCH · DELETE | `/brand/offerings[/:offeringId]` | `category` must be one of the site's categories |
| POST · PATCH · DELETE | `/brand/personas[/:personaId]` | |
| PUT · DELETE | `/brand/facts/:key` | key uses the `[[token]]` grammar; `verified: true` stamps the user; changing the value clears it |
| GET | `/context` | `{ context, digest, digestChars }` |
| GET | `/audit?limit=` | the site's audit trail |

Plus `GET /api/me` (the current actor).

**Client:** `/marketing/:siteId/brand` (`pages/MarketingBrandPage.jsx`, `components/marketing/*`), a Marketing
group in the sidebar, and the current user in the topbar.

**Also delivered with M1**

- **Live-on-website check for published articles.** `services/publish/liveCheck.js` fetches the
  article's real URL and records `live | mismatch | missing | removed | still_live | error`. A 200 that
  does not show the article's title is `mismatch`, not live. It runs 10–90s after a publish or
  withdrawal, daily as the `livecheck` automation task, and on demand. UI: a Published tab on the
  pipeline, a status line on published drafts, and a banner on the draft page.
- **Audit events on the existing pipeline**: draft generate, approve/reject/reopen, delete, fill facts,
  publish (including refused publishes), withdraw.
- **Brand split fix**: `brandKeysFor` used the domain's first label, so `new.tommyandfurry.com` read as
  the brand "new" and "tommy and furry" became a non-brand search. It now uses the registrable name
  and the brand's other names.

**Known follow-ups**

- Brand terms reach the Search Console screens and the brand context. The competitor gap queue and
  visibility suggestions still use domain + name only.
- Verified facts do not yet auto-fill a draft's `[[tokens]]`. Planned for M3 because it touches the
  existing publish path.
