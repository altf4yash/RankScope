-- Marketing agent: the toolkit (Growth Planner in phase 6, Postroom's other modules in phase 7).
--
-- One row per run of a tool: what was asked (`input`), what came back (`output`, the tool's own JSON
-- shape), and what it cost. Runs are kept so a plan can be reopened, compared with last month's, and
-- counted in the site's monthly AI spend.

CREATE TABLE IF NOT EXISTS marketing_tool_runs (
  id          CHAR(36)       NOT NULL,
  site_id     CHAR(36)       NOT NULL,
  tool_id     VARCHAR(40)    NOT NULL,
  title       VARCHAR(300)       NULL,
  input       JSON               NULL,
  output      JSON               NULL,
  status      VARCHAR(20)    NOT NULL,  -- done | failed
  error       TEXT               NULL,
  provider    VARCHAR(40)        NULL,
  model       VARCHAR(80)        NULL,
  cost_usd    DECIMAL(10,5)      NULL,
  created_by  VARCHAR(190)       NULL,
  created_at  DATETIME(3)    NOT NULL,
  updated_at  DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  KEY idx_mtoolruns_site (site_id, tool_id, created_at),
  CONSTRAINT fk_mtoolruns_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
