/**
 * One adapter per provider over its REST API, so no vendor SDK is a dependency.
 * Each adapter turns { system, prompt, schema } into a request and the response back into raw JSON text.
 *
 * `schema` is a plain JSON Schema object; every provider here can constrain output to it natively,
 * which is what keeps `JSON.parse` from being a coin flip.
 */

/**
 * Thrown for any provider failure; `retryable` drives the backoff loop in aiClient.
 * `retryAfterMs` carries the provider's own "wait this long" hint, which beats guessing.
 */
export class AiProviderError extends Error {
  constructor(message, { status = null, retryable = false, retryAfterMs = null, quotaScope = null } = {}) {
    super(message);
    this.name = 'AiProviderError';
    this.status = status;
    this.retryable = retryable;
    this.retryAfterMs = retryAfterMs;
    // 'day' | 'minute' | null — a daily quota cannot be waited out inside one request
    this.quotaScope = quotaScope;
  }
}

// 429 = rate limited, 503 = "high demand" (common on Gemini's free tier), 529 = Anthropic overloaded
const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504, 529]);

const isRetryableStatus = (status) => RETRYABLE_STATUS.has(status);

/**
 * How long the provider itself says to wait. Rate limiters know their own windows far better than
 * a backoff curve does — Gemini's free tier, for instance, answers a 429 with an exact retryDelay.
 */
function retryAfterFrom(res, parsed) {
  const header = res.headers.get('retry-after');
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds)) return seconds * 1000;
    const date = Date.parse(header);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }
  // Gemini: error.details[] holds a google.rpc.RetryInfo with retryDelay like "13.79s"
  const retryInfo = parsed?.error?.details?.find((detail) => detail['@type']?.endsWith('RetryInfo'));
  const match = /^([\d.]+)s$/.exec(retryInfo?.retryDelay ?? '');
  return match ? Math.ceil(Number(match[1]) * 1000) : null;
}

/**
 * Which window a 429 belongs to, from Gemini's QuotaFailure violations.
 *
 * This matters because a daily quota still comes back with a short `retryDelay` (13s on the free tier),
 * which is actively misleading: waiting it out cannot help, and each retry spends another of the
 * 20 requests/day the free tier allows.
 */
function quotaScopeFrom(parsed) {
  const failure = parsed?.error?.details?.find((detail) => detail['@type']?.endsWith('QuotaFailure'));
  const ids = (failure?.violations || []).map((violation) => violation.quotaId ?? '').join(' ');
  if (/PerDay/i.test(ids)) return 'day';
  if (/PerMinute/i.test(ids)) return 'minute';
  return null;
}

async function postJson(url, { headers, body, signal }) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal,
  });

  const text = await res.text();
  if (!res.ok) {
    let message = text.slice(0, 300);
    let parsed = null;
    try {
      parsed = JSON.parse(text);
      message = parsed.error?.message || parsed.error?.type || message;
    } catch {
      // keep the raw body
    }
    const quotaScope = quotaScopeFrom(parsed);
    throw new AiProviderError(`${res.status} ${message.split('\n')[0]}`, {
      status: res.status,
      // A daily quota is not a blip to wait out; nothing this request can do will clear it
      retryable: isRetryableStatus(res.status) && quotaScope !== 'day',
      retryAfterMs: retryAfterFrom(res, parsed),
      quotaScope,
    });
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new AiProviderError('Provider returned a non-JSON envelope', { status: res.status, retryable: true });
  }
}

/**
 * The three providers accept overlapping but not identical JSON Schema dialects, so each one
 * gets the schema rewritten to what it will actually accept:
 *   - Gemini follows an OpenAPI 3.0 subset and rejects `additionalProperties`
 *   - OpenAI's `strict` mode demands `additionalProperties: false` and every key listed in `required`
 *   - Anthropic takes ordinary JSON Schema as-is
 * Written once here so agent files can declare one plain schema.
 */
function mapSchema(node, { strip = [], strict = false }) {
  if (Array.isArray(node)) return node.map((item) => mapSchema(item, { strip, strict }));
  if (!node || typeof node !== 'object') return node;

  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (strip.includes(key)) continue;
    out[key] = mapSchema(value, { strip, strict });
  }
  if (strict && out.type === 'object' && out.properties) {
    out.additionalProperties = false;
    out.required = Object.keys(out.properties);
  }
  return out;
}

const forGemini = (schema) => mapSchema(schema, { strip: ['additionalProperties', '$schema'] });
const forOpenai = (schema) => mapSchema(schema, { strip: ['$schema'], strict: true });

/**
 * Pictures sent with the prompt (`images`: `[{ mediaType, data }]`, base64), for a job that reads an image,
 * like checking the words an image model drew. Gemini, Claude and OpenAI take them; each wants its own shape.
 */
const geminiParts = (prompt, images = []) => [...images.map((image) => ({ inline_data: { mime_type: image.mediaType, data: image.data } })), { text: prompt }];
const anthropicContent = (prompt, images = []) =>
  images.length ? [...images.map((image) => ({ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } })), { type: 'text', text: prompt }] : prompt;
const openaiContent = (prompt, images = []) =>
  images.length ? [{ type: 'text', text: prompt }, ...images.map((image) => ({ type: 'image_url', image_url: { url: `data:${image.mediaType};base64,${image.data}` } }))] : prompt;

/**
 * Gemini. `thinkingLevel: 'low'` is deliberate: the input is an already-distilled rule digest, so
 * extended reasoning triples token use and latency for no measurable gain in output quality.
 */
const gemini = {
  name: 'gemini',
  vision: true,
  async generate({ apiKey, model, system, prompt, schema, signal, images = [] }) {
    const data = await postJson(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      headers: { 'x-goog-api-key': apiKey },
      signal,
      body: {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: geminiParts(prompt, images) }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: forGemini(schema),
          thinkingConfig: { thinkingLevel: 'low' },
        },
      },
    });

    const candidate = data.candidates?.[0];
    if (!candidate) throw new AiProviderError('Gemini returned no candidates', { retryable: true });
    if (candidate.finishReason && !['STOP', 'MAX_TOKENS'].includes(candidate.finishReason)) {
      throw new AiProviderError(`Gemini stopped early (${candidate.finishReason})`);
    }
    const text = (candidate.content?.parts || [])
      .map((part) => part.text)
      .filter(Boolean)
      .join('');
    if (!text) throw new AiProviderError('Gemini returned an empty response', { retryable: true });
    return { text, usage: data.usageMetadata ?? null };
  },
};

/** Anthropic. JSON is constrained with a single forced tool call, which is its structured-output path. */
const anthropic = {
  name: 'anthropic',
  vision: true,
  async generate({ apiKey, model, system, prompt, schema, signal, images = [] }) {
    const toolName = 'emit_result';
    const data = await postJson('https://api.anthropic.com/v1/messages', {
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      signal,
      body: {
        model,
        max_tokens: 4096,
        system,
        messages: [{ role: 'user', content: anthropicContent(prompt, images) }],
        tools: [{ name: toolName, description: 'Return the result.', input_schema: schema }],
        tool_choice: { type: 'tool', name: toolName },
      },
    });

    const block = (data.content || []).find((part) => part.type === 'tool_use' && part.name === toolName);
    if (!block) throw new AiProviderError('Claude did not call the result tool', { retryable: true });
    return { text: JSON.stringify(block.input), usage: data.usage ?? null };
  },
};

/** OpenAI, via chat completions with a strict JSON schema response format. */
const openai = {
  name: 'openai',
  vision: true,
  async generate({ apiKey, model, system, prompt, schema, signal, images = [] }) {
    const data = await postJson('https://api.openai.com/v1/chat/completions', {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal,
      body: {
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: openaiContent(prompt, images) },
        ],
        response_format: { type: 'json_schema', json_schema: { name: 'result', schema: forOpenai(schema), strict: true } },
      },
    });

    const text = data.choices?.[0]?.message?.content;
    if (!text) throw new AiProviderError('OpenAI returned an empty response', { retryable: true });
    return { text, usage: data.usage ?? null };
  },
};

/**
 * Perplexity, whose API is OpenAI-shaped, so this is the OpenAI adapter with a different base URL.
 *
 * What makes it different from the other three: Sonar models are search-grounded, so every answer is
 * backed by live web results and the response carries `search_results`. That is worth real money for
 * content generation — `prompts.js` forbids inventing statistics, and `geo/rules.js` grades whether a
 * page cites authoritative sources — but it is wasted on the Phase 4 audit agents, which reason over a
 * digest we already hand them and have nothing to search for.
 *
 * Caveat from Perplexity's docs: the first request using a new JSON schema spends 10–30s compiling it,
 * which can exceed AI_TIMEOUT_MS. That cost is per schema, not per call, so it shows up on a cold start
 * and then disappears. Raise AI_TIMEOUT_MS if first runs time out.
 */
const perplexity = {
  name: 'perplexity',
  // Answers are backed by live web search, which `prompts.js` checks before asking for cited figures
  grounded: true,
  async generate({ apiKey, model, system, prompt, schema, signal, images = [] }) {
    if (images.length) throw new AiProviderError('Perplexity does not read images; use Gemini, Claude or OpenAI for this job');
    const data = await postJson('https://api.perplexity.ai/chat/completions', {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal,
      body: {
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: prompt },
        ],
        // Same shape as OpenAI but with no `strict` flag; `name` must be 1-64 alphanumeric characters
        response_format: { type: 'json_schema', json_schema: { name: 'result', schema: forOpenai(schema) } },
      },
    });

    const text = data.choices?.[0]?.message?.content;
    if (!text) throw new AiProviderError('Perplexity returned an empty response', { retryable: true });
    // The sources behind a grounded answer, so callers can surface real citations
    return { text, usage: data.usage ?? null, sources: data.search_results ?? data.citations ?? null };
  },
};

export const PROVIDERS = { gemini, anthropic, openai, perplexity };

export const PROVIDER_NAMES = Object.keys(PROVIDERS);

const MAX_MESSAGE_LENGTH = 140;

/**
 * Turns a provider failure into something safe to show a user: no documentation URLs, no wall of
 * prose, and an HTTP status of ours rather than whatever the provider happened to return.
 *
 * A provider's 400 is our bug, not the caller's, so it must not surface as a 400 from our API.
 *
 * @returns {{ status: number, message: string }}
 */
export function describeProviderError(err) {
  if (err?.quotaScope === 'day') {
    return { status: 429, message: "The AI provider's daily request quota is used up. It resets tomorrow, or you can raise it by enabling billing." };
  }
  if (err?.status === 429) {
    return { status: 429, message: 'The AI provider is rate limiting us. Try again in a minute.' };
  }
  if (err?.status === 401 || err?.status === 403) {
    return { status: 502, message: 'The AI provider rejected the API key. Check it in Settings → AI.' };
  }
  if (err?.status === 503 || err?.status === 529) {
    return { status: 503, message: 'The AI provider is overloaded right now. Try again shortly.' };
  }

  const text = String(err?.message ?? 'Unknown error')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const clipped = text.length > MAX_MESSAGE_LENGTH ? `${text.slice(0, MAX_MESSAGE_LENGTH - 1).trimEnd()}…` : text;
  return { status: 502, message: `The AI provider failed: ${clipped}` };
}
