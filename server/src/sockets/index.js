import { jobRoom } from '../services/crawlJobService.js';

/** Clients subscribe to a crawl job's room to receive live progress events. */
export function registerSocketHandlers(io) {
  io.on('connection', (socket) => {
    socket.on('crawl:subscribe', (jobId) => {
      if (typeof jobId === 'string') socket.join(jobRoom(jobId));
    });
    socket.on('crawl:unsubscribe', (jobId) => {
      if (typeof jobId === 'string') socket.leave(jobRoom(jobId));
    });
  });
}
