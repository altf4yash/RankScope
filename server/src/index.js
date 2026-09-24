import http from 'node:http';
import { Server } from 'socket.io';
import { createApp } from './app.js';
import { config } from './config/index.js';
import { closeBrowser } from './services/crawler/renderer.js';
import { registerSocketHandlers } from './sockets/index.js';
import { closeStore, initStore } from './store/index.js';
import { logger } from './utils/logger.js';

const server = http.createServer();
const io = new Server(server, { cors: { origin: config.clientOrigins } });

server.on('request', createApp(io));
registerSocketHandlers(io);

// The store is chosen before the first request so no crawl can start against the wrong one
await initStore();

server.listen(config.port, () => {
  logger.info(`API server listening on http://localhost:${config.port}`);
});

async function shutdown(signal) {
  logger.info(`${signal} received, shutting down`);
  io.close();
  await closeBrowser();
  await closeStore();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
