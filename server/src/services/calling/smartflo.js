import { config } from '../../config/index.js';

/**
 * Tata Smartflo: places one outbound call through the Click-to-Call Support API.
 *
 * The API key decides where the answered call goes; ours is created with the VOICE Bot as its
 * destination, so Smartflo rings the customer and streams the call to the voice agent (no staff phone).
 * The API is asynchronous: success means "queued", and how the call ended comes later by webhook.
 *
 * Docs: https://docs.smartflo.tatatelebusiness.com/reference/v1click_to_call_support
 */

const ENDPOINT = 'https://api-smartflo.tatateleservices.com/v1/click_to_call_support';
const TIMEOUT_MS = 15_000;

export const isSmartfloConfigured = () => Boolean(config.calling.smartfloToken && config.calling.smartfloApiKey);

/** Smartflo's custom identifier values must be alphanumeric: a UUID without its dashes. Pure. */
export const compactId = (id) => String(id ?? '').replace(/[^A-Za-z0-9]/g, '');

/** The request body for one call. Pure apart from config. */
export function callRequest({ phone, callId, siteId, ringSeconds, maxCallSeconds }) {
  return {
    customer_number: phone,
    api_key: config.calling.smartfloApiKey,
    async: 1,
    customer_ring_timeout: ringSeconds,
    call_timeout: maxCallSeconds,
    ...(config.calling.callerId ? { caller_id: config.calling.callerId } : {}),
    custom_identifier: { rscall: compactId(callId), rssite: compactId(siteId) },
  };
}

/**
 * Places the call. Returns `{ ok: true, refId }`, or `{ ok: false, error, ambiguous }`.
 *
 * `ambiguous` is true when the call may have been placed anyway (a timeout, a 5xx, a dropped connection):
 * those are never retried automatically, because the person's phone may already be ringing.
 */
export async function placeCall(input, { fetchImpl = fetch } = {}) {
  if (!isSmartfloConfigured()) return { ok: false, ambiguous: false, error: 'Smartflo is not set up (Settings → AI calling: API token and Click-to-Call Support key).' };
  let res;
  try {
    res = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: { authorization: `Bearer ${config.calling.smartfloToken}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(callRequest(input)),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    return { ok: false, ambiguous: true, error: `Smartflo did not answer (${err.cause?.code ?? err.name}). The call may or may not have been placed.` };
  }
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  if (res.ok && json?.success !== false && json?.ref_id) return { ok: true, refId: String(json.ref_id) };
  if (res.status >= 500) return { ok: false, ambiguous: true, error: `Smartflo answered ${res.status}. The call may or may not have been placed.` };
  // A 4xx (or a 200 that says success: false) is a clear refusal: nothing was dialled
  const message =
    json?.message ??
    (json && typeof json === 'object' ? Object.values(json).flat().filter((value) => typeof value === 'string').join(' ') : '') ??
    '';
  const hint = res.status === 401 || res.status === 403 ? ' Check the Smartflo API token in Settings → AI calling.' : '';
  return { ok: false, ambiguous: false, error: `Smartflo refused the call (${res.status}): ${message || text.slice(0, 200) || 'no reason given'}.${hint}` };
}
