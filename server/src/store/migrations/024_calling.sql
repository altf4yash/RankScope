-- AI calling agent: each new enquiry is called by the voice agent (Tata Smartflo + n8n), which answers only
-- from the site's own knowledge base, and a missed call is followed up on WhatsApp and SMS.
--
-- calling_profiles   one row per site: calling hours, attempts, follow-ups (a JSON blob with defaults in code)
-- calling_calls      one row per enquiry being called, with every attempt, the transcript and what the checks found
-- calling_knowledge  what the voice agent may say: passages from the site's own crawl, verified brand facts,
--                    and facts a person added

CREATE TABLE IF NOT EXISTS calling_profiles (
  id          CHAR(36)     NOT NULL,
  site_id     CHAR(36)     NOT NULL,
  settings    JSON             NULL,
  updated_by  VARCHAR(190)     NULL,
  created_at  DATETIME(3)  NOT NULL,
  updated_at  DATETIME(3)  NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_calling_profiles_site (site_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS calling_calls (
  id                CHAR(36)       NOT NULL,
  site_id           CHAR(36)       NOT NULL,
  enquiry_ref       VARCHAR(190)       NULL,   -- the enquiry's id where it came from, e.g. "health_insurance_quotes:123"
  source            VARCHAR(20)    NOT NULL,   -- n8n | inbound | test
  direction         VARCHAR(10)    NOT NULL DEFAULT 'outbound',
  name              VARCHAR(190)       NULL,
  phone             VARCHAR(20)    NOT NULL,   -- 10 digits
  category          VARCHAR(80)        NULL,
  message           TEXT               NULL,   -- what the person wrote in the enquiry
  status            VARCHAR(16)    NOT NULL,   -- scheduled | dialing | in_progress | completed | missed | failed | skipped | cancelled | unknown
  reason            TEXT               NULL,   -- why it was skipped, failed or ended unknown, in words
  attempt_count     INT            NOT NULL DEFAULT 0,
  max_attempts      INT            NOT NULL DEFAULT 3,
  next_attempt_at   DATETIME(3)        NULL,
  attempts          JSON               NULL,   -- [{ n, at, refId, status, hangupCause, durationSeconds }]
  engine            VARCHAR(16)        NULL,   -- realtime | pipeline: which voice engine took the call
  language          VARCHAR(20)        NULL,
  outcome           VARCHAR(24)        NULL,   -- interested | callback | not_interested | wrong_number | needs_human | no_conversation
  summary           TEXT               NULL,
  transcript        JSON               NULL,   -- [{ role: 'agent' | 'customer', text }]
  flags             JSON               NULL,   -- what the transcript checks found
  followups         JSON               NULL,   -- [{ channel, at, status, error }]
  duration_seconds  INT                NULL,
  cost_usd          DECIMAL(10, 4)     NULL,
  recording_url     TEXT               NULL,
  created_by        VARCHAR(190)       NULL,
  created_at        DATETIME(3)    NOT NULL,
  updated_at        DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  KEY idx_calling_calls_site (site_id, status),
  KEY idx_calling_calls_phone (site_id, phone)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS calling_knowledge (
  id          CHAR(36)      NOT NULL,
  site_id     CHAR(36)      NOT NULL,
  source      VARCHAR(10)   NOT NULL,   -- crawl | fact | manual
  url         VARCHAR(2000)     NULL,
  title       VARCHAR(500)      NULL,
  text        TEXT          NOT NULL,
  enabled     TINYINT(1)    NOT NULL DEFAULT 1,
  job_id      CHAR(36)          NULL,   -- the crawl it came from
  created_by  VARCHAR(190)      NULL,
  created_at  DATETIME(3)   NOT NULL,
  updated_at  DATETIME(3)   NOT NULL,
  PRIMARY KEY (id),
  KEY idx_calling_knowledge_site (site_id, source)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
