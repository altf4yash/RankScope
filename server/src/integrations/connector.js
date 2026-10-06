/**
 * The contract every publishing connector meets, and the error they all throw.
 *
 * The publishing engine knows only this interface. Everything specific to a service — how it is
 * connected, its idea of an "account" or a "network" — stays inside that connector's folder, so adding
 * a direct platform API later touches nothing outside `integrations/`. (Zoho Social and Zapier
 * connectors were built in M4/M5 and removed once n8n became the one route; see git history.)
 *
 * A connector is a plain object:
 *
 *   id, label
 *   capabilities  { tokenAuth, channels, schedule, publishNow, cancel, status, media: ['image', …], metrics }
 *                 The engine asks, never assumes: a connector that cannot cancel is never asked to.
 *                 `schedule` means the service holds the time; without it the engine holds the post
 *                 and publishes it when due.
 *   supports(piece, channel) → { ok: true } | { ok: false, reason }
 *                 Can this connector post this piece to this channel (format, media, length)?
 *
 *   With `tokenAuth` (connected from a form, checked before anything is saved):
 *   prepareConnection(body) → { credentials, settings }   throws on bad input
 *   verify({ credentials, settings, siteId, … }) → { accountLabel }
 *
 *   listChannels(context) → [{ externalId, network, platform, name, details }]
 *   schedule(context, post) → { externalId, url?, state: 'scheduled' }
 *   publishNow(context, post) → { externalId, url?, state: 'published' | 'pending' }
 *   cancel(context, externalId) → void
 *   status(context, externalId) → { state: 'scheduled' | 'pending' | 'published' | 'failed', url?, error? }
 *
 * `context` is `{ credentials, settings, siteId, siteDomain, siteName, saveCredentials }`. `credentials` are opened from
 * the vault for this one call and must not be logged, returned or stored anywhere else;
 * `saveCredentials(next)` re-seals them after a token refresh.
 *
 * `post` is `{ idempotencyKey, text, title, media, hashtags, platform, format, channel, publishAt }`.
 */

/**
 * A failure talking to a service.
 *
 * `retryable` is only true when the service certainly did not act — a 429, a 503, a connection that
 * never opened. A timeout or a 500 is *ambiguous*: the post may exist. Retrying those automatically
 * is how a brand posts the same thing twice, so they are not retried without a person looking first.
 */
export class ConnectorError extends Error {
  constructor(message, { retryable = false, ambiguous = false, status = null, code = null, details = null } = {}) {
    super(message);
    this.name = 'ConnectorError';
    this.retryable = retryable;
    this.ambiguous = ambiguous;
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Classifies an HTTP status the way every connector should. Pure. */
export function classifyStatus(status) {
  if (status === 429 || status === 503 || status === 502 || status === 504) return { retryable: true, ambiguous: false };
  if (status >= 500) return { retryable: false, ambiguous: true };
  return { retryable: false, ambiguous: false };
}

/** Classifies a thrown fetch error: refused before sending is retryable, a timeout is ambiguous. */
export function classifyNetworkError(err) {
  const code = err?.cause?.code ?? err?.code ?? null;
  if (['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET'].includes(code)) {
    // A reset can happen after the request was received; treat it as ambiguous like a timeout
    return code === 'ECONNRESET' ? { retryable: false, ambiguous: true } : { retryable: true, ambiguous: false };
  }
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return { retryable: false, ambiguous: true };
  return { retryable: false, ambiguous: true };
}
