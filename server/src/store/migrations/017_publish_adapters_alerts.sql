-- Phase 11b: per-site publishing, and alerts.
--
-- `sites.publish_secret`: the secret a site's publish method needs (a webhook's signing secret, a
-- GitHub token), sealed with the vault (VAULT_KEY, the site id as associated data). Kept out of the
-- `publish` JSON on purpose: that one travels with the site everywhere; this column is read only by
-- the publish adapters.
--
-- `site_alerts`: what the daily alerts task found (ranking drops, lost AI citations, new competitors).
-- One row per finding; `fingerprint` stops the same finding being raised again on every run.

ALTER TABLE sites
  ADD COLUMN publish_secret TEXT NULL AFTER publish;

CREATE TABLE IF NOT EXISTS site_alerts (
  id            CHAR(36)      NOT NULL,
  site_id       CHAR(36)      NOT NULL,
  kind          VARCHAR(30)   NOT NULL,   -- rank_drop | traffic_drop | lost_citation | new_competitor
  severity      VARCHAR(10)   NOT NULL,   -- high | medium | low
  fingerprint   VARCHAR(255)  NOT NULL,
  title         VARCHAR(500)  NOT NULL,
  detail        JSON              NULL,   -- the evidence: before/after numbers, the query, the domain
  status        VARCHAR(20)   NOT NULL DEFAULT 'open',   -- open | dismissed
  dismissed_by  VARCHAR(190)      NULL,
  dismissed_at  DATETIME(3)       NULL,
  created_at    DATETIME(3)   NOT NULL,
  updated_at    DATETIME(3)   NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_site_alerts_fingerprint (site_id, fingerprint),
  KEY idx_site_alerts_site_status (site_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
