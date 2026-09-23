import { analyzePageKeywords } from '../analysis/seo/keywords.js';

/**
 * Runs the Phase 2 keyword analyzer over generated content, so the same rules that grade a crawled
 * page also grade what we just wrote. `analyzePageKeywords` takes a crawled page, so each generator
 * describes its output in that shape rather than duplicating the density and placement logic here.
 */

/** Density bands the SEO rules already use: under 0.5% is thin, over 2.5% reads as stuffing. */
const MIN_DENSITY = 0.5;
const MAX_DENSITY = 2.5;

const VERDICTS = {
  low: 'The primary keyword barely appears. Work it into a heading and the opening paragraph.',
  high: 'The primary keyword appears often enough to read as stuffing. Replace some mentions with synonyms or pronouns.',
  ok: 'Keyword usage is in a natural range.',
  none: 'No primary keyword was given, so density was not checked.',
};

/**
 * @param {object} shape  a page-like object: `{ meta: { title, description }, headings: { items }, content: { text } }`
 * @param {string|null} primaryKeyword the keyword to measure against
 * @returns {object} `{ primary, topKeywords, topPhrases, wordCount, verdict, band }`
 */
export function buildKeywordReport(shape, primaryKeyword = null) {
  const page = {
    meta: { title: '', description: '', ...shape.meta },
    headings: { items: [], ...shape.headings },
    content: { text: '', ...shape.content },
    images: { items: [] },
    url: shape.url ?? '',
  };

  const result = analyzePageKeywords(page, primaryKeyword);
  const density = result.primary?.density ?? null;

  let band = 'none';
  if (density != null) {
    if (density < MIN_DENSITY) band = 'low';
    else if (density > MAX_DENSITY) band = 'high';
    else band = 'ok';
  }

  return { ...result, band, verdict: VERDICTS[band] };
}

/** Joins the parts of generated content that count as body copy for density purposes. */
export const textOf = (...parts) => parts.flat().filter(Boolean).join('\n\n');
