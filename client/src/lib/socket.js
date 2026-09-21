import { io } from 'socket.io-client';

let socket;

/** Shared Socket.io connection (same origin; Vite proxies /socket.io in dev). */
export function getSocket() {
  if (!socket) socket = io({ transports: ['websocket', 'polling'] });
  return socket;
}
