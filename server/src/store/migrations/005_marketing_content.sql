-- Marketing agent, phase 3: the content engine.
--
-- A content item is one piece for one platform: a LinkedIn post, an Instagram carousel, a Reel script,
-- a landing page. Its body is the platform's own shape (JSON); `text` is the rendered copy a person
-- would paste, kept as a column so search and the list never parse the body.
--
-- Blog articles are not stored here twice: they go through the existing drafts pipeline, and the
-- content item only points at the draft (`draft_id`), so the article is scored, fact-checked and
-- published by the same code as every other article.
--
-- Status follows the agreed lifecycle. Phase 3 uses draft (AI review found problems), ai_review,
-- pending_approval, generating and failed; phase 4 adds approved, rejected, scheduled and published.

CREATE TABLE IF NOT EXISTS marketing_content (
  id                     CHAR(36)      NOT NULL,
  site_id                CHAR(36)      NOT NULL,
  plan_id                CHAR(36)          NULL,
  plan_item_id           CHAR(36)          NULL,
  idea_id                CHAR(36)          NULL,
  campaign_id            CHAR(36)          NULL,
  parent_id              CHAR(36)          NULL,  -- the content item this was repurposed from
  source_publication_id  CHAR(36)          NULL,  -- or the published article it was repurposed from
  draft_id               CHAR(36)          NULL,  -- blog articles: the draft in the content pipeline
  platform               VARCHAR(30)   NOT NULL,
  format                 VARCHAR(30)   NOT NULL,
  topic                  VARCHAR(300)      NULL,
  title                  VARCHAR(300)  NOT NULL,
  body                   JSON              NULL,  -- the platform's own shape (see content/platforms.js)
  text                   MEDIUMTEXT        NULL,  -- rendered copy
  media                  JSON              NULL,  -- what has to be shot or designed: [{ type, description, aspectRatio, altText }]
  hashtags               JSON              NULL,
  quality                JSON              NULL,  -- the AI review: { score, passed, issues[], scores? }
  brief                  JSON              NULL,  -- what it was written from: idea, angle, evidence, campaign
  status                 VARCHAR(20)   NOT NULL DEFAULT 'draft',
  approval_status        VARCHAR(20)   NOT NULL DEFAULT 'not_requested',  -- not_requested | pending | approved | rejected
  scheduled_date         DATE              NULL,
  scheduled_time         CHAR(5)           NULL,
  timezone               VARCHAR(64)       NULL,
  profile_version        INT               NULL,  -- the brand profile version it was written to
  version                INT           NOT NULL DEFAULT 1,
  provider               VARCHAR(40)       NULL,
  model                  VARCHAR(80)       NULL,
  cost_usd               DECIMAL(10,5)     NULL,
  error                  TEXT              NULL,
  created_by             VARCHAR(190)      NULL,
  created_at             DATETIME(3)   NOT NULL,
  updated_at             DATETIME(3)   NOT NULL,
  PRIMARY KEY (id),
  KEY idx_mcontent_site (site_id, status),
  KEY idx_mcontent_item (plan_item_id),
  KEY idx_mcontent_campaign (campaign_id),
  CONSTRAINT fk_mcontent_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every generation, regeneration and edit, so "what did it say before the edit?" has an answer
CREATE TABLE IF NOT EXISTS marketing_content_versions (
  id          CHAR(36)     NOT NULL,
  site_id     CHAR(36)     NOT NULL,
  content_id  CHAR(36)     NOT NULL,
  version     INT          NOT NULL,
  body        JSON             NULL,
  text        MEDIUMTEXT       NULL,
  quality     JSON             NULL,
  reason      VARCHAR(20)  NOT NULL,  -- generated | revised | regenerated | edited
  created_by  VARCHAR(190)     NULL,
  created_at  DATETIME(3)  NOT NULL,
  PRIMARY KEY (id),
  KEY idx_mcversion_content (content_id, version),
  CONSTRAINT fk_mcversion_content FOREIGN KEY (content_id) REFERENCES marketing_content (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
