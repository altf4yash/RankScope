-- M8 Media studio: each site's brand kit, which the images the marketing agent draws use.
--
-- `kit` holds the colours (primary, accent, dark, light), the fonts (keys of the bundled fonts in
-- services/marketing/media/kit.js), the footer line, the handle, and the logo (a stored upload:
-- { url, width, height }). One row per site.

CREATE TABLE IF NOT EXISTS marketing_brand_kits (
  id          CHAR(36)      NOT NULL,
  site_id     CHAR(36)      NOT NULL,
  kit         JSON          NOT NULL,
  updated_by  VARCHAR(190)      NULL,
  created_at  DATETIME(3)   NOT NULL,
  updated_at  DATETIME(3)   NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_marketing_brand_kits_site (site_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
