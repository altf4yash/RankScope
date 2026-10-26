-- Modules (2026-10-26): what each person can use is a level per module (SEO, Digital marketing, AI calling,
-- Messaging) for some or all sites, instead of one role for everything. NULL = the old role, read as that level
-- on every module (services/auth/access.js), so existing people keep exactly what they had. An invite carries
-- the access its new account gets.
ALTER TABLE users ADD COLUMN access JSON NULL;
ALTER TABLE user_invites ADD COLUMN access JSON NULL;
