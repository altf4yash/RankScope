/**
 * What one realtime call cost, from the usage OpenAI reports after each answer. Pure.
 *
 * Prices are USD per million tokens, as published for the GA realtime models (checked 2026-10-12). Audio
 * dominates; cached input is what a long call's earlier turns cost on every new answer.
 */
export const PRICES = {
  'gpt-realtime-2.1': { audioIn: 32, audioOut: 64, textIn: 4, textOut: 24, cachedIn: 0.4 },
  // Only the mini's audio prices were in what we checked; its text and cached prices are the flagship's,
  // so the estimate errs high rather than low
  'gpt-realtime-2.1-mini': { audioIn: 10, audioOut: 20, textIn: 4, textOut: 24, cachedIn: 0.4 },
};

const priceFor = (model) => PRICES[model] ?? PRICES[Object.keys(PRICES).find((key) => String(model).startsWith(key))] ?? PRICES['gpt-realtime-2.1'];

/** Adds one `response.done` usage block to a running total. */
export function addUsage(total, usage = {}) {
  const input = usage.input_token_details ?? {};
  const output = usage.output_token_details ?? {};
  const cached = Number(input.cached_tokens ?? 0);
  const cachedDetails = input.cached_tokens_details ?? {};
  const cachedAudio = Number(cachedDetails.audio_tokens ?? 0);
  const cachedText = Number(cachedDetails.text_tokens ?? Math.max(0, cached - cachedAudio));
  return {
    audioIn: total.audioIn + Math.max(0, Number(input.audio_tokens ?? 0) - cachedAudio),
    textIn: total.textIn + Math.max(0, Number(input.text_tokens ?? 0) - cachedText),
    cachedIn: total.cachedIn + cached,
    audioOut: total.audioOut + Number(output.audio_tokens ?? 0),
    textOut: total.textOut + Number(output.text_tokens ?? 0),
  };
}

export const emptyUsage = () => ({ audioIn: 0, textIn: 0, cachedIn: 0, audioOut: 0, textOut: 0 });

/** The total in USD, to four decimals. */
export function costUsd(model, usage) {
  const price = priceFor(model);
  const dollars = Object.entries(usage).reduce((sum, [kind, tokens]) => sum + (tokens * (price[kind] ?? 0)) / 1_000_000, 0);
  return Number(dollars.toFixed(4));
}
