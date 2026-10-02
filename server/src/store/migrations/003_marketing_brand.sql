-- Marketing agent, phase 1: brand intelligence.
--
-- Everything is per site, because a site is one business: a B2C insurance broker and a B2B developer
-- API need different voices, offerings, audiences and compliance rules. Nothing here duplicates what
-- already exists — the site's name, industry, audience summary and categories stay on `sites`, and
-- competitors stay in `competitors`. These tables hold what the marketing agents need on top.
--
-- Nothing in these tables is specific to one industry. Compliance rules, banned claims and required
-- disclaimers are data a business enters, not code.

-- One row per site. JSON where the shape is a list of short strings a person edits as a whole.
CREATE TABLE IF NOT EXISTS marketing_profiles (
  site_id              CHAR(36)     NOT NULL,
  summary              TEXT             NULL,  -- what the business does, in its own words
  positioning          TEXT             NULL,  -- why a customer should choose it over the alternatives
  -- { tone, traits[], do[], dont[], preferredTerms[], bannedTerms[], emoji, languages[] }
  voice                JSON             NULL,
  -- [{ goal, metric, target, priority }]
  objectives           JSON             NULL,
  -- { platforms[], formats[], postsPerWeek, ctas[], hashtags[], topicsToPrioritize[], topicsToAvoid[] }
  content_preferences  JSON             NULL,
  -- { regulator, disclaimers[], bannedClaims[], reviewNotes }
  compliance           JSON             NULL,
  -- Other names people search the business by ("tommy insurance"), for the brand/non-brand split
  brand_terms          JSON             NULL,
  -- Bumped on every save, so generated content can record which version of the brand it was written to
  version              INT          NOT NULL DEFAULT 1,
  updated_by           VARCHAR(190)     NULL,
  created_at           DATETIME(3)  NOT NULL,
  updated_at           DATETIME(3)  NOT NULL,
  PRIMARY KEY (site_id),
  CONSTRAINT fk_mprofile_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- What the business sells. `category` is one of `sites.categories` when it maps onto one.
CREATE TABLE IF NOT EXISTS marketing_offerings (
  id           CHAR(36)      NOT NULL,
  site_id      CHAR(36)      NOT NULL,
  name         VARCHAR(200)  NOT NULL,
  category     VARCHAR(100)      NULL,
  description  TEXT              NULL,
  benefits     JSON              NULL,  -- ["Cashless claims at 7,000 hospitals", …]
  audience     VARCHAR(500)      NULL,
  url          VARCHAR(2048)     NULL,
  active       TINYINT(1)    NOT NULL DEFAULT 1,
  sort_order   INT           NOT NULL DEFAULT 0,
  created_at   DATETIME(3)   NOT NULL,
  updated_at   DATETIME(3)   NOT NULL,
  PRIMARY KEY (id),
  KEY idx_moffer_site (site_id, sort_order),
  CONSTRAINT fk_moffer_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Who the business sells to, in more detail than the one-line `sites.audience`.
CREATE TABLE IF NOT EXISTS marketing_personas (
  id           CHAR(36)      NOT NULL,
  site_id      CHAR(36)      NOT NULL,
  name         VARCHAR(120)  NOT NULL,
  description  TEXT              NULL,
  goals        JSON              NULL,
  pains        JSON              NULL,
  objections   JSON              NULL,
  channels     JSON              NULL,  -- where this persona is reachable: ["instagram", "youtube"]
  created_at   DATETIME(3)   NOT NULL,
  updated_at   DATETIME(3)   NOT NULL,
  PRIMARY KEY (id),
  KEY idx_mpersona_site (site_id),
  CONSTRAINT fk_mpersona_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Facts only the business can supply, verified by a person: a licence number, a support phone.
-- `fact_key` uses the same kebab-case ids as the generators' [[tokens]], so a verified fact can later
-- fill a token without anyone typing it twice.
CREATE TABLE IF NOT EXISTS brand_facts (
  site_id      CHAR(36)      NOT NULL,
  fact_key     VARCHAR(50)   NOT NULL,
  label        VARCHAR(200)  NOT NULL,
  value        TEXT          NOT NULL,
  source       VARCHAR(500)      NULL,  -- where it can be checked: a certificate, a URL, a document
  verified_by  VARCHAR(190)      NULL,
  verified_at  DATETIME(3)       NULL,
  created_at   DATETIME(3)   NOT NULL,
  updated_at   DATETIME(3)   NOT NULL,
  PRIMARY KEY (site_id, fact_key),
  CONSTRAINT fk_bfact_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
