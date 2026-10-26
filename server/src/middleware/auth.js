import { config } from '../config/index.js';
import { actorFor, isAppMode, SESSION_COOKIE, userFromSession } from '../services/auth/index.js';
import { canDo, canSeeSite, moduleFor, moduleLabel, resolveAccess, siteFor } from '../services/auth/access.js';
import { isPublic, LEVEL_LABEL, levelFor } from '../services/auth/policy.js';
import { logger } from '../utils/logger.js';

/**
 * Sign-in inside the app (IDENTITY_MODE=app), at the request level.
 *
 *   `sessionActor`  sets `req.actor` from the session cookie (anonymous without one)
 *   `authorize`     refuses a request that needs a sign-in or a higher role, with the reason
 *   `sameOrigin`    refuses a change sent from another site's page (the cookie is SameSite=Lax as well)
 *
 * None of these run in the other identity modes, where the reverse proxy authenticates.
 */

/** Cookies from a request header. Pure. */
export function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const at = part.indexOf('=');
    if (at < 1) continue;
    const name = part.slice(0, at).trim();
    try {
      out[name] = decodeURIComponent(part.slice(at + 1).trim());
    } catch {
      // A malformed cookie is ignored, not fatal
    }
  }
  return out;
}

/** The Set-Cookie value for a session token (or a clearing one). Pure. */
export function sessionCookie(token, { secure = config.identity.secureCookies, maxAgeDays = config.identity.sessionDays } = {}) {
  const parts = [`${SESSION_COOKIE}=${token ? encodeURIComponent(token) : ''}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${token ? maxAgeDays * 86_400 : 0}`];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export const tokenFrom = (req) => parseCookies(req.get('cookie'))[SESSION_COOKIE] ?? null;

const ANONYMOUS = Object.freeze({ type: 'anonymous', id: null, username: null, name: 'anonymous', role: null });

export async function sessionActor(req, _res, next) {
  try {
    const user = await userFromSession(tokenFrom(req));
    req.actor = user ? actorFor(user) : ANONYMOUS;
  } catch (err) {
    logger.warn(`Auth: reading the session failed: ${err.message}`);
    req.actor = ANONYMOUS;
  }
  next();
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Is the request's Origin (or Referer) this app? Missing both is allowed: not a browser form. Pure. */
export function sameOriginRequest({ origin, referer, host, allowed = [] }) {
  const from = origin || (referer ? (() => {
    try {
      return new URL(referer).origin;
    } catch {
      return 'invalid';
    }
  })() : null);
  if (!from) return true;
  try {
    const url = new URL(from);
    return url.host === host || allowed.includes(url.origin);
  } catch {
    return false;
  }
}

export function authorize(req, res, next) {
  const path = `/api${req.path}`;
  if (isPublic(path)) return next();

  if (MUTATING.has(req.method) && !sameOriginRequest({ origin: req.get('origin'), referer: req.get('referer'), host: req.get('host'), allowed: config.clientOrigins })) {
    return res.status(403).json({ error: 'This request came from another site and was refused.', code: 'cross_site' });
  }
  if (req.actor?.type !== 'user') return res.status(401).json({ error: 'Sign in first.', code: 'auth_required' });
  // The default admin, or a password an admin set: nothing opens until its owner chooses their own
  // (changing it is under /api/auth, which is public and so still reachable)
  if (req.actor.mustChangePassword) return res.status(403).json({ error: 'Choose a new password first.', code: 'password_change_required' });

  // Which module the request is in, the level it needs, and the site it is about (access.js, policy.js)
  const level = levelFor(req.method, path);
  const module = moduleFor(path);
  const access = req.actor.access ?? resolveAccess(req.actor);
  if (!canDo(access, module, level)) {
    const what = level === 'admin' ? 'manage the workspace (people, keys, sites)' : `${LEVEL_LABEL[level]} ${module ? moduleLabel(module) : 'any module'}`;
    return res.status(403).json({ error: `You cannot ${what}. Ask a super admin if you need to.`, code: 'forbidden', level, module });
  }
  const siteId = siteFor(path);
  if (siteId && !canSeeSite(access, siteId)) {
    return res.status(403).json({ error: 'You do not have access to this site. Ask a super admin if you need to.', code: 'forbidden_site' });
  }
  next();
}

/** Mounted only in app mode. */
export const appModeOnly = (middleware) => (req, res, next) => (isAppMode() ? middleware(req, res, next) : next());

/**
 * Sign-in attempts per address: 20 in 15 minutes. With the per-account lockout this keeps guessing
 * slow even across many usernames. In memory: a restart forgets, which errs towards letting people in.
 */
const attempts = new Map();
const WINDOW_MS = 15 * 60_000;
const PER_WINDOW = 20;

export function loginLimiter(req, res, next) {
  const key = req.ip ?? 'unknown';
  const now = Date.now();
  const recent = (attempts.get(key) ?? []).filter((at) => now - at < WINDOW_MS);
  if (recent.length >= PER_WINDOW) return res.status(429).json({ error: 'Too many sign-in attempts from here. Try again in 15 minutes.' });
  recent.push(now);
  attempts.set(key, recent);
  if (attempts.size > 10_000) attempts.clear();
  next();
}

export const _resetLoginLimiter = () => attempts.clear();
