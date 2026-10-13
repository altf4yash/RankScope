/**
 * The realtime engine's messages to OpenAI Realtime (GA). Pure.
 *
 * Smartflo's audio is G.711 µ-law at 8 kHz and OpenAI accepts and returns exactly that (`audio/pcmu`), so
 * the agent relays bytes: nothing is resampled or re-encoded, which is most of why this engine is fast.
 *
 * Docs: https://developers.openai.com/api/docs/guides/realtime-conversations
 */

export const realtimeUrl = (model) => `wss://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`;

/**
 * What the agent is told on top of RankScope's instructions: how to use its two tools. The outcome is
 * recorded by the model through a tool, not guessed afterwards, and the call ends only after it says goodbye.
 */
export const TOOL_RULES = [
  '',
  'TOOLS',
  '- Before the call ends, call record_outcome once with what happened.',
  '- When the conversation is over, say a short goodbye first, then call end_call.',
  '- If the person is silent or the line is bad for a long time, say you will have an advisor call back, then end the call.',
].join('\n');

export const TOOLS = [
  {
    type: 'function',
    name: 'record_outcome',
    description: 'Record how the call went, for the team. Call once, near the end.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['outcome', 'summary', 'language'],
      properties: {
        outcome: { type: 'string', enum: ['interested', 'callback', 'not_interested', 'wrong_number', 'needs_human', 'no_conversation'] },
        summary: { type: 'string', description: 'Two or three sentences: what they need, for whom, and the agreed next step with its time.' },
        language: { type: 'string', description: 'The main language spoken, e.g. Hindi, English, Hinglish, Marathi.' },
        callbackAt: { type: 'string', description: 'When they asked to be called back, as they said it; empty if not asked.' },
      },
    },
  },
  {
    type: 'function',
    name: 'end_call',
    description: 'Hang up. Only after saying goodbye.',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
  },
];

/** The session: µ-law both ways, server-side turn detection that lets the person interrupt, transcripts on. */
export function sessionUpdate({ model, instructions, voice = 'marin' }) {
  return {
    type: 'session.update',
    session: {
      type: 'realtime',
      model,
      output_modalities: ['audio'],
      instructions: `${instructions}\n${TOOL_RULES}`,
      audio: {
        input: {
          format: { type: 'audio/pcmu' },
          transcription: { model: 'gpt-4o-mini-transcribe' },
          turn_detection: { type: 'server_vad', threshold: 0.5, prefix_padding_ms: 300, silence_duration_ms: 600, create_response: true, interrupt_response: true },
        },
        output: { format: { type: 'audio/pcmu' }, voice },
      },
      tools: TOOLS,
      tool_choice: 'auto',
    },
  };
}

/** The first words, said exactly: the greeting comes from RankScope and already says it is an AI assistant. */
export const greetingResponse = (greeting) => ({
  type: 'response.create',
  response: { instructions: `Say exactly this, in English, then stop and listen: "${greeting}"` },
});

/** Near the time limit: a polite close, then the call ends. */
export const wrapUpResponse = () => ({
  type: 'response.create',
  response: { instructions: 'The call has reached its time limit. Briefly say that an advisor will follow up, say goodbye, call record_outcome, then call end_call.' },
});

export const functionOutput = (callId, output) => ({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: callId, output: JSON.stringify(output) } });

/** Cuts the agent's last answer at what the person actually heard, so the model knows where it was interrupted. */
export const truncate = (itemId, audioEndMs) => ({ type: 'conversation.item.truncate', item_id: itemId, content_index: 0, audio_end_ms: Math.max(0, Math.round(audioEndMs)) });

export const appendAudio = (base64) => ({ type: 'input_audio_buffer.append', audio: base64 });
