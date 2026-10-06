import { parseCookies } from '../middleware/auth.js';
import { isAppMode, SESSION_COOKIE, userFromSession } from '../services/auth/index.js';
import { jobRoom } from '../services/crawlJobService.js';

/** Clients subscribe to a crawl job's room to receive live progress events. */
export function registerSocketHandlers(io) {
  // With sign-in inside the app, live crawl progress is for signed-in people only
  io.use(async (socket, next) => {
    if (!isAppMode()) return next();
    const token = parseCookies(socket.request.headers.cookie ?? '')[SESSION_COOKIE];
    const user = await userFromSession(token).catch(() => null);
    return user && !user.mustChangePassword ? next() : next(new Error('Sign in first.'));
  });
  io.on('connection', (socket) => {
    socket.on('crawl:subscribe', (jobId) => {
      if (typeof jobId === 'string') socket.join(jobRoom(jobId));
    });
    socket.on('crawl:unsubscribe', (jobId) => {
      if (typeof jobId === 'string') socket.leave(jobRoom(jobId));
    });
  });
}
