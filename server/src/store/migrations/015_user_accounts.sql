-- Sign-in inside the app (IDENTITY_MODE=app), replacing the reverse proxy's Basic auth.
--
-- `users` gains a password (scrypt, never the password itself), an account status, and a lockout after
-- repeated wrong passwords. Users the proxy created earlier keep their rows and roles; they have no
-- password until an admin sends them a reset link, so nobody can sign in as them by default.
--
-- A session is a random token in an HttpOnly cookie; only its SHA-256 is stored, so a copy of this
-- table does not let anyone sign in. Invites and password resets are one-use links, stored the same way.

ALTER TABLE users
  ADD COLUMN password_hash        VARCHAR(255)  NULL AFTER role,
  ADD COLUMN status               VARCHAR(20)   NOT NULL DEFAULT 'active' AFTER password_hash,
  ADD COLUMN failed_logins        INT           NOT NULL DEFAULT 0 AFTER status,
  ADD COLUMN locked_until         DATETIME(3)   NULL AFTER failed_logins,
  ADD COLUMN password_changed_at  DATETIME(3)   NULL AFTER locked_until;

CREATE TABLE IF NOT EXISTS user_sessions (
  id            CHAR(36)      NOT NULL,
  token_hash    CHAR(64)      NOT NULL,
  user_id       CHAR(36)      NOT NULL,
  ip            VARCHAR(64)       NULL,
  user_agent    VARCHAR(300)      NULL,
  created_at    DATETIME(3)   NOT NULL,
  last_seen_at  DATETIME(3)   NOT NULL,
  expires_at    DATETIME(3)   NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_user_sessions_token (token_hash),
  KEY idx_user_sessions_user (user_id),
  CONSTRAINT fk_user_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_invites (
  id            CHAR(36)      NOT NULL,
  token_hash    CHAR(64)      NOT NULL,
  kind          VARCHAR(10)   NOT NULL,   -- invite | reset
  user_id       CHAR(36)          NULL,   -- the user a reset is for
  email         VARCHAR(255)      NULL,
  role          VARCHAR(20)   NOT NULL,
  created_by    VARCHAR(190)      NULL,
  created_at    DATETIME(3)   NOT NULL,
  expires_at    DATETIME(3)   NOT NULL,
  used_at       DATETIME(3)       NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_user_invites_token (token_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
