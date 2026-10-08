import { getAccessToken, loadServiceAccount } from '../../google/auth.js';
import { HttpError } from '../../../utils/errors.js';

/**
 * The voiceover: Google Cloud Text-to-Speech with the Search Console service account (no other key).
 * The Cloud project needs the "Cloud Text-to-Speech API" enabled; its free tier covers our use.
 *
 * Audio comes back as 24 kHz mono 16-bit PCM in a WAV file, so its length is exact arithmetic. A script
 * over Google's 5000-byte limit is said in parts and joined.
 */

const API = 'https://texttospeech.googleapis.com/v1';
const SCOPE = 'https://www.googleapis.com/auth/cloud-platform';
export const SAMPLE_RATE = 24_000;
const MAX_BYTES = 4500;

/** The most natural voice families first. */
const FAMILY_ORDER = ['Chirp3-HD', 'Chirp-HD', 'Neural2', 'Wavenet', 'Standard'];
const family = (name) => FAMILY_ORDER.findIndex((entry) => name.includes(`-${entry}-`));

const voiceCache = new Map();

async function call(pathname, { method = 'GET', body = null } = {}) {
  if (!loadServiceAccount()) throw new HttpError(409, 'The voiceover uses the Google service account: paste it in Settings → SEO → Google.');
  const token = await getAccessToken(SCOPE);
  let res;
  try {
    res = await fetch(`${API}${pathname}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60_000),
    });
  } catch (err) {
    throw new HttpError(502, `Google Text-to-Speech did not answer (${err.cause?.code ?? err.name}).`);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = json.error?.message ?? `answered ${res.status}`;
    if (/has not been used|is disabled|SERVICE_DISABLED/i.test(message)) {
      throw new HttpError(409, 'Turn on the Cloud Text-to-Speech API in the Google Cloud project of the service account (APIs & Services → Library).');
    }
    throw new HttpError(502, `Google Text-to-Speech: ${message}`);
  }
  return json;
}

/**
 * The voice to use for a language and gender: the most natural family Google offers for it. Pure apart
 * from the list it is given. `gender` is FEMALE or MALE.
 */
export function chooseVoice(voices, { language, gender = 'FEMALE' }) {
  const usable = voices.filter((voice) => voice.languageCodes?.includes(language) && family(voice.name) !== -1);
  const ranked = [...usable].sort((a, b) => family(a.name) - family(b.name) || Number(b.ssmlGender === gender) - Number(a.ssmlGender === gender) || a.name.localeCompare(b.name));
  const best = ranked.find((voice) => voice.ssmlGender === gender && family(voice.name) === family(ranked[0]?.name ?? '')) ?? ranked[0];
  return best ? { name: best.name, language, gender: best.ssmlGender } : null;
}

export async function voiceFor({ language = 'en-IN', gender = 'FEMALE' } = {}) {
  if (!voiceCache.has(language)) voiceCache.set(language, (await call(`/voices?languageCode=${encodeURIComponent(language)}`)).voices ?? []);
  const voice = chooseVoice(voiceCache.get(language), { language, gender });
  if (!voice) throw new HttpError(502, `Google has no voice for ${language}.`);
  return voice;
}

/** Splits a script at sentence ends into parts Google accepts. Pure. */
export function splitScript(text, max = MAX_BYTES) {
  const sentences = String(text ?? '').replace(/\s+/g, ' ').trim().match(/[^.!?।]+[.!?।]*\s*/g) ?? [];
  const parts = [];
  let current = '';
  for (const sentence of sentences) {
    if (Buffer.byteLength(current + sentence) > max && current) {
      parts.push(current.trim());
      current = '';
    }
    current += sentence;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

/** PCM samples of a WAV file Google returned (its "data" chunk). */
function pcmOf(wav) {
  let offset = 12;
  while (offset + 8 <= wav.length) {
    const id = wav.toString('ascii', offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    if (id === 'data') return wav.subarray(offset + 8, offset + 8 + size);
    offset += 8 + size + (size % 2);
  }
  throw new Error('The voiceover audio could not be read.');
}

/** A WAV file of 16-bit mono PCM at SAMPLE_RATE. Pure. */
export function wavOf(pcm) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

/**
 * Speaks `text`. Returns `{ wav, seconds, characters, voice }`.
 */
export async function synthesize(text, voiceChoice = {}) {
  const voice = await voiceFor(voiceChoice);
  const parts = splitScript(text);
  if (!parts.length) throw new HttpError(400, 'There is nothing to say in this scene.');
  const pcm = [];
  for (const part of parts) {
    const answer = await call('/text:synthesize', {
      method: 'POST',
      body: { input: { text: part }, voice: { languageCode: voice.language, name: voice.name }, audioConfig: { audioEncoding: 'LINEAR16', sampleRateHertz: SAMPLE_RATE, speakingRate: 1.05 } },
    });
    pcm.push(pcmOf(Buffer.from(answer.audioContent ?? '', 'base64')));
  }
  const samples = Buffer.concat(pcm);
  return { wav: wavOf(samples), seconds: samples.length / (SAMPLE_RATE * 2), characters: parts.join(' ').length, voice };
}
