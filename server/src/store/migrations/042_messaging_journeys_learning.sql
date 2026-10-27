-- Messaging MS6 + MS7: journeys (a few messages over time to each person an event brings in, stopping on a reply) and
-- what the learning loop found in the results (for a person to accept or dismiss).
--
-- messaging_journeys    trigger_def { type: enquiry | missed | outcome, categories, sources, outcomes }, steps
--                       [{ delayHours, channel, templateName, variableMap, … }], approval bound to a hash
-- messaging_enrolments  one row per number per journey: which step is next and when, or why it stopped
-- messaging_findings    one row per finding: what code measured, and a change it proposes

CREATE TABLE IF NOT EXISTS messaging_journeys (
  id              CHAR(36)       NOT NULL,
  site_id         CHAR(36)       NOT NULL,
  name            VARCHAR(190)   NOT NULL,
  trigger_def     JSON               NULL,
  steps           JSON               NULL,
  consent_note    VARCHAR(300)       NULL,
  status          VARCHAR(12)    NOT NULL,   -- draft | active | paused | removed
  approval_hash   VARCHAR(64)        NULL,
  approved_by     VARCHAR(190)       NULL,
  approved_at     DATETIME(3)        NULL,
  activated_at    DATETIME(3)        NULL,   -- only events after this bring people in
  paused_reason   VARCHAR(300)       NULL,
  created_by      VARCHAR(190)       NULL,
  created_at      DATETIME(3)    NOT NULL,
  updated_at      DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  KEY ix_messaging_journeys_site (site_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS messaging_enrolments (
  id            CHAR(36)       NOT NULL,
  site_id       CHAR(36)       NOT NULL,
  journey_id    CHAR(36)       NOT NULL,
  msisdn        VARCHAR(16)    NOT NULL,
  name          VARCHAR(190)       NULL,
  row_fields    JSON               NULL,   -- { category, source } from the event
  step_index    INT            NOT NULL DEFAULT 0,
  next_at       DATETIME(3)        NULL,
  status        VARCHAR(12)    NOT NULL,   -- active | sending | done | stopped
  stop_reason   VARCHAR(100)       NULL,   -- replied | spoke with us | said no on a call | opted out | …
  history       JSON               NULL,   -- [{ step, at, status, messageId, error }]
  last_sent_at  DATETIME(3)        NULL,
  created_at    DATETIME(3)    NOT NULL,
  updated_at    DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_messaging_enrolment (journey_id, msisdn),
  KEY ix_messaging_enrolments_due (site_id, journey_id, status, next_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS messaging_findings (
  id           CHAR(36)       NOT NULL,
  site_id      CHAR(36)       NOT NULL,
  kind         VARCHAR(20)    NOT NULL,   -- template | hours | channel | journey
  subject      VARCHAR(190)   NOT NULL,   -- what it is about (a template name, "hours", a journey step)
  words        TEXT           NOT NULL,
  evidence     JSON               NULL,   -- the numbers behind it
  proposal     JSON               NULL,   -- { action, value }: what accepting does, or null for a note
  status       VARCHAR(12)    NOT NULL,   -- open | accepted | dismissed | outdated
  decided_by   VARCHAR(190)       NULL,
  decided_at   DATETIME(3)        NULL,
  created_at   DATETIME(3)    NOT NULL,
  updated_at   DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  KEY ix_messaging_findings_site (site_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
