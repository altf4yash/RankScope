import { mulawToPcm16 } from '../audio.js';
import { claudeCost, complete, streamAnswer } from '../claude.js';
import { LANGUAGE_NAMES, readStt, readTts, readySentences, speakable, sttAudio, sttUrl, ttsConfig, ttsFlush, ttsText, ttsUrl } from '../sarvam.js';

/**
 * Approach 2, the pipeline engine: Sarvam hears, code looks the question up in RankScope's knowledge base,
 * Claude answers from what was found, Sarvam speaks.
 *
 * The lookup runs before Claude sees every question, in code: the model never decides whether to look
 * something up, and when nothing is found it is told so (FOUND: NOTHING) and its rules say to use the
 * fallback line. That is the difference from the realtime engine, and why this is the primary engine.
 *
 * Turn-taking comes from Sarvam's speech signals: START_SPEECH while the agent is talking is a barge-in
 * (the answer is cancelled and Smartflo stops playing); a finished transcript is a turn to answer.
 * The agent ends the call by finishing its goodbye with [END], which is never spoken.
 */

const END = '[END]';
const SILENCE_MS = 20_000;
/** Sarvam's prices in rupees (checked 2026-10-12): speech-to-text ₹30 an hour, text-to-speech ₹3 per 1,000 characters. */
const STT_INR_PER_HOUR = 30;
const TTS_INR_PER_1000 = 3;

const SPEAKING_RULES = [
  '',
  'HOW TO SPEAK',
  '- Write only the words to say: no lists, headings, markdown, emojis or brackets.',
  '- One or two short sentences, then let them talk.',
  `- When the conversation is over, say a short goodbye and end your message with ${END}.`,
].join('\n');

const OUTCOME_SYSTEM = [
  'You summarise one phone call for a sales team. Answer with JSON only, no other text:',
  '{"outcome": one of "interested" | "callback" | "not_interested" | "wrong_number" | "needs_human" | "no_conversation",',
  ' "summary": two or three sentences: what they need, for whom, and the agreed next step with its time,',
  ' "language": the main language they spoke,',
  ' "callbackAt": when they asked to be called back, as they said it, or ""}',
].join('\n');

/** Reads the outcome JSON out of the model's answer, tolerating text around it. Pure. */
export function readOutcome(text) {
  const match = String(text ?? '').match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[0]);
    return typeof parsed?.outcome === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Words that carry no turn: "hmm", "uh", "mm-hmm". The person is listening, not asking, so the agent does not
 * answer them (an answer to "Hmm" was the agent talking over its own question). Pure.
 */
export const isFiller = (text) => /^(?:(?:h+m+|m+h*m*|u+h+|u+m+|a+h+|e+r+|huh|mm-hmm|uh-huh)[\s.,!?…-]*)+$/i.test(String(text ?? '').trim());

/**
 * The language to answer in after this utterance: a short one ("Yes", "Okay", "Haan") does not change it, so the
 * agent no longer flips between Hindi and English every line; a sentence of three or more words in another
 * speakable language does. Pure.
 */
export function nextLanguage(current, detected, text) {
  const wanted = detected ? speakable(detected) : null;
  if (!wanted || wanted === current) return current;
  const words = String(text ?? '').split(/\s+/).filter((word) => /\p{L}/u.test(word)).length;
  return words >= 3 ? wanted : current;
}

/** The question as Claude receives it: what was found first, then what was said. Pure. */
export function questionFor({ text, language, found, results }) {
  const name = LANGUAGE_NAMES[speakable(language)] ?? 'English';
  const knowledge =
    found && results.length
      ? results.map((result, index) => `[${index + 1}] ${result.title ? `${result.title} — ` : ''}${result.text}`).join('\n')
      : 'FOUND: NOTHING (use the fallback line only if they asked about products, cover, prices, terms, claims or the company)';
  return [`KNOWLEDGE found for what they just said:\n${knowledge}`, '', `They said (in ${name}, translated to English): "${text}"`, `Answer in ${name}.`].join('\n');
}

export function createPipelineEngine(ctx) {
  const { session, transcript, log, keys, rankscope } = ctx;
  const model = session.engine === 'pipeline' && session.model ? session.model : 'claude-haiku-4-5';
  const system = `${session.instructions}\n${SPEAKING_RULES}`;
  const usdInr = ctx.usdInr ?? 88;
  const sarvamHeaders = { 'api-subscription-key': keys.sarvam };

  let stt = null;
  let tts = null;
  let ttsLanguage = null;
  let ttsQueue = [];
  let ttsOpen = false;
  // The call opens in the language RankScope chose (the customer's, from their PIN code), else English
  let language = speakable(session.language ?? 'en-IN');
  let startedAt = null;
  // Claude needs the conversation to start with the person: the connection itself is their first "turn"
  const history = [
    { role: 'user', content: '(The call has connected.)' },
    { role: 'assistant', content: session.greeting },
  ];
  let turns = 0;
  let customerTurns = 0;
  let current = null; // the answer being written and spoken: { id, abort, spoken }
  let speakingItem = null;
  let endAfterSpeech = false;
  let interrupted = false; // the person's last sound cut the agent off
  let silenceTimer = null;
  let silences = 0;
  let closed = false;
  const usage = { ttsChars: 0, input: 0, output: 0 };

  const clearSilence = () => {
    if (silenceTimer) clearTimeout(silenceTimer);
    silenceTimer = null;
  };

  function openTts(lang) {
    const wanted = speakable(lang);
    if (tts && ttsLanguage === wanted) return;
    closeTts();
    ttsLanguage = wanted;
    ttsOpen = false;
    ttsQueue = [ttsConfig({ language: wanted, speaker: ctx.speaker })];
    const socket = ctx.connect(ttsUrl(), sarvamHeaders);
    tts = socket;
    socket.on('open', () => {
      if (tts !== socket) return;
      ttsOpen = true;
      for (const message of ttsQueue.splice(0)) socket.send(message);
    });
    socket.on('message', (raw) => {
      if (tts !== socket) return;
      const message = readTts(raw);
      if (!message) return;
      if (message.kind === 'audio' && speakingItem) ctx.play(speakingItem, message.bytes);
      else if (message.kind === 'final' && speakingItem) {
        ctx.playDone(speakingItem);
        if (endAfterSpeech) ctx.endCall();
      } else if (message.kind === 'error') log.warn?.(`call ${session.callId}: text-to-speech: ${message.error}`);
    });
    socket.on('error', (err) => log.warn?.(`call ${session.callId}: text-to-speech connection: ${err.message}`));
  }

  function closeTts() {
    try {
      tts?.close();
    } catch {
      // Already closed
    }
    tts = null;
    ttsOpen = false;
  }

  const toTts = (message) => {
    if (ttsOpen) tts.send(message);
    else ttsQueue.push(message);
  };

  /** Sends text to be spoken; [END] is a signal, never words. */
  function speak(text, item) {
    if (text.includes(END)) endAfterSpeech = true;
    const words = text.split(END).join('').replace(/\s+/g, ' ').trim();
    if (!words) return '';
    speakingItem = item;
    usage.ttsChars += words.length;
    toTts(ttsText(words));
    return words;
  }

  /** One agent turn: an answer to `content`, written by Claude and spoken as it is written. */
  async function answer(content, { historyNote }) {
    clearSilence();
    turns += 1;
    const id = `a${turns}`;
    // Only this answer's own [END] ends the call: a goodbye the person talked over must not end the next answer
    endAfterSpeech = false;
    transcript.reserve(id, 'agent');
    const abort = new AbortController();
    current = { id, abort, spoken: '' };
    openTts(language);
    let buffer = '';
    try {
      const reply = await streamAnswer({
        apiKey: keys.anthropic,
        model,
        system,
        messages: [...history, { role: 'user', content }],
        signal: abort.signal,
        fetchImpl: ctx.fetchImpl,
        onText: (delta) => {
          if (current?.id !== id) return;
          buffer += delta;
          const { ready, rest } = readySentences(buffer);
          if (ready) {
            current.spoken = `${current.spoken} ${speak(ready, id)}`.trim();
            buffer = rest;
          }
        },
      });
      usage.input += reply.inputTokens;
      usage.output += reply.outputTokens;
      if (current?.id !== id) return;
      current.spoken = `${current.spoken} ${speak(buffer, id)}`.trim();
      toTts(ttsFlush());
      history.push({ role: 'user', content: historyNote }, { role: 'assistant', content: reply.text.split(END).join('').trim() || '…' });
      transcript.fill(id, 'agent', current.spoken);
      // Done: a barge-in from now on is a new turn, and must not write this answer into the transcript again
      // (it did, which is why every agent line appeared twice)
      current = null;
    } catch (err) {
      if (abort.signal.aborted) return;
      log.warn?.(`call ${session.callId}: Claude: ${err.message}`);
      // Nothing to say that was checked: the fallback line, which the rules already allow
      const words = speak(session.fallbackLine, id);
      toTts(ttsFlush());
      transcript.fill(id, 'agent', words);
      if (current?.id === id) current = null;
    }
  }

  /** What the person said: look it up first, then answer. */
  async function onTranscript({ text, language: spoken }) {
    language = nextLanguage(language, spoken, text);
    customerTurns += 1;
    transcript.fill(`c${customerTurns}`, 'customer', text);
    // "Hmm" is listening, not a question: kept in the transcript, not answered; but if it cut the agent off, the
    // agent finishes its point briefly instead of leaving a silence
    const cutOff = interrupted;
    interrupted = false;
    if (isFiller(text)) {
      if (cutOff) await answer('They only made a listening sound while you were speaking. Finish your point in one short sentence, in the language of the call.', { historyNote: `They said: "${text}"` });
      return;
    }
    let found = false;
    let results = [];
    try {
      const lookup = await rankscope.lookup({ callId: session.callId, query: text }, ctx.start?.siteId);
      found = Boolean(lookup?.found);
      results = (lookup?.results ?? []).slice(0, 4);
    } catch (err) {
      log.warn?.(`call ${session.callId}: lookup failed (${err.message}); answering as if nothing was found`);
    }
    await answer(questionFor({ text, language, found, results }), { historyNote: `They said: "${text}"` });
  }

  function onSpeechStart() {
    clearSilence();
    transcript.reserve(`c${customerTurns + 1}`, 'customer');
    // They spoke after the goodbye ("call on 12 pm"): the call goes on, and the agent answers them
    endAfterSpeech = false;
    ctx.cancelEnd?.();
    // Barge-in: the answer being written or spoken stops, and only what was said so far is kept
    if (current) {
      current.abort.abort();
      if (current.spoken) transcript.fill(current.id, 'agent', current.spoken);
      current = null;
      interrupted = true;
    }
    if (ctx.stopPlayback()) {
      speakingItem = null;
      closeTts();
      interrupted = true;
    }
  }

  function onSilence() {
    silences += 1;
    const content =
      silences === 1
        ? 'They have been silent for a while. Ask briefly, in the language of the call, whether they are still there.'
        : `They are still silent. Say an advisor will call them back, say goodbye, and end with ${END}.`;
    answer(content, { historyNote: '(silence)' });
  }

  return {
    name: 'pipeline',
    start() {
      startedAt = ctx.clock.now();
      stt = ctx.connect(sttUrl({ model: ctx.sttModel, mode: ctx.sttMode, highVad: ctx.sttHighVad }), sarvamHeaders);
      stt.on('message', (raw) => {
        const message = readStt(raw);
        if (!message || closed) return;
        if (message.kind === 'speech-start') onSpeechStart();
        else if (message.kind === 'transcript') onTranscript(message);
        else if (message.kind === 'error') log.warn?.(`call ${session.callId}: speech-to-text: ${message.error}`);
      });
      stt.on('close', () => {
        if (!closed) ctx.hangUp('speech-to-text closed');
      });
      stt.on('error', (err) => log.error?.(`call ${session.callId}: speech-to-text connection: ${err.message}`));

      // The greeting, word for word, in English (it comes from RankScope and says it is an AI assistant)
      openTts('en-IN');
      transcript.reserve('a0', 'agent');
      transcript.fill('a0', 'agent', speak(session.greeting, 'a0'));
      toTts(ttsFlush());
    },
    onMedia(payload) {
      if (stt?.readyState === 1) stt.send(sttAudio(mulawToPcm16(Buffer.from(payload, 'base64'))));
    },
    /** Smartflo says an answer has finished playing: if nobody speaks for a while, the agent checks in. */
    onMark(name) {
      if (!name.startsWith('done:') || ctx.ending) return;
      clearSilence();
      silenceTimer = setTimeout(onSilence, SILENCE_MS);
    },
    wrapUp() {
      answer(`The call has reached its time limit. Say briefly that an advisor will follow up, say goodbye, and end with ${END}.`, { historyNote: '(time limit)' });
    },
    close() {
      closed = true;
      clearSilence();
      current?.abort.abort();
      try {
        stt?.close();
      } catch {
        // Already closed
      }
      closeTts();
    },
    /** The outcome, worked out from the transcript once the call is over (one short Claude call). */
    async finalize() {
      if (ctx.outcome || !transcript.customerSpoke) return;
      const lines = transcript.toJSON().map((turn) => `${turn.role === 'agent' ? 'Agent' : 'Customer'}: ${turn.text}`).join('\n');
      const result = await complete({ apiKey: keys.anthropic, model, system: OUTCOME_SYSTEM, messages: [{ role: 'user', content: lines }], fetchImpl: ctx.fetchImpl });
      usage.input += result.inputTokens;
      usage.output += result.outputTokens;
      const outcome = readOutcome(result.text);
      if (outcome) ctx.setOutcome(outcome);
    },
    costUsd() {
      const hours = startedAt ? (ctx.clock.now() - startedAt) / 3_600_000 : 0;
      const sarvamInr = hours * STT_INR_PER_HOUR + (usage.ttsChars / 1000) * TTS_INR_PER_1000;
      return sarvamInr / usdInr + claudeCost(model, usage.input, usage.output);
    },
  };
}
