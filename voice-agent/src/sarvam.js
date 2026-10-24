/**
 * Sarvam AI's streaming speech-to-text and text-to-speech, as message builders. Pure.
 *
 *   STT  wss://api.sarvam.ai/speech-to-text/ws  PCM 16-bit at 8 kHz in, a transcript per utterance out, with
 *        START_SPEECH / END_SPEECH signals (turn-taking and barge-in come from these)
 *   TTS  wss://api.sarvam.ai/text-to-speech/ws  text in, µ-law at 8 kHz out (exactly what Smartflo plays)
 *
 * Speech is translated to English as it is transcribed (`mode=translate`): the knowledge base is the
 * website's own English, so the lookup searches in English, and the team reads the transcript in English.
 * Sarvam still reports the language spoken, and the agent answers in it.
 *
 * Docs: https://docs.sarvam.ai/api-reference-docs/speech-to-text/transcribe/ws
 *       https://docs.sarvam.ai/api-reference-docs/text-to-speech/stream
 */

/** Languages Bulbul v3 speaks; anything else is answered in Indian English. */
export const TTS_LANGUAGES = ['en-IN', 'hi-IN', 'bn-IN', 'ta-IN', 'te-IN', 'kn-IN', 'ml-IN', 'mr-IN', 'gu-IN', 'pa-IN', 'od-IN'];
export const LANGUAGE_NAMES = { 'en-IN': 'English', 'hi-IN': 'Hindi', 'bn-IN': 'Bengali', 'ta-IN': 'Tamil', 'te-IN': 'Telugu', 'kn-IN': 'Kannada', 'ml-IN': 'Malayalam', 'mr-IN': 'Marathi', 'gu-IN': 'Gujarati', 'pa-IN': 'Punjabi', 'od-IN': 'Odia' };

export const speakable = (code) => (TTS_LANGUAGES.includes(code) ? code : 'en-IN');

/**
 * `highVad`: Sarvam's high VAD sensitivity. Off by default since 2026-10-24: on a phone line it took noise for
 * speech, cut the agent off and split the person's words into fragments ("Who?", "and", "That's it.").
 */
export function sttUrl({ model = 'saaras:v3', mode = 'translate', highVad = false } = {}) {
  const params = new URLSearchParams({ 'language-code': 'unknown', model, mode, sample_rate: '8000', input_audio_codec: 'pcm_s16le', vad_signals: 'true', high_vad_sensitivity: String(Boolean(highVad)) });
  return `wss://api.sarvam.ai/speech-to-text/ws?${params}`;
}

export const sttAudio = (pcm16) => JSON.stringify({ audio: { data: Buffer.from(pcm16).toString('base64'), sample_rate: '8000', encoding: 'audio/wav' } });

/** One STT message as `{ kind: 'speech-start' | 'speech-end' | 'transcript' | 'error', … }`, or null. */
export function readStt(raw) {
  let message;
  try {
    message = JSON.parse(raw.toString());
  } catch {
    return null;
  }
  if (message?.type === 'events') {
    const signal = message.data?.signal_type;
    if (signal === 'START_SPEECH') return { kind: 'speech-start' };
    if (signal === 'END_SPEECH') return { kind: 'speech-end' };
    return null;
  }
  if (message?.type === 'data') {
    const text = String(message.data?.transcript ?? '').trim();
    return text ? { kind: 'transcript', text, language: message.data?.language_code ?? null, seconds: Number(message.data?.metrics?.audio_duration ?? 0) } : null;
  }
  if (message?.type === 'error') return { kind: 'error', error: message.data?.error ?? message.data?.message ?? 'Sarvam speech-to-text error' };
  return null;
}

export const ttsUrl = (model = 'bulbul:v3') => `wss://api.sarvam.ai/text-to-speech/ws?model=${encodeURIComponent(model)}&send_completion_event=true`;

export const ttsConfig = ({ language, speaker, model = 'bulbul:v3' }) =>
  JSON.stringify({ type: 'config', data: { model, language_code: speakable(language), speaker, speech_sample_rate: '8000', output_audio_codec: 'mulaw' } });

export const ttsText = (text) => JSON.stringify({ type: 'text', data: { text } });
export const ttsFlush = () => JSON.stringify({ type: 'flush' });

/** One TTS message as `{ kind: 'audio', bytes } | { kind: 'final' } | { kind: 'error', error }`, or null. */
export function readTts(raw) {
  let message;
  try {
    message = JSON.parse(raw.toString());
  } catch {
    return null;
  }
  if (message?.type === 'audio' && message.data?.audio) return { kind: 'audio', bytes: Buffer.from(message.data.audio, 'base64') };
  if (message?.type === 'event' && message.data?.event_type === 'final') return { kind: 'final' };
  if (message?.type === 'error') return { kind: 'error', error: message.data?.message ?? 'Sarvam text-to-speech error' };
  return null;
}

/**
 * Splits streamed text into speakable sentences: everything up to the last sentence end (., ?, !, the
 * Devanagari danda ।) is ready; the rest waits for more. Speaking sentence by sentence is what makes the
 * first words come out while the model is still writing. Pure.
 */
export function readySentences(buffer) {
  // A sentence end needs a space after it: "2." at the end of a streamed piece may be "2.5" ("2. 5 years" was
  // spoken), and whatever is left when the answer ends is spoken anyway
  const match = buffer.match(/^[\s\S]*[.?!।](?=\s)/);
  if (!match) return { ready: '', rest: buffer };
  return { ready: match[0].trim(), rest: buffer.slice(match[0].length) };
}
