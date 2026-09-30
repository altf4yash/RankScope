-- RankScope schema (Phase 6).
--
-- Design notes:
--   * Scores are promoted to real columns so the jobs list, the sites dashboard and the Phase 7 trend
--     charts never have to parse a JSON blob. Everything else that is shape-unstable stays in JSON.
--   * Pages live in their own table: a 200-page crawl stores every page's full extracted text, which is
--     megabytes, and `GET /jobs/:id/pages/:pageId` only ever wants one of them.
--   * `sites` is the new root entity. Crawls belong to a site so we can trend scores over time and give
--     the agent per-site context (industry, audience, categories, competitors) instead of one generic prompt.

CREATE TABLE IF NOT EXISTS sites (
  id            CHAR(36)     NOT NULL,
  domain        VARCHAR(255) NOT NULL,
  name          VARCHAR(255) NOT NULL,
  -- Drives how the agent researches and writes: a B2C insurer and a B2B developer API need different
  -- competitors, keyword strategies and tone, so this is per site rather than one global prompt.
  industry      VARCHAR(255)     NULL,
  audience      VARCHAR(500)     NULL,
  categories    JSON             NULL,  -- ["Motor","Life","Health","Pet"]
  competitors   JSON             NULL,  -- ["https://…"], seeded by hand then grown by Phase 9
  publish       JSON             NULL,  -- Phase 11 publish adapter config
  crawl_defaults JSON            NULL,  -- maxPages / render / targetKeyword defaults for scheduled crawls
  created_at    DATETIME(3)  NOT NULL,
  updated_at    DATETIME(3)  NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sites_domain (domain)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crawl_jobs (
  id             CHAR(36)     NOT NULL,
  site_id        CHAR(36)         NULL,  -- null for ad-hoc crawls of a site we do not own
  url            VARCHAR(2048) NOT NULL,
  status         VARCHAR(20)  NOT NULL,
  created_at     DATETIME(3)  NOT NULL,
  started_at     DATETIME(3)      NULL,
  finished_at    DATETIME(3)      NULL,
  -- Promoted from `analysis` so lists and trend charts never parse JSON
  seo_score      SMALLINT         NULL,
  aeo_score      SMALLINT         NULL,
  geo_score      SMALLINT         NULL,
  overall_score  SMALLINT         NULL,
  pages_crawled  INT          NOT NULL DEFAULT 0,
  error          TEXT             NULL,
  options        JSON             NULL,
  progress       JSON             NULL,
  site_checks    JSON             NULL,
  summary        JSON             NULL,
  skipped        JSON             NULL,
  analysis       JSON             NULL,  -- seo/aeo/geo reports + the cached `ai` insights
  PRIMARY KEY (id),
  KEY idx_jobs_created (created_at DESC),
  -- The Phase 6/7 trend query: one site's finished crawls, newest first
  KEY idx_jobs_site_created (site_id, created_at DESC),
  CONSTRAINT fk_jobs_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS crawl_pages (
  job_id         CHAR(36)     NOT NULL,
  page_id        VARCHAR(64)  NOT NULL,
  url            VARCHAR(2048) NOT NULL,
  status_code    SMALLINT         NULL,
  word_count     INT              NULL,
  seo_score      SMALLINT         NULL,
  aeo_score      SMALLINT         NULL,
  geo_score      SMALLINT         NULL,
  data           JSON         NOT NULL,  -- the full page object (meta, headings, content, links, schema)
  PRIMARY KEY (job_id, page_id),
  CONSTRAINT fk_pages_job FOREIGN KEY (job_id) REFERENCES crawl_jobs (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Phase 7: Google Search Console.
--
-- New tables rather than new `sites` columns, because `CREATE TABLE IF NOT EXISTS` is the only
-- migration this schema has: an ALTER on an existing table would need a migration runner.

-- Sync state per site: which property it maps to and how the last pull went
CREATE TABLE IF NOT EXISTS gsc_properties (
  site_id         CHAR(36)     NOT NULL,
  property        VARCHAR(255)     NULL,  -- "sc-domain:tommyandfurry.com" or "https://…/"
  permission      VARCHAR(40)      NULL,
  status          VARCHAR(20)  NOT NULL DEFAULT 'never',  -- never | ok | error ("syncing" is in-memory only)
  last_synced_at  DATETIME(3)      NULL,
  last_error      TEXT             NULL,
  data_from       DATE             NULL,
  data_to         DATE             NULL,
  PRIMARY KEY (site_id),
  CONSTRAINT fk_gscprop_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Site totals per day, pulled with only the `date` dimension. These are the true totals: rows with a
-- query dimension omit anonymized queries, so summing gsc_rows undercounts, sometimes by half.
CREATE TABLE IF NOT EXISTS gsc_daily (
  site_id      CHAR(36)      NOT NULL,
  day          DATE          NOT NULL,
  clicks       INT           NOT NULL,
  impressions  INT           NOT NULL,
  position     DECIMAL(7,2)      NULL,
  PRIMARY KEY (site_id, day),
  CONSTRAINT fk_gscdaily_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Phase 8: AI visibility. The questions we track per site, each sweep over them, and one check per
-- question per sweep: was our domain cited by the answer engine, and who was cited instead.
CREATE TABLE IF NOT EXISTS visibility_queries (
  id          CHAR(36)     NOT NULL,
  site_id     CHAR(36)     NOT NULL,
  query       VARCHAR(500) NOT NULL,
  category    VARCHAR(100)     NULL,
  source      VARCHAR(10)  NOT NULL,  -- gsc | ai | manual: where the question came from
  created_at  DATETIME(3)  NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_visq_site_query (site_id, query(191)),
  CONSTRAINT fk_visq_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS visibility_sweeps (
  id           CHAR(36)      NOT NULL,
  site_id      CHAR(36)      NOT NULL,
  engine       VARCHAR(40)   NOT NULL,  -- "perplexity/sonar"; later engines get their own rows
  started_at   DATETIME(3)   NOT NULL,
  finished_at  DATETIME(3)       NULL,
  total        INT           NOT NULL DEFAULT 0,
  succeeded    INT           NOT NULL DEFAULT 0,
  cited        INT           NOT NULL DEFAULT 0,
  retrieved    INT           NOT NULL DEFAULT 0,
  mentioned    INT           NOT NULL DEFAULT 0,
  cost_usd     DECIMAL(10,5)     NULL,
  PRIMARY KEY (id),
  KEY idx_viss_site (site_id, started_at),
  CONSTRAINT fk_viss_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS visibility_checks (
  id              CHAR(36)     NOT NULL,
  sweep_id        CHAR(36)     NOT NULL,
  site_id         CHAR(36)     NOT NULL,
  query_id        CHAR(36)     NOT NULL,  -- no FK: a check outlives the question being deleted
  query           VARCHAR(500) NOT NULL,
  category        VARCHAR(100)     NULL,
  created_at      DATETIME(3)  NOT NULL,
  status          VARCHAR(10)  NOT NULL,  -- ok | error
  cited           TINYINT(1)   NOT NULL DEFAULT 0,
  cited_rank      SMALLINT         NULL,
  retrieved       TINYINT(1)   NOT NULL DEFAULT 0,
  retrieved_rank  SMALLINT         NULL,
  mentioned       TINYINT(1)   NOT NULL DEFAULT 0,
  cost_usd        DECIMAL(10,5)     NULL,
  error           TEXT             NULL,
  details         JSON             NULL,  -- { answer, sources, domains, ourUrls, citedCount }
  PRIMARY KEY (id),
  KEY idx_visc_sweep (sweep_id),
  KEY idx_visc_site_query (site_id, query_id, created_at),
  CONSTRAINT fk_visc_sweep FOREIGN KEY (sweep_id) REFERENCES visibility_sweeps (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- PageSpeed Insights (Lighthouse) runs. Scores and the Core Web Vitals lab values are columns so the
-- per-page trend never parses JSON; the fix list and field data stay JSON.
CREATE TABLE IF NOT EXISTS pagespeed_runs (
  id              CHAR(36)      NOT NULL,
  site_id         CHAR(36)      NOT NULL,
  url             VARCHAR(2048) NOT NULL,
  page_key        VARCHAR(512)  NOT NULL,
  strategy        VARCHAR(10)   NOT NULL,  -- mobile | desktop
  status          VARCHAR(10)   NOT NULL,  -- done | error (queued/running live in memory only)
  created_at      DATETIME(3)   NOT NULL,
  duration_ms     INT               NULL,
  performance     SMALLINT          NULL,
  seo             SMALLINT          NULL,
  accessibility   SMALLINT          NULL,
  best_practices  SMALLINT          NULL,
  lcp_ms          INT               NULL,
  fcp_ms          INT               NULL,
  tbt_ms          INT               NULL,
  cls             DECIMAL(6,3)      NULL,
  si_ms           INT               NULL,
  error           TEXT              NULL,
  details         JSON              NULL,  -- { finalUrl, lighthouseVersion, field, opportunities, failedAudits }
  PRIMARY KEY (id),
  KEY idx_psi_site_page (site_id, page_key(191), strategy, created_at),
  CONSTRAINT fk_psi_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per day × query, pulled without the page dimension. This is the source for every per-query
-- number: with pages split out, a query showing two of our URLs counts one impression per URL, and
-- its position becomes an average of both URLs instead of the best one Google actually showed.
CREATE TABLE IF NOT EXISTS gsc_queries (
  site_id      CHAR(36)      NOT NULL,
  day          DATE          NOT NULL,
  query_hash   CHAR(40)      NOT NULL,
  query        VARCHAR(512)  NOT NULL,
  clicks       INT           NOT NULL,
  impressions  INT           NOT NULL,
  position     DECIMAL(7,2)  NOT NULL,
  PRIMARY KEY (site_id, day, query_hash),
  KEY idx_gscq_query (site_id, query(191)),
  CONSTRAINT fk_gscq_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row per day × query × page: which URL served which query. Used for page views and for naming
-- the page behind a query, never for per-query totals (see gsc_queries). CTR is not stored: it is always recomputed from summed clicks and
-- impressions, because averaging ratios gives the wrong answer.
CREATE TABLE IF NOT EXISTS gsc_rows (
  site_id      CHAR(36)      NOT NULL,
  day          DATE          NOT NULL,
  row_hash     CHAR(40)      NOT NULL,  -- sha1(query + "\n" + page): a fixed-width key for the PK
  query        VARCHAR(512)  NOT NULL,
  page         VARCHAR(2048) NOT NULL,
  page_key     VARCHAR(512)  NOT NULL,  -- normalized URL, for joining to crawled pages
  clicks       INT           NOT NULL,
  impressions  INT           NOT NULL,
  position     DECIMAL(7,2)  NOT NULL,
  PRIMARY KEY (site_id, day, row_hash),
  KEY idx_gscrows_query (site_id, query(191)),
  KEY idx_gscrows_page (site_id, page_key(191)),
  CONSTRAINT fk_gscrows_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Phase 9: competitors. Discovered from AI-visibility citations (whoever the engine cites instead of
-- us) and by hand, then crawled with the ordinary crawler.
--
-- Their crawls are plain rows in `crawl_jobs` with `site_id = NULL` — a competitor is not one of our
-- sites, and reusing the job tables means the whole extractor/analysis stack works on them unchanged.
-- `last_job_id` points at the newest one; `profile` caches what the gap report reads, so building a
-- report never loads a competitor's pages.
CREATE TABLE IF NOT EXISTS competitors (
  id               CHAR(36)     NOT NULL,
  site_id          CHAR(36)     NOT NULL,
  domain           VARCHAR(255) NOT NULL,
  name             VARCHAR(255)     NULL,
  -- competitor: sells what we sell. reference: wikipedia, a regulator, a forum — cited constantly,
  -- never worth copying. Classified on a deny-list, overridable by hand.
  kind             VARCHAR(20)  NOT NULL DEFAULT 'competitor',
  status           VARCHAR(20)  NOT NULL DEFAULT 'tracked',  -- tracked | ignored
  source           VARCHAR(20)  NOT NULL,                    -- citation | manual
  first_seen_at    DATETIME(3)  NOT NULL,
  updated_at       DATETIME(3)  NOT NULL,
  -- Rolling citation stats over the sweeps the discovery pass read, so the list ranks itself
  cited            INT          NOT NULL DEFAULT 0,
  retrieved        INT          NOT NULL DEFAULT 0,
  queries          INT          NOT NULL DEFAULT 0,
  best_cited_rank  SMALLINT         NULL,
  last_job_id      CHAR(36)         NULL,
  crawled_at       DATETIME(3)      NULL,
  profile          JSON             NULL,  -- { pages, pageTypes, topics, schemaTypes, scores }
  PRIMARY KEY (id),
  UNIQUE KEY uq_comp_site_domain (site_id, domain),
  KEY idx_comp_site (site_id, cited DESC),
  CONSTRAINT fk_comp_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Phase 10: the autonomous content pipeline's review queue.
--
-- The agent picks a gap, writes a draft and scores it, and the draft lands here as `draft`. It never
-- reaches a live site unreviewed: insurance is YMYL content, where a wrong statement about what a
-- policy covers carries real liability, so approval is a human step and publishing is Phase 11.
--
-- `brief` is kept alongside the content on purpose: months later, "why did we write this?" has to be
-- answerable from the row itself, not from a gap report that has since moved on.
CREATE TABLE IF NOT EXISTS drafts (
  id             CHAR(36)      NOT NULL,
  site_id        CHAR(36)      NOT NULL,
  -- page | topic | query | fix: which kind of gap produced it, mirroring the Phase 9 queue
  kind           VARCHAR(20)   NOT NULL,
  format         VARCHAR(20)   NOT NULL,  -- page | blog | linkedin | youtube
  status         VARCHAR(20)   NOT NULL DEFAULT 'draft',  -- draft | approved | rejected | published
  title          VARCHAR(500)  NOT NULL,
  topic          VARCHAR(500)      NULL,
  -- Why the agent chose this, with the evidence: target query, position, competitors, citations
  brief          JSON              NULL,
  content        JSON              NULL,  -- the generator's own output shape
  markdown       MEDIUMTEXT        NULL,
  -- Promoted so the queue sorts and filters without parsing the scores blob
  seo_score      SMALLINT          NULL,
  aeo_score      SMALLINT          NULL,
  geo_score      SMALLINT          NULL,
  overall_score  SMALLINT          NULL,
  scores         JSON              NULL,  -- full per-pillar issue lists from the draft scorer
  priority       SMALLINT          NULL,  -- the gap's Phase 9 priority, carried through
  provider       VARCHAR(40)       NULL,
  model          VARCHAR(80)       NULL,
  cost_usd       DECIMAL(10,5)     NULL,
  review_notes   TEXT              NULL,
  reviewed_at    DATETIME(3)       NULL,
  created_at     DATETIME(3)   NOT NULL,
  updated_at     DATETIME(3)   NOT NULL,
  PRIMARY KEY (id),
  KEY idx_drafts_site (site_id, status, created_at DESC),
  CONSTRAINT fk_drafts_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Phase 11: published content, served to the website's build by the public content API.
--
-- A publication is a *snapshot*, not a view over `drafts`. Publishing transforms the draft into the
-- website's own `Article` shape and stores that payload here, so editing a draft afterwards cannot
-- silently change what is live: the site keeps serving what was reviewed until someone republishes.
--
-- `draft_id` has no foreign key on purpose — a live article must outlive the draft it came from.
CREATE TABLE IF NOT EXISTS publications (
  id            CHAR(36)     NOT NULL,
  site_id       CHAR(36)     NOT NULL,
  draft_id      CHAR(36)         NULL,
  slug          VARCHAR(200) NOT NULL,
  status        VARCHAR(20)  NOT NULL DEFAULT 'live',  -- live | withdrawn
  -- Exactly what GET /api/public/sites/:id/articles returns for this article
  article       JSON         NOT NULL,
  -- What the mapper could not decide (topic fallback, placeholder cover, unresolved placeholders)
  warnings      JSON             NULL,
  published_at  DATETIME(3)  NOT NULL,
  updated_at    DATETIME(3)  NOT NULL,
  withdrawn_at  DATETIME(3)      NULL,
  PRIMARY KEY (id),
  -- One live article per URL. Republishing the same slug replaces the snapshot rather than duplicating it.
  UNIQUE KEY uq_pub_site_slug (site_id, slug),
  KEY idx_pub_site_status (site_id, status, published_at DESC),
  CONSTRAINT fk_pub_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The focus category: which one of a site's categories it is competing in first.
--
-- Its own table rather than a column on `sites` because the schema is applied with CREATE TABLE IF
-- NOT EXISTS and nothing runs migrations, so an added column would never reach a database that
-- already has the table. One row per site; no row means no focus, which is the old behaviour.
CREATE TABLE IF NOT EXISTS site_focus (
  site_id     CHAR(36)     NOT NULL,
  -- One of `sites.categories`, stored as the site writes it ("Pet")
  category    VARCHAR(100) NOT NULL,
  -- Extra match terms per category, on top of the built-in lexicon in services/competitors/focus.js
  terms       JSON             NULL,
  -- When the focus was set, so "we have been on pet for six weeks" is answerable
  started_at  DATETIME(3)  NOT NULL,
  updated_at  DATETIME(3)  NOT NULL,
  PRIMARY KEY (site_id),
  CONSTRAINT fk_site_focus_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Per-site automation: what the agent does on its own, and what it may spend doing it.
--
-- Replaces a set of global environment variables (GSC_SYNC, VISIBILITY_SCHEDULE) that applied one
-- answer to every site. No row means "use the recommended defaults", which is what every site did
-- before this table existed, so an upgrade changes nothing until someone opens Settings.
CREATE TABLE IF NOT EXISTS site_automation (
  site_id            CHAR(36)      NOT NULL,
  -- { "gsc": "daily", "crawl": "weekly", "visibility": "off", … }; missing keys take the default
  schedules          JSON              NULL,
  -- Ceiling in USD across every paid task in a calendar month. NULL means no cap.
  monthly_budget_usd DECIMAL(10,2)     NULL,
  -- One switch to stop everything without losing the settings
  paused             TINYINT(1)    NOT NULL DEFAULT 0,
  -- { "gsc": "2026-09-30T06:00:00.000Z", … }: when the runner last ran each task
  last_run_at        JSON              NULL,
  created_at         DATETIME(3)   NOT NULL,
  updated_at         DATETIME(3)   NOT NULL,
  PRIMARY KEY (site_id),
  CONSTRAINT fk_site_automation_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
