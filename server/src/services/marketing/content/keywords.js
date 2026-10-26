import { countOccurrences, extractKeywords, tokenize } from '../../analysis/seo/keywords.js';

/**
 * Keyword density for a piece's copy (the AI review tab), measured by code with the SEO audit's own keyword engine
 * (analysis/seo/keywords.js), so a piece's "2.1%" means what a crawled page's does. Hashtags are left out (they are
 * tags, not copy). Social copy is short, so a word said 3 times in 60 words is already 5%: a term is flagged only
 * when it is both frequent (OVERUSED_COUNT) and dense (OVERUSED_DENSITY). Pure.
 */

const OVERUSED_COUNT = 4;
const OVERUSED_DENSITY = 4;
const FOCUS_MAX_DENSITY = 3;
const OPENING_WORDS = 20;

const round2 = (value) => Math.round(value * 100) / 100;
const copyOf = (text) => String(text ?? '').replace(/(^|\s)#[\p{L}\p{N}_]+/gu, ' ');

/** `{ wordCount, focus, keywords, phrases, notes }` for `text`; `focus` is the piece's keyword when it has one. */
export function pieceKeywords(text, { focus = null } = {}) {
  const copy = copyOf(text);
  const { wordCount, topKeywords, topPhrases } = extractKeywords(copy, 8);
  const notes = [];
  let focusReport = null;
  const phrase = tokenize(focus ?? '');
  if (phrase.length) {
    const tokens = tokenize(copy);
    const count = countOccurrences(tokens, phrase);
    const density = wordCount ? round2((count / wordCount) * 100) : 0;
    const inOpening = countOccurrences(tokens.slice(0, OPENING_WORDS + phrase.length - 1), phrase) > 0;
    focusReport = { term: focus, count, density, inOpening };
    if (!count) notes.push(`The focus keyword "${focus}" is not in the copy.`);
    else if (!inOpening) notes.push(`The focus keyword "${focus}" is not in the first ${OPENING_WORDS} words, where people and search read first.`);
    if (density > FOCUS_MAX_DENSITY) notes.push(`"${focus}" is ${density}% of the words: it may read as stuffed. Vary the wording.`);
  }
  for (const entry of topKeywords) {
    if (entry.count >= OVERUSED_COUNT && entry.density > OVERUSED_DENSITY && !phrase.includes(entry.term)) notes.push(`"${entry.term}" is said ${entry.count} times (${entry.density}%): it may read as repetitive.`);
  }
  return { wordCount, focus: focusReport, keywords: topKeywords, phrases: topPhrases, notes };
}
