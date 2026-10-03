-- Marketing agent, phase 2: research and planning.
--
--   research run → opportunities (ranked, each with its evidence)
--   plan         → ideas (each traceable to an opportunity) → calendar items (a date, a time, a platform)
--   campaigns group ideas around one objective
--
-- Opportunities live inside the research run as JSON: they are a snapshot of what the evidence said on
-- that day, read whole and never queried one by one. Ideas and calendar items are rows, because people
-- edit, move, accept and reject them individually.
--
-- No foreign keys to offerings, personas or ideas from items: a calendar entry must survive the idea or
-- persona it came from being deleted, and the service resolves names at read time.

CREATE TABLE IF NOT EXISTS marketing_research_runs (
  id                 CHAR(36)      NOT NULL,
  site_id            CHAR(36)      NOT NULL,
  status             VARCHAR(10)   NOT NULL,  -- done | error
  include_trends     TINYINT(1)    NOT NULL DEFAULT 0,
  opportunity_count  INT           NOT NULL DEFAULT 0,
  signals            JSON              NULL,  -- what each existing source said (search, visibility, gaps, performance, moments)
  trends             JSON              NULL,  -- { available, reason?, items[], events[] } from a search-grounded engine
  opportunities      JSON              NULL,  -- the ranked list the planner works from
  cost_usd           DECIMAL(10,5)     NULL,
  provider           VARCHAR(40)       NULL,
  model              VARCHAR(80)       NULL,
  error              TEXT              NULL,
  created_by         VARCHAR(190)      NULL,
  created_at         DATETIME(3)   NOT NULL,
  finished_at        DATETIME(3)       NULL,
  PRIMARY KEY (id),
  KEY idx_mresearch_site (site_id, created_at),
  CONSTRAINT fk_mresearch_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS marketing_plans (
  id                CHAR(36)      NOT NULL,
  site_id           CHAR(36)      NOT NULL,
  research_run_id   CHAR(36)          NULL,
  period_start      DATE          NOT NULL,
  period_end        DATE          NOT NULL,
  status            VARCHAR(20)   NOT NULL DEFAULT 'draft',  -- draft | accepted | archived
  summary           TEXT              NULL,
  warnings          JSON              NULL,
  source            VARCHAR(10)   NOT NULL,                  -- ai | evidence (the no-model fallback)
  provider          VARCHAR(40)       NULL,
  model             VARCHAR(80)       NULL,
  cost_usd          DECIMAL(10,5)     NULL,
  created_by        VARCHAR(190)      NULL,
  accepted_by       VARCHAR(190)      NULL,
  accepted_at       DATETIME(3)       NULL,
  created_at        DATETIME(3)   NOT NULL,
  updated_at        DATETIME(3)   NOT NULL,
  PRIMARY KEY (id),
  KEY idx_mplan_site (site_id, period_start),
  CONSTRAINT fk_mplan_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS marketing_campaigns (
  id           CHAR(36)      NOT NULL,
  site_id      CHAR(36)      NOT NULL,
  plan_id      CHAR(36)          NULL,  -- the plan that proposed it; null for one created by hand
  name         VARCHAR(200)  NOT NULL,
  objective    VARCHAR(500)      NULL,
  description  TEXT              NULL,
  offering_id  CHAR(36)          NULL,
  persona_id   CHAR(36)          NULL,
  start_date   DATE              NULL,
  end_date     DATE              NULL,
  status       VARCHAR(20)   NOT NULL DEFAULT 'draft',  -- draft | active | completed | archived
  source       VARCHAR(10)   NOT NULL,                  -- ai | manual
  created_by   VARCHAR(190)      NULL,
  created_at   DATETIME(3)   NOT NULL,
  updated_at   DATETIME(3)   NOT NULL,
  PRIMARY KEY (id),
  KEY idx_mcampaign_site (site_id, status),
  CONSTRAINT fk_mcampaign_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS marketing_ideas (
  id               CHAR(36)      NOT NULL,
  site_id          CHAR(36)      NOT NULL,
  plan_id          CHAR(36)          NULL,  -- null while it sits in the backlog
  campaign_id      CHAR(36)          NULL,
  research_run_id  CHAR(36)          NULL,
  title            VARCHAR(300)  NOT NULL,
  angle            TEXT              NULL,
  platform         VARCHAR(30)   NOT NULL,
  format           VARCHAR(30)   NOT NULL,
  persona_id       CHAR(36)          NULL,
  offering_id      CHAR(36)          NULL,
  cta              VARCHAR(300)      NULL,
  rationale        TEXT              NULL,
  -- The opportunity it answers, copied so "why this?" survives the research run being replaced
  opportunity      JSON              NULL,
  priority         VARCHAR(10)   NOT NULL DEFAULT 'medium',
  status           VARCHAR(20)   NOT NULL DEFAULT 'backlog',  -- backlog | planned | rejected | done
  source           VARCHAR(10)   NOT NULL,                    -- ai | evidence | manual
  created_by       VARCHAR(190)      NULL,
  created_at       DATETIME(3)   NOT NULL,
  updated_at       DATETIME(3)   NOT NULL,
  PRIMARY KEY (id),
  KEY idx_midea_site (site_id, status),
  KEY idx_midea_plan (plan_id),
  CONSTRAINT fk_midea_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One calendar entry: something to publish on a day, at a time, on a platform
CREATE TABLE IF NOT EXISTS marketing_plan_items (
  id              CHAR(36)      NOT NULL,
  site_id         CHAR(36)      NOT NULL,
  plan_id         CHAR(36)      NOT NULL,
  idea_id         CHAR(36)          NULL,
  scheduled_date  DATE          NOT NULL,
  scheduled_time  CHAR(5)           NULL,  -- "19:00" in `timezone`
  timezone        VARCHAR(64)   NOT NULL,
  platform        VARCHAR(30)   NOT NULL,
  format          VARCHAR(30)   NOT NULL,
  title           VARCHAR(300)  NOT NULL,
  notes           TEXT              NULL,
  status          VARCHAR(20)   NOT NULL DEFAULT 'planned',  -- planned | cancelled (M3 adds drafted)
  created_at      DATETIME(3)   NOT NULL,
  updated_at      DATETIME(3)   NOT NULL,
  PRIMARY KEY (id),
  KEY idx_mitem_site_date (site_id, scheduled_date),
  KEY idx_mitem_plan (plan_id),
  CONSTRAINT fk_mitem_plan FOREIGN KEY (plan_id) REFERENCES marketing_plans (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
