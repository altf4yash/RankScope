-- Messaging MS3: the inbox. A number that wrote to us is a conversation (messaging_contacts gains its state and a
-- preview for the list), and the replies the agent drafts wait in messaging_replies for a person to send them.
--
-- messaging_contacts  + name (from the calling agent's enquiry), conversation (open | done), unread, last message
-- messaging_replies   one row per drafted or typed reply: its text, what code found when it checked it, the
--                     knowledge passages it used, and what happened (draft | sent | failed | unknown | discarded)

ALTER TABLE messaging_contacts
  ADD COLUMN name              VARCHAR(190)     NULL AFTER msisdn,
  ADD COLUMN conversation      VARCHAR(10)  NOT NULL DEFAULT 'open' AFTER name,
  ADD COLUMN unread            INT          NOT NULL DEFAULT 0 AFTER conversation,
  ADD COLUMN last_message_at   DATETIME(3)      NULL AFTER last_inbound_at,
  ADD COLUMN last_preview      VARCHAR(300)     NULL AFTER last_message_at,
  ADD COLUMN last_direction    VARCHAR(10)      NULL AFTER last_preview,
  ADD COLUMN last_intent       VARCHAR(20)      NULL AFTER last_direction,
  ADD COLUMN handled_by        VARCHAR(190)     NULL AFTER last_intent,
  ADD COLUMN handled_at        DATETIME(3)      NULL AFTER handled_by,
  ADD KEY ix_messaging_contacts_inbox (site_id, last_message_at);

CREATE TABLE IF NOT EXISTS messaging_replies (
  id           CHAR(36)       NOT NULL,
  site_id      CHAR(36)       NOT NULL,
  msisdn       VARCHAR(16)    NOT NULL,
  inbound_id   CHAR(36)           NULL,   -- the message it answers
  intent       VARCHAR(20)        NULL,   -- question | callback | human | thanks | greeting | media
  body         TEXT           NOT NULL,
  checks       JSON               NULL,   -- [{ code, level, words }] what code found in the text
  sources      JSON               NULL,   -- [{ id, title, url }] the knowledge passages the draft was written from
  status       VARCHAR(12)    NOT NULL,   -- draft | sending | sent | failed | unknown | discarded
  message_id   CHAR(36)           NULL,   -- the messaging_messages row once sent
  error        TEXT               NULL,
  drafted_by   VARCHAR(190)       NULL,   -- 'agent', or the person who typed it
  edited       TINYINT(1)     NOT NULL DEFAULT 0,
  cost_usd     DECIMAL(10,5)      NULL,
  sent_by      VARCHAR(190)       NULL,
  created_at   DATETIME(3)    NOT NULL,
  updated_at   DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  KEY ix_messaging_replies_number (site_id, msisdn, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
