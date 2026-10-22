-- What the art director has learned from this brand's own designs (services/marketing/media/lessons.js), one row per
-- site, rewritten by the weekly `designlearn` task:
--   lessons  { best: [{ format, prompt, story, why }], avoid: [text], formats: [{ format, ratio, count }],
--              measured, designed, at }
CREATE TABLE IF NOT EXISTS marketing_design_lessons (
  id          CHAR(36)      NOT NULL,
  site_id     CHAR(36)      NOT NULL,
  lessons     JSON              NULL,
  summary     VARCHAR(500)      NULL,
  created_at  DATETIME(3)   NOT NULL,
  updated_at  DATETIME(3)   NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_mdesignlessons_site (site_id),
  CONSTRAINT fk_mdesignlessons_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
