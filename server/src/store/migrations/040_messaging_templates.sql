-- Messaging MS4: the template studio. One row per template the agent drafted or a person added: a WhatsApp template
-- (submitted to Meta through MSG91, its approval read back from MSG91) or an SMS template (registered on the DLT portal
-- by hand, since DLT has no API; its DLT template ID and MSG91 template ID pasted back).
--
-- status: draft | submitted | approved | rejected | paused (WhatsApp); draft | registered | approved | rejected (SMS)

CREATE TABLE IF NOT EXISTS messaging_templates (
  id                 CHAR(36)       NOT NULL,
  site_id            CHAR(36)       NOT NULL,
  channel            VARCHAR(12)    NOT NULL,   -- whatsapp | sms
  name               VARCHAR(190)   NOT NULL,
  language           VARCHAR(10)        NULL,
  category           VARCHAR(20)        NULL,   -- UTILITY | MARKETING (WhatsApp); service-implicit | promotional (SMS)
  purpose            TEXT               NULL,   -- what it is for, in a person's words
  body               TEXT           NOT NULL,
  header_text        VARCHAR(60)        NULL,
  footer_text        VARCHAR(60)        NULL,
  buttons            JSON               NULL,   -- [{ type: QUICK_REPLY | URL | PHONE_NUMBER, text, url, phone }]
  samples            JSON               NULL,   -- a sample value per variable, in order
  meanings           JSON               NULL,   -- what fills each variable ("customer's first name")
  checks             JSON               NULL,   -- [{ code, level, words }] what code found when it was last saved
  status             VARCHAR(12)    NOT NULL,
  provider_id        VARCHAR(100)       NULL,   -- MSG91's id for a submitted WhatsApp template
  dlt_template_id    VARCHAR(32)        NULL,   -- the DLT portal's 19-digit template ID
  msg91_template_id  VARCHAR(64)        NULL,   -- MSG91's SMS template (Flow) ID mapped to the DLT one
  rejected_reason    TEXT               NULL,
  drafted_by         VARCHAR(190)       NULL,   -- 'agent' or the person
  submitted_by       VARCHAR(190)       NULL,
  submitted_at       DATETIME(3)        NULL,
  approved_at        DATETIME(3)        NULL,
  created_at         DATETIME(3)    NOT NULL,
  updated_at         DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  KEY ix_messaging_templates_site (site_id, channel, name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
