import { STOCK_PHRASES, scoreVoice } from '../../pipeline/voice.js';
import { findTokens } from '../../pipeline/placeholders.js';
import { scoreDraft } from '../../pipeline/scoreDraft.js';
import { citationMarkers, companyNames } from './names.js';

/**
 * The Quality & Compliance Agent: the AI review every piece passes before it can go to a person.
 *
 * Deterministic on purpose. "Does this caption contain a banned claim?" has one right answer, and
 * asking a second model would make the answer depend on the day. Each check is a rule over the copy,
 * the brand profile and the platform spec, and returns a finding a person (and the rewrite pass) can
 * act on: what is wrong, and how to fix it.
 *
 * `fail` blocks the piece from waiting for approval; `warn` is shown but does not block.
 */

const norm = (text) =>
  ` ${String(text ?? '')
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^a-z0-9₹%'\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;

const contains = (haystack, phrase) => {
  const needle = norm(phrase).trim();
  return Boolean(needle) && haystack.includes(` ${needle} `);
};

// Emoji in the Unicode pictographic ranges, plus the common variation selector they ride with
const EMOJI = /\p{Extended_Pictographic}/gu;

/** A figure a reader would want a source for: a percentage, a rupee amount, "3x". */
const FIGURE = /(\d+(\.\d+)?\s?%|₹\s?\d|\brs\.?\s?\d|\b\d+(\.\d+)?x\b|\b\d{2,}(,\d{3})+\b)/i;

const finding = (id, severity, message, fix) => ({ id, severity, message, fix });

/**
 * Reviews one piece.
 *
 * @param {object} params
 * @param {object} params.spec      the platform spec
 * @param {object} params.body      the piece, in the spec's shape
 * @param {object} params.profile   the brand profile (voice, compliance, contentPreferences)
 * @param {boolean} [params.grounded] whether the writer could cite live sources
 * @returns {{ score: number, passed: boolean, issues: object[], scores?: object }}
 */
export function reviewContent({ spec, body, profile = {}, grounded = false }) {
  const issues = [];
  const add = (...args) => issues.push(finding(...args));
  const voice = profile.voice ?? {};
  const compliance = profile.compliance ?? {};
  const prefs = profile.contentPreferences ?? {};
  const limits = spec.limits ?? {};

  const copy = spec.checkText(body);
  const all = spec.textOf(body);
  const text = norm(all);

  // --- Compliance: the rules a business set, enforced on every piece -------------------------------
  for (const term of voice.bannedTerms ?? []) {
    if (contains(text, term)) add('banned-term', 'fail', `Uses the banned term "${term}".`, `Remove or rephrase "${term}".`);
  }
  for (const claim of compliance.bannedClaims ?? []) {
    if (contains(text, claim)) add('banned-claim', 'fail', `Makes a claim the brand never makes: "${claim}".`, 'Remove the claim, or state only what can be backed up.');
  }
  for (const disclaimer of compliance.disclaimers ?? []) {
    if (!contains(text, disclaimer)) {
      add('missing-disclaimer', 'fail', `Missing the required disclaimer: "${disclaimer}".`, 'Add it exactly as written.');
    }
  }
  const tokens = findTokens(body);
  if (tokens.length) {
    add('unfilled-facts', 'warn', `${tokens.length} fact(s) still to supply: ${tokens.join(', ')}.`, 'Add them on Brand → Facts (verified) or fill them in before approval.');
  }
  if (!grounded && FIGURE.test(copy)) {
    add('unsourced-figure', 'warn', 'Contains a figure with no source the reader can check.', 'Name the source in the copy, or make the claim without the number.');
  }

  // Footnote markers point at a sources list a post does not have (the engine strips them; this catches
  // ones typed in). Naming another company publicly is a compliance decision for the approver
  const markers = citationMarkers(all);
  if (markers.length) add('citation-markers', 'warn', `Footnote markers ${[...new Set(markers)].slice(0, 4).join(' ')} mean nothing on ${spec.label}.`, 'Remove them; name the source in words if it matters.');
  const others = companyNames(all, JSON.stringify(profile ?? {}));
  if (others.length) {
    add('names-companies', 'warn', `Names ${others.slice(0, 4).join(', ')}${others.length > 4 ? ` and ${others.length - 4} more` : ''}, which the brand profile does not mention.`, 'Check the business may name them publicly. Names you are allowed to use go in Brand → compliance review notes, and stop this warning.');
  }

  // --- Platform limits -------------------------------------------------------------------------------
  if (limits.text && copy.length > limits.text) {
    add('too-long', 'fail', `${copy.length} characters; ${spec.label} allows ${limits.text}.`, `Cut it to under ${limits.text} characters.`);
  } else if (limits.recommendedText && copy.length > limits.recommendedText * 1.5) {
    add('long', 'warn', `${copy.length} characters, well past the ~${limits.recommendedText} that performs on ${spec.label}.`, 'Tighten it.');
  }
  if (limits.hook && String(body.hook ?? '').length > limits.hook) {
    add('hook-too-long', 'warn', `The hook is ${String(body.hook).length} characters; only ~${limits.hook} show before "see more".`, 'Shorten the hook.');
  }
  if (limits.title) {
    const titles = [body.title, ...(body.titles ?? [])].filter(Boolean);
    const long = titles.filter((title) => title.length > limits.title);
    if (long.length) add('title-too-long', 'warn', `${long.length} title(s) longer than ${limits.title} characters.`, 'Shorten the title.');
  }
  if (limits.metaDescription && body.metaDescription != null) {
    const [min, max] = limits.metaDescription;
    const length = String(body.metaDescription).length;
    if (length < min || length > max) add('meta-description', 'warn', `Meta description is ${length} characters; aim for ${min}–${max}.`, 'Rewrite it to length.');
  }
  if (limits.hashtags) {
    const [min, max] = limits.hashtags;
    const count = (body.hashtags ?? []).length;
    if (count > max) add('hashtags', 'warn', `${count} hashtags; ${spec.label} works best with at most ${max}.`, `Keep the ${max} most specific.`);
    else if (count < min) add('hashtags', 'warn', `${count} hashtags; aim for at least ${min}.`, 'Add specific, niche hashtags.');
  }
  if (limits.slides) {
    const [min, max] = limits.slides;
    const count = (body.slides ?? []).length;
    if (count < min || count > max) add('slides', 'warn', `${count} slides; aim for ${min}–${max}.`, 'Adjust the number of slides.');
  }
  if (limits.seconds && spec.seconds) {
    const seconds = spec.seconds(body);
    if (seconds > limits.seconds) add('too-long-video', 'fail', `The scenes add up to ${seconds}s; the limit is ${limits.seconds}s.`, 'Cut or shorten scenes.');
  }
  if (spec.platform === 'x') {
    const long = (body.thread ?? []).filter((post) => post.length > 280);
    if (long.length) add('thread-too-long', 'fail', `${long.length} thread post(s) over 280 characters.`, 'Split or shorten them.');
  }

  // --- Voice ------------------------------------------------------------------------------------------
  const stock = STOCK_PHRASES.filter(([, pattern]) => pattern.test(all)).map(([label]) => label);
  if (stock.length >= 2) add('stock-phrases', 'fail', `Stock phrases: ${stock.join(', ')}.`, 'Say it plainly and specifically.');
  else if (stock.length) add('stock-phrases', 'warn', `Stock phrase: ${stock[0]}.`, 'Say it plainly and specifically.');

  const emoji = all.match(EMOJI) ?? [];
  if (voice.emoji === 'none' && emoji.length) add('emoji', 'fail', `${emoji.length} emoji, and the brand uses none.`, 'Remove the emoji.');
  else if (voice.emoji === 'sparing' && emoji.length > 3) add('emoji', 'warn', `${emoji.length} emoji; the brand uses them sparingly.`, 'Keep one or two.');

  if (!String(body.cta ?? '').trim() && !(prefs.ctas ?? []).some((cta) => contains(text, cta))) {
    add('no-cta', 'warn', 'No call to action.', 'End with one specific next step.');
  }

  // --- Long-form: the same page rules a crawled page gets ---------------------------------------------
  let scores = null;
  if (spec.scored) {
    const page = scoreDraft(body, { targetKeyword: null });
    const prose = scoreVoice(body);
    scores = { seo: page.seo.score, aeo: page.aeo.score, geo: page.geo.score, overall: page.overall, voice: prose.score };
    if (prose.score < 70) add('voice', 'warn', `Reads as generated (voice ${prose.score}/100).`, 'Vary sentence length and cut filler.');
    if ((page.overall ?? 100) < 60) add('page-score', 'warn', `Scores ${page.overall}/100 on the SEO/AEO/GEO page rules.`, 'See the page scores for what to fix.');
  }

  const fails = issues.filter((issue) => issue.severity === 'fail').length;
  const warns = issues.length - fails;
  return {
    score: Math.max(0, 100 - fails * 25 - warns * 6),
    passed: fails === 0,
    issues: issues.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'fail' ? -1 : 1)),
    ...(scores ? { scores } : {}),
  };
}

/** The findings a rewrite should fix, phrased as instructions. Only what a writer can actually fix. */
export function revisionNotesFor(quality) {
  const fixable = new Set(['banned-term', 'banned-claim', 'too-long', 'too-long-video', 'thread-too-long', 'stock-phrases', 'emoji', 'hook-too-long', 'title-too-long']);
  return (quality?.issues ?? [])
    .filter((issue) => fixable.has(issue.id))
    .map((issue) => ({ pillar: 'quality', ruleId: issue.id, problem: issue.message, fix: issue.fix }));
}
