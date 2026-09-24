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
