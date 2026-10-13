/**
 * Claude, over the Messages API with plain fetch (the project uses no vendor SDKs). Streaming for the
 * spoken answer, so the first sentence can be spoken while the rest is written.
 */

const ENDPOINT = 'https://api.anthropic.com/v1/messages';
const VERSION = '2023-06-01';

/** USD per million tokens (input, output), for the models the setting offers. */
export const CLAUDE_PRICES = {
  'claude-haiku-4-5': [1, 5],
  'claude-sonnet-5-5': [2, 10],
};
export const claudeCost = (model, input, output) => {
  const [inPrice, outPrice] = CLAUDE_PRICES[model] ?? CLAUDE_PRICES['claude-haiku-4-5'];
  return (input * inPrice + output * outPrice) / 1_000_000;
};

/**
 * Streams one answer. Calls `onText(delta)` as text arrives; resolves with `{ text, inputTokens, outputTokens }`.
 * `signal` aborts it (the person started talking).
 */
export async function streamAnswer({ apiKey, model, system, messages, maxTokens = 300, onText, signal, fetchImpl = fetch }) {
  const res = await fetchImpl(ENDPOINT, {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': VERSION, 'content-type': 'application/json' },
    body: JSON.stringify({ model, max_tokens: maxTokens, system, messages, stream: true }),
    signal,
  });
  if (!res.ok) throw new Error(`Claude answered ${res.status}: ${(await res.text()).slice(0, 300)}`);

  const decoder = new TextDecoder();
  let pending = '';
  let text = '';
  let inputTokens = 0;
  let outputTokens = 0;
  for await (const chunk of res.body) {
    pending += decoder.decode(chunk, { stream: true });
    let end;
    while ((end = pending.indexOf('\n\n')) >= 0) {
      const block = pending.slice(0, end);
      pending = pending.slice(end + 2);
      const data = block.split('\n').find((line) => line.startsWith('data:'))?.slice(5).trim();
      if (!data) continue;
      let event;
      try {
        event = JSON.parse(data);
      } catch {
        continue;
      }
      if (event.type === 'message_start') inputTokens = event.message?.usage?.input_tokens ?? 0;
      else if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
        text += event.delta.text;
        onText?.(event.delta.text);
      } else if (event.type === 'message_delta') outputTokens = event.usage?.output_tokens ?? outputTokens;
      else if (event.type === 'error') throw new Error(`Claude stream error: ${event.error?.message ?? 'unknown'}`);
    }
  }
  return { text, inputTokens, outputTokens };
}

/** One short answer, not streamed (the call's outcome at the end). */
export async function complete({ apiKey, model, system, messages, maxTokens = 400, fetchImpl = fetch }) {
  const res = await fetchImpl(ENDPOINT, {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': VERSION, 'content-type': 'application/json' },
    body: JSON.stringify({ model, max_tokens: maxTokens, system, messages }),
    signal: AbortSignal.timeout(20_000),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`Claude answered ${res.status}: ${json?.error?.message ?? 'no reason given'}`);
  return {
    text: (json?.content ?? []).filter((block) => block.type === 'text').map((block) => block.text).join(''),
    inputTokens: json?.usage?.input_tokens ?? 0,
    outputTokens: json?.usage?.output_tokens ?? 0,
  };
}
