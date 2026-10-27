-- Messaging (MSG91): WhatsApp templates and SMS sent by the app, the delivery reports and replies that come back,
-- and who opted out.
--
-- messaging_settings  one row per site: the MSG91 WhatsApp number, SMS sender ID and opt-out words (JSON), and the
--                     AuthKey and webhook token sealed by the vault (secret), never in clear
-- messaging_messages  one row per message, out or in, with its status as the reports move it (sent → delivered → read)
-- messaging_contacts  one row per number that wrote to us or opted out; opted_out stops every send to it

CREATE TABLE IF NOT EXISTS messaging_settings (
  id          CHAR(36)     NOT NULL,
  site_id     CHAR(36)     NOT NULL,
  settings    JSON             NULL,
  secret      TEXT             NULL,
  updated_by  VARCHAR(190)     NULL,
  created_at  DATETIME(3)  NOT NULL,
  updated_at  DATETIME(3)  NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_messaging_settings_site (site_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS messaging_messages (
  id          CHAR(36)      NOT NULL,
  site_id     CHAR(36)      NOT NULL,
  channel     VARCHAR(12)   NOT NULL,   -- whatsapp | sms
  direction   VARCHAR(10)   NOT NULL,   -- outbound | inbound
  msisdn      VARCHAR(16)       NULL,   -- 91 + 10 digits
  template    VARCHAR(190)      NULL,   -- WhatsApp template name, or the MSG91 SMS template id
  params      JSON              NULL,   -- the values put into the template
  body        TEXT              NULL,   -- what an incoming message said
  status      VARCHAR(12)   NOT NULL,   -- sending | sent | delivered | read | failed | unknown | blocked | received
  request_id  VARCHAR(190)      NULL,   -- MSG91's reference, to match the delivery reports
  error       TEXT              NULL,
  purpose     VARCHAR(40)       NULL,   -- test | missed-call | details | advisor-alert | callback-reminder | …
  ref         VARCHAR(190)      NULL,   -- what it is about, e.g. "calling_call:<id>"
  report_log  JSON              NULL,   -- [{ at, status, reason }] every report received
  created_by  VARCHAR(190)      NULL,
  created_at  DATETIME(3)   NOT NULL,
  updated_at  DATETIME(3)   NOT NULL,
  PRIMARY KEY (id),
  KEY ix_messaging_messages_site (site_id, created_at),
  KEY ix_messaging_messages_request (request_id),
  KEY ix_messaging_messages_number (site_id, msisdn)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS messaging_contacts (
  id               CHAR(36)     NOT NULL,
  site_id          CHAR(36)     NOT NULL,
  msisdn           VARCHAR(16)  NOT NULL,
  opted_out        TINYINT(1)   NOT NULL DEFAULT 0,
  opted_out_at     DATETIME(3)      NULL,
  opt_note         VARCHAR(190)     NULL,   -- how: "replied STOP", or the person who changed it
  last_inbound_at  DATETIME(3)      NULL,   -- opens WhatsApp's 24-hour window for replies
  created_at       DATETIME(3)  NOT NULL,
  updated_at       DATETIME(3)  NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_messaging_contacts_number (site_id, msisdn)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
