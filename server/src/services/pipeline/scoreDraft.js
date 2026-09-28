import { extractPageData } from '../crawler/extractor.js';
import { aeoPageRules } from '../analysis/aeo/rules.js';
import { geoPageRules } from '../analysis/geo/rules.js';
import { seoPageRules } from '../analysis/seo/rules.js';
import { analyzePageRules } from '../analysis/pillarAnalyzer.js';
import { analyzePageKeywords } from '../analysis/seo/keywords.js';
import { draftToHtml } from './draftHtml.js';

/**
 * Scores a draft with the same rules that grade a live page.
 *
 * The draft is rendered to HTML and pushed through `extractPageData` — the crawler's own extractor —
 * so what the rules see is what they would see after publication. Nothing here reimplements a check.
 *
 * Every draft is scored before it enters the review queue, which is the point: an article the agent
 * chose, wrote, and then graded at 41 should be visible as a bad draft without a person reading it.
 */

/**
 * Rules a draft cannot satisfy, and would fail for reasons that say nothing about the writing.
 *
 * `technical` is HTTPS, redirects, canonicals, HTTP status, response time — all facts about a server
 * that has never served this page. `images` and `links` need real assets and real URLs, which the
 * draft does not have and must not invent. Scoring a draft against them would mean every draft
 * arrives pre-penalised by a fixed amount, which is noise, not signal.
 *
 * They are excluded rather than auto-passed: a fake pass would inflate the number instead.
 */
const EXCLUDED_CATEGORIES = new Set(['technical', 'images', 'links']);

const draftRules = (rules) => rules.filter((rule) => !EXCLUDED_CATEGORIES.has(rule.category));

/** What was left out of the score, so the UI can say so rather than implying a full audit. */
export const excludedFromDraftScore = () => [...EXCLUDED_CATEGORIES];

/**
 * @param {object} content   a generator's output (blog or page shape)
 * @param {object} [options] `{ targetKeyword, author, publishedAt }`
 * @returns {{ seo, aeo, geo, overall, html, excluded }} each pillar as `analyzePageRules` returns it
 */
export function scoreDraft(content, { targetKeyword = null, author = null, publishedAt } = {}) {
  const html = draftToHtml(content, { author, publishedAt });

  // The base URL only has to parse: link and canonical rules are excluded, and the slug is what the
  // URL-shaped checks would read if they ever stopped being excluded.
  const url = `https://example.com/${String(content.slug ?? '').replace(/^\/+/, '')}`;
  const extracted = extractPageData(html, url);

  const page = {
    id: 'draft',
    url,
    finalUrl: url,
    depth: 0,
    status: 200,
    ok: true,
    error: null,
    warnings: [],
    redirectChain: [],
    responseTimeMs: null,
    ...extracted,
    indexability: { indexable: true, reasons: [] },
  };

  // Exactly the context `analyzePageSeo` builds for a crawled page: the keyword rules read the
  // analyzer's output, not a raw string, and fall back to a keyword detected from the title and H1
  const keywords = analyzePageKeywords(page, targetKeyword);
  const ctx = { keywords };

  const seo = analyzePageRules(page, draftRules(seoPageRules), ctx);
  const aeo = analyzePageRules(page, draftRules(aeoPageRules), ctx);
  const geo = analyzePageRules(page, draftRules(geoPageRules), ctx);

  const scores = [seo.score, aeo.score, geo.score].filter((score) => score != null);
  return {
    seo,
    aeo,
    geo,
    overall: scores.length ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null,
    keywords,
    wordCount: extracted.content?.wordCount ?? 0,
    excluded: excludedFromDraftScore(),
    html,
  };
}

/**
 * The issues worth handing back to the model for a second pass: high and medium failures only.
 *
 * A draft that fails `faq-schema` is worth regenerating; one that merely warns on paragraph length is
 * not worth a second paid call. Each entry carries the rule's own `fix` text, which is already
 * written as an instruction.
 */
export function revisionNotes(scores, { limit = 8 } = {}) {
  return ['seo', 'aeo', 'geo']
    .flatMap((pillar) => scores[pillar]?.issues ?? [])
    .filter((issue) => issue.status === 'fail' && issue.priority !== 'low')
    .slice(0, limit)
    .map((issue) => ({ ruleId: issue.ruleId, pillar: issue.pillar, problem: issue.message, fix: issue.fix }));
}
