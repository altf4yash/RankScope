import { generateJson, isAiConfigured, nonSearchingProvider } from '../ai/aiClient.js';
import { HttpError } from '../../utils/errors.js';
import { brandDigest, buildBrandContext } from '../marketing/brand/context.js';
import { PURPOSE_LIMITS } from './rules.js';

/**
 * "Write with AI" for a call purpose (Calling → Settings → Call purposes): the opening line and the brief,
 * drafted from the purpose's name, who is called, what the person already typed, and the brand's verified
 * profile. A suggestion: nothing is saved until the person saves the settings.
 *
 * The agent repeats the brief to strangers on the phone, so the model may not supply the offer. Anything
 * specific that neither the brand profile nor the person gave (a fee, a commission, a discount, a partner
 * benefit) comes back as a [placeholder] the person must fill, and `parsePurposes` refuses to save one.
 * Figures the draft uses that appear in neither source are listed for the person to check.
 */

const SCHEMA = {
  type: 'object',
  properties: {
    opening: { type: 'string' },
    brief: { type: 'string' },
  },
  required: ['opening', 'brief'],
};

const SYSTEM = [
  'You write the brief for an AI voice agent that phones people on behalf of a business. The people being called',
  'did NOT contact the business: this is outreach (a partnership, a referral arrangement, a B2B offer), not a reply',
  'to an insurance enquiry.',
  '',
  'Write two things, in plain English:',
  '- opening: ONE sentence the agent says right after "Hi <name>, this is <agent> from <business>." It says why we',
  `  are calling, politely, without claiming they asked us or that we have met. At most ${PURPOSE_LIMITS.opening} characters.`,
  '- brief: what the agent should do on the call, as short plain sentences it can follow: who they are and why this',
  '  is worth their time; the two or three points to make; the one next step to ask for; what to do when they are busy',
  '  (offer a better time), want details in writing (offer to send them on WhatsApp or email) or are not interested',
  '  (thank them and end). At most 900 characters: short, no headings, no closing advice about tone.',
  '',
  'Facts: use only the business profile and the notes given. Never invent an offer, a fee, a commission, a discount,',
  'a price, a figure, a partner name, a guarantee or a claim about results. Where the brief needs a specific the',
  'profile and notes do not give, write a placeholder in square brackets saying what is needed, e.g.',
  '[what we offer clinics for each referral]. Keep the person\'s own notes and their wording where they gave any.',
  'Do not tell the agent to hide that it is an AI.',
].join('\n');

/** A list's own numbering ("1. ", "2) ") is not a figure. Pure. */
const withoutListNumbers = (text) => String(text).replace(/^[^\S\n]*\d{1,2}[.)][^\S\n]+/gm, '');

/** Numbers in `text` (12, 15-minute, 10%, 1,500) that appear nowhere in `sources`. Pure. */
export function unsupportedFigures(text, sources) {
  const numbers = (value) => (value.match(/\d[\d,.]*/g) ?? []).map((n) => n.replace(/[,.]+$/, '').replace(/,/g, ''));
  const known = new Set(numbers(String(sources)));
  return [...new Set(numbers(withoutListNumbers(text)).filter((n) => n && !known.has(n)))];
}

/**
 * Cut to `max` characters at the last full sentence (or line) that fits, never mid-word: the agent reads the
 * brief as written, and "…keep it conversational, clea" is what a blind slice left. Pure.
 */
export function clipAtSentence(text, max) {
  const value = String(text ?? '').trim();
  if (value.length <= max) return value;
  const head = value.slice(0, max);
  const end = Math.max(head.lastIndexOf('. '), head.lastIndexOf('.\n'), head.lastIndexOf('\n'), head.lastIndexOf('? '), head.lastIndexOf('! '));
  return (end > max / 2 ? head.slice(0, end + 1) : head.slice(0, head.lastIndexOf(' '))).trim();
}

/** The [placeholders] left in a draft, for the person to fill. Pure. */
export const placeholdersIn = (text) => [...new Set(String(text ?? '').match(/\[[^\]\n]{2,120}\]/g) ?? [])];

/**
 * Drafts the opening line and brief. `input`: `{ name, audience, opening, brief }` as typed (opening and brief
 * may already hold the person's notes). Returns `{ opening, brief, placeholders, checkFigures }`.
 */
export async function draftPurpose(site, input = {}) {
  const name = String(input.name ?? '').trim().slice(0, PURPOSE_LIMITS.name);
  if (name.length < 3) throw new HttpError(400, 'Give the purpose a name first, e.g. "Vet clinic partnership".');
  if (!isAiConfigured()) throw new HttpError(503, 'No AI provider is set up (Settings → AI).');

  const audience = String(input.audience ?? '').trim().slice(0, PURPOSE_LIMITS.audience);
  const notes = [String(input.opening ?? '').trim(), String(input.brief ?? '').trim()].filter(Boolean).join('\n').slice(0, PURPOSE_LIMITS.brief + PURPOSE_LIMITS.opening);
  const digest = brandDigest(await buildBrandContext(site));

  const { data } = await generateJson({
    label: 'calling:purpose-draft',
    system: SYSTEM,
    prompt: [
      `Purpose: ${name}`,
      `Who is called: ${audience || 'not given (infer it from the purpose name only)'}`,
      `The person's own notes (keep them): ${notes || 'none'}`,
      '',
      'Business profile (verified facts only):',
      digest,
    ].join('\n'),
    schema: SCHEMA,
    // The draft must come from the profile and the notes, never from a web search
    provider: nonSearchingProvider(),
    spend: { siteId: site.id, feature: 'calling', entityType: 'calling_purpose', entityId: name },
  });

  const opening = clipAtSentence(String(data?.opening ?? '').replace(/\s+/g, ' '), PURPOSE_LIMITS.opening);
  const brief = clipAtSentence(data?.brief, PURPOSE_LIMITS.brief);
  if (!opening || brief.length < 30) throw new HttpError(502, 'The AI did not return a usable draft. Try again.');
  const sources = `${name}\n${audience}\n${notes}\n${digest}`;
  return {
    opening,
    brief,
    placeholders: placeholdersIn(`${opening}\n${brief}`),
    checkFigures: unsupportedFigures(`${opening}\n${brief}`, sources),
  };
}
