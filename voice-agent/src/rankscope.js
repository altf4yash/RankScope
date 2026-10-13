/**
 * RankScope's voice hooks: where a call's instructions come from and where its result goes.
 *
 *   POST {RANKSCOPE_VOICE_URL}/session   { callId?, customerNumber, direction, streamSid } → instructions, greeting, engine
 *   POST {RANKSCOPE_VOICE_URL}/lookup    { callId, query } → passages (the pipeline engine)
 *   POST {RANKSCOPE_VOICE_URL}/result    { callId, transcript, outcome, summary, language, durationSeconds, costUsd, engine }
 *
 * Every request carries the shared token in X-RankScope-Agent-Token.
 */

const TIMEOUT_MS = 8_000;

export function rankscopeClient({ baseUrl, token, fetchImpl = fetch }) {
  // The voice URL is one site's (…/api/hooks/voice/<site id>); a call whose custom fields name another site
  // is sent to that site's hooks on the same server
  const urlFor = (kind, siteId) => {
    const base = String(baseUrl ?? '').replace(/\/+$/, '');
    return siteId ? `${base.replace(/\/[^/]+$/, `/${siteId}`)}/${kind}` : `${base}/${kind}`;
  };

  async function post(kind, body, siteId) {
    if (!baseUrl || !token) throw new Error('RANKSCOPE_VOICE_URL and RANKSCOPE_AGENT_TOKEN must be set.');
    const res = await fetchImpl(urlFor(kind, siteId), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-rankscope-agent-token': token },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    if (!res.ok) throw new Error(`RankScope answered ${res.status} to ${kind}: ${json?.error ?? json?.message ?? text.slice(0, 200)}`);
    return json;
  }

  return {
    session: (body, siteId) => post('session', body, siteId),
    lookup: (body, siteId) => post('lookup', body, siteId),
    result: (body, siteId) => post('result', body, siteId),
  };
}
