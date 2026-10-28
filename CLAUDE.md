# CLAUDE.md — Session handoff for the SEO/AEO/GEO AI Agent ("RankScope")

This file is loaded automatically at the start of every Claude Code session.
**Before doing any work, read these in order:**

1. [docs/PROGRESS.md](docs/PROGRESS.md): current status, what's done, and the next task. **Start here.**
2. [docs/ROADMAP.md](docs/ROADMAP.md): detailed specs for every remaining phase (2 → 8).
3. [docs/DATA_MODEL.md](docs/DATA_MODEL.md): exact shapes of crawl jobs, page objects, site checks and socket events.
4. [docs/architecture.md](docs/architecture.md): system design and the API reference.

When you finish a unit of work, **update docs/PROGRESS.md** by ticking checkboxes, adding a line to
the session log and rewriting "Next task". Keep ROADMAP/DATA_MODEL/architecture in sync with the code.

---

## What this project is

A multi-agent AI system that crawls websites, analyzes them for SEO / AEO (answer engines) /
GEO (generative engines), and generates optimized content (LinkedIn, YouTube, blog).
It's built in phases, and each phase ends with a demo (see ROADMAP).

## Stack (actual installed versions)

| Layer | Tech |
|-------|------|
| Monorepo | npm workspaces (`server`, `client`); root has `concurrently` |
| Backend | Node 24, ESM (`"type": "module"`), **Express 5**, Socket.io 4, Cheerio 1.2, robots-parser, Puppeteer 25, dotenv |
| Frontend | React 19, **Vite 8**, **Tailwind CSS v4** (via `@tailwindcss/vite`, no tailwind.config), **shadcn/ui** (style `radix-nova`, JSX, not TSX), React Router 7, socket.io-client, lucide-react, sonner |
| AI (Phase 4+) | Provider-agnostic: `AI_PROVIDER` = `gemini` | `anthropic` | `openai` | `perplexity`. Plain `fetch` adapters in `services/ai/providers.js`, **no vendor SDK** |
| DB (Week 7) | MongoDB. Until then there's an in-memory store behind an async interface |

## Commands

```bash
npm install          # root; installs both workspaces
npm run dev          # API :5000 + Vite :5173 (Vite proxies /api and /socket.io to :5000)
npm test             # server unit tests (node:test, files in server/test/)
npm run build        # client -> client/dist (server serves it in production via npm start)
```

Server alone: `npm run dev -w server` (node --watch). Client alone: `npm run dev -w client`.

## Layout

```
server/src/
  index.js                 http server + Socket.io + graceful shutdown (closes Puppeteer)
  app.js                   express app, routes, serves client/dist if present
  config/index.js          all env config (crawler limits, origins)
  controllers/crawlController.js   crawl handlers (+ findJob)
  controllers/crawlOptions.js      parseCrawlOptions(): shared request validation (incl. targetKeyword)
  controllers/analysisController.js  /api/analysis handlers
  routes/crawlRoutes.js    /api/crawl/*
  routes/analysisRoutes.js /api/analysis/*
  services/crawlJobService.js      background job runner, runs analysis on finish, socket emits, toJobSummary/Detail
  services/analysis/
    scoring.js             shared rule engine: evaluateRules, computeScore, gradeFor
    pillarAnalyzer.js      shared page/site flow for every pillar (70% pages + 30% site, per-rule aggregation)
    signals.js             pure AEO/GEO content signals (questions, JSON-LD, dates, author, stats, sources)
    runAnalysis.js         runs seo/aeo/geo over a finished job; overall score; summary/detail/page views
    aeo/                   rules.js (12 page), siteRules.js (1), aeoAnalyzer.js
    geo/                   rules.js (9 page), siteRules.js (4: AI crawlers, llms.txt, entity, about/contact), geoAnalyzer.js
    seo/rules.js           29 page-level SEO rules
    seo/siteRules.js       10 cross-page rules (duplicates, broken links, orphans, robots, sitemap, HTTPS)
    seo/keywords.js        tokenizer, n-grams, density, primary keyword + placement
    seo/seoAnalyzer.js     analyzePageSeo, analyzeSiteSeo (adds keywords on top of pillarAnalyzer)
  services/crawler/
    httpClient.js          fetch with manual redirects (records chain, SSRF-checks each hop)
    renderer.js            lazy shared Puppeteer browser, renderPage()
    extractor.js           Cheerio: meta, headings, content, images, links, schema
    siteChecks.js          HTTPS, robots.txt, sitemap, llms.txt, AI-crawler access
    crawler.js             crawlPage() + runCrawl() BFS worker pool
    summary.js             summarizeCrawl(), toPageSummary()
  store/jobStore.js        InMemoryJobStore (fallback when MySQL is unreachable)
  store/mysqlJobStore.js   MySQL jobs + createPool (applies schema.sql); siteStore.js, gscStore.js share the pool
  services/google/auth.js  service-account JWT → access token (no googleapis dependency)
  services/gsc/            client.js (Search Console API), sync.js (pull + hourly scheduler),
                           metrics.js (pure: brand split, striking distance, pageKey), report.js (read models)
  controllers/gscController.js  /api/gsc/status + /api/sites/:id/gsc*
  services/pagespeed/      parse.js (pure, Lighthouse 13), index.js (queue, targets from GSC, report, weekly retest)
  services/visibility/     engine.js (Perplexity, direct), citations.js (pure: cited vs retrieved, share of voice),
                           index.js (sweeps, suggestions, report, opt-in weekly schedule)
  store/pagespeedStore.js, store/visibilityStore.js, store/competitorStore.js
  services/competitors/    discovery.js (rank cited domains, competitor vs reference), profile.js (pure:
                           page types, topics, schema coverage), gaps.js (pure: page/content/keyword gap,
                           prioritize, buildQueue), index.js (discovery, crawl queue, gap report)
  controllers/competitorController.js  /api/sites/:id/competitors*
  services/pipeline/       briefs.js (pure: gap → brief with evidence), draftHtml.js (pure: draft → HTML),
                           scoreDraft.js (score with the REAL extractor + real page rules),
                           technicalFixes.js (pure: issue → pasteable code), index.js (choose/write/review/fix)
  services/content/generators/page.js  whole-page format for a Phase 9 page gap; schema.js holds the
                           FAQPage/HowTo/Article JSON-LD builders and normalizeSources
  controllers/pipelineController.js  /api/sites/:id/pipeline*
  store/draftStore.js      the review queue (drafts table)
  store/migrate.js         migration runner; store/migrations/NNN_name.sql run once each, after schema.sql
  store/userStore.js, middleware/actor.js   req.actor from the proxy's Basic auth username; GET /api/me
  store/auditStore.js, services/audit/      append-only audit trail (recordEvent never throws, redacts secrets)
  services/publish/liveCheck.js  is a published article really on the website (also the `livecheck` task)
  services/publish/adapters.js  Phase 11b: per-site publish method (content-api | webhook | github | manual), secret sealed
                           in sites.publish_secret; services/alerts/ (detect.js pure, index.js, daily `alerts` task);
                           services/report/ (the agent report); controllers/siteOpsController.js (/publishing, /alerts, /report)
  server/scripts/reset-admin.js  `npm run reset-admin`: Admin back to Admin@123 (must change), from the server's shell
  services/marketing/brand/      AI marketing agent M1: profile.js (pure validation + completeness),
                           index.js (CRUD + audit), context.js (brand + existing data → digest), suggest.js
  store/marketingStore.js  marketing_profiles / offerings / personas / brand_facts
  controllers/marketingController.js, routes/marketingRoutes.js   /api/sites/:id/marketing/*
  services/marketing/research/   M2 research agent: seasonal.js (pure calendar), trends.js (grounded, verified),
                           opportunities.js (pure ranking), index.js (runResearch)
  services/marketing/planning/   M2 planning agent: planner.js (AI + cleanPlan + evidencePlan), schedule.js (pure
                           calendar placement), inputs.js (validation), index.js (generatePlan, plan/item/idea/campaign CRUD)
  services/marketing/learning/   M12 learning loop: forecast.js (pure: outcomes, model, predict, judge, findings, best times),
                           adjust.js (pure: what may change and how), model.js (history → model; read by planning and research),
                           index.js (runLearning: research, check, adjust, write for approval; getLearning); store/learningStore.js (027)
  store/tableStore.js      defineTable(spec): one spec drives memory + MySQL; store/planningStore.js uses it
  controllers/planningController.js   /api/sites/:id/marketing/{research,plans,calendar,ideas,campaigns}
client/src/pages/MarketingBrandPage.jsx   /marketing/:siteId/brand (components in components/marketing/)
client/src/pages/MarketingPlanPage.jsx    /marketing/:siteId/plan (calendar, ideas, campaigns, research)
  services/marketing/content/    M3: platforms.js (the registry of 21 formats), engine.js (one writer + code-side
                           disclaimers/facts/hashtags), index.js (queue + worker, write plan/campaign/one, repurpose, edit, versions)
  services/marketing/quality/    M3 quality & compliance review (deterministic rules)
  services/marketing/campaigns/  M3 campaign builder (goals → brief → dated content plan)
  store/contentStore.js, controllers/marketingContentController.js   /api/sites/:id/marketing/content*, campaigns/build
client/src/pages/MarketingContentPage.jsx /marketing/:siteId/content (list + ContentDetail dialog)
  services/marketing/approval/   M4: rules.js (pure state machine + contentHash), index.js (approve/reject/withdraw)
  services/marketing/publishing/ M4: index.js (schedule/publish/unschedule/retry/markPublished, runPublishing task),
                           connections.js (OAuth start/callback, brand choice, channel sync), time.js (tz ↔ UTC), media.js
  services/vault/          AES-256-GCM seal/open for connector credentials (VAULT_KEY)
  integrations/            connector.js (interface + ConnectorError), manual/ (post by hand),
                           n8n/ (shape.js pure contract, index.js connector, workflow.js starter workflow)
  services/marketing/inbound/    M6: n8n → app hooks (authenticate, receive: result/metrics/lead/comment)
  routes/hookRoutes.js     /api/hooks/n8n/:siteId/:kind (secret header, not the proxy login)
  store/metricsStore.js    marketing_inbound, marketing_metrics, marketing_post_metrics (010), marketing_targets (011)
  services/marketing/dashboard/  M6: metrics.js (pure: targets, latest per platform, monetisation, posts vs target);
                           M8: collect.js (ask n8n for results: the daily `socialmetrics` task and Performance → Collect now)
  services/marketing/tools/      M6/M7 toolkit: fields.js (input validation), index.js (registry + runner + actions),
                           growth.js (Growth Planner spec); runs in marketing_tool_runs (012). M7: style.js (house style +
                           humanTells), sections.js (shared answer shape), create/engage/plan/grow/search/rewrite.js (18 specs)
  services/marketing/leads/      M7: rules.js (pure: stages, activity, follow-up timing), index.js (CRUD, AI plan, n8n leads)
  services/marketing/links/      M7: shape.js (pure: records, findLinks), index.js (CRUD, crawler check, linkcheck task)
  controllers/marketingLeadsController.js   /api/sites/:id/marketing/{leads,links}*
  integrations/n8n/setup.js  one-click n8n through n8n's public API (N8N_API_KEY): credentials, workflow, publish, connect
  services/auth/           IDENTITY_MODE=app: passwords.js (scrypt, tokens), policy.js (pure: role per request), index.js
                           (login, sessions, default admin, invites, resets, users); store/accountStore.js (015, 016)
  services/settings/       App settings over .env: registry.js (pure: the 22 settings, checks, masking), index.js
                           (loadSettings at boot, list, save); store/settingsStore.js, routes/settingsRoutes.js (/api/admin/settings)
  middleware/auth.js       sessionActor, authorize (401/403 + Origin check), loginLimiter; controllers/authController.js,
                           routes/authRoutes.js (/api/auth public, /api/users admins)
client/src/lib/auth.jsx    AuthProvider/useAuth (can(level)); components/auth/AuthScreens.jsx (gate, sign-in, choose
                           your password, /join, /reset-password, change password); pages/UsersPage.jsx (/users),
                           pages/AppSettingsPage.jsx (/app-settings, admins in app mode)
  The assistant (M11) is named by one App setting, `assistant.name` (Settings → AI): never write its name in code.
  An assistant action returns `changed: '<area>'`; a screen showing that data must call `useDataChanged('<area>', load)`
  (lib/assistant.jsx) or it stays stale until a reload (found on Content, 2026-10-13). Areas: brand, content, plan, tools,
  inbox, leads, search, automation, crawl
  services/marketing/media/       M8 media studio: kit.js (pure: brand kit, fonts, contrast ink, sizes), templates.js (pure HTML for
                           slides and cards), render.js (HTML → JPEG in the crawler's Chrome; convertToJpeg), pixabay.js (search,
                           download one), index.js (kit, logo, preview, drawSlides, drawCard); store/brandKitStore.js (018);
                           controllers/marketingMediaController.js; server/assets/fonts (OFL fonts bundled for drawing)
  services/marketing/video/       M8 video engine: plan.js (pure: scenes, footage searches, caption timing), tts.js (Google
                           Text-to-Speech via the service account; voice choice, WAV), compose.js (pure ffmpeg arguments),
                           ffmpeg.js (find + run), overlays.js (pure HTML: logo, on-screen line, captions, backdrop),
                           index.js (background jobs, one at a time); media/auto.js (the media agent after a piece is written)
  services/marketing/premium/     paid media: fal.js (fal.ai queue: AI photos, AI opening clips), eleven.js (ElevenLabs voice,
                           music, voices), index.js (prices, the brand kit's monthly budget, assertBudget, recordSpend);
                           store/mediaSpendStore.js (019)
  services/offpage/        M9 Off-page SEO: shape.js (pure: URL identity, Bing/Open PageRank/GDELT readers, Search Console
                           export parser, anchor classes, buildProfile, lostLinkAlert), sources.js (the three free APIs),
                           index.js (sync, import, crawler check + lost-link alerts, scores, AI-cited sources, news mentions,
                           weekly `backlinks`/`mentions` tasks); store/offpageStore.js (021); controllers/offpageController.js
                           (/api/sites/:id/offpage*); client pages/OffPagePage.jsx (/offpage/:siteId), components/sites/OffPageCard.jsx
  services/messaging/      Messaging (MSG91): rules.js (pure: toMsisdn, settings, opt-out words, report status, webhook
                           reading), index.js (sealed AuthKey + webhook token, record-first sends, reports, opt-outs);
                           integrations/msg91/client.js (request shapes); store/messagingStore.js (038);
                           controllers/messagingController.js (/api/sites/:id/messaging*); hook /api/hooks/msg91/:siteId/:token;
                           client pages/MessagingPage.jsx (/messaging/:siteId). MS3 inbox: inbox.js (pure: intent, 24h window,
                           checkReply, disclaimers), drafts.js (knowledge search, then the model), migration 039,
                           client components/messaging/InboxPanel.jsx. MS4 studio: templates.js (pure: Meta's and DLT's
                           rules, MSG91 submit body), studio.js, migration 040, client components/messaging/TemplatesPanel.jsx.
                           MS5–MS7: campaignRules.js (pure), campaigns.js (041), journeys.js, learning.js (042); client
                           CampaignsPanel.jsx, JourneysPanel.jsx, LearningPanel.jsx, sendKit.jsx (shared choosers)
  services/calling/        AI calling agent: rules.js (pure: hours, retries, duplicates, Smartflo webhook, follow-ups),
                           knowledge.js (pure: crawl → passages, BM25 search), checks.js (pure: transcript vs knowledge),
                           prompt.js, smartflo.js (Click-to-Call Support), index.js; store/callingStore.js (024);
                           controllers/callingController.js (/api/sites/:id/calling*); hooks /api/hooks/calling|voice/:siteId/*;
                           client pages/CallingPage.jsx (/calling/:siteId); Settings → AI calling (engine toggle, keys)
  services/assistant/       Coffee (M11): index.js (the loop), tools.js (lookups), actions.js (confirmed actions), prompt.js,
                           brandFill.js ("fill the brand": drafted by code), siteFacts.js (facts on the site, by pattern),
                           brandAssets.js (logo and colours from the site); the name is the App setting assistant.name
voice-agent/               the AI calling agent's voice (own workspace, `npm run voice`, own .env): src/call.js (Smartflo
                           stream, playback, barge-in, end, report), engines/pipeline.js (Sarvam + lookup + Claude, primary),
                           engines/realtime.js (OpenAI Realtime), sarvam.js, claude.js (fetch, no SDK), audio.js (µ-law decode)
client/src/components/marketing/BrandKitPanel.jsx (Brand → Brand kit), VisualsPanel.jsx (a piece: draw slides / make a card),
                           VideoMaker.jsx (a piece: make the video, with progress)
client/src/pages/DocsPage.jsx  /docs help center; guides are data in lib/docs.js, media in client/public/guide, captured by
                           client/scripts/capture-guide.cjs (+ server/scripts/guide-voice.js, Sarvam voiceover), see docs/HELP_CENTER.md.
                           A new screen gets a guide (with `paths`, so the top bar's "?" finds it)
client/src/pages/MarketingToolsPage.jsx /marketing/:siteId/tools; components/marketing/ToolResults.jsx (renderers)
client/src/pages/MarketingPerformancePage.jsx /marketing/:siteId/performance (the marketing dashboard)
client/src/pages/MarketingLeadsPage.jsx, MarketingLinksPage.jsx   /marketing/:siteId/{leads,links};
                           components/marketing/ToolkitResults.jsx (M7 result views, CopyBlock)
  store/publishingStore.js approvals, connections, channels, publish attempts (migration 009)
  controllers/marketingPublishingController.js, routes/integrationRoutes.js (/api/integrations/:connector/callback)
client/src/pages/MarketingPublishingPage.jsx /marketing/:siteId/publishing (queue + channels);
                           components/marketing/PublishPanel.jsx (WorkflowPanel, MediaList, PublishingHistory)
client/src/pages/          SearchPage (/search/:siteId), VisibilityPage (/visibility/:siteId),
                           CompetitorsPage (/competitors/:siteId), PipelinePage (/pipeline/:siteId),
                           DraftDetailPage (/pipeline/:siteId/drafts/:draftId)
  sockets/index.js         crawl:subscribe / crawl:unsubscribe rooms
  utils/                   url.js, ssrf.js, errors.js, logger.js
server/test/               crawler, extractor, url, seo, aeo, geo tests
client/src/
  main.jsx, App.jsx        router + TooltipProvider + Toaster
  index.css                Tailwind + shadcn theme tokens (CUSTOMIZED indigo brand)
  components/ui/           shadcn generated components, don't hand-edit unless needed
  components/layout/       AppLayout (topbar, mobile drawer), AppSidebar (nav + roadmap items)
  components/crawl/        CrawlForm, SiteChecks, PagesTable, JobsTable
  components/analysis/     ScoreRing/ScoreBadge, IssueList/PassedChecks, PillarReport (site, per pillar),
                           PagePillarTab (page, per pillar), ScoreOverview (overall + 3 rings) / ScoreTrio
  components/shared.jsx    PageHeader, StatCard, JobStatusBadge, HttpStatusBadge, CheckRow, EmptyState, KeyValue
  hooks/                   useCrawlJob (REST + live socket), useJobs (polls while running)
  lib/                     api.js, socket.js, format.js, pillars.js (SEO/AEO/GEO labels), utils.js (cn)
  pages/                   Dashboard, NewCrawl, CrawlDetail, PageDetail, History, AuditPage (/seo, /aeo-geo), ComingSoon
```

## Conventions

- **Server:** ESM, 2-space indent, single quotes, named exports. Crawler functions never throw for
  per-page failures; they return `{ error }` on the page object. Validation errors are `HttpError(400)`.
  Express 5 forwards async errors to `middleware/errorHandler.js` automatically, so no try/catch wrappers.
- **New analysis code** should be pure functions over the page objects in DATA_MODEL.md, with unit
  tests in `server/test/`.
- **Client:** functional components, `@/` import alias, compose shadcn primitives. Colors: theme tokens
  (`bg-primary`, `text-muted-foreground`), plus emerald/amber/red for pass/warn/fail states.
  Cards are shadcn `Card` (it uses `ring`, not border). Page shells use `PageHeader`.
- **A screen or panel waiting for its data shows `<Loading label="Loading tools…" />`** (`components/shell.jsx`; `inset`
  inside a panel, row or dialog), never a lone `Skeleton` block: users read the faint grey block as a blank page.
- UI must look like a polished SaaS product: sidebar nav, cards, subtle badges, responsive down to 390px.
- Add shadcn components with: `cd client && npx shadcn@latest add <name> -y`

## Gotchas learned so far (read these!)

- **Windows + Git Bash:** long multi-file heredocs in one Bash call have failed ("unexpected EOF").
  Use the Write tool to create files. `sed -i` is fine for one-line edits.
- **Do NOT re-run `shadcn init`.** It would overwrite `client/src/index.css`, which has custom brand
  tokens (indigo `--primary`, sidebar and chart colors). Only use `shadcn add`.
- shadcn here uses its own **`cn` npm package** (`export { cn } from "cn"`), not clsx + tailwind-merge.
  That's expected.
- **npm blocks install scripts** in this environment, so Puppeteer's postinstall (the Chrome download)
  didn't run. Chrome is already cached in `~/.cache/puppeteer` on this machine. On a fresh machine, run
  `npx puppeteer browsers install chrome`. Rendering failures fall back to raw HTML with a page warning.
- **SSRF guard** blocks localhost/private IPs, so crawling `localhost` fails unless `ALLOW_PRIVATE_URLS=true`
  in `server/.env` (only for local test fixtures).
- Vite can take about 5s to start; wait before curling `:5173`.
- `npm run dev` runs the server with `node --watch`: **every server file edit restarts it and wipes the in-memory
  crawl jobs.** Re-crawl after server changes before verifying results.
- Fixing a crawler/rule doesn't re-score existing crawls; always re-crawl to verify, and audit results against
  the live page (curl + cheerio) rather than trusting the report.
- Tailwind v4 has no config file. Theme lives in `@theme inline` + `:root` in `index.css`.
- If port 5000 is busy from an old run (PowerShell):
  `Stop-Process -Id (Get-NetTCPConnection -LocalPort 5000 -State Listen).OwningProcess -Force`
- **Gemini free tier: 20 requests/day per model** (`GenerateRequestsPerDayPerProjectPerModel-FreeTier`), plus 5/minute.
  One AI-insights generation costs 3 requests, so roughly 6 per day. Both quotas return a short `retryDelay` (13s),
  which is misleading for the daily one — `providers.js` reads `quotaId` and refuses to retry a `PerDay` violation.
  For real testing, enable billing on the Google Cloud project or set `AI_PROVIDER=anthropic`.
- Gemini also answers `503 "high demand"` on roughly 1 in 3 calls. Retries are not optional.
- **`lucide-react` has no brand icons** (no `Linkedin`, no `Youtube`) as of v1.47. The build fails with
  `[MISSING_EXPORT]`, not a lint warning. Use generic icons.
- **`npx shadcn@latest add <name> -y` can hang** on an interactive "file already exists, overwrite?" prompt, and it
  wants to write `.tsx` into this JSX project. If it hangs, write the component by hand from the shadcn source
  (see `components/ui/textarea.jsx`) and keep the `import { cn } from "cn"` convention.
- **Background dev servers started from a Bash tool call get reaped** between calls, and `node --watch` restarts on
  unrelated file activity — both wipe the in-memory job store mid-test. Start long-running servers with the tool's
  own background mode and without `--watch` when verifying.
- **MySQL80 can fail to start at boot** (a 45s service timeout; the Workbench error is "Unable to connect to localhost:3306").
  Start it from `services.msc` (admin); the store silently falls back to memory while it is down.
- **MySQL datetimes are UTC.** The pool uses `timezone: 'Z'`; without it every timestamp read back 5h30 off on this IST machine.
- **Search Console:** the service account is `ai-agent@ai-agent-509805.iam.gserviceaccount.com`. A site shows no data until
  that email is added as a user on its GSC property. Per-query numbers must come from `gsc_queries`, never from summing
  `gsc_rows` (the page split double-counts impressions and averages positions).
- **AI visibility sweeps cost real money** (~$0.0055 per question on perplexity/sonar). Say what a sweep will cost before
  running one to verify something, and keep scheduled sweeps opt-in.
- **Expanded table rows:** wrap detail content in `<div className="w-0 min-w-full">`, and give grid children `min-w-0`.
  Otherwise long no-wrap lines widen the whole table and push columns off a phone screen.
- **Secrets:** never put real values in `server/.env.example` (it is committed). Keys go in `server/.env` and key files in
  `server/secrets/`, which is gitignored.
- Source files are **CRLF**. A `
`-only search string will not match when patching them with a script.
- **Competitor crawls** are plain `crawl_jobs` rows with `site_id = NULL`, linked from `competitors.last_job_id`.
  Their queue and "running" state are in memory, so a restart orphans a `queued` job row — re-queue the crawl.
- `jobStore.history(siteId)` returns **oldest → newest** and only completed/cancelled jobs, and its rows use
  `jobId`, not `id`. The in-memory store returns `[]` for it.
- **Drafts must never be scored by a second implementation.** `scoreDraft()` renders the draft to HTML and runs
  the crawler's own extractor and the real page rules, so a draft's score means what a crawled page's score means.
  The `technical`/`images`/`links` categories are excluded (a draft controls none of them) — excluded, never
  auto-passed. **Nothing in Phase 10 publishes**: the review endpoint refuses to set `published` at all.
- `node --check` only catches parse errors. A stray word left in an array literal is a valid identifier and throws
  at runtime instead — read what you wrote, don't trust the syntax check alone.
- **A draft is scored on four pillars, not three.** `voice` (in `pipeline/voice.js`) grades the prose — sentence
  variance, stock phrases, hedging, passive voice, specificity — and is the only pillar not derived from the
  markup. It stays **out of `overall`** on purpose: a draft's 82 has to mean what a crawled page's 82 means, and no
  crawled page has a voice score. A draft below `VOICE_FLOOR`, or with a hard failure elsewhere, gets exactly one
  rewrite; the rewrite wins only if `overall + voice` improves. Never "humanize" by adding errors — this is an
  IRDAI-licensed broker, AI authorship is not penalised by Google, and detectors are not a ranking signal.
- **Site autofill suggests, never writes.** `POST /api/sites/inspect` reads the home page and returns suggestions
  with a `source` per field; the form fills only fields that are still empty. Markup (Organization JSON-LD,
  `og:site_name`) beats model inference for name and industry — the model is asked only for audience and
  categories. The deterministic half must keep working with no AI provider.
- **Counting inside a `setState` updater reports zero.** The updater runs after the calling function returns, so
  work out what changed against the current state first, then call `setState` once with the result.
- **There is one scheduler, `services/automation`.** It replaced the three per-feature timers (GSC, PageSpeed,
  visibility); do not add a fourth. The runner and the Settings screen both read `planFor()`, so anything that
  decides whether a task runs belongs there and nowhere else. **Settings is the control**: every task that spends
  defaults to `off` there, so a new site costs nothing until someone opts in, and "Pause all" is the emergency
  stop. That default is not advice: a paid task also declares `advised` (what we recommend for results), which the
  screen marks "recommended" and "Turn on recommended" applies after a confirm that states the monthly cost. `VISIBILITY_SCHEDULE` is **ignored** (two controls for one decision confused people); the only env switch
  left is `GSC_SYNC=off`, which stops the whole scheduler on a test machine. A task with nothing to do returns
  `skip(reason)` — not a throw — so it stays due and does not log a failure every 15 minutes.
- **A scheduled task that fans out needs a per-run cap.** The competitor re-crawl queued 26 crawls (650 fetches
  against other people's servers) on its first live tick. It is capped at 8, stalest first. Check any new task
  that loops over a list.
- **The focus category is site-agnostic — keep it that way.** `services/competitors/focus.js` derives a category's
  vocabulary from whatever is in `sites.categories` at runtime, so it works on an insurance site and on a lending
  API with no code change. `CATEGORY_LEXICON` is an *additive* head start for the categories we happen to run;
  never make it the source of truth, and never hard-code "pet". The tilt is three-way (`on` / `off` / `neutral`) —
  a gap naming no category is neutral, not off-focus, because a pricing page is what the focus needs. Nothing is
  dropped and `basePriority` is kept, so widening is a setting change rather than a re-crawl.
- **Authoritative-source matching is by pattern, not by a suffix list** (`isAuthoritativeHost` in `signals.js`).
  The old flat list had `.gov.uk` and `.gov.au` but nothing Indian, so every `irdai.gov.in` citation scored as an
  ordinary outbound link. When adding a locale, check `gov`/`edu`/`ac`/`nic`/`res` + country actually matches it.
- **`/^\s*.../gm` eats the blank line before the match**, because `\s` includes `\n`. Stripping list markers that
  way welded two paragraphs into one and silently corrupted the paragraph-rhythm measurements. Use `[^\S\n]` for a
  line prefix.
- **Patch scripts written through a Bash heredoc lose one level of backslash**, so `\\n` in the heredoc becomes a
  real newline inside the generated JS string. Use `String.raw`, or the Edit tool, for anything with escapes — and
  remember most source files here are **CRLF**, so a `\n`-joined multi-line search string will not match.
- **Never `ORDER BY` a query that selects `crawl_pages.data` or `crawl_jobs.analysis`.** Both are multi-megabyte
  JSON and MySQL's sort buffer overflows (`ER_OUT_OF_SORTMEMORY`), which surfaces as a 500 on a screen that
  worked fine for smaller crawls. This has now bitten twice (the jobs list, then crawl detail). Sort in Node.
- **The table store does not quote column names**, so a column named after a MySQL reserved word (`change`, `key`, `order`,
  `lines`…) breaks its queries. And a running `npm run dev` applies a new migration on its next restart: write the migration
  last, once its columns are final (028 had to be dropped and reapplied on the dev DB after a rename, 2026-10-19).

- **Schema changes are migrations now.** Add `server/src/store/migrations/NNN_snake_case.sql`; never edit one that
  has run (its checksum is compared on boot) and never edit `schema.sql` for an existing table. MySQL DDL is not
  transactional: use `CREATE TABLE IF NOT EXISTS`, and put all of one table's column changes in a single
  `ALTER TABLE` (atomic). MySQL 8.0 has no `ADD COLUMN IF NOT EXISTS`. The old "add tables, never columns" rule is retired.
- **Every site can be any business.** TommyAndFurry (an insurance broker, pet category in focus) is only the site we
  test on. Prompts, examples, fallbacks and defaults come from the site's own data or stay neutral; pet or insurance
  wording is an additive head start for a site with that category, never the default. Found 2026-10-10: the photo
  brief said "the animal clearly visible" for every photo, so a post about insurance regulation got a cat on the
  desk. `photoBrief` now asks for an animal only when the subject has one (`hasAnimal`), and the writer's examples mix pets with others.
- **The AI Marketing Agent is per site and industry-agnostic** ([docs/MARKETING_AGENT.md](docs/MARKETING_AGENT.md)).
  Agents read `buildBrandContext()` / `brandDigest()`, never the stores directly, and the digest carries verified
  facts only. Nothing publishes without an approval; anything specific to a service stays inside its `integrations/` folder.
- **Identity comes from the proxy** unless `IDENTITY_MODE=app` (sign-in inside the app, recommended).
  `IDENTITY_MODE=basic` reads the username from Apache's forwarded Basic auth header and discards the password. It is only trustworthy while :5000 is not reachable around the proxy.
  Pass `req.actor` to `recordEvent()` for anything a person does.
- **Brand keys use the registrable domain label** (`registrableLabel`): reading the first label made
  `new.tommyandfurry.com` the brand "new". The brand profile's `brandTerms` also count (`withBrandTerms(site)`).
- **Backticks inside `node -e "…"` in Bash run as command substitution** unless every one is escaped, and it can
  half-write a file. For any patch containing Markdown or template literals, write the text with the Write tool
  and have the script read it from a file.

- **Marketing planning: the model decides what, code decides when.** The planner must cite an opportunity id per
  idea (`cleanPlan` drops the rest); dates and times come from `planning/schedule.js`. Trends come only from
  Perplexity via `generateJson({ provider: 'perplexity' })` and are kept only if a cited URL is in the engine's own
  `search_results`. Never add lunar-calendar festival dates to `seasonal.js`; they move every year.
- **The learning loop (M12): code predicts, code judges, code decides what may change** (`marketing/learning/`). A prediction
  is the platform's typical measured post × trait multipliers (3+ posts each, shrunk while small); never ask a model for a
  number. A post is judged at day 2 against 70% of its prediction and at day 7 against all of it; no numbers is `unmeasured`,
  not "behind". `adjust.js` `editability` is the one place that decides what may be touched: a piece in the approval queue
  keeps its brief (only its time moves; time is not in the approval hash), a person's own idea keeps its topic, and nothing
  is approved or published by the loop. Today's research is reused (`freshResearch`), never bought twice. **The loop starts
  on although it spends** (the user, 2026-10-19: improving is the nature of the agent; they can turn it off to save tokens):
  task `marketinglearn` has `startsOn: true`, recommended daily, with the usual Settings control; it skips a site with no
  channels on the Brand screen. It is the one exception to "every task that spends defaults to off"; don't add others
  without the user asking. `learning/model.js`
  is kept apart from `learning/index.js` so planning can read lessons without importing the code that edits plans.
- **Posting rhythm is per channel** (`contentPreferences.postsPerPlatform`; `cadenceOf` in `planning/schedule.js`). The old single
  `postsPerWeek` was a total across every channel (3 by default), which gave each platform under one post a week. With a
  per-channel rhythm `postsPerWeek` is saved as the sum, for campaigns and the assistant.
- **Planning tests pin the AI off** (`config.ai.provider = 'none-in-tests'`) because `.env` configures a real provider
  and a test must never spend. Do the same in any test that reaches `generateJson`.
- **`/tmp` in Git Bash is not `/tmp` to Node on Windows** (`C:\tmp`). Write scratch files to the scratchpad path.

- **Check a path is free before writing a new file.** M3 wrote a new controller to `controllers/contentController.js`,
  which already existed (Content Studio) — the Write tool said "updated", not "created", and the dev server crashed on
  boot. Marketing files are prefixed (`marketing*`). After adding routes, smoke-test with `createApp()`, not just an
  import: importing never builds the routers, so a missing handler only fails when the app starts.
- **Marketing content: one engine, a registry, code-side compliance.** A new platform/format is an entry in
  `content/platforms.js` (a test checks every format the planner schedules has one). Disclaimers are appended in code,
  verbatim; never rely on the model to include them. The model also repeats its `cta` and hashtags inside the body
  despite the rule saying not to, often reworded (and a LinkedIn body restating its hook); `tidyRepeats` (in `finishPiece`)
  removes them in code, matching reworded repeats by word overlap (`restates`: 80% of the words, at most 1.6× as long). Content is written from accepted plans only. A piece's
  `cost_usd` is its own history only; **spend is read from the `ai_spend` ledger** (below).
- **AI spend is a ledger, never a sum of rows that can be deleted** (`ai_spend`, migration 020, `services/ai/spend.js`).
  `generateJson` records every charged attempt (an unusable answer that is retried was paid for too) when the call
  passes `spend: { siteId, feature }`; a new AI call must pass it. `spendSince` (the monthly budget) reads the ledger plus
  `visibility_sweeps`, and the Content "Spent on writing" card reads feature `content`. Until 2026-10-07 both summed the
  pieces still there, so deleting 9 pieces dropped "Spent" from $0.31 to $0.09 and handed the budget back. The migration
  backfilled from the rows that exist plus the audit trail (`details.costUsd`) for deleted ones.
- **`$$` in a `String.replace` replacement is one `$`**: a patch script that replaced in `` `$${cost}` `` wrote `` `${cost}` ``
  and the card lost its dollar sign. Use `split(a).join(b)` or the Edit tool for text with `$`.
- **A dialog is a CSS grid with a max height.** A child that clips its own overflow (`overflow-x-auto`, a scrolling tab
  row) can be squeezed to zero height when the content outgrows a phone screen. Give it `min-h-*`/`shrink-0`. Screenshot
  dialogs at 390px with real, long content.
- **Several Claude sessions may share this working tree.** Check `git status` for files you did not touch, and use
  `ListAgents`/`SendMessage` to agree file ownership before editing shared files (sidebar, PROGRESS.md, api.js).
- **An approval is bound to a hash of the content** (`approval/rules.js` `contentHash`). Anything that changes what the
  audience sees (an edit, a regeneration, an attached image) must clear the approval (`CLEAR_APPROVAL`), and anything
  that sends a piece out must re-check `approvalHolds()` on the row as claimed. Claim with `tableStore.updateIf`
  (compare-and-set), never get-then-update: two ticks or a tick and a person would both post.
- **Never auto-retry an ambiguous publishing failure** (timeout, 500, connection reset): the post may exist. Only a
  `ConnectorError` with `retryable: true` is retried. A new connector must classify its errors the same way.
- **A connector that cannot hold a time (n8n) gets the post when it is due**: the engine holds it (`dispatchHeld()` in
  `publishing/index.js`). Only "post by hand" declares `schedule`.
- **The final check runs before approval and adds nothing.** A search-grounded model (Perplexity) researches while
  it rewrites and slipped insurer names and "according to" sources into a post. `decideReach` rejects new figures
  and new names (`newNames`, the brand digest allowed); keep both guards on any AI step that edits approved-bound copy.
  Reach is scored by code (`reachScore`), never by the model grading itself.
- **A grounded writer leaves footnote markers and names other companies.** `finishPiece` strips `[n]` markers; the
  review warns (`names-companies`) when copy names an organisation the brand profile does not mention. Allowed names go
  in the profile (compliance review notes). Keep organisation detection shape-based, never a list of insurers.
- **Publish the caption, not `text`.** A Reel's `text` is its shooting script and a carousel's includes the slides;
  `postFrom()` passes `caption` = the spec's `checkText`, which every connector must post.
- **n8n is the one publishing route** (decided 2026-10-05). The Zoho Social and Zapier connectors (M4/M5), their OAuth
  flow (`/api/integrations/:connector/callback`, brand choice, data centres) and the MCP client were **removed on
  2026-10-06**; they are in git history (last present in commit `cf1de84`) if ever needed again. The production server is Linux + pm2
  (no Docker).
- **n8n: the server owns the address, the site owns the path.** `N8N_URL` (env) is the one n8n instance; a site stores
  only its webhook path and secret, so nothing typed in the app can aim a request at an internal host. The secret
  travels in `X-RankScope-Secret` both ways (n8n's Header Auth checks it with no code). Inbound hooks compare it in
  constant time and answer the same 401 for every failure. n8n's own `/webhook/…` only listens while the workflow is
  active (a 404 means inactive or a wrong path). n8n 2.x runs the **published** version: a saved edit is not live until
  Publish (found when a fixed Page ID kept arriving as the placeholder). An imported HTTP node's Generic Auth Type comes
  in blank; it must be set to Query Auth by hand.
- **A marketing tool is a spec, not a screen** (`services/marketing/tools/`): fields, `context`, `schema`, `prompt`, and a
  `finish` pass where code overrides what the model must not own (current numbers, compliance lists, sanity flags).
  Register it in `TOOLS`; the Tools screen renders it from its fields. Match rule lists with explicit patterns, not
  substrings ("followers" matched "follow/unfollow" and dropped a rule).
- **A toolkit tool never asks the model for a score or a count.** Lengths, limits, AI-sounding phrases, reach and
  "natural" scores, contrast, NAP and JSON-LD are code's (`tools/style.js`, `sections.js`, each spec's `finish`). A
  rewrite is always run through `rewriteGuards` (added/dropped figures, names, links). A new tool that writes copy
  answers in the sections shape unless it needs its own.
- **An Inbox comment says which post it is on** (2026-10-27: two YouTube comments were on two different videos and
  nothing said which): `listInbox` adds `post` to each row: our piece (by `contentId` or a published piece's
  `externalId`), else the platform's own link from the post id (`postLink` in `inbox/rules.js`: YouTube watch, Facebook
  page_post, LinkedIn URN; none for an Instagram media id), and a YouTube video's title and thumbnail from YouTube's free
  oEmbed (cached a day in memory, 20 videos a list at most; a test stubs fetch).
- **Leads: the model suggests, `leads/rules.js` decides when.** Follow-ups go 10:00–21:00 brand time, one a day, four in
  30 days; STOP skips everything and opts out. Nothing in the app sends a message. A field with no column (like
  `replanNeeded`) is silently dropped by MySQL: keep such flags inside a JSON column (`plan`).
- **Access is modules × level × sites (2026-10-26, `services/auth/access.js`, migration 037).** The modules are SEO
  (SEO, AEO & GEO), Digital marketing, AI calling and Messaging (coming). A person holds a level per module
  (read/View, write/Edit, approve/Approve, manage/Manage = the module's own settings) for all sites or chosen ones; a
  super admin (role 'admin') has everything plus the workspace (people, App settings, sites, automation = level
  'admin'). `users.access` NULL means the old role on every module, so nobody changed when modules arrived.
  `moduleFor(path)` maps every API path to its module (null = shared: site list, assistant, agent report, automation);
  a new route under `/api/sites/:id/<part>` needs its part in `SEO_PARTS`/`PART_MODULE` or it is shared. The screen
  mirrors it in `client/src/lib/modules.js` (`moduleForPath`, `accessAllows`): the sidebar shows only a person's
  modules, `ModuleGate` (AppLayout) shows "No access" and sends `/` to their first module, and the site list and crawl
  list are filtered by site. Users → Access edits it (`AccessEditor`).
- **Panel staff sign in with their panel email and password** (`services/auth/panel.js`, 2026-10-26). An email typed as the
  username goes to the panel backend (`POST /rankscope/login`, X-RankScope-Secret = the backend's AI calling secret;
  Settings → Users → Panel sign-in). The password is checked there and never stored; the account here is `panel-<id>`
  with `access.panel = { id, syncedAt }`. Their modules live in the panel (`tommyuser_permissions_custom`, category
  `rankscope`, `<module>:<level>`; the Assign Permissions dialog's RankScope box) and are read at sign-in and every hour
  (`refreshFromPanel`): inactive or no module left there disables them here. Changing their access on Users writes
  the panel first (`PUT /rankscope/access/:id`); super admin stays local. The panel's `/permission_assign` replaces all
  of a user's rows, so its dialog always sends the rankscope rows too.
- **The level a request needs is one table: `services/auth/policy.js`.** A new route is "write" unless listed
  there; add approve/manage/admin routes to it, not checks in controllers. A module's own settings are 'manage'
  (calling profile, publishing, marketing connections); people, keys, sites and automation are 'admin'. Public routes
  (`/api/auth`, `/api/hooks`, `/api/public`, health) are listed there too. App mode only; the proxy modes behave as before.
  Tokens (sessions, invite/reset links) are stored as SHA-256, never in clear; a link is shown once. A password
  needs 10+ characters and not an obvious one (`passwordProblem`); it may contain the username (asked for).
- **A push publish method must succeed before anything is recorded** (`assertReady` then `deliverPublish` in
  `publish/index.js`): an article we call live that the website never received is the failure to avoid. Content API
  is the exception (the site pulls, so the record comes first). A refused withdraw leaves it live here, which is true.
- **The scheduler logs every run** (`logRun` in `automation/index.js`, as the "scheduler" agent, with the task's
  `why`), except the every-15-minutes publishing check. The agent report reads those rows; keep a new task's `why` honest.
- **Anything that deletes, removes or cannot be undone asks first**: `if (!(await confirmAction({ title, description })) ) return;`
  (`components/confirm.jsx`, one popup for the app, mounted in main.jsx; never `window.confirm`). Say what is lost and what is kept
  (a published post stays on the platform). Found missing on 2026-10-07 on content, campaigns, ideas, plans, tool runs,
  drafts, offerings, personas, facts, competitors, App settings keys and the logo.
- **Every control that changes something declares its level on screen too**: `<Button needs="write" | "approve" |
  "manage" | "admin">` (disabled with the reason on hover when the person lacks it; links via `asChild` swallow the
  click), and `useBlockedReason(level)` from `lib/auth.jsx` for a switch/select/checkbox that saves on change. The
  module is the screen's (from the URL); pass one (`useBlockedReason(level, 'seo')`) for a control of another module. The level is the
  server's (`services/auth/policy.js`) for the API call the control makes; a button that only opens a form for a
  change takes that change's level. Navigation, filters, copy, export and GET refreshes take none. No effect in the
  proxy modes.
- **Keys and limits live in App settings, not .env** ([docs/CONFIG.md](docs/CONFIG.md)). A setting is an entry in
  `services/settings/registry.js` whose key is its `config` path, so code keeps reading `config` and must read it at
  call time (never copy a key into a module-level constant). Secrets are vault-sealed and never in the list; Edit fetches one (`GET /api/admin/settings/:key/value`, audited). Only
  DATABASE_URL, VAULT_KEY, PUBLIC_BASE_URL, IDENTITY_MODE and N8N_URL belong in `.env`; don't add new keys there.
  App settings are app mode + admin only. **Default admin** "Admin"/"Admin@123" is created while nobody can sign in,
  with `mustChangePassword`: `authorize` refuses everything but `/api/auth` until it is changed.
- **One-click n8n never keeps the Meta token**: it goes into an n8n credential through the API. The workflow sent to
  n8n's API may carry only `name`, `nodes`, `connections`, `settings` (`workflowBody`). After a Split Out/Aggregate,
  reference other nodes with `.first()`, not `.item`.
- **A rebuild must keep the sign-ins chosen in n8n** (`keepSignIns` in `integrations/n8n/setup.js`): LinkedIn/X/YouTube
  OAuth credentials exist only in n8n, so "Set up n8n" reads the old workflow and carries them over. Page posting needs a LinkedIn
  app with only Community Management API, signed in as `linkedInCommunityManagementOAuth2Api` (the usual LinkedIn type asks for
  `openid`, which that app cannot have); the LinkedIn nodes keep whichever type was chosen (LinkedIn's onto new
  nodes too). LinkedIn images: register (`/rest/images?action=initializeUpload`) → download → PUT → one post (`media`
  or `multiImage`). Multi-image branches post only when every image uploaded (`everyImage`).
- **n8n 2.x refuses to publish a workflow whose built-in service node lacks its credential** ("Missing required credential:
  youTubeOAuth2Api"); an HTTP Request node with a predefined credential type does not block it. Build sign-in steps as HTTP
  requests (YouTube: resumable upload, start → download → PUT) so a workflow can go live before a person signs in.
  Activation also returns before the webhook listens: `untilListening()` waits for a real ping (with the secret) to answer
  `{ ok: true }`, since a re-activated webhook answers 404 or 5xx for a moment; `publish()` retries a refused activate (n8n
  re-activates an updated active workflow by itself, and an activate sent meanwhile can be refused); n8n idle can take 20s+ to
  answer its first API call (`TIMEOUT_MS` 45s). These made the first click of a rebuild fail and the second work (2026-10-19).
  A failed setup removes what it made (`undo`); a failed **rebuild** first puts the previous version back (`restore`), or the
  live workflow would point at the new Meta credential `undo` deletes.
- **Uploads** (`publishing/uploads.js`): a file from the computer is streamed to `MEDIA_DIR` (byte cap, identified from its bytes,
  never the browser's type) and served at `/api/public/media/<32 hex>.<ext>` before the public token check, because
  Meta and n8n fetch it by link. The link uses PUBLIC_BASE_URL, so Facebook/Instagram can only fetch uploads on the
  server; locally only n8n (YouTube, LinkedIn) can. `attachMedia` takes one past the end to add undescribed media.
- **AI-designed posts are the one exception, and only because every word is checked** (`media/designed.js`, 2026-10-21, at
  the user's direction: code-drawn text could not match an agency's posts). The model draws the whole canvas (drawn as a
  band it came out small and boxed); code asks for calm areas under the logo and contact bars (`reservedSentence`),
  lettering just the headline, a short line and short labels (`DESIGN_LIMITS`). A vision model transcribes
  the words and answers yes/no questions (`CHECK_SCHEMA`); **code decides** (`checkWords`, `judgeDesign`): a missing,
  misspelt or extra word, a blade, blood, a malformed body or a crowded logo fails it; the backup model tries once; then
  the brand poster. Logo, tagline, phone, website, slide number and body text are code's. Never name the brand in the
  prompt (a model lettered it and invented "Get a quote"), never name a frightening thing (image models draw what they
  read: code picks friendly icons, `iconFor`), and count animals exactly (`animalsIn`: "a beagle puppy" is one).
  **The art director writes the whole prompt and chooses the format** (`artDirectorBrief`, Claude via
  `nonSearchingProvider`): hand-written prompts were what made the test designs premium. **No fixed layout** (the user,
  2026-10-21: posts must not all look alike, and the engine must not be boxed in): `DESIGN_FORMATS` are starting points
  it may mix or go beyond, `EXAMPLE_BRIEFS` show the standard in different formats, and it is told the brand's recent
  formats (avoid repeating) and the briefs of designs a person approved (`designHistory`: learn what the brand likes).
  After a failed check it **rewrites its brief from the check's findings** before the next try (`previous`). A carousel
  keeps its first slide's format (`keep`). Code owns only the words, safety and the bar areas: `briefProblem` drops a
  brief with other quoted words, anything frightening, the brand's name or a silly length (the code template is drawn
  then). The check judges finish, not one style (`unfinished`: empty areas, a boxed photo, a cut-off subject, a lone
  object). `drawn.format` and `drawn.brief` are kept on each image. Seedream is tried twice, then the backup.
  **Code places the brand around the design, not the design around the brand** (`finishDesign`, 2026-10-21): image
  models do not keep margins (asked for a calm top 12%, Seedream put the headline at 6%; given percentages, the art
  director drew bands), and a vision model's boxes were ~10% off. So the pixels decide: `detailMap` (render.js,
  edge strength per cell in Chrome) → `busyFromDetail` → `brandPlacement` picks a top corner and size for the logo
  (tagline only if it fits) and a full contact bar or a compact pill; a second look (`COVER_SCHEMA`) confirms.
  No percentages in any prompt. With no free top corner the logo goes **into the contact bar** (`logo.align: 'bar'`),
  and the bar may lie over a rug or a bed's edge; the second look still refuses a covered face, word or subject.
  **A design must say what its post is about at a glance** (the user, 2026-10-21, after a calm dog in a cosy room
  illustrated "Diwali can feel loud for pets"): the art director reads the whole post (`pieceText`), writes the
  one-second `story` first, shows the post's point (the relatable moment with gentle tension, or a prop that names the
  topic, as on the brand's agency posts: a calculator for costs, a checklist card for tips, question marks), the hero big
  and close, and may add 2–4 badge `labels` that code keeps only in the post's own words (`postLabels`). The check
  flags an `offTopic` picture. **One drawing, one more only for a real defect** (2026-10-22: 104 of 121 paid designs
  were refused on 12 pieces, 42 of them by a placement bug that refused every slide whose subject ran behind its own
  text card, and the redraws plus an automatic $0.15 Nano Banana backup per slide emptied the fal balance):
  `judgeDesign` splits `hard` (misspelt/invented words, garbled letters, blade, blood, frightening, malformed) from
  `notes` (unfinished, off topic, branding over something, a word of the post's own on a prop). A usable design is
  used with its notes (`drawn.notes`), the approver decides; only `hard` pays for the second drawing; there is no
  automatic backup model; a carousel stops designing after two slides in a row with real defects. **The art director
  knows the frame** (`frameSentence`: logo in a top corner it chooses as `logoCorner`, the contact strip, a slide's
  text card over the lower third) and the image model is told the same (`reservedSentence(layout, { corner })`), so one
  request usually does it; labels are 2–3 badges of 1–2 short words (Seedream misspells small, long words).
  **The art director learns from the brand's own designs** (`media/lessons.js`, weekly free task `designlearn`,
  migration 030 `marketing_design_lessons`): the memory is read from what the app keeps (`drawn`, `designOptions` with
  each drawing's brief/story/check, a person choosing another drawing, a rejection's note, the learning loop's results
  against the platform's typical post); code writes the lessons (`designLessons`: best briefs by real results else
  approved, "avoid" lines, formats doing best) and a change is an agent row in the audit trail, so the agent report
  shows it. Once there are 3 of its own best designs they replace `EXAMPLE_BRIEFS`. No model grades its own work.
  **Market design trends** (`media/designTrends.js`, task `designtrends`, off by default, ~$0.01 a run): one Perplexity
  search for how posts in the industry and country are designed now; a note is kept only with a source among the
  pages the engine read, nothing frightening, quotes stripped; stored as `lessons.market` (the lessons task keeps it)
  and shown to the art director as ideas, not rules, for 45 days (`freshNotes`).
  **A risky headline is lettered by code, not the image model** (`letteringRisk`: a list, "…", 10+ words, a word
  over 10 letters, a long line under it; 2026-10-22 "Diyas, fairy lights, candles, crackers…" came out "Divas …
  spackers", and the paid redraw "cxackers"). The picture is then drawn with no words and code letters the headline in
  the brand's fonts on the calmest band (`letteringPlacement` from `detailMap`'s `light`/`values`; ink by brightness).
  After a spelling defect the one redraw always switches to code lettering (`spellingDefect`). This is how agencies
  work too: AI for the picture, a designer (here code) for the words. `drawn.lettering` is 'ai' | 'code'.
  **Every paid design is kept** (`design_options`, migration 029, `keepDesignOption`
  via `onDrawn`), passed or refused, newest first, across regenerated versions; "Use this" (`useDesignOption`, through
  `setMedia`) puts one on the piece. The user, 2026-10-21: "we paid for this", never throw one away.
- **The prompt was the gap, not the model (2026-10-23).** Given an agency's post, ChatGPT and Gemini each wrote a prompt that
  drew a 99% match; ours were one paragraph. Their prompts are a senior designer's brief in **labelled sections** (Canvas &
  format, Main visual with the camera angle, Light & colour grade, Composition, Typography, Decorative details, Mood &
  finish), so the art director now writes that shape (`EXAMPLE_BRIEFS` are sectioned; lines are kept, `briefProblem` allows
  4000 characters), and so do the Manual tab's prompts. **Reference designs** (Brand kit → Design references,
  `media/references.js`): an agency post the brand likes is read once by a vision model (~2¢) into its recipe (those sections,
  no words: quotes stripped, never its subject, brand or logo), kept in `lessons.references` (max 8; `runDesignLearning`
  keeps them and `market`), and offered to the art director (`historyFor`) and the Manual prompts; with references the
  built-in examples are dropped. **Code lettering is set like an agency's**: the art director picks `typeStyle`
  (serif for a festival/greeting: a light lead word over a big coloured word, `stackParts`; rounded for a playful hook;
  sans = the kit's heading font) and `ornament` (a small icon on a short divider, `ORNAMENTS`); Playfair Display and Fredoka
  (OFL) are bundled for it. Gemini's own advice matches ours: draw the photo without words and letter it afterwards.
  First paid test (2026-10-23, $0.105, Diwali + "compare dog insurance"): both agency-level when Seedream lettered. Two fixes
  from it: a **badge label the art director added and the model left out is a note** (`judgeDesign` `optional`; a misspelt
  one still shows as an invented word, the headline is never optional), since a perfect design was refused and redrawn for
  it; and a **code-lettered brief asks for no Typography section, divider or icon** (the picture drew its own paw divider
  under ours), its examples are shown without those lines.
- **No automatic Nano Banana.** On 2026-10-21 the old fallback drew 39 Nano Banana Pro images at $0.15 ($5.85 of the $10 fal
  balance, more than the 97 Seedream drawings at $3.40). `designModels()` returns the main model twice; Nano Banana is used
  only if someone sets it as the design model in Settings. fal's usage page lists each model separately.
- **The Manual tab** (a piece's dialog → Manual; `media/manual.js`, migration 032 `manual_prompts`, the user, 2026-10-22):
  when the APIs' result is not liked, anyone can make the media by hand. "Write the prompts" (one AI call, ~1–2¢) gives a
  polished prompt per picture, slide and video scene (the art director's rules; code checks each, else its own
  template) plus the voiceover; free tools are listed with what their free plan gives and its business-use catch
  (`client/src/lib/manualTools.js`: every link opened first; Kling's free clips may not be for business use, Pika's
  are; Sora's app shut down in April 2026). The upload puts the file in its slot; "Add my logo and contact strip"
  stamps the brand by code (`stampBrand`, free), and on a slide its approved text card and number too. The upload box
  takes a dropped file, a picture dragged from another tab (often only its link arrives: `storeFromLink` fetches a public
  one, every hop SSRF-checked; ChatGPT/Gemini keep theirs private or as blob: links, so the box says to right-click →
  Copy image and press Ctrl+V, which always works), or a paste. **A video is made from the person's own clips by our
  engine**, not an editing app (the user, 2026-10-23): each scene card takes its clip (`uploadSceneClip`, kept in
  `manualPrompts` with ffmpeg's measured length and size, kept through "Write them again"); "Make my video"
  (`makeManualVideo` → `startVideo({ ownClips })`, keyed by the engine's plan index `planIndex`: a long video's chapters
  follow its title scene) puts each clip in its scene ahead of stock footage and the paid AI opening clip, with no stock
  search for it, and adds voice, captions, logo, music and the end card as usual (`drawn.ownClips`). A finished video
  made elsewhere can still be uploaded from a small link. **A person's clip is never looped** (2026-10-23: 18 s of
  clips made a 27 s video, each replayed under a longer voice line): `fitClipArgs` fits it to the scene once (slow
  motion up to `MAX_SLOW` 1.4×, then its last frame held; a longer clip is cut), and the Manual tab asks for clips as
  long as each voice line takes (`sceneSeconds`, ~15 characters a second, never under the plan).
- **A piece has one video** (2026-10-23: a remake was appended beside the agent's video, and a Reel carried two). The
  engine replaces the piece's finished video (`isFinishedVideo`); the replaced one goes to `videoOptions` (migration
  035, max 6), and "Versions of the video" (`VideoOptions.jsx`, `useVideoOption`, `POST …/video/use` with `optionId`
  or, for a piece from before the fix, `mediaIndex`) switches between them. `setMedia`'s builder may return
  `{ media, fields }` when another field changes with the media.
- **Stop a video** (`DELETE …/content/:id/video`, `stopVideo`): each job has an AbortController and runs inside
  `stopSignal.run(signal, …)` (ffmpeg.js, AsyncLocalStorage), so every ffmpeg/HyperFrames process it starts is killed on
  Stop without passing the signal around, and `step()` ends the job between steps. It ends as `stopped` (never
  `failed`), and the media agent records `stopped`, which the `media` task never remakes. A video keeps going when its
  dialog closes: the Manual tab and VideoMaker pick a running job up on open, and starting one refreshes the content
  list, whose row shows the progress.
- **A theme for the plan or one piece, and the reference-category share** (the senior's demo, 2026-10-22): a plan's
  `theme` (migration 033) and "Write a piece"'s theme go into each piece's brief (`brief.theme`) for the planner, the
  writer and the art director. With no theme typed (the weekly plan task, or Plan with the box empty), the planner
  chooses one from the evidence (an occasion in the period, the season, a trend; `theme` in its schema, kept only when
  none was given; a multi-week plan keeps the first week's) and the plan records `themeBy` 'agent' (migration 034);
  editing it on the plan makes it 'person'. Brand → Channels: `referenceCategory` + `referenceShare` (%); `planning/blend.js`
  `blendPicks` (code, deterministic over the whole plan, by the category's own label words, any business) picks which
  posts on other categories also carry it (`brief.blend`).
- **Content screen and piece dialog (2026-10-26)**: the list opens on Pending approval (`status=all` is All; the cards count the
  whole site from `statusCounts` unless a platform or campaign is chosen). The dialog stays mounted across pieces, so it resets
  its panel, instruction, tab and view per `contentId`; Regenerate/Repurpose open at the top. **Reject deletes the piece**
  (the controller rejects, which records the reason in the audit trail, then `removeContent`; the dialog closes via
  `onRemoved`). A rewrite of a piece that had Manual prompts writes them again (`runJob` marks `manualPrompts.refreshing`,
  the tab polls), and a clip stays only on a scene the rewrite left the same (`setAside` counts the rest). The AI review
  shows keyword density (`content/keywords.js` `pieceKeywords`, the SEO audit's own engine, hashtags left out, focus = the
  final check's keyword or the planned search phrase; a term is flagged only when both frequent and dense).
- **Paid ads (Performance, `dashboard/ads.js`, `GET …/dashboard/ads`)**: code, not a model, and nothing spends. Ad tools for
  the brand's channels with direct links (opened 2026-10-26), and suggestions: boost a post at 120%+ of its platform's
  typical post (the learning loop's measure, mature posts only), promote occasion posts due within 21 days (`occasionOf` on
  title + theme), and Search ads on non-brand Search Console queries ranked 8–20 with their landing page. No budgets made up.
- **The content list shows media being made** (`making` on a row while the media agent works, like a video's progress).
- **Pictures with words are drawn by code, never by an AI model** (`services/marketing/media`): the approved words and any
  disclaimer must come out exactly. A template is a pure function returning HTML whose fonts, logo and photo are data URIs;
  the renderer refuses every network request but data:. Text fits by shrinking until the text's own box (`.inner`) fits the
  room it has; comparing the container's scroll size made a 9px layout rounding shrink a headline to its floor. A piece's
  media changes only through `setMedia` (approval cleared, audited). The logo is set only by an upload; `cleanKit` drops a
  logo that is not one of our stored files. Pixabay: cache searches 24h, download only the chosen photo, keep it ourselves.
- **A button never carries text the model or the data wrote.** shadcn's Button is `whitespace-nowrap`, so a label like
  `Delete "<a piece's full title>"` widened Scout's panel into a sideways scroll (found in the demo prep, 2026-10-13). Put
  the long text in the card or row; the button names the verb ("Delete", "Run it"). A chip that must show dynamic text gets
  `h-auto whitespace-normal max-w-full`. Check new cards and chips with the longest real text at 390px before handing over.
- **A dialog that switches between rows reuses its children's state**: key per-row panels by the row id (`key={content.id}`),
  or one piece's typed headline is drawn onto the next. A hex box applies a colour only at six digits: "#0a7" is itself a
  valid short colour and was expanded mid-typing.
- **Results come back by asking, not by n8n pushing on a timer**: RankScope sends `{ event: 'metrics', accounts, posts }` over
  the same signed publish webhook (`requestMetrics`), and the workflow's "Metrics:" branch reads Facebook/Instagram/YouTube and
  answers at once; the one scheduler (`socialmetrics`, daily, free) decides when. Only a workflow built with the branch
  (`settings.n8n.features` has 'metrics', set by one-click setup) is asked: an older one would fall into its publishing
  switch. Metrics reads use `continueRegularOutput` so one deleted post never loses the run; the Code nodes are
  `String.raw` because their regexes must reach n8n with their backslashes. Accounts are summed per platform (the
  dashboard keeps one row per platform and day). LinkedIn waits for the Community Management API.
- **Two video styles share one gather** (`video/index.js`, 2026-10-21): the job first gathers every scene (voice, length,
  footage, still or backdrop, the fal opening clip), then assembles it: `assembleStandard` (ffmpeg, as below) or, when the
  kit's `videoStyle` is 'motion' and the video is vertical (`videoStyleFor`), `assembleMotion`: one HyperFrames composition
  (`video/motion.js`, pure) rendered by `video/hyperframes.js` as a child process with `HYPERFRAMES_NO_TELEMETRY`, our
  ffmpeg and the crawler's Chrome. Any Motion failure falls back to Standard from the same scenes (`styleFallback` on the
  job and the video), so nothing is fetched or paid twice. HyperFrames rules learned in the trial: every `<video>`/`<audio>`
  a direct child of `#root` with its own id (inside a timed section a video shows wrong frames; without an id it renders
  frozen); GSAP is served from the project folder (`gsap` package), never a CDN; a silent render has no audio stream, so
  `silentTrackArgs` adds one before the music mix. Pinned exact (`hyperframes` is pre-1.0). Motion is several times slower
  than real time (13 min for 75 s on the dev laptop); long landscape videos stay Standard.
- **Videos are made by our own engine, not a paid service**: Google voice (the service account's project needs the Cloud
  Text-to-Speech API on), Pixabay footage, overlays drawn in Chrome as transparent PNGs, ffmpeg to encode (every scene with the
  same settings so the join is a copy). A landscape clip in a vertical video sits over a blurred copy of itself: a cropped
  16:9 clip blown up to 9:16 is too soft. Clips are ranked by how many searched words their tags name (Pixabay's order is
  popularity: a dentist's chair came first for "dog veterinarian"). Jobs run one at a time and live in memory; work files
  sit in `MEDIA_DIR/.work` (same disk, so the finished MP4 is a rename) and are removed. ffmpeg: `apt install ffmpeg`, or
  winget's Gyan.FFmpeg (found in its package folder when PATH predates the install), or `FFMPEG_PATH`.
  Voice and captions are each optional (brand kit defaults `videoVoice`/`videoCaptions`, overridable per video): silent with
  captions, a scene lasts long enough to read (`readingSeconds`); silent and uncaptioned, the script's own lengths.
- **The media agent** (`media/auto.js`) runs after the content agent writes a piece that passed review: video for a
  script, slides for a carousel, a card (stock photo + headline) for a post with an image slot. Free paths only; the brand
  kit's `autoMedia` switch turns it off. **Approve & publish now** approves the exact version, then sends it to every
  account that can take it now; it is disabled until a video piece has its video and a carousel its slides.
  Each attempt is recorded on the piece (`media_agent`, migration 025: working | done | failed, note, attempts) and shown
  with its media ("Try again now" → `POST …/content/:id/auto-media`). Video jobs live in memory, so **every server
  restart (each `node --watch` edit) kills them**: the free `media` scheduler task (continuous) remakes what is missing:
  never tried, "working" from before this boot or over 45 minutes, failed fewer than 3 times and over an hour ago.
  **A voice that cannot speak is skipped, not an error** (`voiceBlocker`: no Google service account, a Sarvam/ElevenLabs key
  missing, or a paid voice with no budget): an automatic video is captioned instead and says why (`drawn.voiceSkipped`);
  a voice a person ticks by hand must work or refuses. Video scenes use free AI photos only when the kit's
  `autoPhotoSource` is 'free-ai'. **A script is one video** (`oneVideoSlot`): a writer that gave a slot per scene
  ("video", "graphic") left the piece never ready; only the first video slot and a thumbnail are kept.
  Pixabay throttles a photo download while a video searches it: downloads retry on 429, and a card falls back to the
  poster without a photo.
- **A piece previews as its network shows it** (`components/marketing/PlatformPreview.jsx`, the default on Preview): the
  server's `caption` (the spec's `checkText`, exactly what `postFrom` posts) with the attached media, laid out like
  Instagram, Facebook, LinkedIn, YouTube, X, Google Business, a Reel/Short phone screen or a Story. Brand name, logo and
  handle come from `identity` in the content view. A new platform/format needs a branch in `previewKind`. The preview
  wrapper is `w-0 min-w-full`: a `truncate` name inside a flex row still counts at full width when the dialog's grid
  sizes its column, and pushed the dialog sideways on a phone (a clamped line, `line-clamp-1`, does not). The user
  wants the preview compact (small cards, ~270px for Instagram) and the media section left as it is.
- **A video scene never shows the bare brand background while the piece found footage** (`borrowFromNeighbours` in
  `video/scenes.js`, 2026-10-14: a Reel showed only the background for 14 seconds of "four quick text cards…"):
  an unused clip or photo that matched a nearby scene, else the nearest scene's picture again; the background only
  when the whole piece found nothing.
- **Facebook/Instagram download media from the internet**: a stored link to this computer (`http://localhost:5173/...`)
  failed on Meta's side as "Video download failed with: HTTP error code 403". `supports()` now refuses it in words
  (`isPrivateLink`), and `postFrom` rewrites our own media links to the current public address (`currentMediaUrl`),
  so media made before deploy or a domain change still posts.
- **Check every content format against the workflow when either changes**: `supports()` must refuse what the workflow has
  no step for (at scheduling, in words), and a format the workflow can post must not be refused. Missed until 2026-10-07:
  LinkedIn video (refused though LinkedIn takes video; now register → parts → finalize), Google Business Profile and
  LinkedIn articles (accepted though nothing could post them; now refused). Loop over `listSpecs()` × `supports()` to audit.
- **Stories, Reels, documents, thumbnails, Google Business (2026-10-07)**: a Facebook Reel goes through `/video_reels`
  (start → `rupload.facebook.com` with `file_url` and `Authorization: OAuth <page token>` → finish), never `/videos` (that
  is an ordinary video). Stories are drawn frames (`drawStory`, `storyHtml`: words kept out of the top 250px and bottom
  330px the apps cover; the footnote = the disclaimer, verbatim, on the last frame) or one video; every frame is
  uploaded/created before any is posted, then they post in order. The sticker cannot go through any API. A LinkedIn
  carousel goes as a PDF made **at publish time** in the connector (`media/pdf.js` `carouselDocument`, named from the
  slide links so a retry reuses it; null → falls back to images), never stored in the piece's media. A long YouTube
  video's thumbnail is its first picture (`publishEvent.thumbnail`; not Shorts); a refused thumbnail answers
  `ok` with `warning` (needs a phone-verified channel), shown amber in the attempts. Google Business Profile posts with
  an HTTP node on `googleBusinessProfileOAuth2Api` to `/v4/accounts/…/locations/…/localPosts` (a GBP account id is that
  path, so `parseAccounts` allows `/` for it only); Google downloads the photo, so local links are refused like Meta's.
  A Reel's id is a video id (no `_`): the metrics read leaves out `shares` for it; Stories are not measured.
- **Off-page SEO is free sources plus our own crawler (M9, 2026-10-08)**: Bing Webmaster Tools (GetLinkCounts → GetUrlLinks;
  the site URL must match the one registered, so `bingSiteCandidates` tries https/http × www; GetUrlLinks' `link` is tried plain,
  then JSON-quoted, as Bing's two sample formats differ), a Search Console Links export uploaded as text/csv (the report has no
  API; "Top linking sites" rows have no page and are only counted), the tracker's live links, and GDELT news. A reported
  link is never trusted: `checkBacklinks` opens the page (capped 25 per run) and a live link that goes away becomes `lost`
  with `lostAt` and an alert (`raiseAlerts`, shared with the daily alerts task); a page that fails to open counts as lost
  only after 3 checks in a row; a row is never deleted. Open PageRank: 100 domains a request, cached 30 days per site.
  **GDELT answers a throttle as plain text** and throttles this network often: the `mentions` task records a throttled
  run as a run, not a `skip` (a skip is due again in 15 minutes, which is what GDELT asked us not to do); likewise the
  `backlinks` task skips only while nothing is set up. Unlinked mentions go to the tracker via `addLinks`, whose
  `parseLinkInput(..., { statusAsGiven: true })` keeps `todo` although the article URL is set (a typed URL otherwise means live).
- **Off-page works on the brand's whole domain** (`registrableDomain` in `gsc/metrics.js`): the TommyAndFurry site in RankScope is
  `new.tommyandfurry.com`, but its backlinks point at `tommyandfurry.com` and other subdomains. A link to any `*.tommyandfurry.com`
  page counts (crawler check, tracker check), a link between the brand's own subdomains is internal, and Bing is asked about every
  verified site in the account under that domain (`GetUserSites` → `brandSitesIn`). Bing had all four TommyAndFurry sites verified
  on 2026-10-08 but no link data yet (a newly added site takes days). **Directory listings** (tracker links of type Directory) are
  also checked for the same name, address and phone as Brand → Facts (`listingCheck`: "&" = "and", phones by their last 10 digits,
  an address by its PIN code and distinctive words); Brand → Facts had no address or phone for TommyAndFurry on 2026-10-08.
- **One Settings screen** (`/settings`, sections by `?section=`): Automation (per site, `/settings/:siteId`), SEO, Marketing,
  AI, AI calling, n8n (shared by marketing and calling) (the registry's `GROUPS[].section`) and Users. A model list
  states a cost per AI call (or per photo/second/question), never a bare per-million-token rate. `/app-settings` and `/users` redirect there. A new key group needs a
  `section`; messages that send people to a key name the section ("Settings → Marketing → Media"), not "App settings".
  A model setting lists its known models (`choices` in the registry, with "Other" for a typed id, still checked by the
  setting's type). A group with unsaved changes shows a Save bar that sticks to the bottom of the screen; it sits
  *after* the `Panel`, because the Panel's `overflow-hidden` stops `position: sticky` working inside it.
- **Shell patches lose backslashes here, `\b` included** (it became a real backspace byte): write patch scripts with the Write
  tool and run them with node; never put a regex or an escape in a Bash heredoc or a sed replacement.
- **Kinetic captions and the Sarvam voice (2026-10-08)**: vertical videos draw each caption chunk once per word with the spoken
  word on the accent colour (`kineticFrames` in `video/plan.js`: a word's time is its share of the chunk by length + 2;
  `kineticCaptionHtml`: white words, a thick dark outline via `-webkit-text-stroke` + `paint-order`, no box). The brand kit's
  `videoCaptionStyle` ('kinetic' default | 'box'); landscape chapters and scenes over `KINETIC_MAX_FRAMES` keep the box, since
  every frame is one looped image input to ffmpeg. Sarvam AI (`premium/sarvam.js`, Bulbul v3, `api-subscription-key`,
  `target_language_code`, ≤2,500 characters a request, WAV back, checked to be 24 kHz mono 16-bit so it joins like Google's) is a
  third voice provider; paid, so it needs the brand kit's premium budget like ElevenLabs (`voicePrice`: $0.04 per 1,000 characters).
  Voice languages now include eight more Indian languages (Google speaks them too).
- **The brand poster (2026-10-09)** (`posterHtml`, the default card for the media agent and the card maker): light background,
  the headline in two colours (`headlineParts`: words between *stars*, else after a colon/dash, else the last 2–3), the photo
  in a rounded frame over an accent block, an optional sticker (`badge`, ≤40), the logo, and a footer strip with the kit's
  `phone` and footer line. Works without a photo. Every card headline carries `data-trim`: at the fit floor (`data-fit=".5"`)
  the optional line goes, then the headline ends early with "…" at a word (never below 3 words), since a 150-character
  headline was cut mid-line on a 1200×628 card. Automatic headlines go through `shortHeadline` (≤80, or a clause break ≤96).
- **An AI photo is asked for as a photographer's brief, never as the slot's designer description** (`media/photoPrompt.js`).
  Found live: "Create a LinkedIn banner showing … documents labelled …" and "a family at a busy clinic" drew crowds with merged
  bodies and a dog's tail in a man's hand. The writer now gives each image slot a `photo` prompt (MEDIA schema: one moment, at
  most one person and one pet, the emotion named, nothing with words); older slots go through `photoSubject` (drops design
  openings and sentences about text/documents/screens, `fewerPeople` turns crowds into one pet parent). `photoBrief` adds the
  camera and "no text". **Image models draw the words they read**: "at most one pet" drew two animals and a sentence
  naming legs, tails, hands and fingers drew a third hand (FLUX.2 klein 4B, 2026-10-10). The brief states counts plainly
  ("exactly one dog", `animalIn`), gives a calm pose with one hand resting (hugs and holding come out with extra hands),
  and never lists body parts or things to leave out. Director lines are cut to their subject ("Film a home scene with …",
  "… and holds a phone showing a checklist" → the part before it, `beforeTheWords`); a line about a screen gives nothing.
  **The agent decides the photo, nobody fills a form** (a brand-kit "photo style" was built and removed the same day at the
  user's direction: the app is automation). With an animal in the subject the person is left out (`withoutPeople`: "a dog
  owner beside their dog at home" → "A happy, healthy dog at home"), for every brand, since a person touching an animal is
  the small model's worst case; a slot with nothing to photograph gets what the piece's own text is about (`subjectOfText`:
  its animal, else `FALLBACK_SUBJECT`). The look is one bright commercial default (`DEFAULT_LOOK`). Only a subject a person
  typed is drawn as typed (`people: 'allow'`); the agent's own is `'auto'`. The photo is made at the shape it is shown in (`posterPhotoSize`, `photoBoxFor`).
  Free photos are made **one at a time, the earlier ones kept to pick from** (`aiPhotoOptions`, `count` 1 by default, up to 3;
  stored, $0 logged each; `drawCard` with `aiPhotoUrl`); three at once spent the account's ~40 a day too fast. The screen shows
  `freePhotosToday()` (logged Cloudflare photos since 00:00 UTC, all sites: the allowance is per account). A slot with nothing
  to photograph ("three customer-facing themes") gets `FALLBACK_SUBJECT`; a person can type the subject (`subject`).
  A side-by-side on 2026-10-09: with a simple prompt FLUX.2 klein 4B was excellent; Leonardo Phoenix was the most cinematic
  but ~4 a day free (`@cf/leonardo/phoenix-1.0` works as the model setting, with `NEGATIVE_PROMPT`); FLUX.1 schnell is square only.
- **Free AI photos are Cloudflare Workers AI (2026-10-09)**, never a bot driving an AI website (terms of service, CAPTCHAs,
  watermarks, no commercial licence on free plans). `media/cloudflare.js`: FLUX.2 models take multipart form data (prompt,
  width, height 256–1920, multiples of 16 here), FLUX.1 [schnell] JSON with the prompt only; the answer is `result.image` in
  base64. 10,000 free neurons a day (~40 photos); past it Cloudflare refuses until 00:00 UTC, and the media agent
  (`autoPhotoSource: 'free-ai'`) falls back to a stock photo. Free, so no budget check, but logged in `marketing_media_spend`
  at $0. The model id starts with `@`, so it is a `text` setting with its own pattern (the `model` type rejects it).
  A **backup account** (`media.cloudflareAccountId2`/`cloudflareApiToken2`, added at the user's direction on 2026-10-10 after
  being told the provider may treat a second free account as getting around its limit) is tried only when the main one
  answers with a used-up allowance (429); the main one is then skipped until 00:00 UTC (`spentUntil`, in memory). Any other
  refusal (a bad token) is reported as it is, without trying the backup.
- **Google Flow cannot be automated (tried and removed, 2026-10-12).** A worker driving a signed-in Chrome (Puppeteer) got
  everything up to Generate right (Video · 9:16 · Veo 3.1 Lite · x1, 10 credits), and the first real clip came back "Failed:
  We noticed some unusual activity": Google's bot detection. **Never work around it** (stealth plugins, hiding the automation
  flag, Selenium instead, faking a person), on any account, even a throwaway one. All of it was removed at the user's request,
  with its migration 024 (run only on the dev machine; table and `schema_migrations` row dropped), so 024 is free. The
  allowed automatic route is Veo on Vertex AI (paid per second; the $300 Google Cloud trial covers it); the free route is a
  person pressing Generate in Flow and uploading the clips.
- **A video's scenes are chosen automatically (2026-10-09)** (`video/scenes.js` `pickScenes`, called by the render; nothing
  stored, nothing to review). Found live: scenes got stock clips unrelated to their line, because a clip was taken when its
  tags named one searched word and the searches fell back to "dog". Each scene now gets: a stock clip on a **strong match**
  (`isStrongMatch`: whole tag words, two thirds of the scene's key words, layout words like "two", "neutral", "displays"
  ignored; "plan" is not "plant"), else a **Pixabay stock photo** matching the scene's own words, else a **free AI photo** of
  the line (`sceneSubject`: the writer's per-scene `photo` prompt, else the cleaned visual/voiceover), else a stock photo of
  what the piece is about (`pieceSubject`: the first scene naming something), else the **brand background**; never a loose
  clip (a tailor for "estimate", a bird for "claim"). Photos move with `motionArgs` (zoompan on a 2x picture, four moves in
  turn). **Pixabay allows ~100 calls a minute**: photos are searched only for scenes without a clip, the second orientation
  only when the first found too few, downloads one at a time with a retry on 429 and the next candidate after a failure.
  The engine's `services.searchClips/searchPhotos/downloadPhoto` are passed in so tests stub them. A video with AI photo
  scenes is `aiGenerated`. **A storyboard a person checks and edits was built and removed the same day**: the app is meant to
  run on its own, and the per-scene controls were too much to ask. Its migration 022 was deleted (it had run only on the dev
  machine, whose table and `schema_migrations` row were dropped), so 022 is free for the next migration.
  An unbreakable error string (Instagram's JSON) widened the piece dialog past a phone: error lines use
  `[overflow-wrap:anywhere]` (`break-words` does not shrink a grid's min-content).
- **Background music is the site's own library, free (2026-10-09)** (`video/music.js`, Brand kit → Music for videos): licensed
  tracks uploaded once (`storeAudio`: MP3/M4A/WAV/OGG known by their bytes, `audioInfo`; an `ftyp` M4A brand only, so an MP4
  video is never an M4A; length and "has sound" read by `mediaSeconds`), each with a mood. `moodFor(script)` picks the mood,
  `pickTrack` the track (stable per piece id, spread across pieces), and the existing `musicArgs` loops/trims, fades and ducks
  it. `musicSourceFor(kit, requested, { eleven })`: kit `musicSource` none | library | elevenlabs (`videoMusic` stays equal to
  "ElevenLabs is the source" so older kits carry over); asked for music with no tracks and no ElevenLabs → 'missing' → a 409
  in words. A saved kit may only edit or remove uploaded tracks (`keepUploaded`), like the logo. The video records the track
  and its licence link (`drawn.music`) as proof if a platform flags it. **Trending songs are never mixed in**: the platforms
  license them only inside their apps and mute or block a hit in our file; a trending sound is added by hand (post by hand).
- **Premium media never spends without a budget**: each site's brand kit has `premiumMonthlyUsd` (0 = off). Every paid call
  (fal.ai photo or clip, ElevenLabs voice or music) is estimated with `prices()`, checked with `assertBudget` (a video's
  total is checked in `startVideo`, before the job starts) and recorded in `marketing_media_spend`. The model ids are App
  settings (fal endpoint ids), so a better model is a setting change. AI pictures never carry text: our headline is drawn on
  top, and the prompt forbids text and logos. AI-made media is marked `aiGenerated` (Meta/YouTube ask for a label). Tests
  stub fetch for both providers: no test spends.
- **A publishing failure is explained, not dumped** (`publishing/explain.js`): match the platform's code or a stable phrase and
  return title, why and steps; the raw message stays on the delivery (Details). A new recurring failure gets a branch and a test
  with the message exactly as stored. A post deleted on the platform is a delivery `removed` (results check or "Deleted there");
  posting it again uses a new idempotency key (`again:N`), never the old success.
- **An `HttpError` message is shown to the person even for 5xx** (`errorHandler`); anything else is a bug and shows a plain 500.
- **Credentials never leave `connectionContext()`**: lists read `CONNECTION_PUBLIC_FIELDS`, never `credentials`.
- **A piece's publishing state lives in its deliveries** (`marketing_deliveries`, one per destination). Never set a
  piece's `status` to scheduled/published directly: change deliveries, then `refresh()` writes `summarize(deliveries)`.
  Anything that sends must claim the **delivery** with `updateIf`, and its idempotency key includes the channel.
- **Port 5000 may be the user's own `npm run dev`.** For a live test, run a second server on another port
  (`PORT=5055 GSC_SYNC=off IDENTITY_DEV_USER=<name> node src/index.js`) rather than killing theirs. It serves `client/dist`.
- **A task can only use the frequencies it declares** (`frequencies` in `automation/schedule.js`); `continuous` (every
  tick) exists for publishing and AI calling only (a missed call's retry is due within minutes, not a day).
- **Messaging goes straight to MSG91, one MSG91 company per site** (2026-10-23/26, `services/messaging`, ROADMAP MS1–MS7):
  not through n8n. TommyAndFurry sends from MSG91 company **novacred3** (WhatsApp 917758832655); the docboyz company is
  Zapfin's (its invoices) and still carries the live login OTPs on header NOVATF: never change NOVATF, its templates or
  docboyz's AuthKeys. A send is recorded before it goes and a timeout is `unknown`, never retried; a report only moves a
  message forward; STOP blocks every later send (`blocked`, MSG91 is not called). Numbers go through `toMsisdn`: a number
  without 91 was read by MSG91 as Saudi Arabia (966) and refused. The AuthKey and webhook token are sealed per site and
  never listed; the webhook address is a manager's (`GET …/messaging/webhook`). AI calling's `whatsappVia: 'msg91'` routes
  every WhatsApp the agent sends and the missed-call SMS (MSG91 template variables `var1` name, `var2` enquiry). The
  request shapes follow MSG91's docs but were first run only against a stand-in: if a live send is refused, compare with
  the template's "Code (JSON)" in MSG91 → Manage Templates and fix `client.js` only.
  **The inbox (MS3): the model writes a draft, code decides everything else.** A question the calling knowledge cannot
  answer gets the holding reply with no model call; a reply is checked on the text as sent (`checkReply`: a banned claim or
  term blocks, a new figure/name/outside link needs `acknowledge`), disclaimers are appended by code when it states money,
  and only a person sends, inside WhatsApp's 24-hour window. "Call me" goes to AI calling (`source: 'whatsapp'`) under its
  own rules, except a "call me" naming its own time (`mentionsTime`: "after 5" would have been called at once), which a
  person books. Automatic drafts (`autoDraft`) are off by default: an AI call per message.
  **Templates (MS4): the model drafts, `templates.js` decides whether it can be submitted** (Meta's variable and button
  rules; DLT's brand name, `{#var#}` and the CTA whitelist in `settings.ctaUrls/ctaNumbers`). A submitted WhatsApp template
  is locked; a rejected one edited becomes a new draft under a new name (Meta keeps the old). DLT has no API: SMS templates
  are copied to the portal by hand and their 19-digit IDs pasted back; the MSG91 side is the app's: a DLT ID saved makes
  `linkSmsToMsg91` add the template to MSG91 (`/sms/addTemplate`, multipart, ##var1##…) and keep its ID. Nobody should
  copy IDs from MSG91's panel or type test values: pick from the app's lists (the user, 2026-10-28: the dashboard exists
  so this runs on its own). TommyAndFurry's CTA whitelist on SmartPing:
  `https://tommyandfurry.com` and `8470067555`.
  **Campaigns and journeys (MS5/MS6): a person approves, code sends.** Approval needs the consent statement and is bound to
  a hash (`campaignHash`, `journeyHash`); a campaign's audience is frozen into one recipient row per number at approval; each
  recipient or journey step is claimed with `updateIf` before it is sent; the scheduler task `campaigns` (off by default,
  like AI calling) sends 60 a run, within `settings.sendingHours` (inside 10–21) and `dailyLimit`, shared by both. A journey
  takes only events after `activatedAt`. The learning loop (MS7, `messaginglearn`, daily, free) proposes; a person accepts.
- **AI calling: the model talks, code decides** (`services/calling`). Who is called, when (calling hours, never outside
  09:00–21:00), how often, and what follows a miss are `rules.js`; the agent answers only from `calling_knowledge` and the
  transcript is checked by code (`checks.js`). The Automation task `calling` is the master switch for new enquiries too.
  A Smartflo timeout or 5xx is ambiguous (the phone may be ringing) and is never retried; claim a call with `updateIf`.
  Leads stay in the panel (a separate codebase, `tomandfurry-panel`): results go back through n8n as a remark, never a copy.
  The remark carries the call itself (`aiCallFor` → `ai_call`: outcome, summary, callback, recording); the backend keeps it in
  `ai_call_results` and the panel's Enquiry page shows it (Latest call chip, Remark history), since Muktam calls never reach
  Smartflo's records. A call with no panel enquiry (a test call) gets no remark. Muktam's "NA"/"none" read as empty (`NOT_GIVEN`).
  The panel's backend (`tommyfury-backend`, Node, branch `server`) posts each new enquiry to n8n (`utils/aiCalling.js`,
  after the save, in the background) and takes the remark at `POST /api/calling/remark`, both with the site's n8n secret.
  That secret is shown nowhere else, so AI calling → Setup step 5 reveals the two .env lines to admins (`backendSettings`,
  `GET /api/sites/:id/calling/backend-settings`, audited `calling.backend-settings.reveal`, never a localhost address).
  WhatsApp/SMS after a missed call are off by default (later work, 2026-10-14); missed calls are still retried.
  **Engine `muktam`** (2026-10-15, `calling/muktam.js`): Muktam AI dials and talks on its own number with the agent built in
  its dashboard; RankScope still decides when. `placeAttempt` posts `{ phone_number, initial_context: { call_id, customer_name,
  insurance_type } }` with `X-API-Key`; its Webhook node posts `MUKTAM_PAYLOAD` (all quoted strings) to
  `/api/hooks/calling/:siteId/muktam` with the n8n secret header. An unfilled variable arrives as its own `{{…}}` and is
  dropped; nothing said (no outcome, summary or duration) is a missed call (same retry rules). The outcome, insurance type,
  callback time and summary come from the Start box's Variable Extraction (`gathered_context.*`): the Webhook node cannot read
  a QA node's own JSON fields, only its summary, score and tags. Extras live on the attempt (JSON), so no migration.
  Muktam's M4 model: one Start box only (each box jump adds seconds), and **no text Transition Speech** (it crashes the call).
  The transcript is downloaded into the call when the result arrives (Muktam's links may expire; its file is lines of
  `[ISO time] assistant|user: text`), the language comes from the customer's script, and an outcome/summary Muktam left empty
  is written from the transcript (`calling/summary.js`, marked `writtenByRankScope`); Muktam's own values always win.
  **How a call opens (2026-10-16, `calling/intro.js`, `calling/gender.js`):** the greeting introduces the agent by name
  (the business's choice: no "AI assistant" in the greeting), in English, then `intro_line`, built in code from where the
  enquiry came from (`context.source`: form | website-request | website-journey | upload/agent with `reference`). The rules
  still make it say it is an AI whenever asked and never claim to be a person; keep that. With a second Muktam agent set
  (`calling.muktamAgentIdMale`), a name that reads as a woman's gets the male voice: a salutation wins, else a cached AI guess
  from the first name, "unknown" → the main agent. What was chosen is kept in `calling_calls.context` (migration 026).
  **The agent's name (2026-10-23, `calling/persona.js`, the business's decision after being told the risks):** the business
  lists its names (`agentPersonas`: name, voice, the groups it suits, its own Muktam agent ID, an "everyone else" switch), e.g.
  4 female and 4 male voices. A name's groups are suggested by AI from the name (`suggestGroups`, `POST …/calling/personas/suggest`)
  against one list (`agentGroups`, default Hindu, Muslim, Sikh, Christian), editable. A cached AI guess reads the customer's full name against those groups (`guessGroup`, "unknown"
  when unsure) and `pickPersona` takes the voice's name for that group, else its no-group name. **The guessed group is used for
  that choice only: never stored, shown, logged or said**; only `agentName`/`agentId` go on the call. A name with an agent ID
  is dialled through that agent (Muktam cannot switch a voice per call, so a voice is a workflow copy; the name is
  `{{agent_name}}`). **Language from the PIN code** (`calling/locale.js`) when `localLanguage` is on: India Post prefixes →
  region → language, automatic (every region; a site may only leave some out, `exclude`), metros (first three PIN digits) in English; sent as Muktam's `language` and
  `{{call_language}}`. The backend sends `pincode` with each enquiry.
  The panel's backend sends `source` with each enquiry: its website-leads work (`services/websiteLeads.js`) adds sales
  support tickets and website journeys left 30 minutes unfinished (`/api/applications`, built there) to `quotes`.
  **Uploads and agents' leads wait for a free line** (2026-10-16): the panel's Upload Excel (only with "Call these leads with
  the AI agent" ticked and a signed-in uploader; reference = the uploader) and insuranceapi's `leads/add-enquiry` /
  `leads/bulk-upload` (with `ai_call`; reference = the agent) arrive as `source: upload | agent` and are queued; `dialQueued`
  starts as many as `calling.callsAtOnce` (default 2, the plan's lines) allows, within calling hours, and `nextInLine` starts
  the next when a call ends. Website enquiries are still called at once. The partner portal (insuranceapp, old Laravel) is
  out of scope: the senior's direction is panel + insuranceapi only.
- **The voice agent is a separate process** (`voice-agent/`): a deploy or crash of the app must never drop a live call.
  Pipeline (primary, the senior's choice 2026-10-13) looks the question up in code before Claude sees it; realtime carries
  the category's knowledge in its instructions. Smartflo audio is µ-law 8 kHz and media sent back must be whole 160-byte
  frames (`FrameBuffer`). Sarvam STT takes PCM only (decode with `audio.js`); its TTS returns µ-law. `[END]` in Claude's
  text hangs up and is never spoken. Engine keys live in the voice agent's .env, not in App settings. **How a call sounds
  and hears is App settings, not the agent's .env** (the user, 2026-10-24: .env only for what the app cannot hold):
  Settings → AI calling holds the Sarvam voice per gender, the STT model and mode, high VAD, the realtime voice and the
  rupee rate, sent with each session as `agent` (`voiceAgentOptions`); the agent's .env values are only a fallback. Its
  .env needs only PORT, RANKSCOPE_VOICE_URL, RANKSCOPE_AGENT_TOKEN, SMARTFLO_STREAM_KEY and the engine keys.
  **First live calls (2026-10-24) and what they taught:** an answer that finished must stop being `current`, or the next
  barge-in writes it into the transcript again (every line appeared twice); `[END]` belongs to its own answer only
  (`endAfterSpeech` reset per answer) and speaking after a goodbye cancels the ending (`ctx.cancelEnd`), or the next answer
  hung up mid-question; the language changes only on a 3+ word sentence (`nextLanguage`), and fillers ("Hmm") are not
  answered (`isFiller`; one that cut the agent off gets a one-line "finish your point"); a sentence end needs a space after
  it ("2. 5 years"); Sarvam's high VAD sensitivity is off (`calling.highVad`), it took line noise for speech. The speaker
  follows the session's `voice` (`calling.voiceFemale`/`voiceMale`; `shubh` is male), and the session carries `language`
  and the chosen `agentName`. The fallback line is for unanswered product/price/terms/company questions only, never for
  a callback request or small talk.
- **The calling knowledge base is cleaned when built and reviewed by exception** (`calling/knowledge.js`, 2026-10-24: 1,260
  passages nobody could review → 711). `passagesFromPages`: words a page's markup glued together are split (`unglue`; a
  word with a capital inside is a name only if one part never stands alone on the site, `namesWithCapitals`, so WhatsApp
  and TommyAndFurry stay whole and "insurerMotor" does not); a sentence on 4+ pages is kept once as "Across the website";
  a heading's answer is not stored again as page text; a page's sections are packed into ~700-character passages
  (`packUnits`, never splitting one); careers, privacy, cookies, sign-in pages are skipped (`skippedPage`). The screen shows
  "Needs a look" (`reviewReasons`: money, percentages, lakh/crore and real promises only, not years, phone numbers,
  "sum assured" or advice; "Looks right" sets `reviewedAt`), "Used on calls" (`noteKnowledgeUse` matches each finished
  call's agent lines to passages, so it works for Muktam too), By page (one switch per page) and Switched off; migration 036.
  A build inserts the new passages before removing the old (a failed insert once emptied the dev knowledge base), and
  carries switches, use and reviews by text. "Download for Muktam" exports the switched-on knowledge (`knowledgeFile`) as
  the file Muktam answers from, so both agents use the same checked facts.
- **For multi-line patches with backticks, use a quoted heredoc** (`cat > file <<'EOF'`) or the Write/Edit tools.
- **The toolkit is self-filling** (`services/marketing/tools/suggest.js`): a new tool needs a `FILLERS` entry (what the app
  can fill, with where it came from) and, if it should be suggested, a rule in `recommendTools`. A tool is recommended only
  when every required field is filled, and never twice for the same input. Only actions that add to-do rows may be `auto: true`.
- **Every screen explains itself through one glossary, `client/src/lib/help.js`.** `PageTitle` shows the screen's entry
  (`helpForPath`, matched on the URL; the sidebar's hover hint reads the same text). `PanelHeader`, `Metric`, `StatCard` and `Th`
  look their label up in `TERMS` (`termHelp`), so a known term (SEO, CTR, LCP, Strength…) gets its "i" everywhere. A new screen
  needs a `PAGES` entry; a label that means something particular on one screen takes `info="…"` where it is used (`info={null}`
  removes one). Only add a word to `TERMS` if it means the same thing on every screen.
- **A click must show its result where the person is looking.** Anything that opens or changes content off-screen (a form
  further down, a result that arrives, an editor opening in place of a row) goes through `lib/reveal.js`: `reveal(el)` after it
  renders, or `useRevealOnMount()` on an inline editor, which scrolls it fully into view and puts the cursor in it (desktop only).
  Found 2026-10-12: Tools → Review changed the form below the fold and looked like it did nothing; editing the last fact
  opened its editor at the top of the list. Test such clicks at a short window (1349×600), not only 1440×900.
- **Directories are code's, never a model's** (`services/marketing/directories/catalog.js`). Add one only after opening its
  `submitUrl` live (a 403 is bot protection; a 404 or a bad certificate is not added: Yellow Pages India failed TLS). Industry
  words must be specific phrases: "agency" matched "Insurance agency" to Clutch, and a "Health" category matched a doctors'
  directory. Match on industry, categories, offering names and the keyword, never on summaries or descriptions.
- **Never let a model decide who is a competitor.** Asked to flag rivals, it dropped Indiatimes and Moneycontrol from the
  Backlink Planner. Exclusion is the Competitors screen's list (`kind: 'competitor'`, `status: 'tracked'`) and a one-click
  "It's a competitor" that adds to it.
- **A tool must meet the M10 standard** (ROADMAP): real targets (catalog or grounded search, every link opened), each target's
  own fields filled from verified data, one click to act, tracked and verified, paginated. A tool that only writes advice is
  not done.
- **No hover pop-ups on controls.** Explanations go in a small `InfoTip` "i" (opens after a delay or on a tap, never on focus)
  or as a line of text; wrapping tabs, nav items or chips in tooltips was tried and rejected as noise, and so was flashing a
  ring around a section after a jump. Also: Radix `asChild` joins `className` as a string, so it breaks NavLink's function
  `className`; and `setSearchParams` updates a URL-derived tab one render later, so an effect waiting on the new tab must check it.
  Inside `node -e "..."`, Bash runs backticks as commands and silently drops the text between them.

- **The AI assistant (M11, `services/assistant/`) reads through tools and acts through actions, never around them.** The model
  misreads or skips lookups, so `chooseLookups` prefetches by the question's words and the screen (at most 3) before the loop.
  A value for a field that is on the screen is a **fill** (the person applies it and saves); `cleanAnswer` turns an
  `update_brand` for an on-screen field into a fill and drops unknown actions, tool ids not in `TOOL_IDS`, and links that are not
  app paths (`isAppPath`/`APP_PATHS`: add a new screen there). A fact found on the web is never "verified": only the person's
  answer to a question card is saved as a fact. New screens register fields with `useAssistantFields` (mark a field only the business can supply `fact: true`: code drops a fill not in a verified fact or the person's words; a modal dialog cannot be filled; label as "Name (instructions)", the card shows the name only; a list of rows declares `columns` (`services/assistant/rows.js` shapes every line in code: found live, the model sent objectives as plain sentences and every metric came out blank), and comma lists of choices go through `pickChoices`; a screen passes `{ save, dirty }` so the card offers "Apply & save" and shows Saved; a tool run's values go through `toolValues`/`missingFor` (the model keyed them "tool.news"); assistant confirmations are never `destructive`); a screen whose data an
  action changes listens with `useDataChanged(kind, reload)`. Its spend is feature `assistant`, capped daily (`assistant.dailyUsd`).

## Verifying UI changes

**A screenshot script clicks only tabs, toggles and Close: never a button that changes data, and never a button found
by its label alone** (2026-10-26: closing the Regenerate panel by clicking "the first button labelled Regenerate" hit the
panel's own Regenerate, after it moved to the top: two real rewrites of the user's Reel, its videos and clips detached,
a Sarvam voiceover paid for; ~$0.07, restored from History, the files and the audit trail). Use `aria-label`s or
closest-container selectors, and prefer a piece made for the test.

Build (`npm run build`) to catch compile errors, then screenshot with Puppeteer from the scratchpad
using `require('<repo>/node_modules/puppeteer')`. Check desktop (1440×900) and mobile (390×844), and collect
`console`/`pageerror` events. This caught real bugs in Phase 1.

## Git

Remote: `TommyandFurry-Dev2/ai-seo-dashboard` on GitHub; work happens on `feature/*` branches merged into `main` by PR.
Past commits are authored as `TommyandFurry-Dev2 <dev2@tommyandfurry.com>`; there is no global git identity on this
machine, and the GitHub CLI is not installed.
Commit or push only when the user asks.
