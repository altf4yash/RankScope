import { config } from '../config/index.js';
import { normalizeUsername, userStore } from '../store/userStore.js';
import { logger } from '../utils/logger.js';

/**
 * Sets `req.actor`: the person behind this request, as the reverse proxy identified them.
 *
 * The app does not authenticate anyone. The deployed copy sits behind Apache Basic auth, which has
 * already checked the password by the time a request arrives here, and forwards the Authorization
 * header untouched. This reads the username out of it and nothing else — the password half is never
 * stored, compared or logged.
 *
 * That is only sound when the API port cannot be reached around the proxy. On a machine where :5000
 * is open to the world, anyone could send a Basic header with any name; there the right fix is the
 * firewall, and the second right fix is in-app login, which the approval phase will need anyway.
 */

const ANONYMOUS = Object.freeze({ type: 'anonymous', id: null, username: null, name: 'anonymous', role: null });

/** A user row is touched at most this often per username, so identity costs no query per request. */
const TOUCH_EVERY_MS = 5 * 60_000;
const cache = new Map();

/**
 * The username a request carries, or null. Pure, so the parsing is testable without a server.
 *
 * @param {(name: string) => string|undefined} getHeader `req.get`
 * @param {{ mode, header, devUser }} identity
 */
export function usernameFrom(getHeader, identity = config.identity) {
  let name = null;

  if (identity.mode === 'basic') {
    const header = getHeader('authorization') ?? '';
    const match = /^Basic\s+([A-Za-z0-9+/=]+)\s*$/i.exec(header);
    if (match) {
      const decoded = Buffer.from(match[1], 'base64').toString('utf8');
      const colon = decoded.indexOf(':');
      // Everything after the first colon is the password, which is discarded here
      name = colon > 0 ? decoded.slice(0, colon) : null;
    }
  } else if (identity.mode === 'header') {
    name = getHeader(identity.header) ?? null;
  }

  const username = normalizeUsername(name || identity.devUser || '');
  // Control characters in a username are a forged header, not a person
  return username && !/[\u0000-\u001f]/.test(username) ? username : null;
}

async function resolveUser(username) {
  const hit = cache.get(username);
  if (hit && Date.now() - hit.at < TOUCH_EVERY_MS) return hit.user;
  const user = await userStore.touch(username);
  cache.set(username, { user, at: Date.now() });
  return user;
}

export async function actor(req, _res, next) {
  const username = usernameFrom((name) => req.get(name));
  if (!username) {
    req.actor = ANONYMOUS;
    return next();
  }

  try {
    const user = await resolveUser(username);
    req.actor = {
      type: 'user',
      id: user.id,
      username: user.username,
      name: user.displayName || user.username,
      role: user.role,
    };
  } catch (err) {
    // The request still has a name even if the users table could not be written; an audit row with
    // the name and no id is better than an anonymous one
    logger.warn(`Identity: could not record user "${username}": ${err.message}`);
    req.actor = { type: 'user', id: null, username, name: username, role: null };
  }
  next();
}

export { ANONYMOUS };
