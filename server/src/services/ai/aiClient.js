import { config } from '../../config/index.js';
import { logger } from '../../utils/logger.js';
import { AiProviderError, PROVIDERS, PROVIDER_NAMES } from './providers.js';
import { costOf, recordAiSpend } from './spend.js';

/**
 * Thin, provider-agnostic wrapper: timeout, bounded retries with jittered backoff, and JSON parsing.
 * Callers get a parsed object or an AiProviderError — never a half-parsed response.
 */

const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 30000;

/**
 * A 429 asking for a long wait is a quota window, not a blip. Retrying inside that window spends
 * another request and makes the next attempt likelier to fail, so past this ceiling we stop and
 * answer deterministically instead. Short hints (a burst limit clearing in a second) are still worth waiting out.
 */
const QUOTA_WAIT_CEILING_MS = 15000;

const worthRetrying = (error, waitMs) => error.retryable && !(error.status === 429 && waitMs > QUOTA_WAIT_CEILING_MS);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The provider's own retry hint wins when it sends one — a rate limiter knows its window, and guessing
 * shorter just burns another request. Otherwise exponential with full jitter, so parallel agents
 * retrying the same 503 don't stampede back together.
 */
function backoffFor(attempt, error) {
  if (error?.retryAfterMs != null) return Math.min(MAX_BACKOFF_MS, error.retryAfterMs + 250);
  return Math.round(Math.random() * Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** attempt));
}

/**
 * The configured provider's settings, or null when it has no key.
 *
 * `name` overrides AI_PROVIDER for one purpose. Trend research uses it to ask a search-grounded engine
 * whatever the default provider is, because trends from a model without live search are guesses.
 */
export function activeProvider(name = config.ai.provider) {
  const provider = PROVIDERS[name];
  if (!provider) {
    logger.warn(`Unknown AI_PROVIDER "${name}" (expected ${PROVIDER_NAMES.join(', ')})`);
    return null;
  }
  const settings = config.ai[name];
  if (!settings?.apiKey) return null;
  return { provider, name, model: settings.model, apiKey: settings.apiKey };
}

/**
 * Whether the active provider grounds its answers in live web search. Prompts use this: a grounded
 * model should be told to cite the figures it just looked up, and a non-grounded one must not be,
 * because inviting it to produce statistics it cannot verify is how you get fabricated numbers.
 */
export const isGrounded = () => Boolean(activeProvider()?.provider.grounded);

/** Whether a specific provider has a key, for a caller that needs that one and no other. */
export const isProviderConfigured = (name) => activeProvider(name) != null;

/**
 * For a job that must not research while it writes (the toolkit, the final check): when the default
 * provider searches the web (Perplexity), the first of these that has a key, else null (use the default,
 * with the code's name and figure guards). Null too when the default does not search.
 */
export const NON_SEARCHING = ['anthropic', 'openai', 'gemini'];
export function nonSearchingProvider() {
  if (!isGrounded()) return null;
  return NON_SEARCHING.find((name) => isProviderConfigured(name)) ?? null;
}

/**
 * For a job that reads an image (the check of an AI-drawn design): the default provider when it can see,
 * else the first of these with a key, else null (the job cannot run). Perplexity reads no images.
 */
export const SEEING = ['gemini', 'anthropic', 'openai'];
export function visionProvider() {
  if (activeProvider()?.provider.vision) return config.ai.provider;
  return SEEING.find((name) => isProviderConfigured(name)) ?? null;
}

/**
 * Which provider and model each kind of job uses right now, for the App settings screen. Worked out with
 * the same functions the jobs call, so the screen cannot describe a choice the code does not make.
 */
export function aiRouting() {
  const describe = (name) => {
    const active = activeProvider(name);
    return { provider: name, model: active?.model ?? config.ai[name]?.model ?? null, ready: Boolean(active) };
  };
  const main = describe(config.ai.provider);
  const careful = nonSearchingProvider();
  return {
    main,
    // Trends and AI visibility: always Perplexity (live search is the point)
    search: { ...describe('perplexity'), visibilityModel: config.visibility.model },
    // Tools and the final check: away from a searching model when another key exists
    careful: careful ? describe(careful) : { ...main, fallback: isGrounded() },
  };
}

/** Whether an AI call can be attempted at all. False means every caller should fall back. */
export const isAiConfigured = () => activeProvider() != null;

/** Human-readable provider/model for logs and API responses, without leaking the key. */
export function aiDescription() {
  const active = activeProvider();
  return active ? { provider: active.name, model: active.model } : { provider: config.ai.provider, model: null };
}

/**
 * Sends one prompt and returns the parsed JSON it produced.
 *
 * @param {object} options
 * @param {string} options.system    role/instruction text
 * @param {string} options.prompt    the user turn (our digest, serialized)
 * @param {object} options.schema    JSON Schema the output must match
 * @param {string} [options.label]   what this call is, for log lines
 * @param {string} [options.provider] a provider name to use instead of AI_PROVIDER, for this call only
 * @param {object} [options.spend]   `{ siteId, feature, entityType?, entityId? }` for the spend ledger; every
 *                                    charged attempt is recorded, a retried unusable answer included
 * @param {object[]} [options.images] `[{ mediaType, data }]` (base64) sent with the prompt; needs a provider
 *                                    that reads images (`visionProvider()`)
 * @returns {Promise<{ data: object, usage: object|null, model: string, provider: string }>}
 * @throws {AiProviderError} when unconfigured, out of retries, timed out, or the JSON is unusable
 */
export async function generateJson({ system, prompt, schema, label = 'ai', provider = null, spend = null, images = [] }) {
  const active = activeProvider(provider ?? config.ai.provider);
  if (!active) throw new AiProviderError(`No API key for AI provider "${provider ?? config.ai.provider}"`);

  const { maxRetries, timeoutMs, budgetMs } = config.ai;
  // Someone is watching a spinner. Past this point a deterministic answer now beats a better one later,
  // and on a per-minute quota each extra retry spends another request that makes the next one likelier to fail.
  const deadline = Date.now() + budgetMs;
  let lastError;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const startedAt = Date.now();

    try {
      const { text, usage, sources } = await active.provider.generate({
        apiKey: active.apiKey,
        model: active.model,
        system,
        prompt,
        schema,
        signal: controller.signal,
        images,
      });
      // Charged once the provider answered, whether or not the answer is usable
      await recordAiSpend({ ...spend, label, provider: active.name, model: active.model }, costOf(usage));

      let data;
      try {
        data = JSON.parse(text);
      } catch {
        // A schema-constrained response should always parse; treat a malformed one as worth one more try
        throw new AiProviderError(`${label}: provider returned unparseable JSON`, { retryable: true });
      }

      logger.info(`${label}: ${active.name}/${active.model} ok in ${Date.now() - startedAt}ms`);
      return { data, usage, sources: sources ?? null, model: active.model, provider: active.name };
    } catch (err) {
      lastError = normalizeError(err, label);
      const waitMs = backoffFor(attempt, lastError);
      const outOfBudget = Date.now() + waitMs > deadline;
      const canRetry = worthRetrying(lastError, waitMs) && attempt < maxRetries && !outOfBudget;
      let why = '';
      if (outOfBudget) why = `, giving up (a ${waitMs}ms wait exceeds the ${budgetMs}ms budget)`;
      else if (lastError.status === 429 && waitMs > QUOTA_WAIT_CEILING_MS) {
        why = `, giving up (rate limited for ${Math.round(waitMs / 1000)}s; retrying would spend more quota)`;
      }
      logger.warn(
        `${label}: attempt ${attempt + 1}/${maxRetries + 1} failed — ${lastError.message}${canRetry ? `, retrying in ${waitMs}ms` : why}`,
      );
      if (!canRetry) break;
      await sleep(waitMs);
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError;
}

/** Aborts and transport failures are worth retrying; everything else keeps the adapter's own verdict. */
function normalizeError(err, label) {
  if (err instanceof AiProviderError) return err;
  if (err.name === 'AbortError' || err.name === 'TimeoutError') {
    return new AiProviderError(`${label}: timed out after ${config.ai.timeoutMs}ms`, { retryable: true });
  }
  return new AiProviderError(`${label}: ${err.message}`, { retryable: true });
}

export { AiProviderError };
