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
| Approvers (2026-10-03) | Anyone signed in through the proxy may approve; an anonymous request may not. No in-app roles are enforced yet (`users.role` is recorded). | One small team today. Every decision is stored with the person, the version and the content hash, so roles can be enforced later without losing history. |
| Social publishing | A connector interface (`server/src/integrations/`). Zoho Social (M4) and Zapier (M5) were built behind it; since 2026-10-05 **n8n** is the one route, and the other two were removed on 2026-10-06 (git history, last present in commit `cf1de84`). | The plan changed twice; nothing outside a connector knows about its service, so swapping one cost nothing elsewhere. |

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
            integrations/website (wraps publish/)  ·  integrations/n8n  ·  integrations/manual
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
- **Connectors declare capabilities** (schedule, publish now, cancel, status, media, metrics). The app asks a
  connector what it can do, never assumes.
- **Every marketing AI call counts toward the site's monthly spend cap.**

## Phases

| Phase | Scope | Status |
|---|---|---|
| M1 — Foundation & brand intelligence | Migrations, identity, audit trail, brand profile / offerings / personas / verified facts, brand context + digest, "Draft from website", Brand screen | ✅ Done |
| M2 — Research & planning | Research agent (GSC, visibility, gaps, Perplexity trends, seasonal calendar), ideas, campaigns, weekly plan + calendar the user can edit | ✅ Done |
| M3 — Campaign & content engine | Campaign builder (goals, brief, dated content plan), one content engine over a platform spec registry (social posts, carousels, Reels/Shorts/video scripts, stories, LinkedIn articles, YouTube, Google Business, landing pages; blogs through the drafts pipeline), hashtags, repurposing, the quality & compliance review, versions | ✅ Done |
| M4 — Approval & social publishing | Hash-bound approval engine, credential vault, connector interface, Zoho Social (OAuth, data-centre aware, channel sync, schedule/publish/cancel/status), post by hand, image attachments, publishing engine with retries and history, Marketing → Publishing | ✅ Done (Zoho not yet run live) |
| M5 — Live publishing through Zapier | Server-side Zapier connector via Zapier MCP (Facebook Page post/video, Instagram photo/carousel/Reel, YouTube upload); the app holds scheduled posts for Zapier; video attachments; the final check before approval (keywords, hashtags, hook; reach scored by code; no new figures or names) | ✅ Done (live post waits on Zapier accounts) |
| M6 — n8n hub, dashboard & growth ✅ | n8n connector behind the connector interface (signed webhook to an n8n workflow that posts; signed callback with the result), inbound webhooks for metrics, leads and comments, importable n8n workflow templates; dashboard & targets (followers, views, likes, watch time, posts against target, monetisation readiness) fed by n8n/Zapier or typed in; Growth Planner | Next |
| M7 — Postroom toolkit | One tool registry (a spec per tool, like `platforms.js`); outputs go to the leads/link records or the brand. Create & viral, Engage & leads (with a leads pipeline), Plan & grow, Search & PR (with a link tracker the crawler verifies) | ✅ Done |

| M8 — Media studio | The agent makes the pictures: a brand kit per site (logo, colours, fonts, footer line), carousel slides and post cards drawn by code from the approved words (HTML → headless Chrome → JPEG), free Pixabay photos (only the chosen one is downloaded and kept), uploads from the computer (PNG/WebP kept as JPEG for Instagram). Results back from the platforms: a daily metrics run through n8n (followers; each recent post's likes, comments, shares, views on Facebook, Instagram, YouTube) fills Performance. The video engine: Reels, Shorts and YouTube videos from the script (Google voice in the brand kit's language, Pixabay footage, captions, logo, end card; ffmpeg), the media agent that makes a piece's media as soon as it is written, and Approve & publish in one click. Premium (paid, within each site's monthly budget): AI photos and an AI opening clip (fal.ai), the ElevenLabs voice and background music | 🟡 Built (2026-10-07); waits for the Text-to-Speech API, and the fal.ai and ElevenLabs keys |

| M12 — The learning loop | A prediction per planned post (by code, from the site's own results), judged at day 2 and day 7; lessons (format, evidence source, hour, hook, length) feed research ranking, the planner's prompt and posting times; every day the agent moves, reformats or re-topics posts nobody has approved and adds a second take for a post that is behind, then writes what it changed for approval. Posts a week **per channel** (Brand → Channels) | ✅ Built (2026-10-19); waits for measured posts |

Condensed on 2026-10-05: the agent ends at M7; n8n becomes the publishing and data hub (Zapier and Zoho removed 2026-10-06).

## Phase M12: the learning loop (what exists)

Asked for on 2026-10-19: "it should see trends, searches, competitors and previous post analytics, make every day better,
achieve the metrics it predicted, and if not, immediately work on it." The user chose the agent **re-plans and drafts on its
own; every piece still waits for a person's approval**, and trend research **daily**.

**Research → Predict → Publish → Check → Learn → Adjust → Write**, once a day (Automation task `marketinglearn`, "Improve
marketing every day", **on by default** although it spends (`startsOn`, the user's decision on 2026-10-19), daily, and a person can turn it off; it skips a site with no channels on the Brand screen; ~$0.06 a run), or Performance → The agent's targets → Run now.

| File | What it does |
|---|---|
| `learning/forecast.js` | Pure. `postOutcomes` (published pieces + their newest post metrics + traits: format, evidence source, hour slot, hook, length), `buildModel` (each platform's typical post = median of its measured posts; a multiplier per trait value relative to it, needing `MIN_SAMPLE` = 3 posts and shrunk by n/(n+4), clamped 0.4–2.5), `predict` (typical × format, source and slot multipliers, total clamped 0.3–3; the Performance targets until a platform has 3 posts), `judge` (day 2 against 70% of the prediction, day 7 against all of it: ahead ≥ 1.2, on track ≥ 0.8, else behind; no numbers is `unmeasured`, never "behind"), `findings` (lessons in words, 20%+ difference only), `bestTimes`, `sourceLifts`, `bestFormat`, `scoreboard` |
| `learning/adjust.js` | Pure. `proposeChanges`: **topic** (a source doing ≤ 70% of typical, swapped for the strongest unused research opportunity; never a person's own idea), **format** (≤ 80% while another the platform takes does ≥ 115%), **time** (the platform's best measured hour), **recovery** (a post behind at day 2, on a topic scored ≥ 50: a second take in the best format on the next free day of an open plan, at most 2 a run, once per post). `editability` is the only place that decides what may be touched: never a past day, an archived plan, or a piece scheduled/publishing/published; format and topic only while nothing usable is written (a piece in the approval queue keeps its brief; only its time moves, which is not in the approval hash). At most 6 changes a run |
| `learning/model.js` | Reads the history (`loadHistory`), `learnedFor` (the model, lesson lines, best times, source lifts; never throws), `forecastItems` (one forecast per calendar item, refreshed daily until the post is out, then frozen) |
| `learning/index.js` | `runLearning`: `freshResearch` (today's research is reused, never bought twice; the weekly `marketingplan` task uses it too), `checkForecasts`, refresh forecasts, `proposeChanges`, `applyChanges` (through `updateItem` so each change is audited; replacement topics from the planner, else the evidence), `writeAhead` (writes what it changed in **accepted** plans, plus anything in an accepted plan due within 3 days, at most 10 a run; a draft plan is still a proposal and is not written). Each run is stored in `marketing_loop_runs` with its findings, checks and changes in words. `getLearning` feeds the screen |

Where the lessons go: `rankOpportunities({ sourceLifts })` scales an opportunity by what posts from its source got (and says
so in its reasons); the planner's prompt gets a "Measured on this audience" section; `scheduleIdeas({ times })` uses the
learned hour per platform. Tables: `marketing_forecasts`, `marketing_loop_runs` (migration 027).

**Posting rhythm per channel** (`contentPreferences.postsPerPlatform`, e.g. `{ instagram: 7, facebook: 5, blog: 1 }`, max 21
each): the single "posts per week" was a total across every channel (3 by default), so a plan gave each platform less than
one post a week while the business's agency posts daily on one. `cadenceSlots` gives each channel its own slots, staggered so
channels do not share days; an idea for a full channel moves to one with room (`moved`, its format re-chosen); a plan with
more than 25 ideas is planned one week per AI call (`planInBatches`). Brand → Channels offers "Use recommended"
(`RECOMMENDED_CADENCE`), never applied on its own: every post is a writing call and a person's approval.

## Phase M6: n8n (what exists)

```
 RankScope ──POST publish event──────────────▶ n8n workflow (your server, N8N_URL + the site's webhook path)
   │   header X-RankScope-Secret                  Webhook (Header Auth) → ping? → Switch on platform
   │                                              → Facebook / Instagram / LinkedIn / X / YouTube node
   │◀── { ok, externalId, url } ─────────────────  → Respond to Webhook
   │    or { accepted } … later POST /api/hooks/n8n/:siteId/result
   │
   │◀── POST /api/hooks/n8n/:siteId/metrics   (followers, views, likes, watch minutes; per post)
   │◀── POST /api/hooks/n8n/:siteId/lead      (stored for the leads pipeline, M7)
   │◀── POST /api/hooks/n8n/:siteId/comment
```

Approval, the content hash, scheduling (the app holds the time), retries, history and the final
check are the same as for every connector; n8n only replaces the last step. n8n's social nodes sign in with the
business's own developer apps (Meta, LinkedIn, X, Google), which is the price of not paying per task.

**Several accounts per platform.** A connection lists the accounts its workflow posts to (several Facebook Pages,
LinkedIn profiles…, each with its platform ID). A piece is approved once and scheduled to any or all of them; each
destination is a delivery with its own status, retry and link, and the piece's status is their summary. The workflow
reads `account.targetId` from the event; for Facebook it fetches that Page's token with one "Meta access token"
credential, so adding a Page is a line in RankScope. Other platforms are reached by repurposing the piece.

## Phase M7: the toolkit, leads and links (what exists)

**Directory Kit, rebuilt (2026-10-12)** (`services/marketing/directories/`). `catalog.js` is a code-owned list of 62
directories (maps, social, reviews, company databases, software/API, India, US, UK, AU, CA, UAE, industry ones such as the
IRDAI register), each with its real sign-up page (all opened live when added; a 403 is bot protection), regions, industry
words, tier, cost, how it verifies, the fields its form asks for, its limits and rules. `plan.js` (pure) matches them on
the market and on what the business is (industry, categories, offering names, keyword: never the summary, which mentions
hospitals and vets), fills every field from verified facts (`brandFacts`; a missing one is marked, never guessed), and fits
the written text to each directory's own limit and rules (`fitText`: `noUrls`/`noPhone` removed for Google). `discover.js`
asks Perplexity twice (local and city directories using the city from the address, and industry/B2B ones), drops spam,
known and own domains, and keeps a page only if the crawler can open it. The tool's `prepare` step (new in `runTool`) runs
discovery before the one writing pass, which writes only words: a description per distinct limit, taglines, a category
per directory, services and keywords. Result version 2: the screen (`DirectoryKit.jsx`) pages 15 at a time with search
and filters, reads the status live from the link tracker, and each listing has Open sign-up page, copy per field and copy
all, Mark submitted, and the listing's link, which the crawler opens at once (link and name/address/phone check). First
live run for TommyAndFurry: 34 directories (21 known, 13 by search near Pune), $0.02.

**Backlink Planner, rebuilt (2026-10-12)** (`services/marketing/backlinks/`, M10 step 2). Four real sources in `plan.js`
`assembleCandidates`, one row per site, the easiest source winning: unlinked mentions already in the tracker, sites AI
answers cite (`aiCitedSources`) minus **tracked competitors** (the Competitors screen decides, never a model: asked to name
rivals, the model dropped Indiatimes and Moneycontrol), three grounded searches run together (resource pages,
associations and awards; guest-article and podcast pages; news outlets and journalists covering the industry), and the
journalist-request platforms in `platforms.js` (checked live; Help a B2B Writer is now MentionMatch). `page.js` opens up to
45 pages, mentions and search first: title, snippet, contact emails (an editor ahead of the general inbox, service
inboxes last, placeholders and invisible characters dropped, text glued after an address cut back to its real ending),
the contact and contributor-guidelines pages (the contact page is opened when the page shows no email), and whether it
already links. Gone pages (404/410/5xx) are dropped; a 403 stays (bot protection). Strength is Open PageRank, cached. The
one writing pass writes an email per page from that page's title and snippet. The screen (`BacklinkPlanner.jsx`, shared
`TrackerKit.jsx` with the Directory Kit): paged list, source and contact filters, **Email it** (mailto with the subject and
body filled), Mark contacted (submitted, follow-up in 7 days), the link's page to check, and **It's a competitor** (adds it
to Competitors; left out of every run from then on). A resource page or a mention is saved with its URL so the weekly
link check marks it live when the link appears. First live run: 27 opportunities, 9 with an editor's email, $0.03.

**Social Profile SEO, rebuilt; Profile Optimizer merged into it (2026-10-12, M10 step 3).** The daily results collection
now also reads each account's profile through n8n (workflow.js: Facebook Page name/about/description/website/phone/emails/
category/address/link, Instagram name/username/biography/website, YouTube snippet + brandingSettings keywords;
`readMetricsAnswer` returns `profiles`; `collectResults` keeps the latest on the connection as `settings.n8n.profiles`). A
workflow advertises it with the `profiles` feature (one-click setup sets it): **rebuild the workflow** for live profiles.
`GET /marketing/profiles` and `POST /marketing/profiles/refresh` (Check again). `profiles/platforms.js` (pure) holds each
platform's fields, limits and edit link, `checkProfile` (the score, by code: brand in the name, the keyword, a link to the
site, the room used, one call to action, a contact) and `fitField` (the model does not count: keyword lists lose whole
keywords, names end on a whole word, bios on a whole sentence). Website, phone and email are the brand's facts, never the
model's. The screen (`SocialProfiles.jsx`) shows live beside suggested, before → after scores, Open settings, and a field
turns "Live" when the re-read matches. LinkedIn, X and Google Business are compared by eye until their APIs are connected.
18 tools now (Profile Optimizer's spec stays only for its stored runs).

**M10, the rest (2026-10-12).**
- **Inbox** (`services/marketing/inbox/`, migration 022 `marketing_inbox`): the daily results collection also returns new
  comments (Facebook and Instagram post reads take `comments.limit(25)`, YouTube one `commentThreads` call per channel; the
  brand's own comments are left out) and the `comment` hook pushes more; `readComment` (pure) sets risk and flags by words
  (legal/abuse high, complaint medium, spam dismissed at once). `draftReplies` writes a public reply, a private follow-up and,
  for high risk, an escalation note only, ten per AI call. **Approve & reply** (an approver's, `policy.js`) posts through the
  workflow's new reply branch (event `reply`; Facebook with the Page token, Instagram `/replies` or `/comments`, YouTube
  `comments`/`commentThreads`), claimed with `updateIf`; a failure is kept, never retried on its own. Elsewhere: copy and "I
  replied". New features on a rebuilt workflow: `comments`, `replies`. Shown at the top of Tools → Reply Handler.
- **Lead scoring**: `qualifyNewLeads` runs the Lead Qualifier on every lead with a message and no intent, writing segment,
  intent, need, next message and red flags onto the lead; a hot one gets its follow-ups planned. Tools → Lead Qualifier.
- **The `inbox` scheduler task** (off by default): drafts replies and scores leads daily.
- **Keyword Mapper** (`keywords/index.js`): measured keywords only (Search Console 90 days, uncited AI questions, keyword
  gaps); the model adds intent and placement and hashtag sets (sized to each platform). Action: top 10 into Brand → topics.
- **Humaniser and Virality Engine**: a hidden `piece` field (kind `piece`) carries the draft a text came from; **Apply**
  writes the rewrite into the body field that holds the original words (`applyRewrite`), refusing if the piece changed.
- **Viral Kit, Story Builder, Grid Planner, Hook Extractor, Lead Magnet**: **Add to the plan** (`ideas.js` `ideasFromRun`, pure)
  makes backlog ideas in a format each platform takes.
- **Growth Planner**: `growthProgress` (pure) and `GET /tools/runs/:id/progress`: followers now against a line to the low end
  of the 90-day range (within 15% on track; under 7 days too early).
- **Persona Builder**: recommended again after 5 new leads since the last build.
- **Lead Magnet**: a sixth section, the giveaway itself; **Make the branded PDF** (`magnetDoc.js`, `renderDocumentPdf`, stored
  with `storePdf`, linked in the toast).
- **Engagement Loop**: **Post the pinned comment** on the published post through the same reply branch (`postFirstComment`).
- **Press Release** (`pr/index.js`): two grounded searches for outlets, each page opened for a contact (`readTarget`), Email
  the pitch (mailto), and `WIRES` (checked live).
- **Comment Drafter** (`comments/index.js`): with no post pasted, it finds recent public conversations (grounded search,
  tracked competitors left out) and writes 2–3 options each. A tool's `schema` may now be a function of its inputs.

**The toolkit fills itself in (2026-10-12).** `tools/suggest.js`: `gatherSignals(site)` loads the brand context, ideas,
content pieces, inbound comments, leads, links, targets, brand kit and earlier runs; `prefillTool` (pure) returns
`{ values, sources, missing }` per tool and `recommendTools` (pure) ranks the tools whose required fields are all filled
and that have something new (never the same input twice; periodic tools wait 30–90 days). `GET …/marketing/tools` returns
them; the `toolkit` scheduler task runs the top 3 and applies actions marked `auto: true` (link tracker only).


**Tools** (`services/marketing/tools/`): 19 specs, each fields + context + schema + prompt + a code `finish`. Most
answer in the shared sections shape (`sections.js`); Humaniser, Virality Engine, Story Builder, Grid Planner, Persona
Builder, Lead Qualifier, Directory Kit and Backlink Planner have their own shapes and screens. Writing tools carry the
house style (`style.js` `HUMAN_STYLE`) and code checks it (`humanTells`). **No tool's score comes from the model:**
the Humaniser counts phrases, the Virality Engine runs `reachScore`. Actions write elsewhere (`ACTIONS` in
`tools/index.js`): leads, links, brand personas, the follower target.

**Leads** (`services/marketing/leads/`): from the Lead Qualifier, n8n's lead hook or by hand; one person (same phone,
email or handle) is one lead. Nothing is sent by the app: follow-ups are drafted messages a person sends and marks
sent. The model plans; `rules.js` decides when (10:00–21:00 brand time, one a day, four in 30 days, nothing after
STOP). Profiles hold only what the person said; sensitive traits are dropped by code.

**Links** (`services/marketing/links/`): to do → submitted → live → rejected; the crawler's fetcher checks a page for a
link to the site (followed, nofollow, none; the right page; an unlinked mention), on demand and weekly (`linkcheck`,
20 per run).

**API** (under `/api/sites/:id/marketing`): `GET|POST /leads`, `GET|PATCH|DELETE /leads/:id`,
`POST /leads/:id/{activity,plan,followups}`, `POST /leads/:id/followups/:followupId { change }`, `GET|POST /links`,
`GET /links.csv`, `PATCH|DELETE /links/:id`, `POST /links/:id/check`; `GET /tools` now also returns `personas`.

**After M7.** A tool's ready-to-paste post can be **sent to Content** (`POST /content/import`): it becomes a piece,
reviewed and waiting for approval like any other, with the brand's disclaimers added in code. n8n can be set up in
one click (`POST /connections/n8n/setup`, needs the n8n API key in App settings), and the starter workflow now posts Instagram carousels,
Facebook multi-photo posts, LinkedIn, X and YouTube. With `IDENTITY_MODE=app`, approving and publishing are for the
approver and admin roles (`services/auth/policy.js`).

**Revised 2026-10-03:** the senior's reference app is **Postroom** (a Claude artifact: 25 AI modules, an approval queue,
publishing through the user's Zapier connector, leads, a link tracker and a dashboard). Its features are to be built
here, except **WhatsApp / SMS / RCS messaging, which is out of scope**. Publishing later moved to n8n (2026-10-05).

## Phase M4: what exists

> **Removed on 2026-10-06:** the Zoho Social connector, its OAuth flow and brand choice, and (from M5) the Zapier connector and
> the MCP client. n8n is the one publishing route. The approval engine, vault, publishing engine, images and "post by
> hand" below are unchanged. The Zoho and Zapier code is in git history (last present in commit `cf1de84`) if it is ever wanted again.

**Lifecycle** (`services/marketing/approval/rules.js`, pure): `pending_approval → approved | rejected`;
`approved → scheduled → publishing → published | publish_failed`; `scheduled → approved` (unscheduled);
`publish_failed → scheduled` (retry); `scheduled | publish_failed → published` (posted by hand). `failed` still means
the *writing* failed. A scheduled, publishing or published piece cannot be edited, regenerated or deleted.

**Approval bound to content.** `contentHash()` is SHA-256 over canonical JSON of platform, format, title, body, rendered
text, media (with attached images) and hashtags; status, dates and cost are not content. Approve sends the hash the
screen showed (`expectedHash`) and is refused if the piece changed. Editing, regenerating or attaching an image
clears the approval. Scheduling and marking posted re-check `approvalHolds()`. Every decision goes to
`marketing_approvals` (version + hash + note + person); a rejection needs a reason. Articles keep using the drafts
pipeline's review queue.

**Vault** (`services/vault/`): AES-256-GCM, key `VAULT_KEY`, format `v1.iv.tag.ciphertext`, the connection id as
additional authenticated data (a ciphertext moved to another row fails to open). Opened only in
`connectionContext()`, which only connectors receive; refreshed tokens are re-sealed through `saveCredentials`.

**Connectors** (`integrations/`): the interface and `ConnectorError` in `connector.js` — `retryable` only when the
service certainly did not act (429/502/503/504, connection refused); a timeout or 500 is `ambiguous` and never
retried automatically. `manual/` posts by hand. `zoho-social/`: `shape.js` (pure: data centres, network ↔ platform,
`supports`, request body, reading answers and errors) and `index.js` (OAuth with `access_type=offline&prompt=consent`;
the callback's `accounts-server` is only believed if it is a known Zoho host, because the client secret is sent there;
portal + brand chosen per site; access token cached until 5 minutes before expiry; images uploaded from their URL).
Zoho addresses posts by **network + brand**, not by channel, so a brand with two channels on one network is refused.
It cannot upload video or thread on X: Reels, Stories, videos, YouTube and threads go by hand.

**Images.** The engine only describes media. `PUT /content/:id/media/:index { url }` fetches the image through the SSRF
guard (≤ 15 MB), reads PNG/JPEG/GIF/WebP dimensions from its header (Zoho requires width and height and does not
report them), and stores url/size/format/name on the media item. Edits keep attachments by position.

**Publishing engine** (`services/marketing/publishing/`): `schedulePiece` (brand timezone → `publish_at` UTC instant,
≥ 2 min ahead), `publishNow`, `unschedule` (cancels at the service), `retry`, `markPublished`. Claims are compare-and-set
(`tableStore.updateIf` on status + version + approved hash), so two requests or ticks cannot both send a post. Every
call is a `marketing_publish_attempts` row keyed by `sha256(content | approved hash | channel)`; a retry adopts an
earlier success under the same key instead of posting twice. `runPublishing` (automation task `publishing`, frequency
`continuous` = every 15-minute tick, on by default because it only acts on scheduled pieces) confirms posts after
their time, fails over interrupted claims after 10 minutes, and retries retryable failures up to three times. Pausing
automation does not stop a post already handed to a service that holds the time; unscheduling does.

**API** (under `/api/sites/:id/marketing`): `POST /content/:id/{approve,reject,withdraw,schedule,publish,unschedule,retry,posted}`,
`PUT /content/:id/media/:index`, `GET /content/:id/destinations`, `GET /publishing`, `GET /connections`,
`POST /connections/:connector/token` (n8n by hand), `POST /connections/n8n/setup`, `POST /connections/:id/sync`,
`PUT /connections/:id/accounts`, `DELETE /connections/:id`, `PATCH /channels/:id`.
Config: `VAULT_KEY`, the `N8N_*` settings.

**Client:** the content dialog shows what can be done in the piece's state (approve / reject with a reason / withdraw /
schedule to a channel or by hand / publish now / unschedule / retry / mark posted) and an Approval tab (decisions with
their hash, and every attempt). Media items take an image URL. Marketing → Publishing has the queue (upcoming, needs
attention, published) and Channels (connect Zoho Social with a data centre, pick the brand, sync, toggle channels,
disconnect). Settings offers each task only its own frequencies.

**Verified 2026-10-03:** 30 unit tests (rules, vault, time zones, image headers, Zoho shapes from their documented
samples, and the whole flow on memory stores with a fake connector, including a race and an ambiguous failure);
migration on the real MySQL; two racing claims on MySQL → one winner; the by-hand flow live through the API and UI.
**Not verified:** any call to the real Zoho Social API — no credentials exist yet.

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
