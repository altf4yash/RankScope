-- Marketing agent, phase 6: the dashboard's targets, and the figures only some platforms have.
--
-- Targets are one row per site: what "good" means for followers, views, likes and watch time, so the
-- dashboard can show progress rather than raw numbers. `extra` on a metrics day holds platform-specific
-- figures the monetisation thresholds need (YouTube watch hours over 12 months, Shorts views over
-- 90 days, uploads over 90 days) without a column per platform.

CREATE TABLE IF NOT EXISTS marketing_targets (
  id          CHAR(36)      NOT NULL,
  site_id     CHAR(36)      NOT NULL,
  targets     JSON              NULL,
  updated_by  VARCHAR(190)      NULL,
  created_at  DATETIME(3)   NOT NULL,
  updated_at  DATETIME(3)   NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_mtargets_site (site_id),
  CONSTRAINT fk_mtargets_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE marketing_metrics
  ADD COLUMN extra JSON NULL AFTER watch_minutes;
