import { config } from '../../../config/index.js';
import { HttpError } from '../../../utils/errors.js';
import { SAMPLE_RATE, splitScript, wavOf } from '../video/tts.js';

/**
 * ElevenLabs: the premium voice and background music (paid per use).
 *
 *   voice  POST /v1/text-to-speech/{voice}?output_format=pcm_24000 → raw 24 kHz mono PCM, the same as the
 *          Google voice, so the video engine treats both alike
 *   music  POST /v1/music → an instrumental track of the length asked for (MP3)
 *   voices GET /v2/voices → the voices the account can use (the brand kit lists them)
 */

const API = 'https://api.elevenlabs.io';
export const ELEVEN_TTS_MODEL = 'eleven_multilingual_v2';
/** ElevenLabs' own long-standing default voice, used until the brand kit chooses one. */
export const DEFAULT_ELEVEN_VOICE = '21m00Tcm4TlvDq8ikWAM';

export const isElevenConfigured = () => Boolean(config.media.elevenLabsApiKey);

async function call(pathname, { method = 'GET', body = null, binary = false } = {}) {
  if (!isElevenConfigured()) throw new HttpError(409, 'Add the ElevenLabs API key in Settings → Marketing → Media for the premium voice and music.');
  let res;
  try {
    res = await fetch(`${API}${pathname}`, {
      method,
      headers: { 'xi-api-key': config.media.elevenLabsApiKey, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(180_000),
    });
  } catch (err) {
    throw new HttpError(502, `ElevenLabs did not answer (${err.cause?.code ?? err.name}).`);
  }
  if (!res.ok) {
    const json = await res.json().catch(() => ({}));
    const message = json.detail?.message ?? json.detail ?? json.message ?? `answered ${res.status}`;
    if (res.status === 401) throw new HttpError(502, 'ElevenLabs refused the API key. Check it in Settings → Marketing → Media.');
    if (/quota|credits|limit/i.test(String(message))) throw new HttpError(402, `ElevenLabs: ${message}`);
    throw new HttpError(502, `ElevenLabs: ${typeof message === 'string' ? message : JSON.stringify(message)}`);
  }
  return binary ? Buffer.from(await res.arrayBuffer()) : res.json();
}

/** The voices the account can use: `{ id, name, accent, gender }`. */
export async function elevenVoices() {
  const answer = await call('/v2/voices?page_size=100');
  return (answer.voices ?? []).map((voice) => ({ id: voice.voice_id, name: voice.name, accent: voice.labels?.accent ?? null, gender: voice.labels?.gender ?? null, language: voice.labels?.language ?? null }));
}

/** Speaks `text` in an ElevenLabs voice. Same shape as the Google voice: `{ wav, seconds, characters, voice }`. */
export async function elevenSpeak(text, voiceId = DEFAULT_ELEVEN_VOICE) {
  const parts = splitScript(text, 4500);
  if (!parts.length) throw new HttpError(400, 'There is nothing to say in this scene.');
  const pcm = [];
  for (const part of parts) {
    pcm.push(await call(`/v1/text-to-speech/${encodeURIComponent(voiceId || DEFAULT_ELEVEN_VOICE)}?output_format=pcm_24000`, { method: 'POST', body: { text: part, model_id: ELEVEN_TTS_MODEL }, binary: true }));
  }
  const samples = Buffer.concat(pcm);
  return { wav: wavOf(samples), seconds: samples.length / (SAMPLE_RATE * 2), characters: parts.join(' ').length, voice: { provider: 'elevenlabs', name: voiceId } };
}

/** An instrumental background track, `seconds` long (at least 10), as MP3 bytes. */
export async function elevenMusic(prompt, seconds) {
  const ms = Math.min(600_000, Math.max(10_000, Math.round(seconds * 1000)));
  return call('/v1/music?output_format=mp3_44100_128', { method: 'POST', body: { prompt, music_length_ms: ms, force_instrumental: true }, binary: true });
}
