import { config } from '../../config/index.js';

/**
 * Asks Perplexity a question the way a user would: no system prompt, no JSON schema, plain question in,
 * answer and sources out. Anything we added to the request would change the answer we are trying to
 * measure. Only the market is set, because an Indian user asking about insurance gets Indian sources.
 *
 * Deliberately separate from `ai/aiClient.js`: this must hit Perplexity whatever AI_PROVIDER says,
 * since the thing being measured is Perplexity's own citations.
 */

const URL = 'https://api.perplexity.ai/chat/completions';

export const engineName = () => `perplexity/${config.visibility.model}`;
export const isEngineConfigured = () => Boolean(config.ai.perplexity.apiKey);

export class EngineError extends Error {
  constructor(message, { status = null, retryable = false, retryAfterMs = null } = {}) {
    super(message);
    this.status = status;
    this.retryable = retryable;
    this.retryAfterMs = retryAfterMs;
  }
}

async function once(query) {
  let res;
  try {
    res = await fetch(URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.ai.perplexity.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: config.visibility.model,
        messages: [{ role: 'user', content: query }],
        web_search_options: { user_location: { country: config.visibility.country } },
      }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch (err) {
    throw new EngineError(err.name === 'TimeoutError' ? 'Perplexity did not answer within 60s' : err.message, { retryable: true });
  }

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = body.error?.message ?? `HTTP ${res.status}`;
    if (res.status === 401) throw new EngineError('Perplexity rejected the API key (PERPLEXITY_API_KEY)', { status: 401 });
    const retryAfter = Number(res.headers.get('retry-after'));
    throw new EngineError(`Perplexity ${res.status}: ${detail}`, {
      status: res.status,
      retryable: res.status === 429 || res.status >= 500,
      retryAfterMs: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : null,
    });
  }

  const answer = body.choices?.[0]?.message?.content ?? '';
  // `search_results` carries titles and dates; older responses only had the bare `citations` URL list
  const sources = (body.search_results ?? (body.citations ?? []).map((url) => ({ url }))).map((source) => ({
    url: source.url,
    title: source.title ?? null,
    date: source.date ?? null,
  }));
  return { answer, sources, costUsd: body.usage?.cost?.total_cost ?? null };
}

// Waits before retry 1, 2 and 3. The first live sweep lost 4 of 22 questions to 429s with a single
// 2–4s retry: Perplexity's per-minute limiter needs longer than that to clear.
const BACKOFF_MS = [3000, 8000, 20000];

/** One question, retrying rate limits and server errors with backoff (the server's Retry-After wins). */
export async function ask(query) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await once(query);
    } catch (err) {
      if (!err.retryable || attempt >= BACKOFF_MS.length) throw err;
      const wait = err.retryAfterMs ?? BACKOFF_MS[attempt] * (0.75 + Math.random() * 0.5);
      await new Promise((resolve) => setTimeout(resolve, Math.min(wait, 30_000)));
    }
  }
}
