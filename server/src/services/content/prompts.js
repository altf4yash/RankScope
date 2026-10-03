/**
 * Prompt pieces shared by every generator.
 *
 * The product's whole premise is AEO/GEO, so the guidance the analyzers grade against
 * (question headings, snippet-sized answers, cited statistics, a datable byline) is the same
 * guidance handed to the generators. Content produced here should pass our own rules.
 */

const LENGTH_GUIDE = {
  blog: { short: '700–900 words', medium: '1200–1600 words', long: '2000–2500 words' },
};

export const lengthFor = (format, length) => LENGTH_GUIDE[format]?.[length] ?? LENGTH_GUIDE[format]?.medium ?? '';

/** The house rules every format inherits, minus sourcing, which depends on the provider. */
export const BASE_SYSTEM = [
  'You write content that ranks in classic search AND gets quoted by answer engines (ChatGPT, Perplexity, AI Overviews).',
  '',
  'Always:',
  '- Lead with the answer. Do not warm up, do not restate the question before answering it.',
  '- Write concrete claims with names and specifics. A sentence that would be true of any company in the sector is filler — cut it.',
  '- Use the primary keyword naturally in the first 100 words and in at least one heading. Never repeat it to hit a density target.',
  '- Prefer short paragraphs (2–4 sentences) and plain words over jargon.',
  '- Never restate a section\'s direct answer in its body. The body must add detail the answer did not cover.',
  '',
  'Never:',
  '- Invent quotes, customer names or study results.',
  '- Open with "In today\'s fast-paced world", "In the ever-evolving landscape", or any variation.',
  '- Use em dashes as a stylistic tic, or end on a hollow motivational line.',
].join('\n');

/**
 * Facts only the business can supply: a registration number, a real premium, a phone number.
 *
 * Shared by every format, because the failure is the same everywhere — a model asked for a licence
 * number will produce a confident, plausible, wrong one. A token leaves a hole a reviewer fills in
 * the UI, and the publish gate refuses while any hole is open.
 */
export const PLACEHOLDER_RULES = [
  'Facts you cannot know:',
  '- Never invent a registration or licence number, a real price, a phone number, an address, a named',
  '  person, a partner insurer or a settlement ratio. These belong to the business, not to you.',
  '- Where the sentence needs one, write an inline token instead: [[kebab-case-id]]. Keep writing the',
  '  sentence around it so it reads naturally once filled: "cover starts from [[starting-premium]] a year".',
  '- List every token you used in `placeholders`, with the same `id`, a short `label` a reviewer will',
  '  recognise, and a `hint` saying where to find the value.',
  '- Use the same id everywhere that fact appears. Do not invent a token for something you can state',
  '  from your sources — a token is for facts only the business holds.',
].join('\n');

/**
 * Sourcing rules for a model with no way to check a fact. The blanket ban exists because an
 * ungrounded model will happily produce a plausible-looking figure that is simply wrong.
 */
const UNGROUNDED_RULES = [
  'Sourcing:',
  '- Never invent statistics, prices or dates. If a specific number would strengthen a claim, write a bracketed',
  '  placeholder like [add your own figure] instead of making one up.',
].join('\n');

/**
 * Sourcing rules for a provider that grounds answers in live web search (Perplexity's Sonar models).
 *
 * The ban above is the wrong instruction for these: it suppresses exactly the capability being paid for,
 * and leaves `[placeholders]` in the copy where `geo/rules.js` grades statistics and citations.
 */
const GROUNDED_RULES = [
  'Sourcing — you have live web search results, so use them:',
  '- Include concrete, current figures where they strengthen a claim: percentages, counts, prices, dates, versions.',
  '- Every figure must come from your search results, and you must name the source inline in the prose',
  '  ("according to <publisher>") so a reader can see where it came from. Never state an unsourced number as fact.',
  '- Prefer primary sources: official docs, standards bodies, .gov/.edu, original research over summaries of it.',
  '- If your results do not support a specific figure, make the claim qualitatively instead. Do not guess, and do',
  '  not leave a bracketed placeholder — a sourced qualitative statement beats a blank.',
].join('\n');

/**
 * The second pass: the first attempt, and what our own scorer found wrong with it.
 *
 * Handing back the rule messages verbatim is the point. "Sentence length varies by ±6.2 words around
 * a mean of 17.9" is an instruction a model can act on; "make it sound more human" is not, and asking
 * for that is how you get a draft that swaps one set of tics for another.
 *
 * @param {string} previous the first attempt, as markdown
 * @param {Array<{ruleId, pillar, problem, fix}>} notes from `revisionNotes`
 */
export function revisionFor(previous, notes) {
  return [
    'REVISION PASS. This is your second attempt at the brief above.',
    '',
    'Rewrite the whole piece, fixing every point listed below. Keep what already worked: the same',
    'topic and structure, the same figures, the same sources, the same [[tokens]]. Fix the sentences',
    'you already wrote rather than adding new ones — padding to satisfy a rhythm note makes it worse.',
    '',
    'Two things you must not do to satisfy a note:',
    '- Do not invent a figure, a name or a source to look more specific. If you cannot source it, make',
    '  the claim qualitative or use a [[token]].',
    '- Do not introduce errors, typos or clumsy phrasing to look less machine-written. This is a',
    '  regulated insurance page; it has to be correct as well as readable.',
    '',
    '--- YOUR FIRST ATTEMPT ---',
    previous,
    '',
    '--- WHAT TO FIX ---',
    ...notes.map(
      (note, index) => `${index + 1}. [${note.pillar}/${note.ruleId}] ${note.problem}
   Fix: ${note.fix}`,
    ),
  ].join('\n');
}

/** The user-supplied brief, rendered the same way for every format. */
export function briefFor(options) {
  const lines = [`Topic: ${options.topic}`];
  if (options.keywords.length) {
    lines.push(`Primary keyword: ${options.keywords[0]}`);
    if (options.keywords.length > 1) lines.push(`Secondary keywords: ${options.keywords.slice(1).join(', ')}`);
  }
  if (options.audience) lines.push(`Audience: ${options.audience}`);
  lines.push(`Tone: ${options.tone}`);
  const target = lengthFor(options.format, options.length);
  if (target) lines.push(`Target length: ${target}`);
  if (options.notes) lines.push(`Extra instructions from the author: ${options.notes}`);
  return lines.join('\n');
}

/** The sourcing rules alone, for prompts that do not want the SEO house rules (social posts). */
export const sourcingRules = ({ grounded = false } = {}) => (grounded ? GROUNDED_RULES : UNGROUNDED_RULES);

/**
 * Wraps a format's own rules in the house rules plus the sourcing rules that match the active provider.
 * A grounded model is told to cite what it retrieved; an ungrounded one is told not to invent figures.
 */
export const systemFor = (rules, { grounded = false } = {}) =>
  [BASE_SYSTEM, grounded ? GROUNDED_RULES : UNGROUNDED_RULES, PLACEHOLDER_RULES, rules].join('\n\n');
