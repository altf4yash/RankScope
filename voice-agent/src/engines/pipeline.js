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

/** The question as Claude receives it: what was found first, then what was said. Pure. */
export function questionFor({ text, language, found, results }) {
  const name = LANGUAGE_NAMES[speakable(language)] ?? 'English';
  const knowledge = found && results.length ? results.map((result, index) => `[${index + 1}] ${result.title ? `${result.title} — ` : ''}${result.text}`).join('\n') : 'FOUND: NOTHING';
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
  let language = 'en-IN';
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
    } catch (err) {
      if (abort.signal.aborted) return;
      log.warn?.(`call ${session.callId}: Claude: ${err.message}`);
      // Nothing to say that was checked: the fallback line, which the rules already allow
      const words = speak(session.fallbackLine, id);
      toTts(ttsFlush());
      transcript.fill(id, 'agent', words);
    }
  }

  /** What the person said: look it up first, then answer. */
  async function onTranscript({ text, language: spoken }) {
    if (spoken) language = spoken;
    customerTurns += 1;
    transcript.fill(`c${customerTurns}`, 'customer', text);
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
    // Barge-in: the answer being written or spoken stops, and only what was said so far is kept
    if (current) {
      current.abort.abort();
      if (current.spoken) transcript.fill(current.id, 'agent', current.spoken);
      current = null;
    }
    if (ctx.stopPlayback()) {
      speakingItem = null;
      closeTts();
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
      stt = ctx.connect(sttUrl({ model: ctx.sttModel, mode: ctx.sttMode }), sarvamHeaders);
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
