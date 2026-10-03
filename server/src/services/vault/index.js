import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { config } from '../../config/index.js';

/**
 * The credential vault: OAuth tokens and anything else a connector must keep, encrypted at rest.
 *
 * AES-256-GCM with a key from `VAULT_KEY` (32 bytes, base64 or hex). Each sealed value carries its own
 * random IV and the GCM tag, and is bound to a context string (the connection's id) as additional
 * authenticated data — so a ciphertext copied onto another connection's row fails to open instead of
 * quietly granting that connection someone else's account.
 *
 * Only `integrations/*` should open a sealed value, and nothing opened here may be logged, audited,
 * returned by the API or put in a prompt. The key never leaves this module.
 *
 * Format: `v1.<iv>.<tag>.<ciphertext>`, each part base64url. The version prefix is what lets the key
 * or the cipher be rotated later without guessing what an old row was sealed with.
 */

const VERSION = 'v1';
const IV_BYTES = 12;

export class VaultError extends Error {}

/** Parses a configured key. Pure. Accepts 64 hex characters or base64 of exactly 32 bytes. */
export function parseKey(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  let key = null;
  if (/^[0-9a-f]{64}$/i.test(value)) key = Buffer.from(value, 'hex');
  else {
    try {
      key = Buffer.from(value, 'base64');
    } catch {
      key = null;
    }
  }
  if (!key || key.length !== 32) throw new VaultError('VAULT_KEY must be 32 bytes: 64 hex characters, or base64 (generate one with `openssl rand -base64 32`).');
  return key;
}

let cachedKey;

function activeKey() {
  if (cachedKey === undefined) cachedKey = parseKey(config.vault.key);
  return cachedKey;
}

/** Whether credentials can be stored at all. Connecting an account is refused without a key. */
export function isVaultConfigured() {
  try {
    return Boolean(activeKey());
  } catch {
    return false;
  }
}

const b64 = (buffer) => buffer.toString('base64url');

/**
 * Encrypts a JSON-serialisable value.
 *
 * @param {any} value
 * @param {string} context what the value belongs to (a connection id); required to open it again
 * @param {Buffer} [key] for tests; defaults to the configured key
 */
export function seal(value, context, key = activeKey()) {
  if (!key) throw new VaultError('VAULT_KEY is not set, so credentials cannot be stored.');
  if (!context) throw new VaultError('A sealed value needs a context.');
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(String(context), 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  return [VERSION, b64(iv), b64(cipher.getAuthTag()), b64(ciphertext)].join('.');
}

/** Decrypts what `seal` produced, for the same context. Throws `VaultError` on any mismatch. */
export function open(sealed, context, key = activeKey()) {
  if (!key) throw new VaultError('VAULT_KEY is not set, so stored credentials cannot be read.');
  const parts = String(sealed ?? '').split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) throw new VaultError('Not a sealed value this vault can open.');
  try {
    const [, iv, tag, ciphertext] = parts.map((part, index) => (index ? Buffer.from(part, 'base64url') : part));
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(String(context), 'utf8'));
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return JSON.parse(plain);
  } catch {
    // Never echo the cause: it can include fragments of the input
    throw new VaultError('Stored credentials could not be opened (wrong VAULT_KEY, or the value was altered). Reconnect the account.');
  }
}

/** For tests that change `config.vault.key`. */
export function _resetVaultKey() {
  cachedKey = undefined;
}
