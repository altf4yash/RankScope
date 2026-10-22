-- Advisor callbacks (services/calling/advisor.js): when a customer agrees a time on an AI call, the advisor is
-- reminded before it and connected to the customer at it (Smartflo Click-to-Call: the advisor's phone rings
-- first, then the customer's), through n8n and the panel's backend.
--
-- calling_callbacks   one per agreed callback.
--   said       the time in the customer's words ("kal shaam 6 baje"); due_at is what it was read as
--   advisor    { id, name, phone, email } as it was when the callback was made
--   status     scheduled | unclear (no time could be read: the advisor is told to call) | reminded | dialing |
--              placed (Smartflo took it) | failed | missed (the slot passed, e.g. while the server was down) |
--              cancelled
--   attempts   [{ at, ok, refId, error }]

CREATE TABLE IF NOT EXISTS calling_callbacks (
  id            CHAR(36)       NOT NULL,
  site_id       CHAR(36)       NOT NULL,
  call_id       CHAR(36)       NOT NULL,
  enquiry_ref   VARCHAR(190)       NULL,
  name          VARCHAR(190)       NULL,
  phone         VARCHAR(20)    NOT NULL,
  topic         VARCHAR(190)       NULL,
  said          VARCHAR(200)       NULL,
  due_at        DATETIME(3)        NULL,
  advisor       JSON               NULL,
  status        VARCHAR(16)    NOT NULL,
  reminded_at   DATETIME(3)        NULL,
  attempts      JSON               NULL,
  note          TEXT               NULL,
  created_at    DATETIME(3)    NOT NULL,
  updated_at    DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  KEY idx_calling_callbacks_due (site_id, status, due_at),
  CONSTRAINT fk_calling_callbacks_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
