import {
  compareIssues,
  computeScore,
  countByPriority,
  evaluateRules,
  gradeFor,
  isIssue,
} from '../analysis/scoring.js';
import { fail, na, pass, plural, warn } from '../analysis/signals.js';

/**
 * Does this draft read like a person wrote it?
 *
 * Not a detector, and deliberately not an attempt to beat one. "AI detectors" are unreliable and are
 * not a Google ranking signal; the policy that does bite is scaled content abuse, which is about
 * value, not authorship. What *is* measurable is the writing itself, and the tics a model produces
 * are measurable: sentences of uniform length, stock connectives opening every third one, hedging
 * instead of committing, and phrases no working writer has typed since 2019.
 *
 * So this is a fourth pillar, built like the other three — pure rules over a subject, `evaluateRules`
 * to run them, `computeScore` to grade them. A failure here is a specific, quotable defect ("28 of
 * 31 sentences are 17–23 words"), which is the only kind of note worth handing back to the model.
 *
 * Nothing here rewards errors. Deliberate mistakes on an IRDAI-regulated broker's pages would be a
 * compliance problem, not a humanising trick.
 */

// ---------------------------------------------------------------------------------------------------
// Reading the draft

/** A token the generator left for a reviewer stands in for a figure, so it counts as one. */
const TOKEN = /\[\[[a-z0-9][a-z0-9-]{0,48}\]\]/gi;
const TOKEN_SENTINEL = 'Xfigurex';

/** Abbreviations whose full stop does not end a sentence ("Rs. 2,499 a year"). */
const ABBREVIATIONS = /\b(Rs|No|Mr|Mrs|Ms|Dr|Prof|Inc|Ltd|Pvt|Co|St|Jr|Sr|vs|etc|approx|Fig|e\.g|i\.e)\./gi;
const DOT_SENTINEL = '\u0001';

const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;

/**
 * Markdown stripped back to the prose underneath it.
 *
 * Table rows are data, not writing. A heading line goes too rather than just losing its hashes:
 * the generators are told to keep headings out of `body`, and one that slips in anyway is still
 * a heading, not a sentence.
 */
function stripMarkdown(text) {
  return String(text ?? '')
    .split('\n')
    .filter((line) => !/^\s*\|/.test(line) && !/^\s{0,3}#{1,6}\s/.test(line))
    .join('\n')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`+/g, '')
    .replace(/[*_]{1,3}/g, '')
    .replace(/^[^\S\n]{0,3}>[^\S\n]?/gm, '')
    .replace(/^[^\S\n]*[-*+][^\S\n]+/gm, '')
    .replace(/^[^\S\n]*\d+[.)][^\S\n]+/gm, '');
}

/**
 * The body copy of a draft, and only that.
 *
 * Headings are excluded on purpose: they are written as questions because the AEO rules grade them
 * that way, and mixing them into the sentence statistics would make deliberately short, uniform
 * headings look like a rhythm problem. Metadata, sources and JSON-LD are not writing either.
 */
export function proseOf(content = {}) {
  const parts = [
    content.intro,
    ...(content.keyTakeaways ?? []),
    ...(content.sections ?? []).flatMap((section) => [
      section.directAnswer,
      section.body,
      ...(section.subheadings ?? []).map((sub) => sub.body),
    ]),
    ...(content.faq ?? []).map((item) => item.answer),
    content.conclusion,
  ];

  return parts
    .filter((part) => typeof part === 'string' && part.trim())
    .map((part) => stripMarkdown(part).trim())
    .filter(Boolean)
    .join('\n\n');
}

const wordsIn = (text) => String(text).match(WORD) ?? [];

/** Sentence split that survives "Rs. 2,499" and "3.5% of claims". */
export function sentencesOf(text) {
  const guarded = String(text ?? '')
    .replace(ABBREVIATIONS, (match) => match.replace(/\./g, DOT_SENTINEL))
    .replace(/(\d)\.(\d)/g, `$1${DOT_SENTINEL}$2`);

  return guarded
    .split(/(?<=[.!?])["'”’)]*\s+/)
    .flatMap((sentence) => sentence.split(/\n{2,}/))
    .map((sentence) => sentence.split(DOT_SENTINEL).join('.').replace(/\s+/g, ' ').trim())
    .filter((sentence) => wordsIn(sentence).length > 0);
}

const stdev = (values) => {
  if (values.length < 2) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
};

const round = (value, places = 1) => Number(value.toFixed(places));
const share = (count, total) => (total ? round((100 * count) / total) : 0);

/**
 * Everything the rules read, computed once.
 *
 * The rules are pure functions of this object rather than of the draft, so each one is a threshold
 * over a named number and a test can hand it a number instead of a fabricated article.
 */
export function measure(content) {
  const prose = proseOf(content).replace(TOKEN, TOKEN_SENTINEL);
  const paragraphs = prose
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);

  const sentences = sentencesOf(prose).map((text) => ({ text, words: wordsIn(text).length }));
  const lengths = sentences.map((sentence) => sentence.words);
  const wordCount = lengths.reduce((sum, length) => sum + length, 0);

  return {
    prose,
    wordCount,
    sentences,
    sentenceCount: sentences.length,
    meanSentence: sentences.length ? round(wordCount / sentences.length) : 0,
    sentenceStdev: round(stdev(lengths)),
    shortSentences: lengths.filter((length) => length <= 10).length,
    longSentences: lengths.filter((length) => length >= 30).length,
    paragraphs: paragraphs.map((text) => ({ text, sentences: sentencesOf(text).length })),
    per100: (count) => (wordCount ? round((100 * count) / wordCount, 2) : 0),
    per1000: (count) => (wordCount ? round((1000 * count) / wordCount, 1) : 0),
  };
}

// ---------------------------------------------------------------------------------------------------
// The patterns

/**
 * Openings and phrases that mark copy as machine-written on sight.
 *
 * Every one of these is already banned in `BASE_SYSTEM`, so a hit means the instruction did not take
 * — which is exactly what a second pass is for. Each entry is [label, pattern].
 *
 * The split between this list and TIRED_PHRASES below was made against 77 crawled competitor pages:
 * anything that fired repeatedly on human-written insurance copy ("seamless", "whether you are … or")
 * is a tic judged by rate, not a tell judged by presence.
 */
const STOCK_PHRASES = [
  ["in today's … world", /in today'?s\s+(fast-paced|digital|modern|competitive|complex|dynamic)?\s*world/i],
  ['ever-evolving landscape', /(ever[- ]evolving|ever[- ]changing|rapidly evolving)\s+(landscape|world|environment|market)/i],
  ['when it comes to', /\bwhen it comes to\b/i],
  ['it is important to note', /\bit'?s?\s+(is\s+)?(important|worth|crucial|essential|vital)\s+to\s+(note|noting|remember|understand|mention)\b/i],
  ['delve into', /\bdelv(e|ing)\s+into\b/i],
  ['navigate the complexities', /\bnavigat(e|ing)\s+the\s+(complexities|complex|intricacies|maze|world)\b/i],
  ['unlock the …', /\bunlock(ing)?\s+the\s+(power|potential|secrets|key)\b/i],
  ['harness the power', /\bharness(ing)?\s+the\s+power\b/i],
  ['a testament to', /\ba testament to\b/i],
  ['game-changer', /\bgame[- ]chang(er|ing)\b/i],
  ['rest assured', /\brest assured\b/i],
  ['at the end of the day', /\bat the end of the day\b/i],
  ['in conclusion', /\bin conclusion\b/i],
  ['look no further', /\blook no further\b/i],
  ['plays a crucial role', /\bplays?\s+an?\s+(crucial|vital|pivotal|key|significant)\s+role\b/i],
  ['tapestry', /\btapestry\b/i],
  ['cutting-edge', /\bcutting[- ]edge\b/i],
  ['in this article we', /\bin this (article|guide|post),?\s+(we|you)\b/i],
  ["let's dive in", /\blet'?s\s+(dive|jump|get)\s+(in|into|started)\b/i],
  ['not just … but', /\b(is|are|isn'?t|aren'?t|it'?s)\s+not\s+just\b[^.!?]{0,80}\bbut\b/i],
];

/**
 * Not wrong, but a tic in bulk. Judged by rate rather than presence: an insurance page may honestly
 * say "peace of mind" once, and saying it five times is a different thing.
 */
const TIRED_PHRASES = [
  ['seamless', /\bseamless(ly)?\b/i],
  ['not only … but also', /\bnot only\b[^.!?]{0,80}\bbut also\b/i],
  ['whether you are … or', /\bwhether you'?(re| are)\b[^.!?]{0,80}\bor\b/i],
  ['peace of mind', /\bpeace of mind\b/i],
  ['a wide range of', /\ba wide (range|variety) of\b/i],
  ['tailored to your needs', /\btailored to (your|their) (needs|requirements)\b/i],
  ['state-of-the-art', /\bstate[- ]of[- ]the[- ]art\b/i],
  ['empower', /\bempower(s|ing|ed)?\b/i],
  ['streamline', /\bstreamlin(e|es|ed|ing)\b/i],
  ['leverage', /\bleverag(e|es|ed|ing)\b/i],
  ['in essence', /\bin essence\b/i],
  ['crucial', /\bcrucial\b/i],
  ['robust', /\brobust\b/i],
  ['comprehensive', /\bcomprehensive\b/i],
];

/**
 * Hedges. Insurance copy has to hedge sometimes — "cover varies by insurer" is accuracy, not
 * cowardice — so this is graded as a rate with a generous ceiling, not banned.
 */
const HEDGES = /\b(may|might|could|can vary|varies|generally|typically|usually|often|sometimes|somewhat|relatively|potentially|possibly|arguably|perhaps|tend to|tends to|in some cases|in many cases|to some extent|more or less|fairly)\b/gi;

/** Connectives that open a sentence. One is fine; one in four sentences is a machine's rhythm. */
const STOCK_OPENERS = /^(additionally|moreover|furthermore|however|therefore|consequently|overall|ultimately|importantly|notably|essentially|similarly|likewise|nevertheless|nonetheless|thus|hence|in addition|that said|on the other hand|in other words)\b/i;

const IRREGULAR_PARTICIPLES =
  'made|given|taken|seen|known|held|paid|sold|told|built|set|put|sent|found|kept|left|done|written|driven|brought|bought|caught|chosen|drawn|shown|thrown|withheld|met|read|lost|won|cut|hit|split|spent';
const PASSIVE = new RegExp(`\\b(is|are|was|were|be|been|being|gets|got)\\s+(?:\\w+ly\\s+)?(\\w+(?:ed|en)|${IRREGULAR_PARTICIPLES})\\b`, 'i');

/** Numerals, money, dates, and the proper nouns that are not just a sentence's first word. */
const NUMERIC = /\b\d[\d,]*(\.\d+)?%?\b/g;
const PROPER_NOUN = /(?!^)\b[A-Z][a-z]{2,}\b/g;

const countMatches = (text, pattern) => (text.match(pattern) ?? []).length;

/** Which of a phrase list appear, and how many times in total. */
function phraseHits(text, list) {
  const found = [];
  let total = 0;
  for (const [label, pattern] of list) {
    const count = countMatches(text, new RegExp(pattern.source, `gi`));
    if (count) {
      found.push(label);
      total += count;
    }
  }
  return { found, total };
}

/**
 * Concrete terms: a figure, a date, a named thing. A sentence full of them is checkable; one with
 * none of them is the kind of sentence that would be true of any insurer in the country.
 */
export function specifics(metrics) {
  let count = 0;
  for (const sentence of metrics.sentences) {
    count += countMatches(sentence.text, NUMERIC);
    count += countMatches(sentence.text, PROPER_NOUN);
  }
  return count;
}

// ---------------------------------------------------------------------------------------------------
// The rules

const rule = (definition) => ({ pillar: 'voice', ...definition });

/** Below this there is not enough prose for a rate or a variance to mean anything. */
const MIN_WORDS = 120;
const tooThin = (metrics) =>
  metrics.wordCount < MIN_WORDS ? na(`Under ${MIN_WORDS} words of body copy`) : null;

/** Shared with the marketing quality check, so a social post and an article fail on the same phrases. */
export { STOCK_PHRASES };

export const voiceRules = [
  // ── Rhythm ────────────────────────────────────────────────────────────
  rule({
    id: 'sentence-variance',
    category: 'rhythm',
    priority: 'high',
    title: 'Sentences vary in length',
    fix: 'Break the longest sentences in two and let some run to four or five words. Human writing swings between 5 and 35 words; copy that sits between 15 and 25 all the way down reads as generated.',
    check: (metrics) => {
      const thin = tooThin(metrics);
      if (thin) return thin;
      const { sentenceStdev: sd, meanSentence } = metrics;
      const detail = `Sentence length varies by ±${sd} words around a mean of ${meanSentence}`;
      if (sd >= 7) return pass(detail, sd);
      if (sd >= 5) return warn(`${detail} — flatter than a person writes`, sd);
      return fail(`${detail} — almost every sentence is the same length`, sd);
    },
  }),
  rule({
    id: 'short-sentences',
    category: 'rhythm',
    priority: 'medium',
    title: 'Some sentences are short',
    fix: 'Cut a few sentences to under ten words. A short sentence after two long ones is what makes a paragraph sound spoken rather than assembled.',
    check: (metrics) => {
      const thin = tooThin(metrics);
      if (thin) return thin;
      const pct = share(metrics.shortSentences, metrics.sentenceCount);
      const detail = `${metrics.shortSentences} of ${metrics.sentenceCount} sentences are 10 words or fewer (${pct}%)`;
      if (pct >= 12) return pass(detail, pct);
      if (pct >= 6) return warn(detail, pct);
      return fail(`${detail} — nothing lands short`, pct);
    },
  }),
  rule({
    id: 'long-sentences',
    category: 'rhythm',
    priority: 'medium',
    title: 'Few sentences run long',
    fix: 'Split sentences over 30 words. Answer engines lift whole sentences, and one that needs two breaths to read is one they will skip.',
    check: (metrics) => {
      const thin = tooThin(metrics);
      if (thin) return thin;
      const pct = share(metrics.longSentences, metrics.sentenceCount);
      const detail = `${plural(metrics.longSentences, 'sentence')} of ${metrics.sentenceCount} run to 30+ words (${pct}%)`;
      if (pct <= 12) return pass(detail, pct);
      if (pct <= 20) return warn(detail, pct);
      return fail(detail, pct);
    },
  }),
  rule({
    id: 'paragraph-variance',
    category: 'rhythm',
    priority: 'low',
    title: 'Paragraphs vary in size',
    fix: 'Let some paragraphs be one sentence and others four. Every paragraph holding the same number of sentences is the clearest structural tell there is.',
    check: (metrics) => {
      const thin = tooThin(metrics);
      if (thin) return thin;
      const counts = new Map();
      for (const paragraph of metrics.paragraphs) {
        counts.set(paragraph.sentences, (counts.get(paragraph.sentences) ?? 0) + 1);
      }
      if (metrics.paragraphs.length < 4) return na('Too few paragraphs to judge');
      const [modalLength, modalCount] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
      const pct = share(modalCount, metrics.paragraphs.length);
      const detail = `${pct}% of paragraphs are exactly ${plural(modalLength, 'sentence')} long`;
      if (pct <= 60) return pass(`Paragraph length varies (longest run: ${detail.toLowerCase()})`, pct);
      if (pct <= 75) return warn(detail, pct);
      return fail(detail, pct);
    },
  }),

  // ── Voice ─────────────────────────────────────────────────────────────
  rule({
    id: 'stock-phrases',
    category: 'voice',
    priority: 'high',
    title: 'No stock AI phrasing',
    fix: 'Delete the phrase and say the thing itself. "When it comes to motor insurance, IDV matters" is "Your IDV decides what you are paid if the car is written off".',
    check: (metrics) => {
      const { found, total } = phraseHits(metrics.prose, STOCK_PHRASES);
      if (!found.length) return pass('No stock openings or filler phrases');
      return fail(`${plural(total, 'use')} of ${found.map((label) => `"${label}"`).join(', ')}`, total);
    },
  }),
  rule({
    id: 'tired-phrases',
    category: 'voice',
    priority: 'low',
    title: 'Filler adjectives kept in check',
    fix: 'Replace "comprehensive cover" with what it covers, and "peace of mind" with the thing the reader stops worrying about.',
    check: (metrics) => {
      const thin = tooThin(metrics);
      if (thin) return thin;
      const { found, total } = phraseHits(metrics.prose, TIRED_PHRASES);
      const rate = metrics.per1000(total);
      const detail = `${plural(total, 'use')} of ${found.map((label) => `"${label}"`).join(', ')} (${rate} per 1,000 words)`;
      if (!total) return pass('No filler adjectives');
      if (rate <= 6) return pass(detail, rate);
      if (rate <= 10) return warn(detail, rate);
      return fail(detail, rate);
    },
  }),
  rule({
    id: 'stock-openers',
    category: 'voice',
    priority: 'medium',
    title: 'Sentences do not all open with a connective',
    fix: 'Cut "Additionally", "Moreover" and "Ultimately" from the front of sentences. If the link between two sentences needs stating, the order is wrong.',
    check: (metrics) => {
      const thin = tooThin(metrics);
      if (thin) return thin;
      const hits = metrics.sentences.filter((sentence) => STOCK_OPENERS.test(sentence.text));
      const pct = share(hits.length, metrics.sentenceCount);
      const detail = `${plural(hits.length, 'sentence')} of ${metrics.sentenceCount} open with a stock connective (${pct}%)`;
      if (pct <= 7) return pass(detail, pct);
      if (pct <= 12) return warn(detail, pct);
      return fail(detail, pct);
    },
  }),
  rule({
    id: 'hedging',
    category: 'voice',
    priority: 'medium',
    title: 'Claims are committed to',
    fix: 'Keep the hedges that are accurate ("premiums vary by insurer") and cut the rest. Where a figure exists, state it; where it depends, say what it depends on.',
    check: (metrics) => {
      const thin = tooThin(metrics);
      if (thin) return thin;
      const count = countMatches(metrics.prose, HEDGES);
      const rate = metrics.per100(count);
      const detail = `${plural(count, 'hedge')} in ${metrics.wordCount} words (${rate} per 100)`;
      if (rate <= 2.5) return pass(detail, rate);
      if (rate <= 4) return warn(detail, rate);
      return fail(`${detail} — the copy qualifies more than it states`, rate);
    },
  }),
  rule({
    id: 'passive-voice',
    category: 'voice',
    priority: 'medium',
    title: 'Mostly active voice',
    fix: 'Name who does the thing: "the insurer settles the claim", not "the claim is settled".',
    check: (metrics) => {
      const thin = tooThin(metrics);
      if (thin) return thin;
      const hits = metrics.sentences.filter((sentence) => PASSIVE.test(sentence.text));
      const pct = share(hits.length, metrics.sentenceCount);
      const detail = `${plural(hits.length, 'sentence')} of ${metrics.sentenceCount} are passive (${pct}%)`;
      if (pct <= 15) return pass(detail, pct);
      if (pct <= 25) return warn(detail, pct);
      return fail(detail, pct);
    },
  }),
  rule({
    id: 'dash-tic',
    category: 'voice',
    priority: 'low',
    title: 'Em dashes used sparingly',
    fix: 'Replace most em dashes with a full stop or a comma. A dash in every other paragraph is a rhythm the model defaults to, not a choice.',
    check: (metrics) => {
      const thin = tooThin(metrics);
      if (thin) return thin;
      const count = countMatches(metrics.prose, /—|\s-{2,}\s/g);
      const rate = metrics.per1000(count);
      const detail = `${plural(count, 'em dash', 'es')} in ${metrics.wordCount} words (${rate} per 1,000)`;
      if (rate <= 6) return pass(detail, rate);
      if (rate <= 12) return warn(detail, rate);
      return fail(detail, rate);
    },
  }),

  // ── Substance ─────────────────────────────────────────────────────────
  rule({
    id: 'specificity',
    category: 'substance',
    priority: 'high',
    title: 'Concrete and checkable',
    fix: 'Add figures, dates and names: what the rule actually says, what the number actually is, who actually publishes it. Generic copy is what both readers and answer engines skip.',
    check: (metrics) => {
      const thin = tooThin(metrics);
      if (thin) return thin;
      const count = specifics(metrics);
      const rate = metrics.per100(count);
      const detail = `${count} figures and named entities in ${metrics.wordCount} words (${rate} per 100)`;
      if (rate >= 2.5) return pass(detail, rate);
      if (rate >= 1.2) return warn(`${detail} — thinner than a reader can check`, rate);
      return fail(`${detail} — the copy would be true of any insurer`, rate);
    },
  }),
];

// ---------------------------------------------------------------------------------------------------
// Scoring

const toIssue = ({ ruleId, pillar, category, priority, status, title, message, fix, value }) => ({
  ruleId,
  pillar,
  category,
  priority,
  status,
  title,
  message,
  fix,
  value,
});

/**
 * Grades a draft's writing. Same return shape as `analyzePageRules`, so the UI renders a voice issue
 * with the components that already render an SEO one.
 *
 * @param {object} content a generator's output (blog or page shape)
 * @returns {{ score, grade, counts, issues, passed, metrics }}
 */
export function scoreVoice(content) {
  const metrics = measure(content);
  const results = evaluateRules(voiceRules, metrics);
  const score = computeScore(results);

  return {
    score,
    grade: gradeFor(score),
    counts: countByPriority(results.filter(isIssue)),
    issues: results.filter(isIssue).map(toIssue).sort(compareIssues),
    passed: results
      .filter((result) => result.status === 'pass')
      .map(({ ruleId, category, priority, title, message }) => ({ ruleId, category, priority, title, message })),
    // The raw numbers, so the UI can show what was measured rather than only the verdict
    metrics: {
      wordCount: metrics.wordCount,
      sentences: metrics.sentenceCount,
      meanSentence: metrics.meanSentence,
      sentenceStdev: metrics.sentenceStdev,
      shortSentences: metrics.shortSentences,
      longSentences: metrics.longSentences,
      paragraphs: metrics.paragraphs.length,
    },
  };
}
