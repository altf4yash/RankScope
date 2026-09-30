import { extractPageData } from '../crawler/extractor.js';
import { aeoPageRules } from '../analysis/aeo/rules.js';
import { geoPageRules } from '../analysis/geo/rules.js';
import { seoPageRules } from '../analysis/seo/rules.js';
import { analyzePageRules } from '../analysis/pillarAnalyzer.js';
import { analyzePageKeywords } from '../analysis/seo/keywords.js';
import { draftToHtml } from './draftHtml.js';
import { scoreVoice } from './voice.js';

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
 * @returns {{ seo, aeo, geo, voice, overall, html, excluded }} each pillar as `analyzePageRules` returns it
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

  // Graded from the prose rather than the markup, so it reads the draft object directly. Nothing a
  // crawler could see is duplicated here — the writing is the one thing the page rules cannot judge.
  const voice = scoreVoice(content);

  // `overall` stays the mean of the three crawl pillars on purpose: a draft's 82 has to mean exactly
  // what a crawled page's 82 means, and no crawled page has a voice score to average in.
  const scores = [seo.score, aeo.score, geo.score].filter((score) => score != null);
  return {
    seo,
    aeo,
    geo,
    voice,
    overall: scores.length ? Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length) : null,
    keywords,
    wordCount: extracted.content?.wordCount ?? 0,
    excluded: excludedFromDraftScore(),
    html,
  };
}

/**
 * The part of a score run that is stored on a draft — everything but the rendered HTML.
 *
 * Two places re-score and save: the writer, and the reviewer filling in a placeholder. Shaping the
 * blob here rather than at both call sites is what stops one of them quietly dropping a pillar.
 */
export const storedScores = (scores, { revision = null } = {}) => ({
  seo: scores.seo,
  aeo: scores.aeo,
  geo: scores.geo,
  voice: scores.voice,
  overall: scores.overall,
  wordCount: scores.wordCount,
  excluded: scores.excluded,
  revision,
});

/**
 * The issues worth handing back to the model for a second pass.
 *
 * A draft that fails `faq-schema` is worth regenerating; one that merely warns on paragraph length is
 * not worth a second paid call. Each entry carries the rule's own `fix` text, which is already
 * written as an instruction.
 *
 * Voice warnings are included where the other pillars' are not, because a voice warning is already a
 * specific instruction — "28 of 31 sentences are 17–23 words" tells a writer exactly what to change,
 * while an SEO warning is usually a threshold the draft is merely near.
 */
export function revisionNotes(scores, { limit = 8 } = {}) {
  const worthFixing = (issue) =>
    issue.priority !== 'low' && (issue.status === 'fail' || issue.pillar === 'voice');

  return ['seo', 'aeo', 'geo', 'voice']
    .flatMap((pillar) => scores[pillar]?.issues ?? [])
    .filter(worthFixing)
    .slice(0, limit)
    .map((issue) => ({ ruleId: issue.ruleId, pillar: issue.pillar, problem: issue.message, fix: issue.fix }));
}

/**
 * A draft whose *writing* scores below this earns a second paid call.
 *
 * Set from what the generators actually produce: the drafts written so far score 71, 84 and 88, and
 * the 71 is the one written before the sourcing fix — generic, unsourced, exactly the draft a rewrite
 * is for. A floor of 85 catches that one and leaves a genuinely good draft alone, which matters
 * because every pass is real money.
 */
export const VOICE_FLOOR = 85;

/**
 * How two attempts are compared.
 *
 * Both halves count, because either can be bought with the other: a rewrite that reads beautifully
 * and drops the FAQ schema is not an improvement, and nor is one that adds a heading and flattens
 * every sentence to the same length.
 */
export const combinedScore = (scores) => (scores?.overall ?? 0) + (scores?.voice?.score ?? 0);

/**
 * Is a second paid call worth making?
 *
 * Voice warnings alone are not enough. Nearly every draft carries one, so revising on that would
 * double the cost of the whole pipeline to chase a warning the rules were built to be strict about.
 * What earns a rewrite is writing that is actually below par, or a hard failure somewhere else.
 */
export function shouldRevise(scores, notes, { voiceFloor = VOICE_FLOOR } = {}) {
  if (!notes.length) return false;
  return (scores.voice?.score ?? 100) < voiceFloor || notes.some((note) => note.pillar !== 'voice');
}
