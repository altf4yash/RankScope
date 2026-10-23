import { config } from '../../config/index.js';
import { assertPublicUrl } from '../../utils/ssrf.js';
import { CALL_LANGUAGES } from './locale.js';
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

/**
 * The request body for one call. Pure. The agent's greeting reads {{customer_name}} and {{intro_line}}
 * (calling/intro.js: why we are calling, from where the enquiry came from); {{insurance_type}} stays for
 * prompts that use it, {{call_brief}} carries a call purpose, and {{call_id}} comes back in the Webhook node.
 * {{agent_name}} is the name for this call's voice and language, and {{call_language}} the language it opens in
 * (calling/locale.js): Muktam cannot change a voice per call, but it can take both of these.
 */
export function muktamRequest({ phone, callId, name, category, introLine = '', brief = '', language = null, agentName = '' }) {
  const digits = String(phone ?? '').replace(/\D/g, '');
  const code = CALL_LANGUAGES[language] ? language : CALL_LANGUAGES[config.calling.muktamLanguage] ? config.calling.muktamLanguage : 'en';
  return {
    phone_number: `+91${digits.slice(-10)}`,
    // The language Muktam listens for first: the call's own (from the PIN code), else Settings → AI calling;
    // it follows the customer from there
    language: code,
    initial_context: {
      call_id: String(callId),
      customer_name: name || '',
      agent_name: agentName || '',
      call_language: CALL_LANGUAGES[code],
      insurance_type: category || '',
      intro_line: introLine || '',
      // A call purpose's brief (rules.js callBrief), empty for an enquiry: the agent's prompt follows
      // {{call_brief}} when it is set (Calling → Setup says what to add to the prompt)
      call_brief: brief || '',
    },
  };
}

/**
 * Which Muktam agent calls: the male-voice agent (when one is set) for a customer whose name reads as a
 * woman's, the main agent otherwise. Pure apart from config.
 */
export const muktamAgentFor = (voice) => (voice === 'male' && config.calling.muktamAgentIdMale ? config.calling.muktamAgentIdMale : config.calling.muktamAgentId);

/**
 * Places the call. Returns `{ ok: true, refId }` (Muktam's workflow run id), or `{ ok: false, error, ambiguous }`;
 * `ambiguous` when the call may have been placed anyway (a timeout, a 5xx), which is never retried automatically.
 */
export async function placeMuktamCall(input, { fetchImpl = fetch } = {}) {
  if (!isMuktamConfigured()) return { ok: false, ambiguous: false, error: 'Muktam is not set up (Settings → AI calling: Muktam API key and agent ID).' };
  let res;
  try {
    res = await fetchImpl(`${BASE}/api/v1/public/agent/${encodeURIComponent(input.agentId || muktamAgentFor(input.voice))}`, {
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

/**
 * "Nothing to say" in the words an extraction writes it (Muktam asked for "NA" instead of empty fields, since
 * an extraction told it may leave fields empty left every one empty): read as empty, never as a summary or a
 * callback time.
 */
const NOT_GIVEN = /^(n\/?a|none|null|nil|-+|not (applicable|available|mentioned|discussed|given|asked)|no (answer|data|information|info))\.?$/i;

const text = (value, max = 2000) => {
  const clean = String(value ?? '').trim();
  // A Webhook-node variable with no value can arrive as its own placeholder
  return clean && !/^\{\{.*\}\}$/.test(clean) && !NOT_GIVEN.test(clean) ? clean.slice(0, max) : '';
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
  // "yes"/"haan"/"true" or "no"/"nahin"/"false"; anything else (empty, unfilled) is no answer
  const consent = text(body.whatsapp_consent, 20).toLowerCase();
  const whatsappConsent = /^(yes|y|haan|han|ha|true|agreed)$/.test(consent) ? 'yes' : /^(no|n|nahin|nahi|na|false|declined)$/.test(consent) ? 'no' : null;
  return {
    whatsappConsent,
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

/** The payload fields that arrived empty (or as their own placeholder), so a person can see what to fix in Muktam. Pure. */
export const missingFields = (body = {}) => Object.keys(MUKTAM_PAYLOAD).filter((key) => !text(body?.[key]));

const AGENT_ROLES = /^(assistant|agent|bot|ai|system)$/i;
const TURN_LINE = /^(?:\[([^\]]{4,40})\]\s*)?(assistant|agent|bot|ai|user|customer|human|caller)\s*:\s?(.*)$/i;

/**
 * Muktam's transcript as our turns. Its download is lines like
 * `[2026-10-15T12:06:16.060+00:00] assistant: नमस्ते…`; a line that is not a new turn continues the last one.
 * A JSON answer (an array of messages, or `{ transcript }` / `{ messages }`) is read too. Pure.
 */
export function parseMuktamTranscript(input) {
  const asTurn = (role, value) => ({ role: AGENT_ROLES.test(String(role ?? '')) ? 'agent' : 'customer', text: String(value ?? '').trim().slice(0, 2000) });
  let data = input;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      // plain text, the usual case
    }
  }
  if (data && !Array.isArray(data) && typeof data === 'object') data = data.transcript ?? data.messages ?? data.conversation ?? '';
  if (Array.isArray(data)) {
    return data
      .filter((entry) => entry && typeof entry === 'object')
      .map((entry) => asTurn(entry.role ?? entry.speaker, entry.text ?? entry.content ?? entry.message))
      .filter((turn) => turn.text)
      .slice(0, 400);
  }
  const turns = [];
  for (const line of String(data ?? '').split(/\r?\n/)) {
    const match = line.match(TURN_LINE);
    if (match) turns.push({ role: match[2], text: match[3] });
    else if (turns.length && line.trim()) turns.at(-1).text += ` ${line.trim()}`;
  }
  return turns
    .map((turn) => asTurn(turn.role, turn.text))
    .filter((turn) => turn.text)
    .slice(0, 400);
}

/** Indian scripts by Unicode block; anything in Latin letters counts as English. */
const SCRIPTS = [
  ['Hindi', /[ऀ-ॿ]/g],
  ['Bengali', /[ঀ-৿]/g],
  ['Punjabi', /[਀-੿]/g],
  ['Gujarati', /[઀-૿]/g],
  ['Odia', /[଀-୿]/g],
  ['Tamil', /[஀-௿]/g],
  ['Telugu', /[ఀ-౿]/g],
  ['Kannada', /[ಀ-೿]/g],
  ['Malayalam', /[ഀ-ൿ]/g],
  ['English', /[A-Za-z]/g],
];

/**
 * The language the customer spoke, by the script their lines are written in (the agent's lines mix in
 * English words, so the customer's come first). Romanised Hindi reads as English: nothing in the letters
 * tells them apart. Pure.
 */
export function languageOf(transcript = []) {
  const theirs = transcript.filter((turn) => turn.role === 'customer').map((turn) => turn.text).join(' ');
  const textToRead = theirs.trim() ? theirs : transcript.map((turn) => turn.text).join(' ');
  let best = null;
  for (const [name, pattern] of SCRIPTS) {
    const count = (textToRead.match(pattern) ?? []).length;
    if (count && (!best || count > best.count)) best = { name, count };
  }
  return best?.name ?? null;
}

const LINK_TIMEOUT_MS = 15_000;
const MAX_TRANSCRIPT_BYTES = 1_000_000;
const isMuktamHost = (host) => /(^|\.)muktam\.online$/i.test(host);

/**
 * Downloads a call's transcript from the link Muktam's Webhook node sent. https only, every redirect hop
 * checked against private addresses, and the API key goes to Muktam's own hosts only. Never throws.
 */
export async function fetchMuktamTranscript(url, { fetchImpl = fetch } = {}) {
  let current;
  try {
    current = new URL(String(url ?? ''));
  } catch {
    return { ok: false, error: 'Muktam sent no usable transcript link.' };
  }
  try {
    for (let hop = 0; hop < 4; hop += 1) {
      if (current.protocol !== 'https:') return { ok: false, error: 'The transcript link is not https.' };
      await assertPublicUrl(current.href);
      const headers = { accept: 'text/plain, application/json;q=0.9, */*;q=0.5' };
      if (isMuktamHost(current.hostname) && config.calling.muktamApiKey) headers['x-api-key'] = config.calling.muktamApiKey;
      const res = await fetchImpl(current.href, { headers, redirect: 'manual', signal: AbortSignal.timeout(LINK_TIMEOUT_MS) });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        current = new URL(res.headers.get('location'), current);
        continue;
      }
      if (!res.ok) return { ok: false, error: `Muktam's transcript link answered ${res.status}${res.status === 403 || res.status === 410 ? ' (the link may have expired)' : ''}.` };
      const body = (await res.text()).slice(0, MAX_TRANSCRIPT_BYTES);
      const transcript = parseMuktamTranscript(body);
      return transcript.length ? { ok: true, transcript } : { ok: false, error: 'The transcript Muktam sent has no lines we could read.' };
    }
    return { ok: false, error: 'The transcript link redirected too many times.' };
  } catch (err) {
    return { ok: false, error: `Could not download the transcript from Muktam (${err.cause?.code ?? (err.name === 'TimeoutError' ? 'timed out' : err.message)}).` };
  }
}

/** What the Webhook node's Payload tab should hold. Shown on Calling → Setup. */
export const MUKTAM_PAYLOAD = {
  call_id: '{{initial_context.call_id}}',
  run_id: '{{workflow_run_id}}',
  outcome: '{{gathered_context.outcome}}',
  insurance_type: '{{gathered_context.insurance_type}}',
  callback_time: '{{gathered_context.callback_time}}',
  summary: '{{gathered_context.summary}}',
  whatsapp_consent: '{{gathered_context.whatsapp_consent}}',
  qa_summary: '{{qa_node_1_summary}}',
  qa_tags: '{{qa_all_tags}}',
  qa_score: '{{qa_overall_score}}',
  sentiment: '{{qa_overall_sentiment}}',
  duration: '{{cost_info.call_duration_seconds}}',
  recording_url: '{{recording_url}}',
  transcript_url: '{{transcript_url}}',
};
