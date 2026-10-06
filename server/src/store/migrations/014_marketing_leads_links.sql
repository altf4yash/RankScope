-- Marketing agent phase 7: the leads pipeline and the link tracker.
--
-- A lead is a person who wrote to the brand (a DM, a comment, a form, a lead pushed by n8n), with where
-- they are in the pipeline, what was said both ways (`activity`), and the follow-ups planned for them.
-- Profiles hold only what the person said or did: never guessed religion, caste, health or income.
--
-- A link is a place on another site that should mention or link to this one (a directory listing, a
-- press release, coverage, a guest article, a partner page). Its status is set by people and checked by
-- the crawler: "live" with the link type it found (followed / nofollow / none) and when it last looked.

CREATE TABLE IF NOT EXISTS marketing_leads (
  id                CHAR(36)       NOT NULL,
  site_id           CHAR(36)       NOT NULL,
  name              VARCHAR(190)   NOT NULL,
  contact           VARCHAR(190)       NULL,   -- handle or profile link
  phone             VARCHAR(40)        NULL,
  email             VARCHAR(190)       NULL,
  platform          VARCHAR(40)        NULL,
  segment           VARCHAR(190)       NULL,
  intent            VARCHAR(10)        NULL,   -- hot | warm | cold
  stage             VARCHAR(20)    NOT NULL,   -- new | contacted | qualified | won | lost
  need              VARCHAR(500)       NULL,
  next_step         TEXT               NULL,
  notes             TEXT               NULL,
  source            VARCHAR(60)        NULL,   -- Lead Qualifier | n8n | by hand
  activity          JSON               NULL,   -- [{ at, dir: in|out, channel, text }]
  followups         JSON               NULL,   -- [{ id, due, channel, purpose, text, onlyIf, status }]
  plan              JSON               NULL,   -- profile, person, closing, cadence, stopWhen
  opted_out         TINYINT(1)     NOT NULL DEFAULT 0,
  last_inbound_at   DATETIME(3)        NULL,
  next_due          DATETIME(3)        NULL,
  created_by        VARCHAR(190)       NULL,
  created_at        DATETIME(3)    NOT NULL,
  updated_at        DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  KEY idx_mleads_site (site_id, stage),
  KEY idx_mleads_due (site_id, next_due),
  CONSTRAINT fk_mleads_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS marketing_links (
  id                CHAR(36)       NOT NULL,
  site_id           CHAR(36)       NOT NULL,
  site_name         VARCHAR(190)   NOT NULL,   -- the directory, outlet or partner
  site_url          VARCHAR(500)       NULL,   -- its domain
  type              VARCHAR(40)        NULL,   -- Directory | Press release | News coverage | Guest article | …
  status            VARCHAR(20)    NOT NULL,   -- todo | submitted | live | rejected
  url               VARCHAR(1000)      NULL,   -- the page that carries the link, once there is one
  target            VARCHAR(1000)      NULL,   -- which of our pages it should link to
  link_type         VARCHAR(20)    NOT NULL,   -- check | dofollow | nofollow | none
  notes             TEXT               NULL,
  source            VARCHAR(60)        NULL,   -- Directory Kit | Backlink Planner | Press Release | by hand
  check_result      JSON               NULL,   -- what the last check found
  checked_at        DATETIME(3)        NULL,
  created_by        VARCHAR(190)       NULL,
  created_at        DATETIME(3)    NOT NULL,
  updated_at        DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  KEY idx_mlinks_site (site_id, status),
  CONSTRAINT fk_mlinks_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
