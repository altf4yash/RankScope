import { generateJson, isAiConfigured, nonSearchingProvider } from '../ai/aiClient.js';
import { recordEvent } from '../audit/index.js';
import { brandDigest, buildBrandContext } from '../marketing/brand/context.js';
import { callingStore } from '../../store/callingStore.js';
import { HttpError } from '../../utils/errors.js';
import { getProfile, saveProfile } from './index.js';
import { unbracket, unsupportedFigures } from './purposeDraft.js';
import { parsePurposes, resolveProfile } from './rules.js';

/**
 * The call review agent: reads answered calls, finds where the voice agent went wrong, and proposes the
 * smallest fix, which a person accepts with one click (AI calling → Suggestions).
 *
 *   brief    a call purpose's brief, rewritten: Accept saves it (the purpose must still read as it did)
 *   muktam   a rule for Muktam's prompt, which has no API: a person copies it there and marks it done
 *   hint     something to consider (a setting, a practice): marked done or dismissed
 *
 * The model finds and words the problem; code owns the rest. Evidence is copied from the stored transcript
 * by line number (a finding with no real line is dropped); a new brief must pass the same checks as a typed
 * one and may not add a figure that is in neither the old brief nor the brand profile; a problem still open or
 * turned down is not raised again, and one already fixed only when a call made after the fix shows it (the fix
 * did not work, or a Muktam rule marked done was never published); nothing changes until a person accepts.
 * Each call is read once. Daily task `callingreview` (off until turned on) and "Review now".
 */

export const SUGGESTION_KINDS = ['brief', 'muktam', 'hint'];
/** Calls per AI call (a few thousand tokens each), and AI calls per run: calls come every hour, so a daily run
 * reads up to 40 (at most about $0.10), and a quiet day costs one call or none. */
export const BATCH_CALLS = 8;
const MAX_BATCHES = 5;
const MAX_FINDINGS = 5;
/** Only recent calls: the agent's setup changes, and old calls would raise what is already fixed. */
const REVIEW_DAYS = 14;
/** How far back a suggestion counts as raised. Calls come every hour, so a month is plenty. */
const REMEMBER_DAYS = 30;
/** A dismissed suggestion stays quiet this long; after it, a problem still happening is raised again. */
const DISMISS_QUIET_DAYS = 7;
const BRIEF_MAX = 1400;

/** Answered calls the agent has not read yet: the newest BATCH_CALLS × MAX_BATCHES, in the order they happened. Pure. */
export function callsToReview(calls, now = new Date()) {
  const since = new Date(now).getTime() - REVIEW_DAYS * 86_400_000;
  return calls
    .filter((call) => call.status === 'completed' && !call.reviewedAt && new Date(call.createdAt).getTime() >= since)
    .filter((call) => (call.transcript ?? []).length >= 3 && call.transcript.some((turn) => turn.role === 'customer'))
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .slice(-BATCH_CALLS * MAX_BATCHES);
}

/** How many distinct calls a list of evidence comes from. Pure. */
const callsIn = (evidence) => new Set((evidence ?? []).map((item) => item.callId)).size;

const words = (text) => new Set(String(text ?? '').toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);
/** Two titles or problems that say the same thing (most of the shorter one's words in the longer). Pure. */
export function sameProblem(a, b) {
  const x = words(a);
  const y = words(b);
  if (!x.size || !y.size) return false;
  const shared = [...x].filter((word) => y.has(word)).length;
  return shared / Math.min(x.size, y.size) >= 0.6;
}

const clip = (value, max) => String(value ?? '').trim().slice(0, max);

/**
 * The model's findings, checked: evidence lines copied from the calls, a brief that passes the purpose
 * checks and adds no figure, and what was said before handled (below). Returns `[{ kind, target, title,
 * problem, evidence, change, mergeInto? }]`: `mergeInto` names an open suggestion that this one adds proof
 * to. Pure.
 *
 * Said before: still open → its new proof is added to the open one ("seen in 14 calls"); fixed (accepted or
 * done) → raised again only with proof from calls made after the fix; dismissed → quiet for
 * DISMISS_QUIET_DAYS, then raised again only with proof from calls made after the dismissal.
 *
 * @param {{ calls: Map<string, object>, profile: object, digest: string, existing: object[], now?: Date }} context
 *   `calls` by the key the model saw (c1, c2…); `existing` the suggestions raised in the last REMEMBER_DAYS.
 */
export function cleanFindings(findings, { calls, profile, digest = '', existing = [], now = new Date() }) {
  const purposes = resolveProfile(profile).purposes ?? [];
  const out = [];
  for (const finding of Array.isArray(findings) ? findings : []) {
    if (out.length >= MAX_FINDINGS) break;
    const kind = SUGGESTION_KINDS.includes(finding?.kind) ? finding.kind : null;
    const title = clip(finding?.title, 120);
    const problem = clip(finding?.problem, 600);
    if (!kind || title.length < 5) continue;

    // The proof is the transcript as stored, never the model's retelling of it
    const evidence = [];
    for (const item of Array.isArray(finding.evidence) ? finding.evidence : []) {
      const call = calls.get(String(item?.call ?? '').trim());
      if (!call) continue;
      const lines = [...new Set((Array.isArray(item.lines) ? item.lines : []).map(Number))]
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= call.transcript.length)
        .sort((a, b) => a - b)
        .slice(0, 6)
        .map((n) => ({ n, role: call.transcript[n - 1].role, text: clip(call.transcript[n - 1].text, 400) }));
      // `at`: when the call happened, which decides whether a problem came back after its fix
      if (lines.length) evidence.push({ callId: call.id, name: call.name ?? null, at: call.createdAt ?? null, lines });
    }
    if (!evidence.length) continue;

    let target = null;
    let change;
    if (kind === 'brief') {
      const purpose = purposes.find((item) => item.id === String(finding.purposeId ?? '').trim());
      if (!purpose) continue;
      const after = unbracket(clip(finding.newBrief, BRIEF_MAX)).text;
      if (!after || after === purpose.brief) continue;
      if (parsePurposes([{ ...purpose, brief: after }]).error) continue;
      // A brief may be reworded, never given a fee, a price or a figure nobody gave
      if (unsupportedFigures(after, `${purpose.brief}\n${purpose.opening}\n${digest}`).length) continue;
      target = purpose.id;
      change = { before: purpose.brief, after };
    } else if (kind === 'muktam') {
      const text = clip(finding.text, 600);
      if (text.length < 15) continue;
      change = { where: clip(finding.where, 120) || 'for every call', text };
    } else {
      const text = clip(finding.text, 500) || problem;
      if (text.length < 15) continue;
      change = { text };
    }

    // Said before? An open one (or, for a brief, the purpose's open brief) gets this proof added
    const similar = existing.filter(
      (item) => item.kind === kind && (kind !== 'brief' || item.target === target) && (sameProblem(item.title, title) || sameProblem(item.problem, problem)),
    );
    // A Muktam rule or hint for a problem an open brief already fixes goes onto the brief (one click beats a paste)
    const openBrief = kind !== 'brief' ? existing.find((item) => item.kind === 'brief' && item.status === 'open' && (sameProblem(item.title, title) || sameProblem(item.problem, problem))) : null;
    const open = kind === 'brief' ? existing.find((item) => item.kind === 'brief' && item.target === target && item.status === 'open') : openBrief ?? similar.find((item) => item.status === 'open');
    if (open) {
      out.push({ kind, target, title, problem, evidence, change, mergeInto: open.id });
      continue;
    }
    // Decided before: the latest decision says whether it may come back, and from which calls on
    const decided = similar.filter((item) => ['accepted', 'done', 'dismissed'].includes(item.status) && item.decidedAt).sort((a, b) => String(b.decidedAt).localeCompare(String(a.decidedAt)));
    let proof = evidence;
    if (decided.length) {
      const last = decided[0];
      const decidedAt = new Date(last.decidedAt).getTime();
      if (last.status === 'dismissed' && new Date(now).getTime() - decidedAt < DISMISS_QUIET_DAYS * 86_400_000) continue;
      // Only calls made after the decision count: then the fix did not work (or a Muktam rule marked done was
      // never published), or a problem a person turned down keeps happening
      proof = evidence.filter((item) => item.at && new Date(item.at).getTime() > decidedAt);
      if (!proof.length) continue;
      change = { ...change, recurring: { since: last.decidedAt, title: last.title, status: last.status } };
    }
    out.push({ kind, target, title, problem, evidence: proof, change: { ...change, seen: callsIn(proof) } });
  }
  // The same problem raised in one answer as both a brief and a Muktam rule (found live): the brief alone
  const briefs = out.filter((item) => item.kind === 'brief');
  return out.filter((item) => item.kind === 'brief' || item.mergeInto || !briefs.some((brief) => sameProblem(brief.title, item.title) || sameProblem(brief.problem, item.problem)));
}

const SCHEMA = {
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: SUGGESTION_KINDS },
          purposeId: { type: 'string' },
          title: { type: 'string' },
          problem: { type: 'string' },
          evidence: {
            type: 'array',
            items: { type: 'object', properties: { call: { type: 'string' }, lines: { type: 'array', items: { type: 'integer' } } }, required: ['call', 'lines'] },
          },
          newBrief: { type: 'string' },
          where: { type: 'string' },
          text: { type: 'string' },
        },
        required: ['kind', 'purposeId', 'title', 'problem', 'evidence', 'newBrief', 'where', 'text'],
      },
    },
  },
  required: ['findings'],
};

const SYSTEM = [
  'You review phone calls an AI voice agent made for a business, find where the agent went wrong, and propose the',
  'smallest fix. The people reading your findings will change the agent\'s instructions from them.',
  '',
  'Two kinds of call:',
  '- An enquiry call (no purpose): a reply to someone who sent an enquiry. The agent follows a prompt kept in the',
  '  voice platform (Muktam): understand the need, answer only from its knowledge file, say the fallback line when',
  '  the answer is not there, book an advisor callback, say it is an AI whenever asked.',
  '- A purpose call: outreach to people who did not contact us, following a saved brief (given below).',
  '',
  'Look for: not following the brief; the fallback line ("I don\'t want to give you wrong information") when the brief',
  'or the knowledge had the answer; talking to the person as someone else (as a pet owner to a vet clinic); pitching',
  'the wrong thing; misunderstanding or mishearing the person; repeating itself or long answers; missing the next',
  'step; saying something not in the brief or knowledge (a fee, a price, a promise); not admitting it is an AI.',
  'Go through every call line by line against each item of that list: one call often has more than one problem,',
  'and each distinct problem is its own finding (a misheard reply is a hint; talking to the wrong person is a brief',
  'or a Muktam rule; the fallback line misused is a Muktam rule).',
  '',
  'Each finding is one kind:',
  `- brief: the fix is a change to a purpose's brief (purpose calls only). purposeId, and newBrief: the WHOLE new brief,`,
  `  keeping everything that worked and changing only what fixes the problem, at most ${BRIEF_MAX} characters. Never add a fee,`,
  '  price, commission, discount, figure, name or promise that is not in the current brief or the business profile.',
  '- muktam: the fix is a rule for the agent\'s prompt in Muktam. where: "section A (enquiry calls)", "section B (purpose',
  '  calls)" or "for every call"; text: the exact rule to add, one or two sentences.',
  '- hint: something a person should consider that is neither (a setting, the speech recognition). text: what and why.',
  '',
  'evidence: the call key (c1, c2…) and the line numbers that show the problem. Report only real problems you can',
  'point to; if the calls went well, return no findings. At most 5 findings, the most important first. When a call',
  'shows a problem listed under "Already raised", report it again with that call as evidence and the same title: its',
  'proof is counted (and a fixed one that comes back after its fix date means the fix did not work: say so in',
  'problem). Leave fields that do not apply to the kind as empty strings.',
  'Write title (under 12 words) and problem (one or two sentences) in English, whatever language the call was in.',
].join('\n');

function promptFor({ picked, profile, existing }) {
  const purposes = resolveProfile(profile).purposes ?? [];
  const usedPurposes = purposes.filter((purpose) => picked.some(({ call }) => call.context?.purpose === purpose.id));
  return [
    usedPurposes.length ? 'PURPOSES (saved briefs)' : 'No purpose calls in this batch.',
    ...usedPurposes.map((purpose) => [`[${purpose.id}] ${purpose.name}`, purpose.audience ? `Who: ${purpose.audience}` : null, `Opening line: ${purpose.opening || '(none)'}`, `Brief:\n${purpose.brief}`].filter(Boolean).join('\n')),
    '',
    'CALLS',
    ...picked.map(({ key, call }) => {
      const purpose = purposes.find((item) => item.id === call.context?.purpose);
      return [
        `[${key}] made ${String(call.createdAt ?? '').slice(0, 16).replace('T', ' ')} UTC; ${purpose ? `purpose call: ${purpose.id}` : `enquiry call about ${call.category || 'no category'}`}; outcome: ${call.outcome ?? 'none'}${call.language ? `; language: ${call.language}` : ''}`,
        ...call.transcript.map((turn, index) => `${index + 1}. ${turn.role === 'agent' ? 'Agent' : 'Person'}: ${turn.text}`),
      ].join('\n');
    }),
    '',
    'ALREADY RAISED (report again, same title, when a call shows it)',
    existing
      .map((item) => {
        const when = String(item.decidedAt ?? '').slice(0, 16).replace('T', ' ');
        const state = item.status === 'open' ? 'open' : item.status === 'dismissed' ? `dismissed ${when} UTC` : `fixed ${when} UTC`;
        return `- ${item.title} (${state})`;
      })
      .join('\n') || '(nothing yet)',
  ].join('\n\n');
}

/**
 * New proof for an open suggestion: the newest evidence first (6 kept to show), the count of calls that showed
 * it, and for a brief the newer rewrite. Pure.
 */
export function mergeProof(open, finding) {
  const seenBefore = open.change?.seen ?? callsIn(open.evidence);
  // A newer brief rewrite replaces the open one's; anything else (a rule onto a brief, a rule onto the same
  // rule) only adds its proof and keeps the open one's own wording
  const rewrite = finding.kind === 'brief' && open.kind === 'brief';
  const change = rewrite ? { ...finding.change } : { ...open.change };
  return {
    ...(rewrite ? { title: finding.title, problem: finding.problem } : {}),
    evidence: [...finding.evidence, ...(open.evidence ?? [])].slice(0, 6),
    change: { ...change, seen: seenBefore + callsIn(finding.evidence) },
  };
}

/**
 * One review: the unread answered calls (up to 40), read 8 to an AI call, the checked findings saved as open
 * suggestions or added to the open ones. Each batch is marked read when it is done, so a failure part way
 * loses nothing already read. Returns `{ reviewed, created, updated }`; `reviewed: 0` when there is nothing
 * new to read (no AI call is made).
 */
export async function runReview(site, { actor = null } = {}) {
  if (!isAiConfigured()) throw new HttpError(503, 'No AI provider is set up (Settings → AI).');
  const [profile, calls] = await Promise.all([getProfile(site), callingStore.calls.find({ siteId: site.id, status: 'completed' })]);
  const unread = callsToReview(calls);
  if (!unread.length) return { reviewed: 0, created: 0, updated: 0 };

  const since = Date.now() - REMEMBER_DAYS * 86_400_000;
  const existing = (await callingStore.suggestions.find({ siteId: site.id })).filter((item) => new Date(item.createdAt).getTime() >= since);
  const digest = brandDigest(await buildBrandContext(site));
  let reviewed = 0;
  let created = 0;
  let updated = 0;

  for (let start = 0; start < unread.length; start += BATCH_CALLS) {
    const picked = unread.slice(start, start + BATCH_CALLS).map((call, index) => ({ key: `c${index + 1}`, call }));
    const { data } = await generateJson({
      label: 'calling:review',
      system: SYSTEM,
      prompt: `${promptFor({ picked, profile, existing })}\n\nBUSINESS PROFILE (verified facts only)\n${digest}`,
      schema: SCHEMA,
      provider: nonSearchingProvider(),
      spend: { siteId: site.id, feature: 'calling', entityType: 'calling_review', entityId: site.id },
    });

    const findings = cleanFindings(data?.findings, { calls: new Map(picked.map(({ key, call }) => [key, call])), profile, digest, existing });
    for (const finding of findings) {
      const open = finding.mergeInto ? existing.find((item) => item.id === finding.mergeInto) : null;
      if (open) {
        const saved = await callingStore.suggestions.update(site.id, open.id, mergeProof(open, finding));
        // The next batch sees the merged one, so a problem in every batch keeps counting on one card
        existing.splice(existing.indexOf(open), 1, saved ?? { ...open, ...mergeProof(open, finding) });
        updated += 1;
      } else {
        const { mergeInto, ...row } = finding;
        existing.push(await callingStore.suggestions.insert({ siteId: site.id, ...row, status: 'open' }));
        created += 1;
      }
    }
    const at = new Date().toISOString();
    for (const { call } of picked) await callingStore.calls.update(site.id, call.id, { reviewedAt: at });
    reviewed += picked.length;
  }
  recordEvent({ actor, siteId: site.id, action: 'calling.review', entityType: 'site', entityId: site.id, summary: `Reviewed ${reviewed} call(s): ${created} new suggestion(s), ${updated} updated` });
  return { reviewed, created, updated };
}

/** The suggestions, open ones first, then the most recently decided. */
export async function listSuggestions(site) {
  const rows = await callingStore.suggestions.find({ siteId: site.id });
  const rank = (item) => (item.status === 'open' ? 0 : 1);
  return rows.sort((a, b) => rank(a) - rank(b) || String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, 60);
}

/**
 * A person's decision. `accept` (a brief: saves it into the purpose, if the purpose still reads as it did
 * when the suggestion was made), `done` (a Muktam rule pasted, a hint acted on) or `dismiss`.
 */
export async function decideSuggestion(site, id, action, actor) {
  const suggestion = await callingStore.suggestions.get(site.id, id);
  if (!suggestion) throw new HttpError(404, 'Suggestion not found');
  if (suggestion.status !== 'open') throw new HttpError(409, `This suggestion was already ${suggestion.status}.`);
  if (!['accept', 'done', 'dismiss'].includes(action)) throw new HttpError(400, 'Accept, done or dismiss.');
  if (action === 'accept' && suggestion.kind !== 'brief') throw new HttpError(400, 'Only a brief can be accepted here: copy a Muktam rule into Muktam, then mark it done.');

  if (action === 'accept') {
    const profile = await getProfile(site);
    const purpose = (profile.purposes ?? []).find((item) => item.id === suggestion.target);
    if (!purpose) throw new HttpError(409, 'That call purpose was deleted. Dismiss this suggestion.');
    if (purpose.brief !== suggestion.change?.before) {
      throw new HttpError(409, 'The brief was edited after this was suggested, so accepting would undo that edit. Dismiss it, or press Review now after the next calls.');
    }
    await saveProfile(site, { purposes: profile.purposes.map((item) => (item.id === purpose.id ? { ...item, brief: suggestion.change.after } : item)) }, actor);
  }
  const status = { accept: 'accepted', done: 'done', dismiss: 'dismissed' }[action];
  const decided = await callingStore.suggestions.update(site.id, id, { status, decidedBy: actor?.username ?? actor?.name ?? null, decidedAt: new Date().toISOString() });
  recordEvent({ actor, siteId: site.id, action: `calling.suggestion.${action}`, entityType: 'calling_suggestion', entityId: id, summary: `${status[0].toUpperCase()}${status.slice(1)} the suggestion "${suggestion.title}"` });
  return decided;
}
