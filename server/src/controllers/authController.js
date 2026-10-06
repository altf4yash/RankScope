import { config } from '../config/index.js';
import { sessionCookie, tokenFrom } from '../middleware/auth.js';
import {
  changePassword,
  createInvite,
  createReset,
  describeLink,
  endSession,
  isAppMode,
  listUsers,
  login,
  revokeInvite,
  addUser,
  setUserPassword,
  signOutEverywhere,
  updateUser,
  useLink,
} from '../services/auth/index.js';
import { HttpError } from '../utils/errors.js';

/** `/api/auth/*` (public) and `/api/users/*` (admins): sign-in inside the app (IDENTITY_MODE=app). */

const meta = (req) => ({ ip: req.ip ?? null, userAgent: req.get('user-agent') ?? null });
/** Where links point: the configured public address, else the page the admin is using. */
const baseOf = (req) => config.publicBaseUrl || req.get('origin') || `${req.protocol}://${req.get('host')}`;

function requireAppMode() {
  if (!isAppMode()) throw new HttpError(404, 'Sign-in inside the app is off (IDENTITY_MODE is not "app").');
}

function signedIn(res, result) {
  res.setHeader('Set-Cookie', sessionCookie(result.token));
  res.json({ user: result.user });
}

export const authController = {
  /** GET /auth/state — what the screen should show: the app, a sign-in form, or "choose a new password". */
  async state(req, res) {
    res.json({
      mode: config.identity.mode,
      signedIn: req.actor?.type === 'user',
      actor: req.actor ?? null,
      mustChangePassword: Boolean(req.actor?.mustChangePassword),
    });
  },

  async login(req, res) {
    requireAppMode();
    signedIn(res, await login(req.body ?? {}, meta(req)));
  },

  async logout(req, res) {
    await endSession(tokenFrom(req));
    res.setHeader('Set-Cookie', sessionCookie(null));
    res.status(204).end();
  },

  /** GET /auth/link?token= — what an invite or reset link is for. */
  async describeLink(req, res) {
    requireAppMode();
    res.json(await describeLink(String(req.query.token ?? '')));
  },

  /** POST /auth/link `{ token, username?, displayName?, password }` */
  async useLink(req, res) {
    requireAppMode();
    const { token, ...body } = req.body ?? {};
    signedIn(res, await useLink(String(token ?? ''), body, meta(req)));
  },

  /** POST /auth/password `{ current, next }` — signed in */
  async changePassword(req, res) {
    requireAppMode();
    if (req.actor?.type !== 'user') throw new HttpError(401, 'Sign in first.');
    await changePassword(req.actor, req.body ?? {});
    res.status(204).end();
  },

  // ---- /api/users (admins; the role check is in middleware/auth.js)

  async users(_req, res) {
    requireAppMode();
    res.json(await listUsers());
  },

  /** POST /users `{ username, displayName?, email?, role, password }` */
  async addUser(req, res) {
    requireAppMode();
    res.status(201).json({ user: await addUser(req.actor, req.body ?? {}) });
  },

  /** POST /users/:userId/password `{ password }` */
  async setPassword(req, res) {
    requireAppMode();
    res.json({ user: await setUserPassword(req.actor, req.params.userId, req.body ?? {}) });
  },

  async invite(req, res) {
    requireAppMode();
    res.status(201).json(await createInvite(req.actor, req.body ?? {}, baseOf(req)));
  },

  async revokeInvite(req, res) {
    requireAppMode();
    await revokeInvite(req.actor, req.params.inviteId);
    res.status(204).end();
  },

  async updateUser(req, res) {
    requireAppMode();
    res.json({ user: await updateUser(req.actor, req.params.userId, req.body ?? {}) });
  },

  async reset(req, res) {
    requireAppMode();
    res.json(await createReset(req.actor, req.params.userId, baseOf(req)));
  },

  async signOutEverywhere(req, res) {
    requireAppMode();
    await signOutEverywhere(req.actor, req.params.userId);
    res.status(204).end();
  },
};
