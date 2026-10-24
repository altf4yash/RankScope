import 'dotenv/config';
import http from 'node:http';
import WebSocket, { WebSocketServer } from 'ws';
import { handleCall } from './call.js';
import { rankscopeClient } from './rankscope.js';

/**
 * The voice agent: Smartflo's VOICE Bot connects here (wss://<host>/smartflo, TLS at the reverse proxy),
 * one WebSocket per call. Each call is bridged to the voice engine RankScope names for it.
 *
 * Runs on its own (`npm start -w voice-agent`, or pm2 on the server), so a crash or a deploy of the app
 * never drops a live call, and the app's restarts never touch the audio path.
 */

const PORT = Number(process.env.PORT || 8765);
const STREAM_KEY = (process.env.SMARTFLO_STREAM_KEY || '').trim();
const log = {
  info: (line) => console.log(`[voice] ${line}`),
  warn: (line) => console.warn(`[voice] ${line}`),
  error: (line) => console.error(`[voice] ${line}`),
};

const env = (name, fallback = '') => (process.env[name] || fallback).trim();
const rankscope = rankscopeClient({ baseUrl: env('RANKSCOPE_VOICE_URL'), token: env('RANKSCOPE_AGENT_TOKEN') });
const connect = (url, headers) => new WebSocket(url, { headers });
const options = {
  rankscope,
  connect,
  openaiKey: env('OPENAI_API_KEY') || null,
  sarvamKey: env('SARVAM_API_KEY') || null,
  anthropicKey: env('ANTHROPIC_API_KEY') || null,
  voice: env('OPENAI_VOICE', 'marin'),
  // A Bulbul v3 speaker per voice; SARVAM_SPEAKER (the old single setting) is still read as the male one
  speakerFemale: env('SARVAM_SPEAKER_FEMALE', 'priya'),
  speakerMale: env('SARVAM_SPEAKER_MALE', env('SARVAM_SPEAKER', 'shubh')),
  sttHighVad: ['1', 'true', 'on', 'yes'].includes(env('SARVAM_HIGH_VAD', 'false').toLowerCase()),
  sttModel: env('SARVAM_STT_MODEL', 'saaras:v3'),
  sttMode: env('SARVAM_STT_MODE', 'translate'),
  usdInr: Number(env('USD_INR', '88')) || 88,
  log,
};

for (const name of ['RANKSCOPE_VOICE_URL', 'RANKSCOPE_AGENT_TOKEN']) {
  if (!env(name)) log.warn(`${name} is not set: calls will be refused until it is (see .env.example).`);
}
log.info(
  `engines: pipeline ${options.sarvamKey && options.anthropicKey ? 'ready' : 'needs SARVAM_API_KEY and ANTHROPIC_API_KEY'}; realtime ${options.openaiKey ? 'ready' : 'needs OPENAI_API_KEY'}`,
);

const server = http.createServer((req, res) => {
  if (req.url !== '/health') log.info(`plain request ${req.method} ${req.url.split('?')[0]} (not a WebSocket)`);
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 'ok', calls: wss.clients.size }));
    return;
  }
  res.writeHead(404).end();
});

const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname !== '/smartflo' || (STREAM_KEY && url.searchParams.get('key') !== STREAM_KEY)) {
    const key = url.searchParams.get('key');
    const params = [...url.searchParams.keys()].filter((name) => name !== 'key');
    log.warn(`refused a connection to ${url.pathname} (key ${key == null ? 'missing' : key === STREAM_KEY ? 'right' : 'wrong'}${params.length ? `; other parameters: ${params.join(', ')}` : ''})`);
    socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    log.info(`a call connected (${req.headers['user-agent'] ?? 'no user agent'})`);
    handleCall(ws, options);
  });
});

server.listen(PORT, () => log.info(`listening on :${PORT} (Smartflo stream at /smartflo)`));

const stop = () => {
  log.info('stopping: no new calls; live calls end when they hang up');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 10 * 60_000).unref();
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
