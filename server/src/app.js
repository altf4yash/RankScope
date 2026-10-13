import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { config } from './config/index.js';
import { gscController } from './controllers/gscController.js';
import { actor } from './middleware/actor.js';
import { appModeOnly, authorize, sessionActor } from './middleware/auth.js';
import { createAuthRouter, createUserRouter } from './routes/authRoutes.js';
import { createSettingsRouter } from './routes/settingsRoutes.js';
import { isAppMode } from './services/auth/index.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';
import { createAiRouter } from './routes/aiRoutes.js';
import { createAnalysisRouter } from './routes/analysisRoutes.js';
import { createContentRouter } from './routes/contentRoutes.js';
import { createCrawlRouter } from './routes/crawlRoutes.js';
import { createHookRouter } from './routes/hookRoutes.js';
import { createPublicRouter } from './routes/publicRoutes.js';
import { createSiteRouter } from './routes/siteRoutes.js';

export function createApp(io) {
  const app = express();

  app.disable('x-powered-by');
  // Behind Apache on the same machine: believe its X-Forwarded-For (for sign-in rate limits), nobody else's
  app.set('trust proxy', 'loopback');
  // Competitor crawls are started from the sites router, which is not built per-io like the crawl one
  app.set('io', io);
  app.use(cors({ origin: config.clientOrigins }));
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', uptimeSeconds: Math.round(process.uptime()), timestamp: new Date().toISOString() });
  });
  // Who is asking, for approvals and the audit trail. The public content feed is read by the
  // website's build, not a person, so it is left out.
  // IDENTITY_MODE=app: the session cookie names the person and the role policy decides what they may
  // do; otherwise the reverse proxy authenticated them and `actor` reads its header
  app.use('/api', (req, res, next) => (isAppMode() ? sessionActor(req, res, next) : req.path.startsWith('/public/') ? next() : actor(req, res, next)));
  app.use('/api', appModeOnly(authorize));
  app.use('/api/auth', createAuthRouter());
  app.use('/api/users', createUserRouter());
  app.use('/api/admin/settings', createSettingsRouter());
  app.get('/api/me', (req, res) => {
    // The assistant's name is an App setting; every screen shows it, so it comes with "who am I"
    res.json({ actor: req.actor, identity: { mode: config.identity.mode }, assistant: { name: config.assistant.name } });
  });
  app.use('/api/crawl', createCrawlRouter(io));
  app.use('/api/analysis', createAnalysisRouter());
  app.use('/api/ai', createAiRouter());
  app.use('/api/content', createContentRouter());
  app.use('/api/sites', createSiteRouter());
  app.use('/api/hooks', createHookRouter());
  // Published content only, read-only and unauthenticated: the website's build reads this
  app.use('/api/public', createPublicRouter());
  app.get('/api/gsc/status', gscController.status);
  app.use('/api', notFound);

  // In production, serve the built React app from the same origin
  const clientDist = path.resolve(import.meta.dirname, '../../client/dist');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get(/^(?!\/api|\/socket\.io).*/, (_req, res) => res.sendFile(path.join(clientDist, 'index.html')));
  }

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
