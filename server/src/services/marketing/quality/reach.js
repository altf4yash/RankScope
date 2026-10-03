/**
 * Reach: the "final check" before a piece goes to approval (Postroom's last step, run earlier here
 * because an approval is bound to the exact words — optimising after approval would void it).
 *
 * The model proposes keywords and a tightened version. **Code scores it**, before and after, on what
 * makes a post travel: a hook in the visible first line, the main search keyword early, one call to
 * action, hashtags within the platform's range, a fitting length, and a reason to save or share. A
 * model grading its own rewrite is not a measurement; these signals are.
 *
 * Pure: no I/O.
 */

/** How much of the caption shows before "more", per platform (characters). */
export const VISIBLE_CHARS = { instagram: 125, facebook: 125, linkedin: 210, x: 280, youtube: 100, google_business: 150, website: 160 };

/** Openers that read as AI or template copy, from Postroom's house style and `voice.js`. */
const STALE_OPENER = /^(in today'?s|are you (ready|looking|tired)|did you know|imagine|picture this|let'?s (dive|talk)|have you ever|ever wondered|attention|calling all|introducing)\b/i;

const SHARE_WORDS = /\b(save|share|tag|send (this|it)|bookmark|checklist|steps?|tips?|mistakes?|questions?)\b/i;
const VIDEO_FORMATS = new Set(['reel', 'short', 'video']);

const words = (text) => String(text ?? '').trim().split(/\s+/).filter(Boolean);
const tokens = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9ऀ-ॿ]+/g, ' ').trim().split(' ').filter(Boolean);

/** Does `text` contain the keyword's words, in order or not? Pure. */
export function hasKeyword(text, keyword) {
  const wanted = tokens(keyword);
  if (!wanted.length) return false;
  const have = new Set(tokens(text));
  return wanted.every((word) => have.has(word) || have.has(word.replace(/s$/, '')) || have.has(`${word}s`));
}

/** The opening line a scroller actually sees, per format. Pure. */
export function firstLine(spec, body) {
  if (spec.platform === 'youtube') return body.format === 'short' || spec.format === 'short' ? body.title ?? '' : body.titles?.[0] ?? '';
  if (VIDEO_FORMATS.has(spec.format)) return body.hook ?? '';
  if (spec.platform === 'linkedin') return String(body.hook || body.body || '').split('\n')[0];
  const caption = body.caption ?? body.text ?? '';
  return String(caption).split('\n').find((line) => line.trim()) ?? '';
}

/** The posted caption (what limits and hashtags apply to). Pure. */
const captionOf = (spec, body) => (spec.checkText ? spec.checkText(body) : spec.textOf(body));

/**
 * Scores a piece's reach signals. `keyword` is the main search keyword, when one is known; without it
 * the keyword signal is left out rather than failed.
 *
 * @returns {{ score: number, signals: { id, label, passed, weight, detail }[] }}
 */
export function reachScore({ spec, body, keyword = null }) {
  const caption = captionOf(spec, body);
  const opening = firstLine(spec, body).trim();
  const visible = VISIBLE_CHARS[spec.platform] ?? 125;
  const video = VIDEO_FORMATS.has(spec.format);
  const signals = [];
  const add = (id, label, weight, passed, detail) => signals.push({ id, label, weight, passed: Boolean(passed), detail });

  const hookFits = video ? words(opening).length > 0 && words(opening).length <= 12 : opening.length > 0 && opening.length <= visible;
  add(
    'hook',
    video ? 'A hook of 12 words or fewer in the first 3 seconds' : `A hook that fits the first ${visible} characters`,
    25,
    hookFits && !STALE_OPENER.test(opening),
    !opening ? 'No opening line.' : STALE_OPENER.test(opening) ? `Opens with a stock phrase: "${opening.slice(0, 40)}…"` : hookFits ? 'Fits before "more".' : video ? `${words(opening).length} words: too long to land in 3 seconds.` : `${opening.length} characters: cut off before "more".`,
  );

  if (keyword) {
    const early = hasKeyword(opening, keyword) || (spec.platform === 'youtube' && hasKeyword(firstLine(spec, body), keyword));
    add('keyword', `The search keyword "${keyword}" in the opening`, 20, early, early ? 'People searching for it find this.' : 'Not in the first line, where platform search reads first.');
  }

  const cta = String(body.cta ?? '').trim();
  add('cta', 'One clear call to action', 15, cta.length > 0, cta ? `"${cta.slice(0, 60)}"` : 'No call to action.');

  const range = spec.limits?.hashtags;
  if (range) {
    const count = (body.hashtags ?? []).length;
    add('hashtags', `${range[0]}–${range[1]} hashtags`, 15, count >= range[0] && count <= range[1], `${count} hashtag${count === 1 ? '' : 's'}.`);
  }

  const recommended = spec.limits?.recommendedText;
  if (recommended && !video) {
    const length = String(caption).length;
    add('length', `Around ${recommended} characters or fewer`, 10, length >= 40 && length <= recommended * 1.25, `${length} characters.`);
  }

  const shareable = /\d/.test(caption) || /^\s*([-•*]|\d+[.)])\s/m.test(caption) || /\?/.test(caption) || SHARE_WORDS.test(caption) || (body.slides?.length ?? 0) >= 3;
  add('shareable', 'A reason to save or share it (a number, a list, a question)', 15, shareable, shareable ? 'Gives people something to keep or pass on.' : 'Nothing specific to save or pass on.');

  const total = signals.reduce((sum, signal) => sum + signal.weight, 0);
  const got = signals.filter((signal) => signal.passed).reduce((sum, signal) => sum + signal.weight, 0);
  return { score: total ? Math.round((100 * got) / total) : 0, signals };
}

/**
 * Figures in a text: numbers of two or more digits, and any number with a unit or currency. Pure.
 * A rewrite may drop a figure while tightening; it may never add one the brand did not give.
 */
export function figuresIn(text) {
  const found = String(text ?? '').match(/(?:₹|rs\.?\s*|\$)?\d[\d,]*(?:\.\d+)?\s*(?:%|percent|lakh|crore|k\b)?/gi) ?? [];
  return new Set(
    found
      .map((value) => value.toLowerCase().replace(/[\s,]/g, ''))
      .filter((value) => /\d{2,}|%|percent|lakh|crore|₹|rs|\$|k$/.test(value)),
  );
}

/** Figures in `after` that were not in `before`. Pure. */
export function newFigures(before, after) {
  const known = figuresIn(before);
  return [...figuresIn(after)].filter((figure) => !known.has(figure));
}

/** Capitalised words that start a sentence or are everyday words are not names. */
const NOT_NAMES = new Set(
  'i a an the this that these those it its we our you your they their he she his her and or but if when what which who why how where before after also check save ask compare plans plan cover policy dog dogs cat cats pet pets insurance india indian'.split(' '),
);

/**
 * Names in a text: capitalised words that are not the first word of a sentence or line, plus any
 * "according to …" attribution. Pure and deliberately blunt: a false alarm costs one rejected rewrite,
 * a missed one puts an insurer's name or a borrowed claim in front of the public.
 */
export function namesIn(text) {
  const names = new Set();
  for (const sentence of String(text ?? '').split(/(?<=[.!?:])\s+|\n+/)) {
    const words = sentence.trim().split(/\s+/);
    words.forEach((word, index) => {
      const bare = word.replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, '');
      if (index === 0 || !/^[A-Z][A-Za-z]{2,}$/.test(bare) || word.startsWith('#')) return;
      if (!NOT_NAMES.has(bare.toLowerCase())) names.add(bare.toLowerCase());
    });
  }
  if (/\baccording to\b/i.test(text ?? '')) names.add('according to');
  return names;
}

/** Names in `after` that neither `before` nor the brand's own material (`allowed`) contains. Pure. */
export function newNames(before, after, allowed = '') {
  const known = new Set([...namesIn(before), ...namesIn(allowed)]);
  const allowedText = String(allowed).toLowerCase();
  return [...namesIn(after)].filter((name) => !known.has(name) && !allowedText.includes(name));
}

/**
 * The system prompt for the final check. Not the writer's: the writer may research, the final check
 * may not. It polishes the words it is given and adds nothing — no source, name, figure or claim.
 */
export const reachSystem = (spec) =>
  [
    'You are the editor doing the final check on a social post before a person approves it.',
    'Work only with the text you are given and the brand briefing. Do not research, and do not add information:',
    'no new facts, figures, names of companies, insurers, products or people, no sources or "according to", no claims.',
    'Keep the length close to the original. Keep every disclaimer exactly as written.',
    `${spec.label} rules:\n${spec.rules.map((rule) => `- ${rule}`).join('\n')}`,
  ].join('\n');

/** The model's job, as it reads it. Pure. */
export function reachPrompt({ spec, body, digest = '' }) {
  const range = spec.limits?.hashtags;
  return [
    digest,
    '',
    `# Final check before approval: ${spec.label}`,
    'Make this piece travel further without changing what it says.',
    '1. Choose 5 to 8 search keywords this audience types into the platform search and Google, main keyword first.',
    `2. Put the main keyword naturally in the opening line${spec.platform === 'youtube' ? ' and the title' : ''}.`,
    `3. ${range ? `Use ${range[0]}–${range[1]} hashtags:` : 'Hashtags:'} one broad, the rest specific or local, only relevant ones. No banned, spammy or unrelated trending tags.`,
    `4. The opening line is the hook: it must stand alone in the first ${VISIBLE_CHARS[spec.platform] ?? 125} characters${['reel', 'short', 'video'].includes(spec.format) ? ' (for video, the spoken hook is 12 words or fewer)' : ''}. Never open with a stock phrase.`,
    '5. Exactly one call to action, in `cta`. Give a reason to save or share: a concrete list, a number the piece already has, or a question.',
    '6. Keep every fact, figure, name and disclaimer word for word. Add no new claims and no new numbers. Stay within the platform limits.',
    '7. Write like a person on the team: plain words, contractions, varied sentence length, no em dashes, at most 2 emojis.',
    '',
    'Return the keywords, a short list of what you changed (3–5 lines), and the full piece in the same shape as below.',
    '--- THE PIECE ---',
    JSON.stringify(body).slice(0, 12000),
  ]
    .filter((line) => line != null)
    .join('\n');
}

/** The JSON shape the model returns: keywords, fixes, and the piece in its own schema. */
export const reachSchema = (spec) => ({
  type: 'object',
  properties: {
    keywords: { type: 'array', items: { type: 'string' } },
    fixes: { type: 'array', items: { type: 'string' } },
    body: spec.schema,
  },
  required: ['keywords', 'fixes', 'body'],
});

/**
 * Should the rewrite replace the piece? Pure. Only when it measurably reaches further, still passes
 * the compliance review (or passes where the original did not), adds no failing finding, and invents
 * no figures.
 *
 * @returns {{ keep: boolean, reason: string }}
 */
export function decideReach({ before, after, qualityBefore, qualityAfter, invented = [], names = [] }) {
  if (invented.length) return { keep: false, reason: `The rewrite added figures the piece did not have (${invented.slice(0, 3).join(', ')}), so it was not used.` };
  if (names.length) return { keep: false, reason: `The rewrite added names or sources the piece did not have (${names.slice(0, 3).join(', ')}), so it was not used.` };
  if (qualityBefore?.passed && !qualityAfter.passed) return { keep: false, reason: 'The rewrite failed the compliance review, so the original stays.' };
  const fails = (quality) => (quality?.issues ?? []).filter((issue) => issue.severity === 'fail').length;
  if (fails(qualityAfter) > fails(qualityBefore)) return { keep: false, reason: 'The rewrite introduced a failing finding, so the original stays.' };
  if (after.score <= before.score) return { keep: false, reason: `No reach gain (${before.score} → ${after.score}); the original stays.` };
  return { keep: true, reason: `Reach ${before.score} → ${after.score}.` };
}
