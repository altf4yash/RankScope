import { Router } from 'express';
import { authController as auth } from '../controllers/authController.js';
import { loginLimiter } from '../middleware/auth.js';

/** `/api/auth`: public (signing in, invite and reset links, changing your password). */
export function createAuthRouter() {
  const router = Router();
  router.get('/state', auth.state);
  router.post('/login', loginLimiter, auth.login);
  router.post('/logout', auth.logout);
  router.get('/link', auth.describeLink);
  router.post('/link', loginLimiter, auth.useLink);
  router.post('/password', loginLimiter, auth.changePassword);
  return router;
}

/** `/api/users`: the users screen. Admins only, by the policy in `services/auth/policy.js`. */
export function createUserRouter() {
  const router = Router();
  router.get('/', auth.users);
  router.post('/', auth.addUser);
  router.post('/invites', auth.invite);
  router.delete('/invites/:inviteId', auth.revokeInvite);
  router.patch('/:userId', auth.updateUser);
  router.post('/:userId/reset', auth.reset);
  router.post('/:userId/password', auth.setPassword);
  router.delete('/:userId/sessions', auth.signOutEverywhere);
  return router;
}
