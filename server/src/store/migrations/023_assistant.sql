-- M11 the AI assistant: each person's conversation with the assistant, per site. A message keeps what the
-- assistant offered with it (fields to fill, questions, actions, sources), so the screen can show it again.

CREATE TABLE IF NOT EXISTS assistant_messages (
  id          CHAR(36)       NOT NULL,
  site_id     CHAR(36)       NOT NULL,
  user_name   VARCHAR(190)   NOT NULL,
  role        VARCHAR(12)    NOT NULL,   -- user | assistant
  content     MEDIUMTEXT     NOT NULL,
  data        JSON               NULL,   -- fills, questions, facts, actions, links, sources, tools used, screen
  cost_usd    DECIMAL(10,5)      NULL,
  created_at  DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  KEY idx_assistant_messages_user (site_id, user_name, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
