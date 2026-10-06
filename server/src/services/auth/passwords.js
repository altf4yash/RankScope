import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

/**
 * Passwords and tokens. Only Node's crypto: scrypt for passwords (memory-hard, salted), SHA-256 for the
 * random tokens in cookies and links (they are already unguessable; the hash only stops a copy of the
 * database from being usable as a session).
 */

const scryptAsync = promisify(scrypt);
const PARAMS = { N: 16384, r: 8, p: 1 };
const KEY_LENGTH = 64;

export const MIN_PASSWORD = 10;

/** `scrypt$N$r$p$salt$hash`, base64. */
export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(String(password).normalize('NFKC'), salt, KEY_LENGTH, { ...PARAMS, maxmem: 64 * 1024 * 1024 });
  return ['scrypt', PARAMS.N, PARAMS.r, PARAMS.p, salt.toString('base64'), key.toString('base64')].join('$');
}

export async function verifyPassword(password, stored) {
  const parts = String(stored ?? '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, salt, hash] = parts;
  const expected = Buffer.from(hash, 'base64');
  const key = await scryptAsync(String(password).normalize('NFKC'), Buffer.from(salt, 'base64'), expected.length, { N: Number(N), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024 });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** A hash to compare against when the username does not exist, so a wrong username takes as long as a wrong password. */
let decoy = null;
export const decoyHash = async () => (decoy ??= await hashPassword(randomBytes(12).toString('hex')));

/** Why a new password is not good enough, or null. Pure. */
export function passwordProblem(password) {
  const text = String(password ?? '');
  if (text.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (text.length > 200) return 'That password is too long.';
  if (/^(.)\1+$/.test(text) || /^(password|qwerty|123456|letmein)/i.test(text)) return 'That password is too easy to guess.';
  return null;
}

/** A random token for a cookie or a link, and the hash that is stored for it. */
export function newToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

export const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex');
