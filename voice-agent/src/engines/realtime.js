import { addUsage, costUsd, emptyUsage } from '../cost.js';
import { appendAudio, functionOutput, greetingResponse, realtimeUrl, sessionUpdate, truncate, wrapUpResponse } from '../realtime.js';

/**
 * Approach 1, the realtime engine: one OpenAI Realtime session hears, thinks and speaks. RankScope's
 * instructions carry the knowledge chosen for this call's category (it cannot look anything up mid-call),
 * and code checks the transcript afterwards. The outcome is recorded by the model through a tool.
 */
export function createRealtimeEngine(ctx) {
  const { session, transcript, log } = ctx;
  const model = session.engine === 'realtime' && session.model ? session.model : 'gpt-realtime-2.1';
  let socket = null;
  let ready = false;
  let usage = emptyUsage();
  // end_call was called: hang up once this answer is done and has played
  let ending = false;

  const send = (event) => {
    if (socket && ready) socket.send(JSON.stringify(event));
  };

  function onTool(event) {
    let args = {};
    try {
      args = JSON.parse(event.arguments || '{}');
    } catch {
      args = {};
    }
    if (event.name === 'record_outcome') {
      ctx.setOutcome(args);
      send(functionOutput(event.call_id, { ok: true }));
    } else if (event.name === 'end_call') {
      send(functionOutput(event.call_id, { ok: true }));
      ending = true;
    } else {
      send(functionOutput(event.call_id, { ok: false, error: `No tool named ${event.name}` }));
    }
  }

  function onEvent(event) {
    switch (event.type) {
      case 'session.updated':
        if (!ready) {
          ready = true;
          send(greetingResponse(session.greeting));
        }
        break;
      case 'input_audio_buffer.speech_started': {
        transcript.reserve(event.item_id, 'customer');
        const heard = ctx.stopPlayback();
        if (heard) send(truncate(heard.itemId, heard.heardMs));
        break;
      }
      case 'conversation.item.input_audio_transcription.completed':
        transcript.fill(event.item_id, 'customer', event.transcript);
        break;
      case 'response.output_audio.delta':
        transcript.reserve(event.item_id, 'agent');
        ctx.play(event.item_id, Buffer.from(event.delta, 'base64'));
        break;
      case 'response.output_audio.done':
        ctx.playDone(event.item_id);
        break;
      case 'response.output_audio_transcript.done':
        transcript.fill(event.item_id, 'agent', event.transcript);
        break;
      case 'response.function_call_arguments.done':
        onTool(event);
        break;
      case 'response.done':
        usage = addUsage(usage, event.response?.usage);
        if (ending) ctx.endCall();
        break;
      case 'error':
        log.warn?.(`call ${session.callId}: realtime error: ${event.error?.message ?? JSON.stringify(event.error)}`);
        break;
      default:
        break;
    }
  }

  return {
    name: 'realtime',
    start() {
      socket = ctx.connect(realtimeUrl(model), { authorization: `Bearer ${ctx.keys.openai}` });
      socket.on('open', () => socket.send(JSON.stringify(sessionUpdate({ model, instructions: session.instructions, voice: ctx.voice }))));
      socket.on('message', (raw) => {
        try {
          onEvent(JSON.parse(raw.toString()));
        } catch (err) {
          log.warn?.(`call ${session.callId}: could not read a realtime event: ${err.message}`);
        }
      });
      socket.on('close', () => ctx.hangUp('engine closed'));
      socket.on('error', (err) => log.error?.(`call ${session.callId}: realtime connection error: ${err.message}`));
    },
    // Audio before the session is ready is dropped, not queued: a second of line noise must not start a turn
    onMedia(payload) {
      send(appendAudio(payload));
    },
    wrapUp() {
      send(wrapUpResponse());
    },
    close() {
      try {
        socket?.removeAllListeners?.('close');
        socket?.close();
      } catch {
        // Already closed
      }
    },
    costUsd: () => costUsd(model, usage),
  };
}
