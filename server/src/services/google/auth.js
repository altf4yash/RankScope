import fs from 'node:fs';
import path from 'node:path';
import { createSign } from 'node:crypto';
import { config } from '../../config/index.js';

/**
 * Google service-account auth, with no SDK.
 *
 * A service account signs its own JWT and trades it for a one-hour access token. That is the whole
 * protocol, so it is ~40 lines here rather than `googleapis` (a very large dependency) for one call.
 * Chosen over OAuth because the agent runs unattended: there is no user to click "Allow", and nothing
 * to refresh or revoke per site. Access is granted by adding the account's email to a GSC property.
 */

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const serverRoot = path.resolve(import.meta.dirname, '../../..');

let cachedKey = null;
const tokens = new Map(); // scope -> { token, expiresAt }

export class GoogleAuthError extends Error {}

/**
 * The service account key: the one saved on the App settings screen, else GSC_KEY_FILE. Read once.
 * Returns null when neither is configured, so callers can say "not set up".
 */
export function loadServiceAccount() {
  if (cachedKey) return cachedKey;
  if (config.google.serviceAccountJson) {
    // Checked when it was saved (services/settings/registry.js)
    cachedKey = JSON.parse(config.google.serviceAccountJson);
    return cachedKey;
  }
  if (!config.google.keyFile) return null;

  const file = path.resolve(serverRoot, config.google.keyFile);
  if (!fs.existsSync(file)) throw new GoogleAuthError(`GSC_KEY_FILE points at ${file}, which does not exist`);

  let key;
  try {
    key = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new GoogleAuthError(`GSC_KEY_FILE (${config.google.keyFile}) is not valid JSON`);
  }
  if (key.type !== 'service_account' || !key.client_email || !key.private_key) {
    throw new GoogleAuthError('GSC_KEY_FILE is not a service-account key (expected type "service_account")');
  }
  cachedKey = key;
  return key;
}

/** The email to add as a user in Search Console. Safe to show in the UI; the private key never is. */
export function serviceAccountEmail() {
  try {
    return loadServiceAccount()?.client_email ?? null;
  } catch {
    return null;
  }
}

const b64url = (value) => Buffer.from(value).toString('base64url');

/** Access token for `scope`, cached until a minute before it expires. */
export async function getAccessToken(scope) {
  const cached = tokens.get(scope);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;

  const key = loadServiceAccount();
  if (!key) throw new GoogleAuthError('Google is not configured: paste the service account key in Settings → SEO (or set GSC_KEY_FILE in server/.env)');

  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(
    JSON.stringify({ iss: key.client_email, scope, aud: TOKEN_URL, iat: now, exp: now + 3600 }),
  )}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(key.private_key, 'base64url');

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${signature}`,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    // `invalid_grant` almost always means the key was deleted in Cloud Console or the clock is off
    throw new GoogleAuthError(`Google rejected the service account (${body.error ?? res.status}: ${body.error_description ?? 'no detail'})`);
  }

  tokens.set(scope, { token: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 });
  return body.access_token;
}

/** Forgets the cached key and its tokens, after the key is changed in App settings (and in tests). */
export function resetServiceAccount() {
  cachedKey = null;
  tokens.clear();
}

export const resetGoogleAuth = resetServiceAccount;
