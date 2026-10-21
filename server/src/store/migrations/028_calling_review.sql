-- The call review agent (services/calling/review.js): it reads answered calls, finds where the agent went
-- wrong, and proposes a fix that a person accepts with one click.
--
-- calling_suggestions   one per proposed fix.
--   kind      brief (a call purpose's brief: Accept saves it) | muktam (a rule for Muktam's prompt: copied and
--             pasted there by a person) | hint (a setting or a practice to consider)
--   target    the purpose's id for a brief
--   evidence  [{ callId, name, lines: [{ n, role, text }] }]   the transcript lines, copied by code, never the model
--   change_data  { before, after } for a brief, { where, text } for a Muktam rule, { text } for a hint
--                (not `change`: a reserved word in MySQL, and the table store does not quote column names)
--   status    open | accepted | done | dismissed
--
-- calling_calls.reviewed_at   when the review agent read the call, so no call is reviewed twice.

CREATE TABLE IF NOT EXISTS calling_suggestions (
  id            CHAR(36)       NOT NULL,
  site_id       CHAR(36)       NOT NULL,
  kind          VARCHAR(16)    NOT NULL,
  target        VARCHAR(60)        NULL,
  title         VARCHAR(200)   NOT NULL,
  problem       TEXT               NULL,
  evidence      JSON               NULL,
  change_data   JSON               NULL,
  status        VARCHAR(16)    NOT NULL,
  cost_usd      DECIMAL(10, 4)     NULL,
  decided_by    VARCHAR(190)       NULL,
  decided_at    DATETIME(3)        NULL,
  created_at    DATETIME(3)    NOT NULL,
  updated_at    DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  KEY idx_calling_suggestions_site (site_id, status),
  CONSTRAINT fk_calling_suggestions_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE calling_calls ADD COLUMN reviewed_at DATETIME(3) NULL;
