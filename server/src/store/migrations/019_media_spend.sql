-- M8 premium media: every paid call made for a site's media (an AI photo, an AI video clip, an
-- ElevenLabs voiceover or music track), with what it cost, so each site's monthly premium budget
-- (in its brand kit) is checked before anything is spent and the spend shows on the screen.

CREATE TABLE IF NOT EXISTS marketing_media_spend (
  id          CHAR(36)       NOT NULL,
  site_id     CHAR(36)       NOT NULL,
  content_id  CHAR(36)           NULL,
  kind        VARCHAR(20)    NOT NULL,   -- photo | clip | voice | music
  provider    VARCHAR(30)    NOT NULL,   -- fal | elevenlabs
  model       VARCHAR(120)       NULL,
  units       DECIMAL(12,3)      NULL,   -- photos, seconds or characters
  cost_usd    DECIMAL(10,4)  NOT NULL,
  created_by  VARCHAR(190)       NULL,
  created_at  DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  KEY idx_marketing_media_spend_site (site_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
