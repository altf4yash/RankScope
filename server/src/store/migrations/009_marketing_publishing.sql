-- Marketing agent, phase 4: approval and social publishing.
--
-- An approval is bound to the content it approved: `approved_hash` is a SHA-256 of the piece as the
-- approver saw it (title, body, media, hashtags). Publishing compares it with the piece as it is now
-- and refuses on a mismatch, so an edit after approval can never reach a social network unseen.
--
-- `publish_at` is the exact instant (UTC) the piece goes out, resolved once from the brand's timezone
-- when it is scheduled. `scheduled_date`/`scheduled_time` stay the calendar's wall-clock view.
--
-- Status gains approved, rejected, scheduled, publishing, published and publish_failed. `failed` keeps
-- its phase 3 meaning (the writing failed), so a publishing failure is never mistaken for one.

ALTER TABLE marketing_content
  ADD COLUMN approved_hash     CHAR(64)       NULL AFTER approval_status,
  ADD COLUMN approved_version  INT            NULL AFTER approved_hash,
  ADD COLUMN approved_by       VARCHAR(190)   NULL AFTER approved_version,
  ADD COLUMN approved_at       DATETIME(3)    NULL AFTER approved_by,
  ADD COLUMN review_note       VARCHAR(1000)  NULL AFTER approved_at,
  ADD COLUMN channel_id        CHAR(36)       NULL AFTER review_note,
  ADD COLUMN publish_at        DATETIME(3)    NULL AFTER timezone,
  ADD COLUMN published_at      DATETIME(3)    NULL AFTER publish_at,
  ADD COLUMN published_url     VARCHAR(1000)  NULL AFTER published_at,
  ADD COLUMN external_id       VARCHAR(190)   NULL AFTER published_url,
  ADD KEY idx_mcontent_publish (status, publish_at);

-- Every decision, append-only: who approved or rejected which version, and the hash they saw
CREATE TABLE IF NOT EXISTS marketing_approvals (
  id            CHAR(36)       NOT NULL,
  site_id       CHAR(36)       NOT NULL,
  content_id    CHAR(36)       NOT NULL,
  version       INT            NOT NULL,
  content_hash  CHAR(64)       NOT NULL,
  decision      VARCHAR(20)    NOT NULL,  -- approved | rejected | withdrawn
  note          VARCHAR(1000)      NULL,
  actor_id      CHAR(36)           NULL,
  actor_name    VARCHAR(190)   NOT NULL,
  created_at    DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  KEY idx_mapproval_content (content_id, created_at),
  KEY idx_mapproval_site (site_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One account at a publishing service per site (Zoho Social today). Tokens live in `credentials`,
-- sealed by the vault (AES-256-GCM); the column is never selected into a list or an API response.
CREATE TABLE IF NOT EXISTS marketing_connections (
  id              CHAR(36)       NOT NULL,
  site_id         CHAR(36)       NOT NULL,
  connector       VARCHAR(40)    NOT NULL,  -- zoho-social
  status          VARCHAR(20)    NOT NULL,  -- pending | connected | error | disconnected
  data_centre     VARCHAR(20)        NULL,  -- com | eu | in | com.au | jp | ca | sa | ae
  account_label   VARCHAR(255)       NULL,  -- what the person sees: the portal and brand names
  settings        JSON               NULL,  -- non-secret choices: { portalId, brandId }
  credentials     TEXT               NULL,  -- vault ciphertext
  connected_by    VARCHAR(190)       NULL,
  error           TEXT               NULL,
  last_synced_at  DATETIME(3)        NULL,
  created_at      DATETIME(3)    NOT NULL,
  updated_at      DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_mconnection_site (site_id, connector),
  CONSTRAINT fk_mconnection_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The social accounts a connection can post to, as last synced from the service
CREATE TABLE IF NOT EXISTS marketing_channels (
  id              CHAR(36)       NOT NULL,
  site_id         CHAR(36)       NOT NULL,
  connection_id   CHAR(36)       NOT NULL,
  connector       VARCHAR(40)    NOT NULL,
  external_id     VARCHAR(190)   NOT NULL,
  platform        VARCHAR(30)        NULL,  -- our platform id (linkedin, instagram…); NULL = one we do not write for
  network         VARCHAR(60)        NULL,  -- the service's own name for it
  name            VARCHAR(255)   NOT NULL,
  enabled         TINYINT(1)     NOT NULL DEFAULT 1,
  details         JSON               NULL,
  last_synced_at  DATETIME(3)        NULL,
  created_at      DATETIME(3)    NOT NULL,
  updated_at      DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_mchannel_external (connection_id, external_id),
  KEY idx_mchannel_site (site_id),
  CONSTRAINT fk_mchannel_connection FOREIGN KEY (connection_id) REFERENCES marketing_connections (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every call made to publish, schedule, cancel or check a piece, and how it ended. The idempotency key
-- (content + approved hash + channel) is how a retry knows the service already has the post.
CREATE TABLE IF NOT EXISTS marketing_publish_attempts (
  id               CHAR(36)       NOT NULL,
  site_id          CHAR(36)       NOT NULL,
  content_id       CHAR(36)       NOT NULL,
  channel_id       CHAR(36)           NULL,
  connector        VARCHAR(40)    NOT NULL,  -- zoho-social | manual
  action           VARCHAR(20)    NOT NULL,  -- schedule | publish | cancel | status | manual
  attempt          INT            NOT NULL DEFAULT 1,
  idempotency_key  CHAR(64)       NOT NULL,
  result           VARCHAR(20)    NOT NULL,  -- ok | error | pending
  retryable        TINYINT(1)     NOT NULL DEFAULT 0,
  external_id      VARCHAR(190)       NULL,
  external_url     VARCHAR(1000)      NULL,
  error            TEXT               NULL,
  response         JSON               NULL,  -- trimmed and redacted
  actor_name       VARCHAR(190)       NULL,
  created_at       DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  KEY idx_mattempt_content (content_id, created_at),
  KEY idx_mattempt_key (idempotency_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
