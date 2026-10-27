-- Messaging MS5: bulk campaigns. A campaign is one approved template sent to an audience (AI calling's enquiries, the
-- inbox's conversations, or a pasted list), approved by a person for exactly that template, audience and wording, then
-- sent a batch at a time by the scheduler within sending hours and the daily limit. One recipient row per number, so a
-- number is sent to at most once per campaign whatever happens.
--
-- messaging_campaigns            the campaign: template, audience definition, variable map, approval, counts
-- messaging_campaign_recipients  one row per number: the values for its template and what happened

CREATE TABLE IF NOT EXISTS messaging_campaigns (
  id               CHAR(36)       NOT NULL,
  site_id          CHAR(36)       NOT NULL,
  name             VARCHAR(190)   NOT NULL,
  channel          VARCHAR(12)    NOT NULL,   -- whatsapp | sms
  template_name    VARCHAR(190)   NOT NULL,   -- WhatsApp template name, or the studio's SMS template name
  template_ref     VARCHAR(64)        NULL,   -- the MSG91 SMS template ID (SMS only)
  language         VARCHAR(10)        NULL,
  category         VARCHAR(20)        NULL,   -- UTILITY | MARKETING | service-implicit: decides the price
  variable_count   INT            NOT NULL DEFAULT 0,
  variable_map     JSON               NULL,   -- [{ source: name | category | column | text, value }]
  audience         JSON               NULL,   -- { source: enquiries | conversations | list, filters, list }
  estimate         JSON               NULL,   -- { recipients, excluded, costInr } when last previewed
  status           VARCHAR(12)    NOT NULL,   -- draft | approved | sending | paused | done | cancelled
  approval_hash    VARCHAR(64)        NULL,   -- what was approved; any change clears it
  consent_note     VARCHAR(300)       NULL,   -- the person's statement that these people agreed to hear from us
  approved_by      VARCHAR(190)       NULL,
  approved_at      DATETIME(3)        NULL,
  started_at       DATETIME(3)        NULL,
  finished_at      DATETIME(3)        NULL,
  paused_reason    VARCHAR(300)       NULL,
  created_by       VARCHAR(190)       NULL,
  created_at       DATETIME(3)    NOT NULL,
  updated_at       DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  KEY ix_messaging_campaigns_site (site_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS messaging_campaign_recipients (
  id           CHAR(36)       NOT NULL,
  site_id      CHAR(36)       NOT NULL,
  campaign_id  CHAR(36)       NOT NULL,
  msisdn       VARCHAR(16)    NOT NULL,
  name         VARCHAR(190)       NULL,
  row_fields   JSON               NULL,   -- what the audience row said (category, the list's columns)
  params       JSON               NULL,   -- the values put into the template
  status       VARCHAR(12)    NOT NULL,   -- pending | sending | sent | failed | unknown | blocked | skipped
  message_id   CHAR(36)           NULL,
  error        TEXT               NULL,
  sent_at      DATETIME(3)        NULL,
  created_at   DATETIME(3)    NOT NULL,
  updated_at   DATETIME(3)    NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_messaging_campaign_recipient (campaign_id, msisdn),
  KEY ix_messaging_campaign_recipients_status (site_id, campaign_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
