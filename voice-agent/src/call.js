import { createPipelineEngine } from './engines/pipeline.js';
import { createRealtimeEngine } from './engines/realtime.js';
import { clearMessage, FrameBuffer, markMessage, mediaMessage, msOf, parseMessage, readStart } from './smartflo.js';
import { Transcript } from './transcript.js';

/**
 * One phone call: Smartflo's audio stream on one side, the voice engine RankScope names on the other.
 *
 *   start   → ask RankScope for the call (instructions, greeting, engine) → start that engine
 *   media   → to the engine; the engine's audio → back to Smartflo in whole 20 ms frames
 *   barge-in → the engine calls `stopPlayback`: Smartflo stops playing (`clear`) and the engine is told
 *             how much of its answer was heard
 *   end     → the agent said goodbye (`endCall`, then Smartflo confirms it played), the person hung up, or
 *             the time ran out → the transcript, outcome and cost go to RankScope, which checks them
 *
 * Both engines get the same context (`ctx`), so what happens around the conversation — playback, the
 * transcript, ending the call, the report — is one implementation whichever engine talks.
 *
 * Dependencies are passed in (`connect` for WebSockets, `fetchImpl`, `rankscope`, `clock`), so a test can run
 * a whole call without a network.
 */

const ENDING_GRACE_MS = 8_000;
const WRAP_UP_BEFORE_MS = 20_000;
const HARD_STOP_AFTER_MS = 15_000;

/** Which engine runs this call: RankScope's choice, if this agent has its keys; else the other one; else none. */
export function chooseEngine(requested, keys) {
  const can = { realtime: Boolean(keys.openai), pipeline: Boolean(keys.sarvam && keys.anthropic) };
  if (can[requested]) return requested;
  return can.pipeline ? 'pipeline' : can.realtime ? 'realtime' : null;
}

export function handleCall(smartflo, deps = {}) {
  const { rankscope, log = console, clock = Date } = deps;
  const keys = { openai: deps.openaiKey ?? null, sarvam: deps.sarvamKey ?? null, anthropic: deps.anthropicKey ?? null };
  const transcript = new Transcript();
  const out = new FrameBuffer();
  const state = { start: null, session: null, engine: null, startedAt: null, outcome: null, chunk: 0, playing: null, ending: false, endTimer: null, finished: false, timers: [] };

  const toSmartflo = (message) => {
    if (smartflo.readyState === 1) smartflo.send(message);
  };
  const later = (ms, fn) => {
    const timer = setTimeout(fn, ms);
    state.timers.push(timer);
    return timer;
  };

  function hangUp(reason) {
    log.info?.(`call ${state.session?.callId ?? '?'}: hanging up (${reason})`);
    try {
      smartflo.close(1000, String(reason).slice(0, 100));
    } catch {
      // Already closed
    }
  }

  function send(chunks) {
    for (const bytes of chunks) {
      state.chunk += 1;
      toSmartflo(mediaMessage(state.start.streamSid, bytes, state.chunk));
      if (state.playing) state.playing.sent += bytes.length;
    }
  }

  // What every engine may do
  const ctx = {
    get session() {
      return state.session;
    },
    get start() {
      return state.start;
    },
    transcript,
    log,
    clock,
    keys,
    connect: deps.connect,
    fetchImpl: deps.fetchImpl ?? fetch,
    // How this call speaks and hears comes from RankScope (Settings → AI calling, `session.agent`); the agent's own
    // .env values are only the fallback for a RankScope that does not send them yet
    get voice() {
      return state.session?.agent?.openaiVoice ?? deps.voice ?? 'marin';
    },
    /** The Sarvam speaker for this call's voice: RankScope picks female or male (the opposite of the customer's). */
    get speaker() {
      if (state.session?.agent?.speaker) return state.session.agent.speaker;
      return state.session?.voice === 'male' ? deps.speakerMale ?? deps.speaker ?? 'shubh' : deps.speakerFemale ?? 'priya';
    },
    get sttModel() {
      return state.session?.agent?.sttModel ?? deps.sttModel ?? 'saaras:v3';
    },
    get sttMode() {
      return state.session?.agent?.sttMode ?? deps.sttMode ?? 'translate';
    },
    get sttHighVad() {
      return state.session?.agent?.highVad ?? Boolean(deps.sttHighVad);
    },
    get usdInr() {
      return state.session?.agent?.usdInr ?? deps.usdInr ?? 88;
    },
    rankscope,
    later,
    /** Audio for the person. A new `itemId` starts a new answer (what barge-in measures against). */
    play(itemId, bytes) {
      if (!state.playing || state.playing.itemId !== itemId) state.playing = { itemId, sent: 0, began: clock.now() };
      out.push(bytes);
      send(out.take());
    },
    /** The answer is complete: send the rest, and ask Smartflo to say when it has played. */
    playDone(itemId) {
      send(out.flush());
      toSmartflo(markMessage(state.start.streamSid, `done:${itemId ?? ''}`));
    },
    /** Barge-in. Returns what was heard of the answer that was playing, or null if nothing was. */
    stopPlayback() {
      if (!state.playing) return null;
      toSmartflo(clearMessage(state.start.streamSid));
      out.clear();
      const heard = { itemId: state.playing.itemId, heardMs: Math.min(clock.now() - state.playing.began, msOf(state.playing.sent)) };
      state.playing = null;
      return heard;
    },
    get playing() {
      return state.playing;
    },
    setOutcome(outcome) {
      state.outcome = outcome;
    },
    get outcome() {
      return state.outcome;
    },
    /** Hang up once the goodbye has played (Smartflo echoes the mark), or after a grace period. */
    endCall() {
      if (state.ending) return;
      state.ending = true;
      toSmartflo(markMessage(state.start.streamSid, 'end'));
      state.endTimer = later(ENDING_GRACE_MS, () => hangUp('goodbye said'));
    },
    /** The person spoke after the goodbye: the call goes on (Smartflo's "end" mark is then ignored). */
    cancelEnd() {
      if (!state.ending) return;
      state.ending = false;
      if (state.endTimer) clearTimeout(state.endTimer);
      state.endTimer = null;
      log.info?.(`call ${state.session?.callId ?? '?'}: they spoke after the goodbye; the call goes on`);
    },
    get ending() {
      return state.ending;
    },
    hangUp,
  };

  async function finish(reason) {
    if (state.finished) return;
    state.finished = true;
    state.timers.forEach(clearTimeout);
    const engine = state.engine;
    try {
      engine?.close();
    } catch {
      // Already closed
    }
    if (!state.session?.callId) return;
    // The pipeline engine works out the outcome from the transcript if the agent did not record one
    try {
      await engine?.finalize?.();
    } catch (err) {
      log.warn?.(`call ${state.session.callId}: the outcome could not be worked out: ${err.message}`);
    }
    const outcome = state.outcome;
    const result = {
      callId: state.session.callId,
      engine: engine?.name ?? null,
      transcript: transcript.toJSON(),
      outcome: outcome?.outcome ?? (transcript.customerSpoke ? null : 'no_conversation'),
      summary: [outcome?.summary, outcome?.callbackAt ? `Call back: ${outcome.callbackAt}.` : null].filter(Boolean).join(' ') || null,
      language: outcome?.language ?? null,
      durationSeconds: state.startedAt ? Math.round((clock.now() - state.startedAt) / 1000) : null,
      costUsd: engine ? Number(engine.costUsd().toFixed(4)) : 0,
      endedBecause: reason,
    };
    try {
      await rankscope.result(result, state.start?.siteId);
      log.info?.(`call ${result.callId}: reported (${result.engine}, ${result.outcome ?? 'no outcome'}, ${result.durationSeconds}s, $${result.costUsd})`);
    } catch (err) {
      log.error?.(`call ${result.callId}: the result could not be sent to RankScope: ${err.message}`);
    }
  }

  async function onStart(message) {
    state.start = readStart(message);
    state.startedAt = clock.now();
    const raw = message?.start ?? {};
    const tail = (number) => (number ? `…${String(number).slice(-4)}` : '-');
    log.info?.(
      `stream ${state.start.streamSid}: start (${raw.direction ?? '?'}, from ${tail(raw.from)}, to ${tail(raw.to)}, custom ${JSON.stringify(raw.customParameters ?? raw.custom_parameters ?? {})})`,
    );
    try {
      state.session = await rankscope.session(
        { callId: state.start.callId, customerNumber: state.start.customerNumber, direction: state.start.direction, streamSid: state.start.streamSid },
        state.start.siteId,
      );
    } catch (err) {
      // No instructions means nothing vetted to say: end the call rather than improvise
      log.error?.(`stream ${state.start.streamSid}: RankScope gave no session (${err.message}); ending the call`);
      hangUp('no session');
      return;
    }
    const chosen = chooseEngine(state.session.engine, keys);
    if (!chosen) {
      log.error?.(`call ${state.session.callId}: no engine has its keys (realtime: OPENAI_API_KEY; pipeline: SARVAM_API_KEY and ANTHROPIC_API_KEY); ending the call`);
      hangUp('no engine');
      return;
    }
    if (chosen !== state.session.engine) log.warn?.(`call ${state.session.callId}: "${state.session.engine}" is not set up in this agent; using ${chosen}`);
    state.engine = chosen === 'pipeline' ? createPipelineEngine(ctx) : createRealtimeEngine(ctx);
    state.engine.start();

    // Near the limit the agent is asked to close; the hard stop catches a call where it does not
    const limit = Number(state.session.maxCallSeconds ?? 300) * 1000;
    later(Math.max(0, limit - WRAP_UP_BEFORE_MS), () => {
      if (!state.ending) state.engine?.wrapUp();
    });
    later(limit + HARD_STOP_AFTER_MS, () => hangUp('time limit'));
  }

  let heard = 0;
  smartflo.on('message', (raw, isBinary) => {
    const message = isBinary ? null : parseMessage(raw);
    // What Smartflo sends before a call starts, so a stream that never starts can be read in the log
    if (!state.start && heard < 5) {
      heard += 1;
      const text = isBinary ? `[binary, ${raw.length} bytes]` : String(raw).replace(/"payload":"[^"]{40,}"/, '"payload":"…"').slice(0, 400);
      log.info?.(`before start, message ${heard}: ${text}`);
    }
    if (!message) return;
    if (message.event === 'start') onStart(message);
    else if (message.event === 'media' && message.media?.payload) state.engine?.onMedia(message.media.payload);
    else if (message.event === 'mark') {
      const name = message.mark?.name ?? '';
      if (name === 'end' && state.ending) hangUp('goodbye played');
      else {
        // That answer has finished playing: speaking now is a new turn, not a barge-in
        if (state.playing && name === `done:${state.playing.itemId}`) state.playing = null;
        state.engine?.onMark?.(name);
      }
    } else if (message.event === 'stop') finish('caller hung up');
  });
  smartflo.on('close', (code, reason) => {
    if (!state.start) log.info?.(`a stream closed before Smartflo said who was calling (code ${code}${reason?.length ? `, ${reason}` : ''})`);
    finish(state.ending ? 'ended by the agent' : 'stream closed');
  });

  return { state, transcript, ctx };
}
