-- M9 Off-page SEO: the links that already point at a site, how strong the sites behind them are, and
-- outreach details on the link tracker.
--
-- offpage_backlinks: one row per page that links (or linked) to the site, found by Bing Webmaster Tools,
-- a Search Console Links export or the link tracker, and confirmed by our own crawler. A row is never
-- deleted when its link disappears: it becomes `lost`, so the history of the profile stays readable.
CREATE TABLE IF NOT EXISTS offpage_backlinks (
  id               CHAR(36)        NOT NULL,
  site_id          CHAR(36)        NOT NULL,
  source_hash      CHAR(64)        NOT NULL,   -- sha256 of the normalised linking page URL
  source_url       VARCHAR(1000)   NOT NULL,
  source_domain    VARCHAR(190)    NOT NULL,
  targets          JSON                NULL,   -- our pages the source reported linking to
  anchor           VARCHAR(300)        NULL,   -- the link text, as reported or as found
  origin           VARCHAR(20)     NOT NULL,   -- bing | gsc | tracker
  status           VARCHAR(12)     NOT NULL,   -- unchecked | live | lost | unreachable
  link_type        VARCHAR(10)     NOT NULL DEFAULT 'check',  -- check | dofollow | nofollow | none
  check_result     JSON                NULL,
  checked_at       DATETIME(3)         NULL,
  first_seen_at    DATETIME(3)     NOT NULL,
  last_reported_at DATETIME(3)         NULL,
  lost_at          DATETIME(3)         NULL,
  created_at       DATETIME(3)     NOT NULL,
  updated_at       DATETIME(3)     NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_offpage_backlinks_source (site_id, source_hash),
  KEY idx_offpage_backlinks_site (site_id, status),
  CONSTRAINT fk_offpage_backlinks_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- How strong a domain is (Open PageRank, 0–10), per site so each site's list stands alone. Refreshed
-- after 30 days at most; the free quota is spent once per domain, not per page.
CREATE TABLE IF NOT EXISTS offpage_domains (
  id                CHAR(36)       NOT NULL,
  site_id           CHAR(36)       NOT NULL,
  domain            VARCHAR(190)   NOT NULL,
  page_rank         DECIMAL(4,2)       NULL,   -- null: Open PageRank does not know the domain
  global_rank       INT                NULL,
  referring_domains INT                NULL,
  checked_at        DATETIME(3)    NOT NULL,
  created_at        DATETIME(3)    NOT NULL,
  updated_at        DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_offpage_domains (site_id, domain),
  CONSTRAINT fk_offpage_domains_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Outreach on the link tracker: who to write to, and when to follow up (the app sends nothing)
ALTER TABLE marketing_links
  ADD COLUMN contact      VARCHAR(190) NULL AFTER notes,
  ADD COLUMN follow_up_at DATE         NULL AFTER contact;
