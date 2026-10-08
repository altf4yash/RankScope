import { config } from '../../../config/index.js';
import { HttpError } from '../../../utils/errors.js';
import { SARVAM_SPEAKERS } from '../media/kit.js';
import { SAMPLE_RATE, splitScript, wavOf } from '../video/tts.js';

/**
 * Sarvam AI (Bulbul v3): Indian voices for the videos, in English and ten Indian languages, priced in
 * rupees (about ₹30 per 10,000 characters, so about ₹2 for a Reel). Paid per use, so it counts against
 * the brand kit's monthly premium budget like ElevenLabs.
 *
 *   POST https://api.sarvam.ai/text-to-speech  { text, target_language_code, speaker, model, speech_sample_rate }
 *   → { audios: [base64 WAV] }; at most 2,500 characters a request (a longer scene is said in parts)
 */

const API = 'https://api.sarvam.ai/text-to-speech';
export const SARVAM_MODEL = 'bulbul:v3';
/** Bulbul v3 takes at most 2,500 characters; split by bytes, so Hindi text stays well inside it. */
const MAX_PART_BYTES = 2400;
/** Languages Bulbul v3 speaks; anything else is said in Indian English. */
const SARVAM_LANGUAGES = new Set(['en-IN', 'hi-IN', 'bn-IN', 'gu-IN', 'kn-IN', 'ml-IN', 'mr-IN', 'od-IN', 'pa-IN', 'ta-IN', 'te-IN']);

export const isSarvamConfigured = () => Boolean(config.media.sarvamApiKey);

/** The speaker for the brand kit's voice: the one chosen, else the default for its gender. Pure. */
export function sarvamSpeaker({ gender = 'FEMALE', sarvamSpeaker = '' } = {}) {
  const all = [...SARVAM_SPEAKERS.FEMALE, ...SARVAM_SPEAKERS.MALE];
  if (sarvamSpeaker && all.includes(sarvamSpeaker)) return sarvamSpeaker;
  return (SARVAM_SPEAKERS[gender] ?? SARVAM_SPEAKERS.FEMALE)[0];
}

/** The 16-bit mono PCM inside a WAV Sarvam returned, checked to be the format we asked for. */
export function pcmOfWav(wav) {
  if (wav.length < 12 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') throw new HttpError(502, 'Sarvam returned audio that is not a WAV file.');
  let offset = 12;
  let format = null;
  while (offset + 8 <= wav.length) {
    const id = wav.toString('ascii', offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    if (id === 'fmt ') format = { channels: wav.readUInt16LE(offset + 10), rate: wav.readUInt32LE(offset + 12), bits: wav.readUInt16LE(offset + 22) };
    if (id === 'data') {
      if (!format || format.channels !== 1 || format.rate !== SAMPLE_RATE || format.bits !== 16) {
        throw new HttpError(502, `Sarvam returned ${format ? `${format.rate} Hz, ${format.channels}-channel, ${format.bits}-bit` : 'unknown'} audio; the video needs 24 kHz mono 16-bit.`);
      }
      // A streamed WAV can carry a placeholder size: take what is there
      return wav.subarray(offset + 8, Math.min(wav.length, offset + 8 + (size || wav.length)));
    }
    offset += 8 + size + (size % 2);
  }
  throw new HttpError(502, 'Sarvam returned a WAV with no audio in it.');
}

async function speakPart(text, { language, speaker }) {
  const body = { text, target_language_code: language, speaker, model: SARVAM_MODEL, speech_sample_rate: SAMPLE_RATE, output_audio_codec: 'wav' };
  let res;
  try {
    res = await fetch(API, {
      method: 'POST',
      headers: { 'api-subscription-key': config.media.sarvamApiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
  } catch (err) {
    throw new HttpError(502, `Sarvam AI did not answer (${err.cause?.code ?? err.name}).`);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = json.error?.message ?? json.detail ?? json.message ?? `answered ${res.status}`;
    const text = typeof message === 'string' ? message : JSON.stringify(message);
    if (res.status === 401 || res.status === 403) throw new HttpError(502, 'Sarvam AI refused the API key. Check it in Settings → Marketing → Media.');
    if (res.status === 402 || res.status === 429 || /credit|quota|insufficient|limit/i.test(text)) throw new HttpError(402, `Sarvam AI: ${text}. Add credits in the Sarvam dashboard.`);
    throw new HttpError(502, `Sarvam AI: ${text}`);
  }
  const audio = json.audios?.[0];
  if (!audio) throw new HttpError(502, 'Sarvam AI answered without audio.');
  return pcmOfWav(Buffer.from(audio, 'base64'));
}

/**
 * Speaks `text` with the brand kit's voice. Same shape as the Google and ElevenLabs voices:
 * `{ wav, seconds, characters, voice }`.
 */
export async function sarvamSpeak(text, voiceChoice = {}) {
  if (!isSarvamConfigured()) throw new HttpError(409, 'Add the Sarvam AI API key in Settings → Marketing → Media for the Sarvam voice.');
  const parts = splitScript(text, MAX_PART_BYTES);
  if (!parts.length) throw new HttpError(400, 'There is nothing to say in this scene.');
  const language = SARVAM_LANGUAGES.has(voiceChoice.language) ? voiceChoice.language : 'en-IN';
  const speaker = sarvamSpeaker(voiceChoice);
  const pcm = [];
  for (const part of parts) pcm.push(await speakPart(part, { language, speaker }));
  const samples = Buffer.concat(pcm);
  return { wav: wavOf(samples), seconds: samples.length / (SAMPLE_RATE * 2), characters: parts.join(' ').length, voice: { provider: 'sarvam', name: speaker, language } };
}
