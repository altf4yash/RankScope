import { config } from '../../config/index.js';
import { OUTCOMES } from './rules.js';

/**
 * Muktam AI (agents.muktam.online): a hosted voice agent that dials and talks on its own number. With the
 * engine set to `muktam`, RankScope still decides who is called and when (hours, duplicates, retries);
 * Muktam only places the call, and its Webhook node posts the result back to `/api/hooks/calling/:siteId/muktam`.
 *
 * Start a call: POST {BASE}/api/v1/public/agent/{agent id}, header X-API-Key, body
 * `{ phone_number: "+91…", initial_context: { … } }` → `{ status: "initiated", workflow_run_id, workflow_run_name }`.
 * The agent's prompts read the context as {{customer_name}}, {{insurance_type}}; the Webhook node reads
 * {{initial_context.call_id}} back, which is how a result finds its call.
 */

const BASE = 'https://base-api.muktam.online';
const TIMEOUT_MS = 15_000;

export const isMuktamConfigured = () => Boolean(config.calling.muktamApiKey && config.calling.muktamAgentId);

/** The request body for one call. Pure. */
export function muktamRequest({ phone, callId, name, category }) {
  const digits = String(phone ?? '').replace(/\D/g, '');
  return {
    phone_number: `+91${digits.slice(-10)}`,
    initial_context: {
      call_id: String(callId),
      customer_name: name || '',
      insurance_type: category || '',
    },
  };
}

/**
 * Places the call. Returns `{ ok: true, refId }` (Muktam's workflow run id), or `{ ok: false, error, ambiguous }`;
 * `ambiguous` when the call may have been placed anyway (a timeout, a 5xx), which is never retried automatically.
 */
export async function placeMuktamCall(input, { fetchImpl = fetch } = {}) {
  if (!isMuktamConfigured()) return { ok: false, ambiguous: false, error: 'Muktam is not set up (Settings → AI calling: Muktam API key and agent ID).' };
  let res;
  try {
    res = await fetchImpl(`${BASE}/api/v1/public/agent/${encodeURIComponent(config.calling.muktamAgentId)}`, {
      method: 'POST',
      headers: { 'x-api-key': config.calling.muktamApiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(muktamRequest(input)),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    return { ok: false, ambiguous: true, error: `Muktam did not answer (${err.cause?.code ?? err.name}). The call may or may not have been placed.` };
  }
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  if (res.ok && json?.workflow_run_id != null) return { ok: true, refId: String(json.workflow_run_id) };
  if (res.status >= 500) return { ok: false, ambiguous: true, error: `Muktam answered ${res.status}. The call may or may not have been placed.` };
  const detail = typeof json?.detail === 'string' ? json.detail : json?.message ?? text.slice(0, 200);
  const hint = res.status === 401 || res.status === 403 ? ' Check the Muktam API key in Settings → AI calling.' : '';
  return { ok: false, ambiguous: false, error: `Muktam refused the call (${res.status}): ${detail || 'no reason given'}.${hint}` };
}

/** Muktam's outcome words → ours; the agent is asked for ours, these cover the wording it may use instead. */
const OUTCOME_ALIASES = {
  callback_requested: 'callback',
  call_back: 'callback',
  do_not_call: 'not_interested',
  dnc: 'not_interested',
  wants_human: 'needs_human',
  human: 'needs_human',
};

const text = (value, max = 2000) => {
  const clean = String(value ?? '').trim();
  // A Webhook-node variable with no value can arrive as its own placeholder
  return clean && !/^\{\{.*\}\}$/.test(clean) ? clean.slice(0, max) : '';
};
const number = (value) => {
  const n = Number(String(value ?? '').trim());
  return String(value ?? '').trim() !== '' && Number.isFinite(n) ? n : null;
};

/**
 * The Webhook node's post, whatever survived of it, as one shape. Every value arrives as a string (the
 * node's payload is quoted). `answered` is false when nothing was said: no outcome, no summary and no
 * duration, which is how an unanswered call reaches us. Pure.
 */
export function parseMuktamResult(body = {}) {
  const raw = text(body.outcome, 40).toLowerCase().replace(/[\s-]+/g, '_');
  const outcome = OUTCOMES.includes(raw) ? raw : OUTCOME_ALIASES[raw] ?? null;
  const summary = text(body.summary) || text(body.qa_summary);
  const callbackTime = text(body.callback_time, 200);
  const durationSeconds = number(body.duration);
  const tags = text(body.qa_tags, 1000).split(',').map((tag) => tag.trim().toUpperCase()).filter(Boolean);
  return {
    callId: text(body.call_id, 100) || null,
    runId: text(body.run_id, 100) || null,
    outcome,
    summary: summary || null,
    callbackTime: callbackTime || null,
    category: text(body.insurance_type, 80).toLowerCase() || null,
    durationSeconds: durationSeconds == null ? null : Math.round(durationSeconds),
    recordingUrl: text(body.recording_url, 1000) || null,
    transcriptUrl: text(body.transcript_url, 1000) || null,
    qaScore: number(body.qa_score),
    sentiment: text(body.sentiment, 20).toLowerCase() || null,
    tags,
    answered: Boolean(outcome && outcome !== 'no_conversation') || Boolean(summary) || (durationSeconds ?? 0) > 0,
  };
}

/** The QA tags that mean a rule was broken, as the Calls screen's checks (the `checks.js` shape, no line). Pure. */
const RULE_TAGS = {
  ASSISTANT_GAVE_PRICE: 'Quoted a price, premium or discount.',
  ASSISTANT_PROMISED_CLAIM: 'Promised a claim would be paid or a policy approved.',
  ASSISTANT_ASKED_SENSITIVE_DATA: 'Asked for PAN, Aadhaar, bank or card details, or an OTP.',
  ASSISTANT_DENIED_AI: 'Did not clearly say it is an AI when asked.',
  ASSISTANT_ANSWERED_WITHOUT_KNOWLEDGE: 'Answered with something that is not in the knowledge documents.',
};
export const flagsFromTags = (tags = []) =>
  tags.filter((tag) => RULE_TAGS[tag]).map((tag) => ({ code: tag.toLowerCase().replace(/_/g, '-'), detail: `Muktam's QA: ${RULE_TAGS[tag]}`, turn: null }));

/** What the Webhook node's Payload tab should hold. Shown on Calling → Setup. */
export const MUKTAM_PAYLOAD = {
  call_id: '{{initial_context.call_id}}',
  run_id: '{{workflow_run_id}}',
  outcome: '{{gathered_context.outcome}}',
  insurance_type: '{{gathered_context.insurance_type}}',
  callback_time: '{{gathered_context.callback_time}}',
  summary: '{{gathered_context.summary}}',
  qa_summary: '{{qa_node_1_summary}}',
  qa_tags: '{{qa_all_tags}}',
  qa_score: '{{qa_overall_score}}',
  sentiment: '{{qa_overall_sentiment}}',
  duration: '{{cost_info.call_duration_seconds}}',
  recording_url: '{{recording_url}}',
  transcript_url: '{{transcript_url}}',
};
