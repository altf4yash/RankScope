-- M10 Inbox: comments and messages people send the brand (from the daily n8n collection, or pushed by an
-- n8n workflow), each with a reply the agent drafts and a person approves before it is posted.
-- One row per platform comment: (site, platform, external id) is unique, so collecting twice adds nothing.

CREATE TABLE IF NOT EXISTS marketing_inbox (
  id             CHAR(36)       NOT NULL,
  site_id        CHAR(36)       NOT NULL,
  platform       VARCHAR(20)    NOT NULL,
  external_id    VARCHAR(190)   NOT NULL,   -- the comment's id on the platform (what a reply answers)
  post_id        VARCHAR(190)       NULL,   -- the post or video it was left on
  content_id     CHAR(36)           NULL,   -- our piece, when the post is one we published
  account        VARCHAR(190)       NULL,   -- the Page / account it arrived on
  channel        VARCHAR(20)    NOT NULL DEFAULT 'comment',  -- comment | message | review | mention
  author         VARCHAR(190)       NULL,
  message        TEXT           NOT NULL,
  received_at    DATETIME(3)        NULL,
  source         VARCHAR(20)    NOT NULL,   -- collect | hook
  status         VARCHAR(16)    NOT NULL,   -- new | drafted | sent | replied | dismissed | failed
  risk           VARCHAR(10)        NULL,   -- low | medium | high
  flags          JSON               NULL,   -- what code found: complaint, refund, legal, abuse, a question…
  reply          TEXT               NULL,   -- the public reply
  private_reply  TEXT               NULL,   -- a follow-up for a direct message
  escalation     TEXT               NULL,   -- a note for a person, when it should not be answered by the agent
  drafted_at     DATETIME(3)        NULL,
  sent_at        DATETIME(3)        NULL,
  sent_by        VARCHAR(190)       NULL,
  sent_id        VARCHAR(190)       NULL,   -- the reply's id on the platform
  error          TEXT               NULL,
  created_at     DATETIME(3)    NOT NULL,
  updated_at     DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_marketing_inbox_comment (site_id, platform, external_id),
  KEY idx_marketing_inbox_site (site_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
