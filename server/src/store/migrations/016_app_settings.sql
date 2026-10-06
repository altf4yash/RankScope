-- App settings kept in the database and edited on the App settings screen (admins), instead of
-- server/.env: AI keys and models, the PageSpeed key, the Search Console service account, the n8n API
-- key, the blog ping, crawler limits and AI visibility limits.
--
-- A secret's value is sealed with the vault (AES-256-GCM, VAULT_KEY, the setting's key as associated
-- data), so a copy of this table does not reveal any key. A setting with no row falls back to .env,
-- then to the built-in default. The list of settings is code (services/settings/registry.js), not data.
--
-- `users.must_change_password`: the default admin (and anyone given a password by an admin) must pick
-- their own password at the next sign-in before anything else opens.

CREATE TABLE IF NOT EXISTS app_settings (
  setting_key   VARCHAR(100)  NOT NULL,
  value         MEDIUMTEXT    NOT NULL,   -- JSON, or a vault-sealed string when is_secret = 1
  is_secret     TINYINT(1)    NOT NULL DEFAULT 0,
  updated_by    VARCHAR(190)      NULL,
  updated_at    DATETIME(3)   NOT NULL,
  PRIMARY KEY (setting_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE users
  ADD COLUMN must_change_password TINYINT(1) NOT NULL DEFAULT 0 AFTER password_changed_at;
