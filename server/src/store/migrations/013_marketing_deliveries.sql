-- Marketing agent: one approved piece, several destinations.
--
-- A business has several Facebook Pages, LinkedIn profiles and pages, Instagram accounts. A piece is
-- approved once and delivered to any or all of its platform's accounts; each delivery has its own state,
-- time, post id, link and failure, so one account failing neither blocks nor repeats the others.
--
-- The piece's own status becomes the summary of its deliveries (scheduled while any is waiting,
-- published once any went out and none is waiting). Its channel/external/published columns keep the
-- first published delivery, so older screens and reports still read something true.
--
-- Pieces scheduled or published before this migration get one delivery each, from their own columns.

CREATE TABLE IF NOT EXISTS marketing_deliveries (
  id               CHAR(36)       NOT NULL,
  site_id          CHAR(36)       NOT NULL,
  content_id       CHAR(36)       NOT NULL,
  channel_id       CHAR(36)           NULL,  -- NULL = posted by hand
  connector        VARCHAR(40)    NOT NULL,  -- n8n | zapier | zoho-social | manual
  status           VARCHAR(20)    NOT NULL,  -- scheduled | publishing | published | publish_failed | cancelled
  publish_at       DATETIME(3)        NULL,
  idempotency_key  CHAR(64)       NOT NULL,
  external_id      VARCHAR(190)       NULL,
  published_url    VARCHAR(1000)      NULL,
  published_at     DATETIME(3)        NULL,
  error            TEXT               NULL,
  created_by       VARCHAR(190)       NULL,
  created_at       DATETIME(3)    NOT NULL,
  updated_at       DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  KEY idx_mdelivery_content (content_id),
  KEY idx_mdelivery_due (site_id, status, publish_at),
  KEY idx_mdelivery_key (idempotency_key),
  CONSTRAINT fk_mdelivery_content FOREIGN KEY (content_id) REFERENCES marketing_content (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO marketing_deliveries
  (id, site_id, content_id, channel_id, connector, status, publish_at, idempotency_key, external_id,
   published_url, published_at, error, created_by, created_at, updated_at)
SELECT UUID(), c.site_id, c.id, c.channel_id, COALESCE(ch.connector, 'manual'), c.status, c.publish_at,
       SHA2(CONCAT(c.id, '|', COALESCE(c.approved_hash, ''), '|', COALESCE(c.channel_id, 'manual')), 256),
       c.external_id, c.published_url, c.published_at, c.error, c.approved_by, c.updated_at, c.updated_at
  FROM marketing_content c
  LEFT JOIN marketing_channels ch ON ch.id = c.channel_id
 WHERE c.status IN ('scheduled', 'publishing', 'published', 'publish_failed')
   AND NOT EXISTS (SELECT 1 FROM marketing_deliveries d WHERE d.content_id = c.id);
