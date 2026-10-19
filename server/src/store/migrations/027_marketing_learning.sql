-- M12, the learning loop: the agent predicts what each planned post will get, checks it against what the
-- platform reported, learns what works for this audience, and changes the posts nobody has approved yet.
--
-- marketing_forecasts   one per calendar item. `predicted` is refreshed every day until the piece is published,
--                       then frozen; `early` is the actual at the 2-day check, `final` at 7 days.
--   predicted  { views, engagement, watchMinutes? }    engagement = likes + comments + shares
--   basis      { kind: history | platform | targets, sample, baseline, lifts: [{ dimension, value, lift, sample }] }
--   early/final { views, engagement, watchMinutes, ratio, at }
--   verdict    pending | ahead | on_track | behind | unmeasured
--
-- marketing_loop_runs   one per run of the loop: what it learned and what it changed, in words, so "why did
--                       the agent move this post?" always has an answer.

CREATE TABLE IF NOT EXISTS marketing_forecasts (
  id            CHAR(36)       NOT NULL,
  site_id       CHAR(36)       NOT NULL,
  plan_id       CHAR(36)           NULL,
  plan_item_id  CHAR(36)       NOT NULL,
  content_id    CHAR(36)           NULL,
  platform      VARCHAR(30)    NOT NULL,
  format        VARCHAR(30)    NOT NULL,
  scheduled_date DATE              NULL,
  predicted     JSON               NULL,
  basis         JSON               NULL,
  early         JSON               NULL,
  final         JSON               NULL,
  verdict       VARCHAR(20)    NOT NULL,
  frozen_at     DATETIME(3)        NULL,
  acted         JSON               NULL,
  created_at    DATETIME(3)    NOT NULL,
  updated_at    DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_mforecast_item (plan_item_id),
  KEY idx_mforecast_site (site_id, scheduled_date),
  CONSTRAINT fk_mforecast_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS marketing_loop_runs (
  id            CHAR(36)       NOT NULL,
  site_id       CHAR(36)       NOT NULL,
  status        VARCHAR(20)    NOT NULL,  -- done | failed
  summary       VARCHAR(500)       NULL,
  findings      JSON               NULL,
  checks        JSON               NULL,
  changes       JSON               NULL,
  research_run_id CHAR(36)         NULL,
  cost_usd      DECIMAL(10,5)      NULL,
  error         TEXT               NULL,
  created_by    VARCHAR(190)       NULL,
  created_at    DATETIME(3)    NOT NULL,
  updated_at    DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  KEY idx_mlooprun_site (site_id, created_at),
  CONSTRAINT fk_mlooprun_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
