import http from 'node:http';
import { Server } from 'socket.io';
import { createApp } from './app.js';
import { config } from './config/index.js';
import { closeBrowser } from './services/crawler/renderer.js';
import { startGscScheduler, stopGscScheduler } from './services/gsc/sync.js';
import { startPageSpeedScheduler, stopPageSpeedScheduler } from './services/pagespeed/index.js';
import { startVisibilityScheduler, stopVisibilityScheduler } from './services/visibility/index.js';
import { registerSocketHandlers } from './sockets/index.js';
import { closeStore, initStore } from './store/index.js';
import { logger } from './utils/logger.js';

const server = http.createServer();
const io = new Server({ cors: { origin: config.clientOrigins } });

// Express first, then attach Socket.io: attach() wraps the request listeners already on the server and keeps
// /socket.io/ away from them. Attached the other way round, Express also answers every long-polling request
// with a 404, and Socket.io's own reply then throws ERR_HTTP_HEADERS_SENT and takes the process down.
server.on('request', createApp(io));
io.attach(server);
registerSocketHandlers(io);

// The store is chosen before the first request so no crawl can start against the wrong one
await initStore();
// After the store, so the first scheduled pull writes to MySQL rather than the fallback
startGscScheduler();
startPageSpeedScheduler();
startVisibilityScheduler();

server.listen(config.port, () => {
  logger.info(`API server listening on http://localhost:${config.port}`);
});

async function shutdown(signal) {
  logger.info(`${signal} received, shutting down`);
  stopGscScheduler();
  stopPageSpeedScheduler();
  stopVisibilityScheduler();
  io.close();
  await closeBrowser();
  await closeStore();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
