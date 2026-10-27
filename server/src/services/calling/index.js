import { timingSafeEqual } from 'node:crypto';
import { config } from '../../config/index.js';
import { requestCalling } from '../../integrations/n8n/index.js';
import { automationStore } from '../../store/automationStore.js';
import { callingStore } from '../../store/callingStore.js';
import { jobStore } from '../../store/index.js';
import { marketingStore } from '../../store/marketingStore.js';
import { publishingStore } from '../../store/publishingStore.js';
import { HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { agentActor, recordEvent } from '../audit/index.js';
import { resolveSchedules } from '../automation/schedule.js';
import { connectionContext } from '../marketing/publishing/connections.js';
import { checkTranscript } from './checks.js';
import { knowledgeFile, knowledgeForCall, passagesFromFacts, passagesFromPages, reviewReasons, searchPassages } from './knowledge.js';
import { greeting, pipelineSystem, realtimeInstructions } from './prompt.js';
import {
  afterHangup,
  callBrief,
  categoryLabel,
  decideEnquiry,
  dueCalls,
  followupMessages,
  freeLines,
  withinHours,
  nextOpening,
  normalizePhone,
  OPEN_STATUSES,
  OUTCOMES,
  parseEnquiry,
  parseProfile,
  parseSmartfloEvent,
  purposeFor,
  resolveProfile,
  staleDialing,
} from './rules.js';
import { fetchMuktamTranscript, flagsFromTags, isMuktamConfigured, languageOf, missingFields, MUKTAM_PAYLOAD, parseMuktamResult, placeMuktamCall } from './muktam.js';
import { summarizeCall } from './summary.js';
import { compactId, isSmartfloConfigured, placeCall } from './smartflo.js';
import { guessGender } from './gender.js';
import { callLanguage } from './locale.js';
import { registrableLabel } from '../gsc/metrics.js';
import { DEFAULT_GROUPS, guessGroup, hasMaleVoice, parseGroupList, personaGroups, pickPersona, suggestGroups } from './persona.js';
import { isAiConfigured } from '../ai/aiClient.js';
import { introLine } from './intro.js';
// advisor.js imports this module back; both only use each other inside functions, so the cycle is safe
import { afterCall, runCallbacks, viaMessaging, whatsappConsent } from './advisor.js';
import { sendSms as sendMessagingSms } from '../messaging/index.js';

/**
 * The AI calling agent: a new enquiry is called by the voice agent, which answers only from the site's
 * knowledge base; a missed call is followed up on WhatsApp and SMS, and retried within calling hours.
 *
 *   enquiry (n8n)  → receiveEnquiry → decideEnquiry → placeAttempt → Smartflo Click-to-Call Support
 *   Smartflo webhook (direct, or via n8n) → receiveSmartflo → afterHangup → retry / follow-up
 *   voice agent    → startSession (instructions + knowledge) → lookup → receiveResult (checks, remark)
 *   scheduler      → runCalling: due retries, calls Smartflo never reported on
 *   engine muktam  → placeAttempt → Muktam's API (it dials and talks); its Webhook node → receiveMuktam
 *
 * The leads stay in the panel: n8n writes each call's result back to the enquiry there as a remark.
 * The Automation switch ("AI calling", off by default) is the master switch, and "Pause all" stops it.
 */

const ACTOR = agentActor('calling-agent');
export const CALLING_FEATURE = 'calling';
/** Calls placed per scheduler tick, so a backlog after a holiday cannot dial dozens of people at once. */
const MAX_PER_RUN = 5;

let clock = () => new Date();
const now = () => clock();

/** For tests: a fixed clock (pass nothing to restore the real one). */
export function _setClock(fn = null) {
  clock = fn ?? (() => new Date());
}

// ---------------------------------------------------------------------------------------------------
// Settings and status

export async function getProfile(site) {
  const row = (await callingStore.profiles.find({ siteId: site.id }))[0];
  return resolveProfile(row?.settings ?? {});
}

export async function saveProfile(site, body, actor) {
  const row = (await callingStore.profiles.find({ siteId: site.id }))[0];
  const parsed = parseProfile(body ?? {}, resolveProfile(row?.settings ?? {}));
  if (parsed.error) throw new HttpError(400, parsed.error);
  const updatedBy = actor?.username ?? actor?.name ?? null;
  if (row) await callingStore.profiles.update(site.id, row.id, { settings: parsed.profile, updatedBy });
  else await callingStore.profiles.insert({ siteId: site.id, settings: parsed.profile, updatedBy });
  recordEvent({ actor, siteId: site.id, action: 'calling.profile.update', entityType: 'site', entityId: site.id, summary: 'Changed the AI calling settings', details: { changed: Object.keys(body ?? {}) } });
  return parsed.profile;
}

/** The Automation switch: "AI calling" not off, and automation not paused. */
export async function isCallingEnabled(site) {
  const automation = await automationStore.get(site.id);
  return !automation.paused && resolveSchedules(automation.schedules).calling !== 'off';
}

/**
 * What the voice agent needs to run an engine. The keys live in the voice agent's own .env, not here: it is
 * a separate service, and the audio path never waits on RankScope's settings. Shown on the Setup tab.
 */
export const ENGINE_NEEDS = {
  pipeline: 'The voice agent needs SARVAM_API_KEY and ANTHROPIC_API_KEY in its .env.',
  realtime: 'The voice agent needs OPENAI_API_KEY in its .env.',
  muktam: 'Muktam dials and talks on its own number: set the Muktam API key and agent ID (Settings → AI calling), and point its Webhook node here (below). Our voice agent and Smartflo are not used.',
};
export const engineNeeds = (engine = config.calling.engine) => ENGINE_NEEDS[engine] ?? ENGINE_NEEDS.pipeline;

const usesMuktam = () => config.calling.engine === 'muktam';
/** Who dials for the current engine, in words, for messages. */
const dialler = () => (usesMuktam() ? 'Muktam' : 'Smartflo');
/** Whether the current engine can place a call at all (also what the scheduler's `calling` task requires). */
export const canDial = () => (usesMuktam() ? isMuktamConfigured() : isSmartfloConfigured());

async function n8nConnection(site) {
  return (await publishingStore.connections.find({ siteId: site.id, connector: 'n8n' }))[0] ?? null;
}

/** Why n8n cannot carry the calling messages yet, in words; null when it can. */
export function n8nBlocker(connection) {
  if (!connection || connection.status !== 'connected') return 'n8n is not connected for this site (Marketing → Publishing).';
  if (!connection.settings?.n8n?.features?.includes(CALLING_FEATURE)) return 'The n8n workflow has no calling step yet, so follow-ups and remarks are not sent.';
  return null;
}

/**
 * What the panel's backend needs in its .env to hand new enquiries to n8n and to take the AI's remarks
 * (`tommyfury-backend`, `utils/aiCalling.js`): the site's n8n webhook address and the site's n8n secret,
 * which Smartflo's webhook also sends. The secret is otherwise never shown after n8n is connected, so this
 * is admins only (`auth/policy.js`) and every reveal is in the audit trail.
 */
export async function backendSettings(site, actor) {
  const connection = await n8nConnection(site);
  if (!connection || connection.status !== 'connected') throw new HttpError(409, 'n8n is not connected for this site (Marketing → Publishing).');
  const secret = (await connectionContext(site, connection)).credentials?.secret;
  if (!secret) throw new HttpError(409, "This site's n8n connection has no secret saved. Connect n8n again (Marketing → Publishing).");
  const path = String(connection.settings?.webhookPath ?? '').trim();
  // The backend is on another server: n8n's own address on this one (localhost) cannot reach it
  const base = /^https?:\/\/(localhost|127\.|\[::1\])/i.test(config.n8n.editorUrl) ? '' : config.n8n.editorUrl;
  const url = base && path ? `${base}${path.startsWith('/') ? '' : '/'}${path}` : null;
  recordEvent({ actor, siteId: site.id, action: 'calling.backend-settings.reveal', entityType: 'site', entityId: site.id, summary: "Showed the n8n address and secret for the panel's backend" });
  // Where the backend reads the saved call purposes for the panel's upload dialog (the same secret)
  const purposesUrl = config.publicBaseUrl && !/^https?:\/\/(localhost|127\.|\[::1\])/i.test(config.publicBaseUrl) ? `${config.publicBaseUrl}/api/hooks/calling/${site.id}/purposes` : null;
  return { url, path, secret, purposesUrl };
}

/**
 * The saved call purposes as the panel's upload dialog lists them (through its backend, with the site's
 * n8n secret): id, name and who they are for. The brief stays here; it is read when the call is placed.
 */
export async function purposesForPanel(site) {
  const profile = await getProfile(site);
  return { purposes: (profile.purposes ?? []).map(({ id, name, audience }) => ({ id, name, audience: audience || null })) };
}

/** Where n8n, Smartflo and the voice agent reach this site's calling hooks. */
function hookUrls(site) {
  const base = config.publicBaseUrl || `http://localhost:${config.port}`;
  return {
    enquiry: `${base}/api/hooks/calling/${site.id}/enquiry`,
    smartflo: `${base}/api/hooks/calling/${site.id}/smartflo`,
    muktam: `${base}/api/hooks/calling/${site.id}/muktam`,
    voice: `${base}/api/hooks/voice/${site.id}`,
  };
}

/** Everything the Calling page shows about whether calls can happen, and what is missing. */
export async function callingStatus(site) {
  const [profile, enabled, automation, connection, passages, calls] = await Promise.all([
    getProfile(site),
    isCallingEnabled(site),
    automationStore.get(site.id),
    n8nConnection(site),
    callingStore.knowledge.find({ siteId: site.id }, { fields: ['id', 'source', 'enabled', 'createdAt', 'jobId'] }),
    callingStore.calls.find({ siteId: site.id }, { fields: ['id', 'status', 'createdAt', 'flags'] }),
  ]);
  const enabledPassages = passages.filter((passage) => passage.enabled !== false);
  const missing = [
    ...(usesMuktam()
      ? [!isMuktamConfigured() && 'The Muktam API key and agent ID (Settings → AI calling).']
      : [
          !isSmartfloConfigured() && 'Smartflo API token and Click-to-Call Support key (Settings → AI calling).',
          !config.calling.agentToken && 'The voice agent token (Settings → AI calling).',
          // Muktam answers from the knowledge file uploaded in its own dashboard, not from this one
          !enabledPassages.length && 'The knowledge base is empty: build it from the latest crawl (Knowledge tab).',
        ]),
    !enabled && (automation.paused ? 'Automation is paused for this site.' : 'AI calling is off for this site (Settings → Automation → AI calling).'),
  ].filter(Boolean);
  const since = Date.now() - 7 * 86_400_000;
  const week = calls.filter((call) => new Date(call.createdAt).getTime() >= since);
  return {
    ready: missing.length === 0,
    missing,
    enabled,
    paused: Boolean(automation.paused),
    engine: config.calling.engine,
    engineNeeds: engineNeeds(),
    smartflo: isSmartfloConfigured(),
    muktam: isMuktamConfigured(),
    // A male voice is set up (the main male agent or a male name with its own agent): women get it (greetingFor)
    maleVoice: usesMuktam() && hasMaleVoice(profile.agentPersonas, config.calling.muktamAgentIdMale),
    canDial: canDial(),
    muktamPayload: MUKTAM_PAYLOAD,
    callerId: config.calling.callerId || null,
    agentToken: Boolean(config.calling.agentToken),
    n8n: n8nBlocker(connection),
    knowledge: {
      total: passages.length,
      enabled: enabledPassages.length,
      crawl: passages.filter((passage) => passage.source === 'crawl').length,
      facts: passages.filter((passage) => passage.source === 'fact').length,
      manual: passages.filter((passage) => passage.source === 'manual').length,
      builtAt: passages.filter((passage) => passage.source === 'crawl').map((passage) => passage.createdAt).sort().at(-1) ?? null,
    },
    week: Object.fromEntries(['completed', 'missed', 'scheduled', 'failed', 'skipped', 'unknown'].map((status) => [status, week.filter((call) => call.status === status).length])),
    // Calls whose transcript the checks flagged (every call, not only a loaded page)
    flagged: calls.filter((call) => call.flags?.length).length,
    hooks: hookUrls(site),
    profile,
  };
}

// ---------------------------------------------------------------------------------------------------
// Calls

const byNewest = (a, b) => String(b.createdAt).localeCompare(String(a.createdAt));

/** The columns a search reads for every call: no transcripts or attempts, so thousands of queued leads stay cheap. */
const SEARCH_FIELDS = ['id', 'siteId', 'name', 'phone', 'category', 'status', 'outcome', 'enquiryRef', 'createdAt'];
export const CALLS_PAGE_SIZES = [25, 50, 100];

/**
 * Does a call match what was typed? Words match the name, category, outcome or panel reference; digits
 * (3 or more) match anywhere in the number, so "98765" or the last four digits find it. Pure.
 */
export function callMatches(call, query) {
  const text = String(query ?? '').trim().toLowerCase();
  if (!text) return true;
  const digits = text.replace(/\D/g, '');
  if (digits.length >= 3 && digits.length === text.replace(/[\s+-]/g, '').length) return String(call.phone ?? '').includes(digits);
  const haystack = [call.name, call.category, call.outcome, call.enquiryRef].filter(Boolean).join(' ').toLowerCase();
  return text.split(/\s+/).every((word) => haystack.includes(word));
}

/**
 * One page of calls, newest first: `{ calls, total, page, pageSize, counts }`. `counts` is per status for the
 * same search, so the filter chips say how many each holds. Only the page's calls are read in full.
 */
export async function listCalls(site, { status = null, q = '', page = 1, pageSize = 50 } = {}) {
  const size = CALLS_PAGE_SIZES.includes(Number(pageSize)) ? Number(pageSize) : 50;
  const found = (await callingStore.calls.find({ siteId: site.id }, { fields: SEARCH_FIELDS })).filter((call) => callMatches(call, q));
  const counts = { all: found.length };
  for (const call of found) counts[call.status] = (counts[call.status] ?? 0) + 1;
  const matching = (status ? found.filter((call) => call.status === status) : found).sort(byNewest);
  const pages = Math.max(1, Math.ceil(matching.length / size));
  const current = Math.min(Math.max(1, Math.floor(Number(page)) || 1), pages);
  const ids = matching.slice((current - 1) * size, current * size).map((call) => call.id);
  const full = ids.length ? await callingStore.calls.find({ siteId: site.id, id: ids }) : [];
  const byId = new Map(full.map((call) => [call.id, call]));
  return { calls: ids.map((id) => byId.get(id)).filter(Boolean), total: matching.length, page: current, pageSize: size, counts };
}

export async function getCall(site, id) {
  const call = await callingStore.calls.get(site.id, id);
  if (!call) throw new HttpError(404, 'Call not found');
  return call;
}

/**
 * "Suggest" for agent names (Settings → Voice, name and language): which groups each name is usually used in, read
 * against the screen's group list (unsaved edits included), else the saved one, else DEFAULT_GROUPS. Nothing is saved.
 */
export async function suggestAgentGroups(site, body = {}) {
  const profile = await getProfile(site);
  const typed = parseGroupList(body.groups);
  const groups = typed.length ? typed : profile.agentGroups?.length ? profile.agentGroups : DEFAULT_GROUPS;
  const names = [...new Set((Array.isArray(body.names) ? body.names : []).map((name) => String(name ?? '').trim()).filter(Boolean))].slice(0, 20);
  if (!names.length) throw new HttpError(400, 'Type an agent name first.');
  if (!isAiConfigured()) throw new HttpError(503, 'No AI provider is set up (Settings → AI).');
  return { groups, suggestions: await Promise.all(names.map((name) => suggestGroups(site, name, groups))) };
}

/**
 * Dials one attempt of a scheduled call. Claims the row first (compare-and-set), so a scheduler tick and
 * a person pressing "Call now" cannot both dial the same person.
 */
export async function placeAttempt(site, call, profile = null) {
  const settings = profile ?? (await getProfile(site));
  const n = (call.attemptCount ?? 0) + 1;
  const at = now().toISOString();
  const claimed = await callingStore.calls.updateIf(site.id, call.id, { status: 'scheduled' }, {
    status: 'dialing',
    attemptCount: n,
    nextAttemptAt: null,
    attempts: [...(call.attempts ?? []), { n, at, refId: null, status: null }],
  });
  if (!claimed) return { placed: false, reason: 'The call was already being dialled or had ended.' };

  const engine = config.calling.engine;
  const greeted = await greetingFor(site, call, settings);
  // A purpose call's brief is read at dial time, so an edit to the purpose reaches calls still waiting
  const brief = callBrief(purposeFor(settings, call.context?.purpose));
  const result = usesMuktam()
    ? await placeMuktamCall({ phone: call.phone, callId: call.id, name: call.name, category: categoryLabel(call.category, site.categories ?? []) || call.category, introLine: greeted.introLine, voice: greeted.voice, brief, language: greeted.language, agentName: greeted.agentName, agentId: greeted.agentId })
    : await placeCall({ phone: call.phone, callId: call.id, siteId: site.id, ringSeconds: settings.ringSeconds, maxCallSeconds: settings.maxCallSeconds });
  if (result.ok) {
    const attempts = claimed.attempts.map((attempt) => (attempt.n === n ? { ...attempt, refId: result.refId } : attempt));
    await callingStore.calls.update(site.id, call.id, { attempts, engine, context: { ...(call.context ?? {}), ...greeted } });
    recordEvent({ actor: ACTOR, siteId: site.id, action: 'calling.call.place', entityType: 'calling_call', entityId: call.id, summary: `Called ${maskPhone(call.phone)} (attempt ${n})`, details: { refId: result.refId, category: call.category, engine, voice: greeted.voice } });
    return { placed: true, refId: result.refId };
  }
  if (result.ambiguous) {
    // The phone may be ringing: wait for the dialler's report; a call it never reports on ends as unknown
    const attempts = claimed.attempts.map((attempt) => (attempt.n === n ? { ...attempt, error: result.error } : attempt));
    await callingStore.calls.update(site.id, call.id, { attempts, reason: result.error });
    logger.warn(`Calling: ${site.domain} ${call.id}: ${result.error}`);
    return { placed: false, ambiguous: true, reason: result.error };
  }
  const attempts = claimed.attempts.map((attempt) => (attempt.n === n ? { ...attempt, status: 'refused', error: result.error } : attempt));
  await callingStore.calls.update(site.id, call.id, { status: 'failed', reason: result.error, attempts });
  recordEvent({ actor: ACTOR, siteId: site.id, action: 'calling.call.fail', entityType: 'calling_call', entityId: call.id, summary: `${dialler()} refused the call to ${maskPhone(call.phone)}`, error: result.error });
  return { placed: false, reason: result.error };
}

const maskPhone = (phone) => (phone ? `${String(phone).slice(0, 2)}xxxxxx${String(phone).slice(-2)}` : 'an unknown number');

/**
 * How a call opens: the intro line for where the enquiry came from (calling/intro.js), and which voice
 * calls (calling/gender.js): the male-voice agent for a name that reads as a woman's, when one is set,
 * else the main agent. A retry keeps what the first attempt chose.
 */
async function greetingFor(site, call, profile = null) {
  const context = call.context ?? {};
  const purpose = context.purpose ? purposeFor(profile ?? (await getProfile(site)), context.purpose) : null;
  const line = context.introLine ?? introLine({ source: context.source, category: call.category, siteCategories: site.categories ?? [], reference: context.reference, purpose });
  const settings = resolveProfile(profile ?? (await getProfile(site)));
  // The voice is the opposite of the customer's: a woman hears a male voice (with Muktam, when one is set up: the main
  // male agent or a male name with its own agent; our own voice agent always has both), a man or an unsure name a female one
  const personas = settings.agentPersonas ?? [];
  const maleVoiceSet = usesMuktam() ? hasMaleVoice(personas, config.calling.muktamAgentIdMale) : true;
  const gender = context.gender ?? (maleVoiceSet ? await guessGender(site, call.name, { salutation: context.salutation }) : 'unknown');
  const voice = gender === 'female' && maleVoiceSet ? 'male' : 'female';
  // The language it opens in, from where the customer is (locale.js)
  const language = callLanguage({ pincode: context.pincode, settings: settings.localLanguage, fallback: config.calling.muktamLanguage || 'en' });
  // The name the customer feels at home with (persona.js): the guessed group chooses it and is then dropped, never kept
  const groups = personaGroups(personas.filter((persona) => persona.voice === voice));
  const group = groups.length ? await guessGroup(site, call.name, groups) : 'unknown';
  const persona = pickPersona({ personas, voice, group });
  const agentName = persona?.name ?? (voice === 'female' ? settings.agentName : '') ?? '';
  return { introLine: line, gender, voice, language: language.code, languageWhy: language.why, agentName, agentId: persona?.agentId || null };
}

/**
 * An enquiry from n8n. Records it whatever happens (so the Calling page shows skipped ones and why), and
 * calls at once when the decision is to call now.
 */
export async function receiveEnquiry(site, body, { source = 'n8n', actor = ACTOR, test = false } = {}) {
  const parsed = parseEnquiry(body ?? {});
  if (parsed.error) throw new HttpError(400, parsed.error);
  const { enquiry } = parsed;
  const [profile, enabled, recent] = await Promise.all([getProfile(site), isCallingEnabled(site), callingStore.calls.find({ siteId: site.id }, { fields: ['id', 'phone', 'status', 'createdAt'] })]);
  // A list uploaded for a saved call purpose (a partnership pitch, not an enquiry). An id that is no longer
  // saved is not called at all: pitching the wrong thing to a list of strangers is worse than not calling
  const purposeId = enquiry.context?.purpose ?? null;
  const purpose = purposeFor(profile, purposeId);
  if (purpose) enquiry.context = { ...enquiry.context, purposeName: purpose.name };

  // A test call ignores the switch, the hours, the categories and the duplicate check: it is a person
  // calling their own phone from the Calling page
  const decision = test
    ? normalizePhone(enquiry.phone)
      ? { action: 'call' }
      : { action: 'skip', reason: 'No valid Indian mobile number.' }
    : purposeId && !purpose
      ? { action: 'skip', reason: `The call purpose "${purposeId}" is not saved any more (Calling → Settings → Call purposes), so this lead was not called.` }
      : decideEnquiry({ profile, enabled, enquiry, recent, now: now(), purpose });
  if (decision.action === 'duplicate') return { action: 'duplicate', callId: decision.existingId };
  if (test && decision.action === 'skip') throw new HttpError(400, decision.reason);

  const phone = normalizePhone(enquiry.phone) ?? String(enquiry.phone).replace(/\D/g, '').slice(0, 20);
  const call = await callingStore.calls.insert({
    siteId: site.id,
    enquiryRef: enquiry.enquiryRef,
    source: test ? 'test' : source,
    direction: 'outbound',
    name: enquiry.name,
    phone,
    category: enquiry.category,
    message: enquiry.message,
    status: decision.action === 'skip' ? 'skipped' : 'scheduled',
    reason: decision.reason ?? null,
    attemptCount: 0,
    maxAttempts: test ? 1 : profile.maxAttempts,
    nextAttemptAt: decision.action === 'schedule' ? decision.at : decision.action === 'call' ? now().toISOString() : null,
    attempts: [],
    context: enquiry.context ?? {},
    createdBy: actor?.username ?? actor?.name ?? null,
  });

  if (decision.action !== 'call') return { action: decision.action, callId: call.id, at: decision.at ?? null, reason: decision.reason ?? null };
  // An uploaded list or an agent's leads wait their turn for a free line; a website enquiry is called at once
  if (!test && QUEUED_SOURCES.includes(call.context?.source)) {
    const placed = await dialQueued(site, profile);
    return { action: 'queued', callId: call.id, placedNow: placed.placed };
  }
  const placed = await placeAttempt(site, call, profile);
  return { action: 'call', callId: call.id, ...placed };
}

/** Sources whose leads come many at a time, so they wait for a free line (calls at a time). */
const QUEUED_SOURCES = ['upload', 'agent'];

/**
 * Starts the calls whose time has come, as many as there are free lines (Settings → AI calling → Calls at
 * a time), only within calling hours, at most MAX_PER_RUN at once. Returns `{ placed, due }`.
 */
export async function dialQueued(site, profile = null) {
  const settings = profile ?? (await getProfile(site));
  const calls = await callingStore.calls.find({ siteId: site.id, status: ['scheduled', 'dialing', 'in_progress'] });
  const due = dueCalls(calls, now());
  if (!due.length || !withinHours(settings, now())) return { placed: 0, due: due.length };
  const free = Math.min(MAX_PER_RUN, freeLines(calls, config.calling.callsAtOnce));
  let placed = 0;
  for (const call of due.slice(0, free)) if ((await placeAttempt(site, call, settings)).placed) placed += 1;
  return { placed, due: due.length };
}

/**
 * A line just came free (a call ended or was cancelled): start the next waiting call, after the current
 * request has answered, one kick at a time. `_settled()` is for tests.
 */
let kicks = Promise.resolve();
function nextInLine(site) {
  kicks = kicks.then(() => dialQueued(site)).catch((err) => logger.warn(`Calling: could not start the next call for ${site.domain}: ${err.message}`));
}
export const _settled = () => kicks;

/** Finds the call a Smartflo event is about: our own id, then Smartflo's reference, then the number. */
async function findCallForEvent(site, event) {
  const calls = await callingStore.calls.find({ siteId: site.id });
  if (event.callId) {
    const byId = calls.find((call) => compactId(call.id) === event.callId);
    if (byId) return byId;
  }
  if (event.refId) {
    const byRef = calls.find((call) => (call.attempts ?? []).some((attempt) => attempt.refId === event.refId));
    if (byRef) return byRef;
  }
  if (event.phone) {
    return calls.filter((call) => call.phone === event.phone && ['dialing', 'in_progress'].includes(call.status)).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0] ?? null;
  }
  return null;
}

/** Smartflo says how a call ended (its webhook, sent straight here or through n8n). */
export async function receiveSmartflo(site, body) {
  const event = parseSmartfloEvent(body ?? {});
  const call = await findCallForEvent(site, event);
  if (!call) return { matched: false, reason: 'No call matches this event (it may be a staff call from the panel).' };
  if (!['dialing', 'in_progress', 'completed'].includes(call.status)) return { matched: true, callId: call.id, ignored: `The call is already ${call.status}.` };

  const profile = await getProfile(site);
  const { patch, followup } = afterHangup(call, event, profile, now());
  const updated = await callingStore.calls.update(site.id, call.id, patch);
  if (followup) await sendFollowups(site, updated, profile);
  if (updated.status === 'missed') await sendRemark(site, updated);
  nextInLine(site);
  return { matched: true, callId: call.id, status: updated.status, followup };
}

/**
 * A refusal n8n passed on, in words. n8n's HTTP node reports a refused request as `<code> - "<JSON body>"`, so
 * the panel's `{"status":false,"message":"…"}` reached the screen as escaped JSON. Pure.
 *   'Panel: 422 - "{\"status\":false,\"message\":\"source_id and remark are required.\"}"'
 *   → 'Panel refused it (422): source_id and remark are required.'
 */
export function readableRefusal(error) {
  const text = String(error ?? '');
  const match = text.match(/^([A-Za-z][\w .]*?): (\d{3}) - ([\s\S]+)$/);
  if (!match) return text;
  const [, who, code, rest] = match;
  let body = rest.trim();
  for (let i = 0; i < 2 && typeof body === 'string'; i += 1) {
    try {
      body = JSON.parse(body);
    } catch {
      break;
    }
  }
  const words = typeof body === 'object' && body ? body.message ?? body.error?.message ?? body.error ?? body.detail : body;
  return `${who} refused it (${code}): ${typeof words === 'string' ? words : JSON.stringify(words)}`;
}

/**
 * The panel no longer has the enquiry a remark is for (deleted, or replaced by a new upload): a 404 that
 * sending again can never fix, so the remark stops waiting. Pure.
 *   'Panel refused it (404): Enquiry not found.' → true
 */
export const enquiryGone = (error) => /\(404\)/.test(String(error ?? '')) && /not found/i.test(String(error ?? ''));

/** One message to n8n's calling step; returns `{ ok, error }` and never throws. */
export async function toN8n(site, body) {
  const connection = await n8nConnection(site);
  const blocker = n8nBlocker(connection);
  if (blocker) return { ok: false, skipped: true, error: blocker };
  try {
    const raw = await requestCalling(await connectionContext(site, connection), { site: { id: site.id, domain: site.domain ?? null }, ...body });
    const answer = Array.isArray(raw) ? raw[0] : raw;
    if (answer?.ok !== false) return { ok: true, answer };
    if (Array.isArray(answer?.errors)) answer.errors = answer.errors.map(readableRefusal);
    return { ok: false, answer, error: readableRefusal(answer?.error ?? 'n8n said it could not send it.') };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/**
 * The missed-call WhatsApp and SMS through the Messaging module (the site's MSG91 company). The SMS goes
 * through the MSG91 template whose ID is the follow-up's SMS template ID, its variables var1 = the
 * person's name and var2 = what they enquired about. One entry per channel.
 */
async function followupsViaMessaging(site, call, wanted, at) {
  const entries = [];
  if (wanted.whatsapp) {
    const { template, language, params } = wanted.whatsapp;
    entries.push({ channel: 'whatsapp', at, ...(await viaMessaging(site, { phone: call.phone, template, language, params, call, purpose: 'missed-call' })) });
  }
  if (wanted.sms) {
    try {
      const variables = { var1: call.name || 'there', var2: categoryLabel(call.category, site.categories ?? []) || 'your' };
      const result = await sendMessagingSms(site, { to: call.phone, templateId: wanted.sms.templateId, variables, purpose: 'missed-call', ref: `calling_call:${call.id}`, actor: ACTOR });
      const status = result.status === 'sent' ? 'sent' : result.status === 'blocked' ? 'skipped' : result.status;
      entries.push({ channel: 'sms', at, status, error: status === 'sent' ? null : result.message?.error ?? null, messageId: result.message?.id ?? null });
    } catch (err) {
      entries.push({ channel: 'sms', at, status: err.status === 409 ? 'skipped' : 'failed', error: err.message });
    }
  }
  return entries;
}

/** The WhatsApp and SMS after a missed call, through n8n or MSG91. Each channel's outcome is kept on the call. */
export async function sendFollowups(site, call, profile = null) {
  const settings = profile ?? (await getProfile(site));
  const messages = followupMessages({ call, profile: settings, brandName: site.name ?? site.domain, categoryLabel: categoryLabel(call.category, site.categories ?? []) });
  const at = now().toISOString();
  const wanted = Object.fromEntries(['whatsapp', 'sms'].filter((channel) => !messages[channel].skip).map((channel) => [channel, messages[channel]]));
  let entries = ['whatsapp', 'sms'].filter((channel) => messages[channel].skip).map((channel) => ({ channel, at, status: 'skipped', error: messages[channel].skip }));

  if (Object.keys(wanted).length && resolveProfile(settings).advisorAlerts.whatsappVia === 'msg91') {
    entries = [...entries, ...(await followupsViaMessaging(site, call, wanted, at))];
  } else if (Object.keys(wanted).length) {
    const sent = await toN8n(site, { type: 'followup', call: { id: call.id, enquiryRef: call.enquiryRef, category: call.category }, phone: call.phone, name: call.name, ...wanted });
    // The workflow answers per channel (`sent: { whatsapp, sms }`, `errors: ['sms: …']`), so a WhatsApp that went
    // and an SMS that did not are recorded as such; an older answer without it counts for both
    const perChannel = sent.answer?.sent && typeof sent.answer.sent === 'object' ? sent.answer.sent : null;
    const errorFor = (channel) => (sent.answer?.errors ?? []).find((line) => String(line).startsWith(`${channel}:`)) ?? sent.error ?? null;
    entries = [
      ...entries,
      ...Object.keys(wanted).map((channel) => {
        if (sent.skipped) return { channel, at, status: 'skipped', error: sent.error };
        const ok = perChannel && channel in perChannel ? Boolean(perChannel[channel]) : sent.ok;
        return { channel, at, status: ok ? 'sent' : 'failed', error: ok ? null : errorFor(channel) };
      }),
    ];
  }
  const updated = await callingStore.calls.update(site.id, call.id, { followups: [...(call.followups ?? []), ...entries] });
  recordEvent({ actor: ACTOR, siteId: site.id, action: 'calling.followup', entityType: 'calling_call', entityId: call.id, summary: `Missed call to ${maskPhone(call.phone)}: ${entries.map((entry) => `${entry.channel} ${entry.status}`).join(', ')}` });
  return updated;
}

/** The scheduler's job: close calls Smartflo never reported on, then dial the retries that are due. */
export async function runCalling(site) {
  const calls = await callingStore.calls.find({ siteId: site.id, status: ['scheduled', 'dialing'] });
  let closed = 0;
  for (const call of staleDialing(calls, now())) {
    await callingStore.calls.update(site.id, call.id, {
      status: 'unknown',
      reason:
        call.reason ??
        (call.engine === 'muktam'
          ? "Muktam never reported how this call ended. Check its Webhook node (Calling → Setup)."
          : 'Smartflo never reported how this call ended. Check the Smartflo webhook (Calling → Setup).'),
    });
    closed += 1;
  }
  // Advisor callbacks due before the next run get exact timers (reminder, then the connected call)
  const callbacks = await runCallbacks(site, { now: now() });
  const callbackWords = [callbacks.armed ? `${callbacks.armed} callback(s) armed` : null, callbacks.missed ? `${callbacks.missed} callback(s) missed` : null].filter(Boolean).join(', ');
  if (!dueCalls(calls, now()).length && !closed) return callbackWords || { skip: 'no calls due' };
  // As many as there are free lines, within calling hours; the rest wait for the next line or tick
  const { placed, due } = await dialQueued(site);
  return `placed ${placed} of ${due} due call(s)${closed ? `, ${closed} closed as unknown` : ''}${callbackWords ? `, ${callbackWords}` : ''}`;
}

/** "Call now" on a scheduled call, or a retry of one that failed or ended unknown. */
export async function callNow(site, id) {
  const call = await getCall(site, id);
  if (!['scheduled', 'failed', 'unknown', 'missed'].includes(call.status)) throw new HttpError(409, `This call is ${call.status}; it cannot be dialled now.`);
  const ready = call.status === 'scheduled' ? call : await callingStore.calls.update(site.id, call.id, { status: 'scheduled', maxAttempts: Math.max(call.maxAttempts ?? 1, (call.attemptCount ?? 0) + 1) });
  return placeAttempt(site, ready);
}

/**
 * "Call with the AI agent" on one enquiry in the panel (its backend asks, with the site's n8n secret). A
 * person chose this lead, so the site's categories do not filter it, but the master switch and calling
 * hours still apply: outside hours it is booked for the next opening and says when. A call already waiting
 * for this enquiry or number is rung now instead of making a second; one ringing or in progress is left alone.
 * Returns `{ placed, scheduledAt?, reason?, callId }` in words the panel shows as they are.
 */
export async function callFromPanel(site, body = {}) {
  const parsed = parseEnquiry(body);
  if (parsed.error) throw new HttpError(400, parsed.error);
  const { enquiry } = parsed;
  const phone = normalizePhone(enquiry.phone);
  if (!phone) throw new HttpError(400, 'This enquiry has no valid Indian mobile number.');
  const requestedBy = String(body.requested_by ?? '').trim().slice(0, 100) || null;
  if (!(await isCallingEnabled(site))) return { placed: false, reason: 'AI calling is switched off in RankScope (Settings → Automation → AI calling).' };

  const open = (await callingStore.calls.find({ siteId: site.id, status: OPEN_STATUSES }, { fields: ['id', 'status', 'phone', 'enquiryRef', 'nextAttemptAt'] }))
    .find((call) => (enquiry.enquiryRef && call.enquiryRef === enquiry.enquiryRef) || call.phone === phone);
  if (open && open.status !== 'scheduled') return { placed: false, callId: open.id, reason: 'The AI agent is already on a call with this number.' };

  const profile = await getProfile(site);
  if (!withinHours(profile, now())) {
    const at = nextOpening(resolveProfile(profile), now());
    if (open) return { placed: false, callId: open.id, scheduledAt: open.nextAttemptAt ?? at, reason: 'Outside calling hours: it is already booked for the next opening.' };
    const call = await callingStore.calls.insert(panelCall(site, enquiry, phone, profile, at, requestedBy));
    return { placed: false, callId: call.id, scheduledAt: at, reason: 'Outside calling hours: booked for the next opening.' };
  }
  if (open) return { ...(await callNow(site, open.id)), callId: open.id };
  const call = await callingStore.calls.insert(panelCall(site, enquiry, phone, profile, now().toISOString(), requestedBy));
  return { ...(await placeAttempt(site, call, profile)), callId: call.id };
}

/** A call a person started from the panel: an advisor's lead (`source: agent`), its reference the person. */
function panelCall(site, enquiry, phone, profile, at, requestedBy = null) {
  return {
    siteId: site.id,
    enquiryRef: enquiry.enquiryRef,
    source: 'panel',
    direction: 'outbound',
    name: enquiry.name,
    phone,
    category: enquiry.category,
    message: enquiry.message,
    status: 'scheduled',
    reason: null,
    attemptCount: 0,
    maxAttempts: resolveProfile(profile).maxAttempts,
    nextAttemptAt: at,
    attempts: [],
    // Where the lead came from, as the backend says (its sheet's lead source or the website): the greeting follows it
    context: enquiry.context ?? {},
    // Who pressed the button in the panel (the Calling page says it)
    createdBy: requestedBy ?? 'panel',
  };
}

/**
 * The panel's Latest call column: which of these enquiries ("table:id") have a call still waiting, ringing or
 * in progress, and when the next try is. `{ calls: { "quotes:12": { status, nextAttemptAt, attemptCount, maxAttempts } } }`.
 */
export async function queueForPanel(site, refs = []) {
  const wanted = new Set((Array.isArray(refs) ? refs : String(refs).split(',')).map((ref) => String(ref).trim()).filter(Boolean).slice(0, 500));
  if (!wanted.size) return { calls: {} };
  const open = await callingStore.calls.find({ siteId: site.id, status: OPEN_STATUSES }, { fields: ['id', 'enquiryRef', 'status', 'nextAttemptAt', 'attemptCount', 'maxAttempts', 'createdAt'] });
  const calls = {};
  for (const call of open.sort(byNewest)) {
    if (!call.enquiryRef || !wanted.has(call.enquiryRef) || calls[call.enquiryRef]) continue;
    calls[call.enquiryRef] = { status: call.status, nextAttemptAt: call.nextAttemptAt ?? null, attemptCount: call.attemptCount ?? 0, maxAttempts: call.maxAttempts ?? 1 };
  }
  return { calls };
}

export async function cancelCall(site, id, actor) {
  const call = await getCall(site, id);
  if (call.status !== 'scheduled') throw new HttpError(409, `Only a scheduled call can be cancelled (this one is ${call.status}).`);
  const updated = await callingStore.calls.updateIf(site.id, call.id, { status: 'scheduled' }, { status: 'cancelled', nextAttemptAt: null, reason: `Cancelled by ${actor?.name ?? actor?.username ?? 'a person'}.` });
  if (!updated) throw new HttpError(409, 'The call started before it could be cancelled.');
  recordEvent({ actor, siteId: site.id, action: 'calling.call.cancel', entityType: 'calling_call', entityId: call.id, summary: `Cancelled the call to ${maskPhone(call.phone)}` });
  return updated;
}

// ---------------------------------------------------------------------------------------------------
// Knowledge

const knowledgeFields = ['id', 'source', 'url', 'title', 'text', 'enabled', 'usedCount', 'lastUsedAt', 'reviewedAt', 'reviewedBy', 'createdAt', 'updatedAt'];

/**
 * The passages for the screen, each with why it is worth a look (`reasons`: figures, a promise), so the screen can
 * show what matters instead of asking someone to read every passage.
 */
export async function listKnowledge(site) {
  const rows = await callingStore.knowledge.find({ siteId: site.id });
  const order = { manual: 0, fact: 1, crawl: 2 };
  return rows
    .map((row) => ({ ...Object.fromEntries(knowledgeFields.map((field) => [field, row[field]])), usedCount: row.usedCount ?? 0, reasons: reviewReasons(row.text) }))
    .sort((a, b) => order[a.source] - order[b.source] || String(a.url ?? '').localeCompare(String(b.url ?? '')));
}

/**
 * Rebuilds the crawl and fact passages from the latest finished crawl and Brand → Facts. Facts typed on
 * the Calling page are kept, and a passage someone switched off stays off when the same text returns.
 */
export async function buildKnowledge(site, actor) {
  const history = await jobStore.history(site.id, 30);
  const latest = history.at(-1);
  if (!latest) throw new HttpError(409, 'This site has not been crawled yet. Crawl it first, then build the knowledge base.');
  const job = await jobStore.get(latest.jobId);
  const profile = await getProfile(site);
  const pages = passagesFromPages(job?.pages ?? [], { excludedUrls: profile.excludedUrls });
  const facts = passagesFromFacts(await marketingStore.listFacts(site.id));

  const existing = await callingStore.knowledge.find({ siteId: site.id });
  const switchedOff = new Set(existing.filter((row) => row.enabled === false).map((row) => row.text));
  // What calls used and what a person found right stays with the same words through a rebuild
  const before = new Map(existing.map((row) => [row.text, row]));
  const carried = (text) => {
    const row = before.get(text);
    // used_count is NOT NULL: a new passage starts at 0
    return { usedCount: row?.usedCount ?? 0, lastUsedAt: row?.lastUsedAt ?? null, reviewedAt: row?.reviewedAt ?? null, reviewedBy: row?.reviewedBy ?? null };
  };
  const createdBy = actor?.username ?? actor?.name ?? null;
  // The new passages go in first and the old ones come out after: a failed insert leaves the old knowledge base as
  // it was, instead of an empty one (2026-10-24, a NOT NULL column emptied the dev site's knowledge mid-build)
  const old = existing.filter((row) => row.source === 'crawl' || row.source === 'fact').map((row) => row.id);
  await callingStore.knowledge.insertMany([
    ...facts.map((fact) => ({ siteId: site.id, source: 'fact', url: null, title: fact.title, text: fact.text, enabled: !switchedOff.has(fact.text), jobId: null, createdBy, ...carried(fact.text) })),
    ...pages.map((page) => ({ siteId: site.id, source: 'crawl', url: page.url, title: page.title, text: page.text, enabled: !switchedOff.has(page.text), jobId: latest.jobId, createdBy, ...carried(page.text) })),
  ]);
  if (old.length) await callingStore.knowledge.removeWhere({ siteId: site.id, id: old });
  recordEvent({ actor, siteId: site.id, action: 'calling.knowledge.build', entityType: 'site', entityId: site.id, summary: `Built the calling knowledge base: ${pages.length} passage(s) from the crawl of ${String(latest.createdAt).slice(0, 10)}, ${facts.length} verified fact(s)` });
  return { crawl: pages.length, facts: facts.length, crawledAt: latest.createdAt, jobId: latest.jobId };
}

export async function addKnowledge(site, body, actor) {
  const text = String(body?.text ?? '').replace(/\s+/g, ' ').trim();
  const title = String(body?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) || null;
  if (text.length < 20) throw new HttpError(400, 'Write the fact as a full sentence (20 characters or more).');
  if (text.length > 2000) throw new HttpError(400, 'Keep one fact under 2,000 characters; add another for more.');
  const row = await callingStore.knowledge.insert({ siteId: site.id, source: 'manual', url: null, title, text, enabled: true, jobId: null, usedCount: 0, createdBy: actor?.username ?? actor?.name ?? null });
  recordEvent({ actor, siteId: site.id, action: 'calling.knowledge.add', entityType: 'calling_knowledge', entityId: row.id, summary: `Added a calling fact${title ? `: "${title}"` : ''}` });
  return row;
}

export async function updateKnowledge(site, id, body, actor) {
  const row = await callingStore.knowledge.get(site.id, id);
  if (!row) throw new HttpError(404, 'Passage not found');
  const patch = {};
  if (body?.enabled !== undefined) patch.enabled = Boolean(body.enabled);
  // "Looks right": a person read a passage worth a look; it leaves that list (until the words change)
  if (body?.reviewed !== undefined) {
    patch.reviewedAt = body.reviewed ? now().toISOString() : null;
    patch.reviewedBy = body.reviewed ? actor?.username ?? actor?.name ?? null : null;
  }
  if (body?.text !== undefined) {
    if (row.source !== 'manual') throw new HttpError(400, 'Only a fact added here can be edited; a passage from the website changes when the website does.');
    const text = String(body.text).replace(/\s+/g, ' ').trim();
    if (text.length < 20 || text.length > 2000) throw new HttpError(400, 'A fact is 20 to 2,000 characters.');
    patch.text = text;
  }
  if (body?.title !== undefined && row.source === 'manual') patch.title = String(body.title ?? '').trim().slice(0, 300) || null;
  const updated = await callingStore.knowledge.update(site.id, id, patch);
  recordEvent({ actor, siteId: site.id, action: 'calling.knowledge.update', entityType: 'calling_knowledge', entityId: id, summary: patch.enabled === false ? 'Switched off a calling passage' : patch.enabled === true ? 'Switched on a calling passage' : body?.reviewed !== undefined ? (body.reviewed ? 'Marked a calling passage as right' : 'Unmarked a calling passage') : 'Edited a calling fact' });
  return updated;
}

/** One switch for a whole page's passages (`url` null: the site-wide ones). */
export async function setPageEnabled(site, body = {}, actor) {
  const url = body.url ?? null;
  const enabled = Boolean(body.enabled);
  const rows = (await callingStore.knowledge.find({ siteId: site.id, source: 'crawl' })).filter((row) => (row.url ?? null) === url);
  if (!rows.length) throw new HttpError(404, 'No passages from that page.');
  for (const row of rows) if ((row.enabled !== false) !== enabled) await callingStore.knowledge.update(site.id, row.id, { enabled });
  recordEvent({ actor, siteId: site.id, action: 'calling.knowledge.page', entityType: 'site', entityId: site.id, summary: `${enabled ? 'Switched on' : 'Switched off'} ${rows.length} calling passage(s) from ${url ?? 'across the website'}` });
  return { changed: rows.length };
}

/** The switched-on knowledge as one text file, for an agent that reads an uploaded file (Muktam's Files). */
export async function exportKnowledge(site) {
  const rows = await callingStore.knowledge.find({ siteId: site.id });
  const builtAt = rows.filter((row) => row.source === 'crawl').map((row) => row.createdAt).sort().at(-1) ?? null;
  const label = registrableLabel(site.domain ?? '') || 'knowledge';
  return { filename: `${label}-knowledge.txt`, text: knowledgeFile(rows, { brandName: site.name ?? site.domain, builtAt }) };
}

/**
 * Which passages the agent's answers on a finished call relied on: each agent line of some length is looked up,
 * and the passage it matches best (most of its words) counts as used. Works for every engine, Muktam included,
 * since it reads the transcript, not the lookups. Never throws.
 */
export async function noteKnowledgeUse(site, transcript = []) {
  try {
    const lines = (transcript ?? []).filter((turn) => turn.role === 'agent' && String(turn.text ?? '').length >= 40);
    if (!lines.length) return 0;
    const passages = (await callingStore.knowledge.find({ siteId: site.id })).filter((row) => row.enabled !== false);
    const hits = new Map();
    for (const line of lines) {
      const best = searchPassages(passages, line.text, { limit: 1 }).results[0];
      if (best && best.coverage >= 0.6) hits.set(best.id, (hits.get(best.id) ?? 0) + 1);
    }
    const at = now().toISOString();
    for (const [id, count] of hits) {
      const row = passages.find((passage) => passage.id === id);
      await callingStore.knowledge.update(site.id, id, { usedCount: (row?.usedCount ?? 0) + count, lastUsedAt: at });
    }
    return hits.size;
  } catch (err) {
    logger.warn(`Calling: could not note which passages a call used: ${err.message}`);
    return 0;
  }
}

export async function removeKnowledge(site, id, actor) {
  const row = await callingStore.knowledge.get(site.id, id);
  if (!row) throw new HttpError(404, 'Passage not found');
  if (row.source !== 'manual') throw new HttpError(400, 'A passage from the website or Brand → Facts is switched off, not deleted (it would return on the next build).');
  await callingStore.knowledge.remove(site.id, id);
  recordEvent({ actor, siteId: site.id, action: 'calling.knowledge.remove', entityType: 'calling_knowledge', entityId: id, summary: 'Removed a calling fact' });
  return { removed: true };
}

/** What the agent would find for a question: the screen's "test a question", and the pipeline engine's lookup. */
export async function lookup(site, { query, category = '' } = {}) {
  const passages = await callingStore.knowledge.find({ siteId: site.id });
  const result = searchPassages(passages, String(query ?? ''), { category });
  return { ...result, results: result.results.map(({ id, source, url, title, text, score, coverage }) => ({ id, source, url, title, text, score, coverage })) };
}

// ---------------------------------------------------------------------------------------------------
// The voice agent

const sameToken = (given, expected) => {
  const a = Buffer.from(String(given ?? ''));
  const b = Buffer.from(String(expected ?? ''));
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
};

/** The voice agent's shared token, compared in constant time; the same 401 for every failure. */
export function authenticateAgent(token) {
  if (!config.calling.agentToken || !sameToken(token, config.calling.agentToken)) throw new HttpError(401, 'Not authorised.');
}

/**
 * A call has connected to the voice agent. Finds the call (our id from Smartflo's custom fields when they
 * reach the agent, else the latest call being dialled to that number), or records an inbound call. Returns
 * everything the agent needs: which engine, the greeting, the instructions and the knowledge.
 */
export async function startSession(site, body = {}) {
  const phone = normalizePhone(body.customerNumber ?? body.from ?? body.to);
  const callId = body.callId ? compactId(body.callId) : null;
  const direction = body.direction === 'inbound' ? 'inbound' : 'outbound';
  const calls = await callingStore.calls.find({ siteId: site.id });
  let call =
    (callId && calls.find((row) => compactId(row.id) === callId)) ||
    (phone && calls.filter((row) => row.phone === phone && ['dialing', 'in_progress'].includes(row.status)).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0]) ||
    null;
  const engine = config.calling.engine;
  if (!call) {
    if (!phone) throw new HttpError(400, 'No call matches, and no caller number was sent.');
    call = await callingStore.calls.insert({ siteId: site.id, source: 'inbound', direction, phone, status: 'in_progress', attemptCount: 1, maxAttempts: 1, attempts: [{ n: 1, at: now().toISOString(), refId: body.streamSid ?? null, status: null }], engine });
  } else {
    call = await callingStore.calls.update(site.id, call.id, { status: 'in_progress', engine });
  }

  const [profile, passages] = await Promise.all([getProfile(site), callingStore.knowledge.find({ siteId: site.id })]);
  const label = categoryLabel(call.category, site.categories ?? []);
  const purpose = purposeFor(profile, call.context?.purpose);
  // The name, voice and language chosen when the call was placed (greetingFor), else the site's single name
  const agentName = call.context?.agentName || profile.agentName;
  const who = { brandName: site.name ?? site.domain, agentName, customerName: call.name, categoryLabel: label, message: call.message, fallbackLine: profile.fallbackLine, brief: callBrief(purpose) };
  const chosen = engine === 'realtime' ? knowledgeForCall(passages, { category: call.category ?? '' }) : [];
  return {
    callId: call.id,
    engine,
    voice: call.context?.voice === 'male' ? 'male' : 'female',
    // How the voice agent speaks and hears this call (Settings → AI calling): read here, not from the agent's .env
    agent: voiceAgentOptions(call.context?.voice),
    // Sarvam's code for the language the call opens in (the customer's, from their PIN code), English if none
    language: call.context?.language && call.context.language !== 'en' ? `${call.context.language}-IN` : 'en-IN',
    model: engine === 'pipeline' ? config.calling.pipelineModel : config.calling.realtimeModel,
    greeting: greeting({ ...who, introLine: call.context?.introLine ?? introLine({ source: call.context?.source, category: call.category, siteCategories: site.categories ?? [], reference: call.context?.reference, purpose }) }),
    fallbackLine: profile.fallbackLine,
    maxCallSeconds: profile.maxCallSeconds,
    category: call.category,
    instructions: engine === 'realtime' ? realtimeInstructions({ ...who, passages: chosen }) : pipelineSystem(who),
    knowledge: chosen.map(({ id, title, text, url }) => ({ id, title, text, url })),
  };
}

/** The voice agent's options for one call, from Settings → AI calling. Pure apart from config. */
export function voiceAgentOptions(voice) {
  const c = config.calling;
  return {
    speaker: voice === 'male' ? c.voiceMale || 'shubh' : c.voiceFemale || 'priya',
    sttModel: c.sttModel || 'saaras:v3',
    sttMode: c.sttMode === 'transcribe' ? 'transcribe' : 'translate',
    highVad: c.highVad === 'on',
    openaiVoice: c.openaiVoice || 'marin',
    usdInr: Number(c.usdInr) > 0 ? Number(c.usdInr) : 88,
  };
}

/** The pipeline engine's lookup for one question, scoped to the call's category. */
export async function sessionLookup(site, body = {}) {
  const call = body.callId ? await callingStore.calls.get(site.id, body.callId) : null;
  return lookup(site, { query: body.query, category: body.category ?? call?.category ?? '' });
}

const cleanTranscript = (turns) =>
  (Array.isArray(turns) ? turns : [])
    .map((turn) => ({ role: turn?.role === 'agent' || turn?.role === 'assistant' ? 'agent' : 'customer', text: String(turn?.text ?? '').trim().slice(0, 2000) }))
    .filter((turn) => turn.text)
    .slice(0, 400);

/**
 * The voice agent's report when a call ends: transcript, outcome and summary. Code checks the transcript
 * against the knowledge base, and n8n writes the result to the enquiry in the panel as a remark.
 */
export async function receiveResult(site, body = {}) {
  const call = body.callId ? await callingStore.calls.get(site.id, String(body.callId)) : null;
  if (!call) throw new HttpError(404, 'Call not found');
  const transcript = cleanTranscript(body.transcript);
  const outcome = OUTCOMES.includes(body.outcome) ? body.outcome : transcript.some((turn) => turn.role === 'customer') ? null : 'no_conversation';
  const passages = await callingStore.knowledge.find({ siteId: site.id });
  const flags = checkTranscript({
    transcript,
    knowledgeText: passages.filter((passage) => passage.enabled !== false).map((passage) => passage.text).join(' '),
    // The customer's own name and the agent's are not "names the knowledge base does not mention"
    brandText: [site.name, site.domain, ...(site.categories ?? []), call.name, call.context?.agentName, (await getProfile(site)).agentName].filter(Boolean).join(' '),
  });
  const cost = Number(body.costUsd);
  const duration = Number(body.durationSeconds);
  return finishCall(site, call, {
    transcript,
    outcome,
    summary: String(body.summary ?? '').trim().slice(0, 2000) || null,
    language: String(body.language ?? '').trim().slice(0, 20) || null,
    durationSeconds: Number.isFinite(duration) ? Math.round(duration) : call.durationSeconds ?? null,
    costUsd: Number.isFinite(cost) ? Number(cost.toFixed(4)) : null,
    flags,
    engine: body.engine === 'pipeline' || body.engine === 'realtime' ? body.engine : call.engine,
  });
}

/** Closes an answered call with its result, then writes the remark to the enquiry in the panel through n8n. */
async function finishCall(site, call, patch, { callbackTime = null } = {}) {
  const updated = await callingStore.calls.update(site.id, call.id, { status: 'completed', nextAttemptAt: null, ...patch });
  const { outcome, flags } = updated;
  recordEvent({ actor: ACTOR, siteId: site.id, action: 'calling.call.result', entityType: 'calling_call', entityId: call.id, summary: `Call with ${maskPhone(call.phone)} ended: ${outcome ?? 'no outcome'}${flags.length ? `, ${flags.length} check(s) flagged` : ''}`, details: { engine: updated.engine, flags: flags.map((flag) => flag.code) } });

  const final = await sendRemark(site, updated, { callbackTime });
  // Which passages the agent's answers relied on: the Knowledge tab shows those first
  await noteKnowledgeUse(site, final.transcript);
  // The advisor's part: the alert, the callback they agreed, and the details a consenting customer asked for
  await afterCall(site, final, { callbackTime });
  nextInLine(site);
  return { ok: true, callId: call.id, outcome, flags: final.flags.length };
}

/** The callback time agreed on the call: the one just read, else the latest attempt's. Pure. */
const callbackOf = (call, callbackTime = null) =>
  callbackTime ?? [...(call.attempts ?? [])].reverse().find((attempt) => attempt.callbackTime)?.callbackTime ?? null;

/** The remark the panel gets for a finished call, from what the call holds now. Pure. */
export function remarkFor(call, { callbackTime = null } = {}) {
  if (call.status === 'missed') {
    const tries = call.attemptCount ?? (call.attempts ?? []).length;
    return `AI call: not connected (not answered after ${tries} ${tries === 1 ? 'try' : 'tries'}).`;
  }
  const callback = callbackOf(call, callbackTime);
  const flags = call.flags ?? [];
  return [
    `AI call (${call.engine ?? 'voice agent'}): ${call.outcome ?? 'no outcome'}.`,
    call.summary,
    call.context?.purposeName ? `Purpose: ${call.context.purposeName}.` : null,
    callback ? `Callback: ${callback}.` : null,
    flags.length ? `${flags.length} line(s) need a check in RankScope.` : null,
  ].filter(Boolean).join(' ');
}

/**
 * The call's details the panel keeps beside the remark (its Remark history and Latest call column show them):
 * keyed by RankScope's call id so a resent remark updates the same row. Pure.
 */
export function aiCallFor(call, { callbackTime = null } = {}) {
  const answered = [...(call.attempts ?? [])].reverse().find((attempt) => attempt.status === 'answered') ?? (call.attempts ?? []).at(-1);
  return {
    call_id: call.id,
    engine: call.engine ?? null,
    // Never answered, after every try: the panel's "Not connected" (its Archive filter)
    outcome: call.status === 'missed' ? 'not_connected' : call.outcome ?? null,
    summary: call.summary ?? null,
    callback_time: callbackOf(call, callbackTime),
    duration_seconds: Number.isFinite(call.durationSeconds) ? call.durationSeconds : null,
    recording_url: call.recordingUrl ?? null,
    language: call.language ?? null,
    purpose: call.context?.purposeName ?? null,
    called_at: answered?.at ?? call.updatedAt ?? null,
  };
}

/**
 * Whether a finished call's remark has not reached the panel yet: an answered call from a panel enquiry
 * whose last remark attempt was not `sent`. A remark that went through is never sent twice. Pure.
 */
export function remarkPending(call) {
  if (!['completed', 'missed'].includes(call.status) || !call.enquiryRef) return false;
  const last = [...(call.followups ?? [])].reverse().find((entry) => entry.channel === 'remark');
  // 'gone': the panel has no such enquiry any more, so there is nothing to send it to
  return !['sent', 'gone'].includes(last?.status);
}

const ENQUIRY_GONE = 'The enquiry is no longer in the panel (deleted, or replaced by a new upload), so there is nothing to add this result to. It stays here.';

/** Writes the call's result to its enquiry in the panel, through n8n, and keeps the attempt on the call. */
async function sendRemark(site, call, { callbackTime = null } = {}) {
  // A call that did not come from a panel enquiry (a test call, a number typed here) has no row to remark on:
  // sending it anyway made the panel answer 422 "source_id and remark are required"
  if (!call.enquiryRef) {
    const entry = { channel: 'remark', at: now().toISOString(), status: 'skipped', error: 'Not from a panel enquiry (e.g. a test call), so there is no enquiry in the panel to add it to.' };
    return callingStore.calls.update(site.id, call.id, { followups: [...(call.followups ?? []), entry] });
  }
  const sent = await toN8n(site, {
    type: 'result',
    call: { id: call.id, enquiryRef: call.enquiryRef, category: call.category },
    phone: call.phone,
    name: call.name,
    outcome: call.outcome,
    summary: call.summary,
    language: call.language,
    remark: remarkFor(call, { callbackTime }),
    aiCall: aiCallFor(call, { callbackTime }),
  });
  const gone = !sent.ok && !sent.skipped && enquiryGone(sent.error);
  const entry = { channel: 'remark', at: now().toISOString(), status: sent.ok ? 'sent' : sent.skipped ? 'skipped' : gone ? 'gone' : 'failed', error: sent.ok ? null : gone ? ENQUIRY_GONE : sent.error };
  return callingStore.calls.update(site.id, call.id, { followups: [...(call.followups ?? []), entry] });
}

/** What a Muktam call is still missing that reading it again could fill. Pure. */
const missingFromMuktam = (call) =>
  call.engine === 'muktam' && call.status === 'completed' && (call.attempts ?? []).some((attempt) => attempt.transcriptUrl) && (!call.transcript?.length || !call.summary || !call.language);

/**
 * "Sync" on one call: reads a finished Muktam call again when something is still missing, then sends the
 * panel remark if it never arrived. Returns the call and what was done, in words for the screen.
 */
export async function syncCall(site, id, actor) {
  let call = await getCall(site, id);
  const done = [];
  if (missingFromMuktam(call)) {
    call = await refreshMuktamCall(site, call.id, actor);
    const error = [...(call.attempts ?? [])].reverse().find((attempt) => attempt.transcriptUrl)?.transcriptError;
    done.push(error ? `Muktam: ${error}` : 'Read again from Muktam.');
  }
  if (remarkPending(call)) {
    call = await sendRemark(site, call);
    const last = call.followups.at(-1);
    done.push(last.status === 'sent' ? 'Remark sent to the panel.' : `Remark not sent: ${last.error ?? 'n8n did not take it'}.`);
  }
  if (!done.length) done.push('Nothing to sync: this call is up to date.');
  recordEvent({ actor, siteId: site.id, action: 'calling.call.sync', entityType: 'calling_call', entityId: call.id, summary: `Synced the call with ${maskPhone(call.phone)}: ${done.join(' ')}` });
  return { call, done };
}

/** Calls whose remark is resent by one "Sync" on the page: recent, and a handful at a time. */
const SYNC_DAYS = 30;
const SYNC_MAX = 20;

/**
 * "Sync" for the whole page: sends every recent remark that has not reached the panel, oldest first, at most
 * SYNC_MAX. When the first one is refused for a reason every other would share (n8n not set up, no remark
 * address), it stops there and says why instead of failing twenty times.
 */
export async function syncPending(site, actor) {
  const since = now().getTime() - SYNC_DAYS * 86_400_000;
  const pending = (await callingStore.calls.find({ siteId: site.id, status: ['completed', 'missed'] }))
    .filter((call) => remarkPending(call) && new Date(call.createdAt).getTime() >= since)
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  let sent = 0;
  let failed = 0;
  let reason = null;
  // Enquiries the panel no longer has: their remarks stop waiting, and the page names them once
  const gone = [];
  for (const call of pending.slice(0, SYNC_MAX)) {
    const last = (await sendRemark(site, call)).followups.at(-1);
    if (last.status === 'sent') {
      sent += 1;
      continue;
    }
    if (last.status === 'gone') {
      gone.push(call.name || maskPhone(call.phone));
      continue;
    }
    failed += 1;
    // Named, so the person can open that call
    reason = `${call.name || maskPhone(call.phone)}: ${last.error ?? 'n8n did not take it'}`;
    if (last.status === 'skipped' || failed >= 3) break;
  }
  const left = pending.length - sent - gone.length;
  if (pending.length) {
    const goneWords = gone.length ? `, ${gone.length} no longer in the panel` : '';
    recordEvent({ actor, siteId: site.id, action: 'calling.sync', entityType: 'site', entityId: site.id, summary: `Synced AI calling: ${sent} remark(s) sent${goneWords}, ${left} still waiting`, error: reason });
  }
  return { pending: pending.length, sent, failed, left, reason, gone };
}

/**
 * Muktam's Webhook node when one of its calls ends (`muktam.js` MUKTAM_PAYLOAD). The call is found by the
 * id we put in its initial context, else by Muktam's run id. Nothing said means it was not answered: the
 * same retry rules as a missed Smartflo call. Muktam has the transcript; we keep its link, the QA score and
 * the callback time on the attempt (a JSON column), and turn its rule-breaking QA tags into checks.
 */
export async function receiveMuktam(site, body = {}) {
  const result = parseMuktamResult(body ?? {});
  const byId = result.callId ? await callingStore.calls.get(site.id, result.callId) : null;
  const call = byId ?? (result.runId ? (await callingStore.calls.find({ siteId: site.id })).find((row) => (row.attempts ?? []).some((attempt) => attempt.refId === result.runId)) : null);
  if (!call) return { matched: false, reason: 'No call matches this result.' };
  if (!['dialing', 'in_progress'].includes(call.status)) return { matched: true, callId: call.id, ignored: `The call is already ${call.status}.` };

  const attempts = (call.attempts ?? []).map((attempt) => ({ ...attempt }));
  const current = attempts.find((attempt) => result.runId && attempt.refId === result.runId) ?? attempts.at(-1);
  if (current) {
    Object.assign(current, { transcriptUrl: result.transcriptUrl, callbackTime: result.callbackTime, qaScore: result.qaScore, sentiment: result.sentiment, qaTags: result.tags, missing: missingFields(body) });
  }

  if (!result.answered) {
    const profile = await getProfile(site);
    const withDetails = { ...call, attempts };
    const { patch, followup } = afterHangup(withDetails, { status: 'missed', refId: current?.refId ?? null, durationSeconds: result.durationSeconds, recordingUrl: result.recordingUrl }, profile, now());
    const updated = await callingStore.calls.update(site.id, call.id, patch);
    if (followup) await sendFollowups(site, updated, profile);
    // Every try missed: the panel hears "not connected", so the lead can be archived there
    if (updated.status === 'missed') await sendRemark(site, updated);
    nextInLine(site);
    return { matched: true, callId: call.id, status: updated.status };
  }

  const read = await readMuktamCall(site, call, result);
  if (current) Object.assign(current, read.attempt);
  // WhatsApp consent: Muktam's explicit "yes", kept only with the transcript lines where it was asked and answered
  const consent = whatsappConsent({ said: result.whatsappConsent, transcript: read.call.transcript ?? call.transcript ?? [], at: now().toISOString() });
  const answered = await finishCall(site, call, {
    ...(consent ? { context: { ...(call.context ?? {}), whatsappConsent: consent } } : {}),
    attempts: current ? attempts.map((attempt) => (attempt === current ? { ...attempt, status: 'answered', durationSeconds: result.durationSeconds, endedAt: now().toISOString() } : attempt)) : attempts,
    ...read.call,
    durationSeconds: result.durationSeconds ?? call.durationSeconds ?? null,
    recordingUrl: result.recordingUrl ?? call.recordingUrl ?? null,
    flags: flagsFromTags(result.tags),
    engine: 'muktam',
  }, { callbackTime: read.attempt.callbackTime });
  return { matched: true, ...answered };
}

/**
 * What RankScope adds to Muktam's report of an answered call: the transcript (downloaded from its link, so
 * it stays readable here when Muktam's link expires), the language it was in, and, only when Muktam sent
 * none, an outcome and summary written from that transcript. Never throws.
 */
async function readMuktamCall(site, call, { transcriptUrl = null, outcome = null, summary = null, callbackTime = null } = {}) {
  const fetched = transcriptUrl ? await fetchMuktamTranscript(transcriptUrl) : { ok: false, error: 'Muktam sent no transcript link.' };
  const transcript = fetched.ok ? fetched.transcript : call.transcript ?? [];
  const filled = [];
  if ((!summary || !outcome) && transcript.length) {
    const written = await summarizeCall(site, call, transcript);
    if (written?.summary && !summary) {
      summary = written.summary;
      filled.push('summary');
    }
    if (written?.outcome && !outcome) {
      outcome = written.outcome;
      filled.push('outcome');
    }
    if (written?.callbackTime && !callbackTime) {
      callbackTime = written.callbackTime;
      filled.push('callback time');
    }
  }
  return {
    call: { transcript, language: languageOf(transcript) ?? call.language ?? null, outcome, summary },
    attempt: { callbackTime, transcriptError: fetched.ok ? null : fetched.error, writtenByRankScope: filled },
  };
}

/**
 * "Get it from Muktam again" on a finished Muktam call: downloads the transcript and fills what is still
 * empty (language, outcome, summary). Changes nothing Muktam or a person already set, and sends no remark.
 */
export async function refreshMuktamCall(site, id, actor) {
  const call = await getCall(site, id);
  if (call.engine !== 'muktam' || call.status !== 'completed') throw new HttpError(409, 'Only a finished Muktam call can be read again from Muktam.');
  const attempts = (call.attempts ?? []).map((attempt) => ({ ...attempt }));
  const current = [...attempts].reverse().find((attempt) => attempt.transcriptUrl) ?? null;
  if (!current) throw new HttpError(409, "Muktam sent no transcript link for this call. Add transcript_url to its Webhook node's payload (Calling → Setup).");
  const read = await readMuktamCall(site, call, { transcriptUrl: current.transcriptUrl, outcome: call.outcome, summary: call.summary, callbackTime: current.callbackTime });
  Object.assign(current, read.attempt, { writtenByRankScope: [...new Set([...(current.writtenByRankScope ?? []), ...read.attempt.writtenByRankScope])] });
  const updated = await callingStore.calls.update(site.id, call.id, { ...read.call, attempts });
  recordEvent({ actor, siteId: site.id, action: 'calling.call.refresh', entityType: 'calling_call', entityId: call.id, summary: `Read the call with ${maskPhone(call.phone)} again from Muktam`, error: read.attempt.transcriptError ?? null });
  return updated;
}
