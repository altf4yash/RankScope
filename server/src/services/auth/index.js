import { config } from '../../config/index.js';
import { accountStore } from '../../store/accountStore.js';
import { normalizeUsername, ROLES } from '../../store/userStore.js';
import { HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { recordEvent } from '../audit/index.js';
import { decoyHash, hashPassword, hashToken, newToken, passwordProblem, verifyPassword } from './passwords.js';
import { siteStore } from '../../store/siteStore.js';
import { cleanAccess, resolveAccess, roleForAccess } from './access.js';
import { panelAccess, panelConfigured, panelLogin, savePanelAccess } from './panel.js';
import { abilities } from './policy.js';

/**
 * Sign-in inside the app (IDENTITY_MODE=app): passwords, sessions, the first admin, invites, resets and
 * the users screen's actions.
 *
 * Nothing here sends email: an invite or a reset is a one-use link an admin copies and sends however
 * they like. A link and a session are random tokens of which only the hash is stored.
 */

export const SESSION_COOKIE = 'rs_session';
export const MAX_FAILED = 5;
const LOCK_MS = 15 * 60_000;
const LINK_DAYS = { invite: 7, reset: 2 };
const DAY_MS = 86_400_000;
const USERNAME = /^[a-z0-9][a-z0-9._-]{1,39}$/;

export const isAppMode = () => config.identity.mode === 'app';

/** A user as the screens see it: never the hash. Pure. */
export const publicUser = (user) =>
  user && {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    email: user.email,
    role: user.role,
    // Modules × level × sites (access.js); `customAccess` is false for someone still on an old role
    access: resolveAccess(user),
    customAccess: Boolean(user.access),
    // Signs in with the panel's email and password; the panel holds their modules (services/auth/panel.js)
    fromPanel: Boolean(user.access?.panel),
    status: user.status,
    hasPassword: Boolean(user.passwordHash),
    mustChangePassword: Boolean(user.mustChangePassword),
    locked: Boolean(user.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now()),
    lastSeenAt: user.lastSeenAt,
    createdAt: user.createdAt,
  };

/** The actor a signed-in request carries. Pure. */
export const actorFor = (user) => ({
  type: 'user',
  id: user.id,
  username: user.username,
  name: user.displayName || user.username,
  role: user.role,
  access: resolveAccess(user),
  abilities: abilities(user.role),
  mustChangePassword: Boolean(user.mustChangePassword),
});

/** Whether nobody can sign in yet, so the default admin is needed. */
export async function setupNeeded() {
  return !(await accountStore.listUsers()).some((user) => user.passwordHash && user.status === 'active');
}

function checkUsername(value) {
  const username = normalizeUsername(value);
  if (!USERNAME.test(username)) throw new HttpError(400, 'A username is 2–40 letters, numbers, dots, dashes or underscores, starting with a letter or number.');
  return username;
}

function checkPassword(password) {
  const problem = passwordProblem(password);
  if (problem) throw new HttpError(400, problem);
}

/**
 * The role and access a form asked for: `{ role: 'admin' }` for a super admin, `{ access }` for module access
 * (its role column is then the highest level, for the audit trail), or an old `{ role }` alone.
 */
async function accessFrom(body = {}, fallbackRole = null) {
  if (body.role === 'admin') return { role: 'admin', access: null };
  if (body.access !== undefined && body.access !== null) {
    const siteIds = (await siteStore.list()).map((site) => site.id);
    const checked = cleanAccess(body.access, { siteIds });
    if (checked.error) throw new HttpError(400, checked.error);
    return { role: roleForAccess(checked.access), access: checked.access };
  }
  const role = body.role ?? fallbackRole;
  if (!ROLES.includes(role)) throw new HttpError(400, `The role is one of ${ROLES.join(', ')}.`);
  return { role, access: null };
}

const describeAccess = ({ role, access }) =>
  role === 'admin' ? 'super admin' : access ? Object.entries(access.modules).map(([id, level]) => `${id}: ${level}`).join(', ') + (access.sites ? ` on ${access.sites.length} site(s)` : '') : role;

const cleanText = (value, max) => {
  const text = String(value ?? '').trim();
  return text ? text.slice(0, max) : null;
};

// ---------------------------------------------------------------------------------------------------
// Sessions

async function startSession(user, { ip = null, userAgent = null } = {}) {
  const { token, hash } = newToken();
  const now = new Date();
  await accountStore.createSession({ tokenHash: hash, userId: user.id, ip, userAgent: userAgent?.slice(0, 300) ?? null, createdAt: now.toISOString(), lastSeenAt: now.toISOString(), expiresAt: new Date(now.getTime() + config.identity.sessionDays * DAY_MS).toISOString() });
  await accountStore.updateUser(user.id, { lastSeenAt: now.toISOString() });
  return token;
}

/** Sessions seen in the last minute are not written again: identity costs no write per request. */
const TOUCH_MS = 60_000;

/**
 * The user behind a session cookie, or null. A session expires after `sessionDays` without use; a
 * disabled user's sessions stop working at once.
 */
export async function userFromSession(token) {
  if (!token) return null;
  const hash = hashToken(token);
  const session = await accountStore.findSession(hash);
  if (!session) return null;
  const now = Date.now();
  if (new Date(session.expiresAt).getTime() <= now) {
    await accountStore.deleteSession(hash);
    return null;
  }
  let user = await accountStore.getUser(session.userId);
  if (user?.access?.panel && user.status === 'active') user = await refreshFromPanel(user);
  if (!user || user.status !== 'active') return null;
  if (now - new Date(session.lastSeenAt).getTime() > TOUCH_MS) {
    const seen = new Date(now).toISOString();
    await accountStore.touchSession(hash, { lastSeenAt: seen, expiresAt: new Date(now + config.identity.sessionDays * DAY_MS).toISOString() });
    await accountStore.updateUser(user.id, { lastSeenAt: seen });
  }
  return user;
}

export async function endSession(token) {
  if (token) await accountStore.deleteSession(hashToken(token));
}

// ---------------------------------------------------------------------------------------------------
// Signing in

/**
 * Checks a username and password. A wrong one is "wrong username or password" whatever was wrong, and
 * takes as long either way. Five in a row lock the account for 15 minutes.
 *
 * @returns {Promise<{ user, token }>}
 */
export async function login({ username, password }, meta = {}) {
  const user = await accountStore.findUser(username ?? '');
  // An email is a panel sign-in: usernames here never contain @
  if (!user && String(username ?? '').includes('@') && panelConfigured()) return panelSignIn(String(username).trim(), String(password ?? ''), meta);
  const refused = new HttpError(401, 'Wrong username or password.');
  if (!user || !user.passwordHash || user.status !== 'active') {
    await verifyPassword(String(password ?? ''), await decoyHash());
    throw refused;
  }
  if (user.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now()) {
    throw new HttpError(429, 'Too many wrong passwords. Try again in 15 minutes, or ask an admin for a reset link.');
  }
  if (!(await verifyPassword(String(password ?? ''), user.passwordHash))) {
    const failed = (user.failedLogins ?? 0) + 1;
    await accountStore.updateUser(user.id, failed >= MAX_FAILED ? { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MS).toISOString() } : { failedLogins: failed });
    if (failed >= MAX_FAILED) recordEvent({ actor: { type: 'system', name: 'auth' }, action: 'auth.locked', entityType: 'user', entityId: user.id, summary: `"${user.username}" locked for 15 minutes after ${MAX_FAILED} wrong passwords` });
    throw refused;
  }
  await accountStore.updateUser(user.id, { failedLogins: 0, lockedUntil: null });
  const token = await startSession(user, meta);
  recordEvent({ actor: actorFor(user), action: 'auth.login', entityType: 'user', entityId: user.id, summary: `Signed in`, details: { ip: meta.ip ?? null } });
  return { user: publicUser(user), token };
}

// ---------------------------------------------------------------------------------------------------
// Panel staff (services/auth/panel.js)

const PANEL_SYNC_MS = 60 * 60_000;
const syncing = new Map();

/** The RankScope user for a panel user id, or null. A handful of users, so a scan is fine. */
async function panelUser(panelId) {
  return (await accountStore.listUsers()).find((user) => String(user.access?.panel?.id) === String(panelId)) ?? null;
}

/**
 * Signs a panel user in with their panel email and password. Their RankScope account is made at the first
 * sign-in (username panel-<id>, no password of its own) and its modules follow the panel's at every sign-in.
 * Sites stay as a super admin set them; a new account gets the panel's site (`panel.siteId`).
 */
async function panelSignIn(email, password, meta) {
  const checked = await panelLogin(email, password);
  if (!checked.ok) {
    if (checked.code === 'wrong') {
      await verifyPassword(password, await decoyHash());
      throw new HttpError(401, 'Wrong username or password.');
    }
    if (checked.code === 'no_access' || checked.code === 'inactive') {
      const known = await panelUserByEmail(email);
      if (known && known.status === 'active' && known.role !== 'admin') await accountStore.updateUser(known.id, { status: 'disabled' });
    }
    throw new HttpError(checked.code === 'unreachable' ? 503 : 403, checked.message);
  }
  const now = new Date().toISOString();
  const existing = await panelUser(checked.user.id);
  const panel = { id: checked.user.id, syncedAt: now };
  let user;
  if (existing) {
    const keepsAdmin = existing.role === 'admin';
    const access = { modules: checked.modules, sites: existing.access?.sites ?? null, panel };
    user = await accountStore.updateUser(existing.id, {
      access,
      role: keepsAdmin ? 'admin' : roleForAccess(access),
      displayName: cleanText(checked.user.name, 120) ?? existing.displayName,
      email: cleanText(checked.user.email, 255) ?? existing.email,
      status: 'active',
      failedLogins: 0,
      lockedUntil: null,
    });
  } else {
    const access = { modules: checked.modules, sites: config.panel.siteId ? [config.panel.siteId] : null, panel };
    const taken = await accountStore.findUser(`panel-${checked.user.id}`);
    if (taken) throw new HttpError(409, 'A RankScope account already uses this panel user\'s name. Ask a super admin.');
    user = await accountStore.createUser({ username: `panel-${checked.user.id}`, displayName: cleanText(checked.user.name, 120), email: cleanText(checked.user.email, 255), role: roleForAccess(access), access, passwordHash: null });
    recordEvent({ actor: { type: 'system', name: 'auth' }, action: 'auth.panel.user', entityType: 'user', entityId: user.id, summary: `Made a RankScope account for panel user ${checked.user.name ?? checked.user.id}` });
  }
  const token = await startSession(user, meta);
  recordEvent({ actor: actorFor(user), action: 'auth.login', entityType: 'user', entityId: user.id, summary: 'Signed in with the panel', details: { ip: meta.ip ?? null } });
  return { user: publicUser(user), token };
}

async function panelUserByEmail(email) {
  const address = String(email).trim().toLowerCase();
  return (await accountStore.listUsers()).find((user) => user.access?.panel && String(user.email ?? '').toLowerCase() === address) ?? null;
}

/**
 * A panel user's modules read again when the last read is over an hour old. Switched off in the panel (inactive,
 * or no RankScope module left) means disabled here, so their sessions stop; signing in again re-checks. When the
 * panel cannot be asked, what they had stays. One read at a time per person.
 */
async function refreshFromPanel(user) {
  const syncedAt = new Date(user.access.panel.syncedAt ?? 0).getTime();
  if (Date.now() - syncedAt < PANEL_SYNC_MS || !panelConfigured()) return user;
  if (!syncing.has(user.id)) {
    syncing.set(
      user.id,
      (async () => {
        const state = await panelAccess(user.access.panel.id);
        if (!state) return user;
        const panel = { ...user.access.panel, syncedAt: new Date().toISOString() };
        if (user.role === 'admin') return accountStore.updateUser(user.id, { access: { ...user.access, panel } });
        const access = { ...user.access, modules: state.modules, panel };
        const off = !state.active || !Object.keys(state.modules).length;
        if (off) recordEvent({ actor: { type: 'system', name: 'auth' }, action: 'auth.panel.off', entityType: 'user', entityId: user.id, summary: `"${user.username}" lost RankScope access in the panel and was signed out` });
        return accountStore.updateUser(user.id, { access, role: roleForAccess(access), ...(off ? { status: 'disabled' } : {}) });
      })().finally(() => syncing.delete(user.id)),
    );
  }
  return syncing.get(user.id);
}

/**
 * The account that exists when nobody can sign in yet: username "Admin" (stored lowercase, signs in in
 * any case), password "Admin@123". Everyone knows this password, so the account must choose its own
 * at the first sign-in before anything else opens (`mustChangePassword`, enforced in
 * middleware/auth.js). It is deliberately weaker than the password rules allow: it only ever lets you
 * reach the "choose a new password" screen.
 */
export const DEFAULT_ADMIN = Object.freeze({ username: 'admin', displayName: 'Admin', password: 'Admin@123' });

/**
 * Creates the default admin while no account can sign in (a fresh install, or every admin's password
 * gone). Runs at startup in app mode. A user the proxy created earlier under "admin" keeps its row and
 * history. Never throws: a failure is logged and the app still starts.
 *
 * @returns {Promise<boolean>} whether the default admin was created
 */
export async function ensureDefaultAdmin() {
  try {
    if (!(await setupNeeded())) return false;
    const existing = await accountStore.findUser(DEFAULT_ADMIN.username);
    const passwordHash = await hashPassword(DEFAULT_ADMIN.password);
    const fields = { role: 'admin', status: 'active', passwordHash, mustChangePassword: true, failedLogins: 0, lockedUntil: null, passwordChangedAt: new Date().toISOString() };
    const user = existing
      ? await accountStore.updateUser(existing.id, { ...fields, displayName: existing.displayName ?? DEFAULT_ADMIN.displayName })
      : await accountStore.createUser({ username: DEFAULT_ADMIN.username, displayName: DEFAULT_ADMIN.displayName, role: 'admin', passwordHash, mustChangePassword: true });
    recordEvent({ actor: { type: 'system', name: 'auth' }, action: 'auth.default_admin', entityType: 'user', entityId: user.id, summary: 'Created the default admin (must choose a new password at first sign-in)' });
    logger.warn(`Auth: nobody could sign in, so the default admin was created: "${DEFAULT_ADMIN.displayName}" / "${DEFAULT_ADMIN.password}". Sign in now and choose a new password.`);
    return true;
  } catch (err) {
    logger.error(`Auth: could not create the default admin: ${err.message}`);
    return false;
  }
}

/**
 * The way back in when an admin's password is forgotten: `npm run reset-admin` on the server (only
 * someone with shell access can run it). Puts the account back on a starting password that must be
 * changed at the next sign-in, lifts a lockout, re-enables it, makes it an admin, and ends its sessions.
 * Creates the account when it does not exist.
 *
 * @returns {Promise<{ user, created: boolean, password: string }>}
 */
export async function resetAdminPassword({ username = DEFAULT_ADMIN.username, password = DEFAULT_ADMIN.password } = {}) {
  const name = normalizeUsername(username);
  if (!name) throw new HttpError(400, 'Name the account to reset.');
  if (String(password).length < 8) throw new HttpError(400, 'Use a starting password of at least 8 characters.');
  const existing = await accountStore.findUser(name);
  const fields = { role: 'admin', status: 'active', passwordHash: await hashPassword(password), mustChangePassword: true, failedLogins: 0, lockedUntil: null, passwordChangedAt: new Date().toISOString() };
  const user = existing
    ? await accountStore.updateUser(existing.id, fields)
    : await accountStore.createUser({ username: name, displayName: name === DEFAULT_ADMIN.username ? DEFAULT_ADMIN.displayName : null, role: 'admin', passwordHash: fields.passwordHash, mustChangePassword: true });
  await accountStore.deleteSessionsFor(user.id);
  recordEvent({ actor: { type: 'system', name: 'reset-admin' }, action: 'auth.reset_admin', entityType: 'user', entityId: user.id, summary: `Reset "${user.username}" from the server command (must choose a new password at sign-in)` });
  return { user: publicUser(user), created: !existing, password };
}

export async function changePassword(actor, { current, next }) {
  const user = await accountStore.getUser(actor.id);
  if (!user?.passwordHash || !(await verifyPassword(String(current ?? ''), user.passwordHash))) throw new HttpError(400, 'Your current password is not right.');
  checkPassword(next);
  if (await verifyPassword(String(next ?? ''), user.passwordHash)) throw new HttpError(400, 'Choose a password different from the current one.');
  await accountStore.updateUser(user.id, { passwordHash: await hashPassword(next), passwordChangedAt: new Date().toISOString(), mustChangePassword: false });
  recordEvent({ actor, action: 'auth.password', entityType: 'user', entityId: user.id, summary: 'Changed their password' });
}

// ---------------------------------------------------------------------------------------------------
// Invites and resets: one-use links

function linkFor(kind, token, base) {
  return `${(config.publicBaseUrl || base || '').replace(/\/+$/, '')}/${kind === 'invite' ? 'join' : 'reset-password'}?token=${token}`;
}

export async function createInvite(actor, { role = 'editor', access = null, email = null } = {}, base) {
  const given = await accessFrom({ role, access }, 'editor');
  const address = cleanText(email, 255);
  if (address && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(address)) throw new HttpError(400, 'That email address does not look right.');
  const { token, hash } = newToken();
  const now = new Date();
  const invite = await accountStore.createInvite({ tokenHash: hash, kind: 'invite', email: address, role: given.role, access: given.access, createdBy: actor.username, createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + LINK_DAYS.invite * DAY_MS).toISOString() });
  recordEvent({ actor, action: 'auth.invite', entityType: 'user_invite', entityId: invite.id, summary: `Invited ${address ?? 'someone'} as ${describeAccess(given)}` });
  return { invite: publicInvite(invite), link: linkFor('invite', token, base) };
}

/** A reset link for a user; their sessions end at once, so a lost laptop stops working too. */
export async function createReset(actor, userId, base) {
  const user = await accountStore.getUser(userId);
  if (!user) throw new HttpError(404, 'User not found');
  if (user.access?.panel) throw new HttpError(409, 'This person signs in with their panel password. Reset it in the panel.');
  const { token, hash } = newToken();
  const now = new Date();
  await accountStore.createInvite({ tokenHash: hash, kind: 'reset', userId: user.id, email: user.email, role: user.role, createdBy: actor.username, createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + LINK_DAYS.reset * DAY_MS).toISOString() });
  await accountStore.deleteSessionsFor(user.id);
  recordEvent({ actor, action: 'auth.reset', entityType: 'user', entityId: user.id, summary: `Made a password reset link for "${user.username}"` });
  return { link: linkFor('reset', token, base) };
}

const publicInvite = (invite) => ({ id: invite.id, kind: invite.kind, email: invite.email, role: invite.role, access: invite.access ? resolveAccess(invite) : null, createdBy: invite.createdBy, createdAt: invite.createdAt, expiresAt: invite.expiresAt, usedAt: invite.usedAt });

async function liveLink(token) {
  const invite = await accountStore.findInvite(hashToken(token ?? ''));
  if (!invite || invite.usedAt) throw new HttpError(404, 'This link has been used or does not exist. Ask an admin for a new one.');
  if (new Date(invite.expiresAt).getTime() <= Date.now()) throw new HttpError(410, 'This link has expired. Ask an admin for a new one.');
  return invite;
}

/** What a link is for, so the page can say it before anything is typed. */
export async function describeLink(token) {
  const invite = await liveLink(token);
  const user = invite.userId ? await accountStore.getUser(invite.userId) : null;
  return { kind: invite.kind, role: invite.role, email: invite.email, username: user?.username ?? null, expiresAt: invite.expiresAt };
}

/** Uses an invite (a new account) or a reset (a new password), and signs the person in. */
export async function useLink(token, { username, displayName, password }, meta = {}) {
  const invite = await liveLink(token);
  let user;
  if (invite.kind === 'reset') {
    user = await accountStore.getUser(invite.userId);
    if (!user) throw new HttpError(404, 'That account no longer exists.');
    checkPassword(password);
    if (!(await accountStore.useInvite(invite.id))) throw new HttpError(409, 'This link has just been used.');
    user = await accountStore.updateUser(user.id, { passwordHash: await hashPassword(password), passwordChangedAt: new Date().toISOString(), failedLogins: 0, lockedUntil: null, status: 'active' });
  } else {
    const name = checkUsername(username);
    checkPassword(password);
    if (await accountStore.findUser(name)) throw new HttpError(409, 'That username is taken. Pick another.');
    if (!(await accountStore.useInvite(invite.id))) throw new HttpError(409, 'This link has just been used.');
    user = await accountStore.createUser({ username: name, displayName: cleanText(displayName, 120), email: invite.email, role: invite.role, access: invite.access ?? null, passwordHash: await hashPassword(password) });
  }
  recordEvent({ actor: actorFor(user), action: invite.kind === 'reset' ? 'auth.reset.used' : 'auth.invite.used', entityType: 'user', entityId: user.id, summary: invite.kind === 'reset' ? 'Set a new password from a reset link' : `Joined as ${user.role}` });
  return { user: publicUser(user), token: await startSession(user, meta) };
}

// ---------------------------------------------------------------------------------------------------
// The users screen (admins)

export async function listUsers() {
  const [users, invites] = await Promise.all([accountStore.listUsers(), accountStore.listInvites()]);
  const now = Date.now();
  return {
    users: users.map(publicUser),
    invites: invites.filter((invite) => invite.kind === 'invite' && !invite.usedAt && new Date(invite.expiresAt).getTime() > now).map(publicInvite),
  };
}

async function activeAdmins() {
  return (await accountStore.listUsers()).filter((user) => user.role === 'admin' && user.status === 'active' && user.passwordHash);
}

/** Role, status and name. The last working admin can be neither demoted nor disabled. */
export async function updateUser(actor, userId, body = {}) {
  const user = await accountStore.getUser(userId);
  if (!user) throw new HttpError(404, 'User not found');
  const patch = {};
  if (body.role !== undefined || body.access !== undefined) {
    const given = await accessFrom(body, user.role);
    patch.role = given.role;
    patch.access = given.access;
    if (user.access?.panel) {
      // The panel holds a panel user's modules: it is written there first, so both show the same
      if (given.access) await savePanelAccess(user.access.panel.id, given.access.modules);
      patch.access = { ...(given.access ?? user.access), panel: { ...user.access.panel, syncedAt: new Date().toISOString() } };
    }
  }
  if (body.status !== undefined) {
    if (!['active', 'disabled'].includes(body.status)) throw new HttpError(400, 'Status is active or disabled.');
    if (body.status === 'disabled' && userId === actor.id) throw new HttpError(409, 'You cannot disable your own account.');
    patch.status = body.status;
  }
  if (body.displayName !== undefined) patch.displayName = cleanText(body.displayName, 120);
  if (body.email !== undefined) patch.email = cleanText(body.email, 255);

  const losesAdmin = user.role === 'admin' && ((patch.role && patch.role !== 'admin') || patch.status === 'disabled');
  if (losesAdmin && (await activeAdmins()).filter((admin) => admin.id !== userId).length === 0) {
    throw new HttpError(409, 'This is the last admin who can sign in. Make someone else an admin first.');
  }
  const updated = await accountStore.updateUser(userId, patch);
  if (patch.status === 'disabled') await accountStore.deleteSessionsFor(userId);
  recordEvent({ actor, action: 'auth.user.update', entityType: 'user', entityId: userId, summary: `Updated "${user.username}"${patch.role ? `: ${describeAccess(patch)}` : ''}${patch.status ? `: ${patch.status}` : ''}` });
  return publicUser(updated);
}

/**
 * An admin adds someone directly with a password, instead of sending an invite link. It is their
 * password: only the default admin is made to choose a new one at sign-in.
 */
export async function addUser(actor, { username, displayName, email, role = 'editor', access = null, password } = {}) {
  const name = checkUsername(username);
  const given = await accessFrom({ role, access }, 'editor');
  checkPassword(password);
  const address = cleanText(email, 255);
  if (address && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(address)) throw new HttpError(400, 'That email address does not look right.');
  const existing = await accountStore.findUser(name);
  // A user the proxy created earlier (no password) becomes this account and keeps its history
  if (existing?.passwordHash) throw new HttpError(409, 'That username is taken. Pick another.');
  const fields = { displayName: cleanText(displayName, 120), email: address, role: given.role, access: given.access, passwordHash: await hashPassword(password), mustChangePassword: false };
  const user = existing
    ? await accountStore.updateUser(existing.id, { ...fields, status: 'active', failedLogins: 0, lockedUntil: null, passwordChangedAt: new Date().toISOString() })
    : await accountStore.createUser({ username: name, ...fields });
  recordEvent({ actor, action: 'auth.user.add', entityType: 'user', entityId: user.id, summary: `Added "${user.username}" as ${describeAccess(given)}` });
  return publicUser(user);
}

/**
 * An admin sets someone else's password (forgotten, or locked out). It works at once: their sessions
 * end and a lockout is lifted. An admin changes their own password on their own row (Users), which asks
 * for the current one.
 */
export async function setUserPassword(actor, userId, { password } = {}) {
  const user = await accountStore.getUser(userId);
  if (!user) throw new HttpError(404, 'User not found');
  if (userId === actor.id) throw new HttpError(409, 'Use "Change password" on your own row: it asks for your current password.');
  if (user.access?.panel) throw new HttpError(409, 'This person signs in with their panel password. Change it in the panel.');
  checkPassword(password);
  await accountStore.updateUser(userId, { passwordHash: await hashPassword(password), passwordChangedAt: new Date().toISOString(), mustChangePassword: false, failedLogins: 0, lockedUntil: null });
  await accountStore.deleteSessionsFor(userId);
  recordEvent({ actor, action: 'auth.user.password', entityType: 'user', entityId: userId, summary: `Set a new password for "${user.username}"` });
  return publicUser(await accountStore.getUser(userId));
}

export async function signOutEverywhere(actor, userId) {
  const user = await accountStore.getUser(userId);
  if (!user) throw new HttpError(404, 'User not found');
  await accountStore.deleteSessionsFor(userId);
  recordEvent({ actor, action: 'auth.signout.all', entityType: 'user', entityId: userId, summary: `Signed "${user.username}" out everywhere` });
}

export async function revokeInvite(actor, inviteId) {
  if (!(await accountStore.deleteInvite(inviteId))) throw new HttpError(404, 'Invite not found');
  recordEvent({ actor, action: 'auth.invite.revoke', entityType: 'user_invite', entityId: inviteId, summary: 'Revoked an invite' });
}
