-- Who did what.
--
-- `users` is filled lazily: the reverse proxy (Apache Basic auth today) authenticates the person and
-- the app records the username it was given the first time it sees one. There are no passwords here
-- and there never should be while the proxy owns authentication.
--
-- `audit_events` is append-only. It deliberately has no foreign keys: an audit trail has to outlive
-- the site, draft or user it describes, or deleting something would erase the record of who did it.

CREATE TABLE IF NOT EXISTS users (
  id            CHAR(36)     NOT NULL,
  username      VARCHAR(190) NOT NULL,
  display_name  VARCHAR(255)     NULL,
  email         VARCHAR(255)     NULL,
  -- admin | approver | editor | viewer. Recorded now, enforced from the approval phase onwards
  role          VARCHAR(20)  NOT NULL DEFAULT 'admin',
  created_at    DATETIME(3)  NOT NULL,
  last_seen_at  DATETIME(3)      NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_events (
  id           CHAR(36)     NOT NULL,
  site_id      CHAR(36)         NULL,
  actor_type   VARCHAR(10)  NOT NULL,  -- user | agent | system
  actor_id     CHAR(36)         NULL,  -- users.id for a person
  actor_name   VARCHAR(190)     NULL,  -- the username or agent name as it was at the time
  agent        VARCHAR(60)      NULL,  -- which agent acted, or acted on a person's behalf
  action       VARCHAR(80)  NOT NULL,  -- "brand.profile.update", "draft.approve", "publication.publish"
  entity_type  VARCHAR(40)      NULL,
  entity_id    VARCHAR(64)      NULL,
  platform     VARCHAR(40)      NULL,  -- website | facebook | instagram | …
  summary      VARCHAR(500)     NULL,
  details      JSON             NULL,  -- changed fields, before/after, request ids; never credentials
  result       VARCHAR(10)  NOT NULL DEFAULT 'ok',  -- ok | error
  error        TEXT             NULL,
  created_at   DATETIME(3)  NOT NULL,
  PRIMARY KEY (id),
  KEY idx_audit_site (site_id, created_at),
  KEY idx_audit_entity (entity_type, entity_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
