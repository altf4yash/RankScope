-- Marketing agent, phase 6: n8n as a hub, and the numbers the dashboard reads.
--
-- `marketing_inbound` keeps every call an automation tool (n8n) makes into the app: a publish result, a
-- batch of metrics, a lead, a comment. The payload is stored as received (redacted), so a lead that
-- arrives before the leads pipeline exists (phase 7) is not lost.
--
-- `marketing_metrics` is one row per site, platform and day: the account-level numbers the dashboard
-- shows against its targets. `marketing_post_metrics` is one row per published post, updated in place
-- each time newer numbers arrive. Both are filled by n8n, by Zapier, or typed in.

CREATE TABLE IF NOT EXISTS marketing_inbound (
  id             CHAR(36)      NOT NULL,
  site_id        CHAR(36)      NOT NULL,
  connection_id  CHAR(36)          NULL,
  source         VARCHAR(40)   NOT NULL,  -- n8n | zapier | manual
  kind           VARCHAR(30)   NOT NULL,  -- result | metrics | lead | comment | event
  payload        JSON              NULL,
  status         VARCHAR(20)   NOT NULL,  -- processed | stored | rejected
  error          TEXT              NULL,
  created_at     DATETIME(3)   NOT NULL,
  PRIMARY KEY (id),
  KEY idx_minbound_site (site_id, kind, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS marketing_metrics (
  id             CHAR(36)      NOT NULL,
  site_id        CHAR(36)      NOT NULL,
  platform       VARCHAR(30)   NOT NULL,
  metric_date    DATE          NOT NULL,
  followers      INT               NULL,
  views          BIGINT            NULL,  -- the platform's own 28-day or daily figure, as sent
  likes          INT               NULL,
  comments       INT               NULL,
  shares         INT               NULL,
  watch_minutes  INT               NULL,
  source         VARCHAR(40)   NOT NULL,
  created_at     DATETIME(3)   NOT NULL,
  updated_at     DATETIME(3)   NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_mmetrics_day (site_id, platform, metric_date),
  CONSTRAINT fk_mmetrics_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS marketing_post_metrics (
  id             CHAR(36)      NOT NULL,
  site_id        CHAR(36)      NOT NULL,
  content_id     CHAR(36)          NULL,  -- the piece it measures, when it was published from the app
  platform       VARCHAR(30)   NOT NULL,
  external_id    VARCHAR(190)      NULL,
  url            VARCHAR(1000)     NULL,
  views          BIGINT            NULL,
  likes          INT               NULL,
  comments       INT               NULL,
  shares         INT               NULL,
  watch_minutes  INT               NULL,
  source         VARCHAR(40)   NOT NULL,
  measured_at    DATETIME(3)   NOT NULL,
  created_at     DATETIME(3)   NOT NULL,
  updated_at     DATETIME(3)   NOT NULL,
  PRIMARY KEY (id),
  KEY idx_mpostmetrics_site (site_id, platform),
  KEY idx_mpostmetrics_content (content_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
