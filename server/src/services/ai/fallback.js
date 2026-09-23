import { PILLARS, analysisScores } from '../analysis/runAnalysis.js';
import { allIssues } from './digest.js';

/**
 * Deterministic insights built from rule results alone.
 * Used when there is no API key, the provider fails, or it returns unusable JSON,
 * so `/api/ai/insights` always answers with the same shape (`source: 'fallback'`).
 */

const MAX_RECOMMENDATIONS = 12;

const PILLAR_LABELS = { seo: 'SEO', aeo: 'AEO', geo: 'GEO' };

const PILLAR_BLURBS = {
  seo: 'how well search engines can crawl, understand and rank the pages',
  aeo: 'how readily answer engines can lift a direct answer from the content',
  geo: 'how much generative engines can trust and cite the site',
};

/**
 * Effort is a property of the fix, not the issue, so it is keyed by rule category.
 * Anything not listed is treated as medium.
 */
const EFFORT_BY_CATEGORY = {
  // Editable in the template or the CMS field, no new prose
  meta: 'low',
  headings: 'low',
  images: 'low',
  technical: 'low',
  crawlability: 'low',
  access: 'low',
  freshness: 'low',
  // Config, markup or link work
  security: 'medium',
  schema: 'medium',
  links: 'medium',
  keywords: 'medium',
  formatting: 'medium',
  authority: 'medium',
  // Requires writing or restructuring content
  content: 'high',
  answers: 'high',
  citability: 'high',
};

const IMPACT_BY_PRIORITY = { high: 'high', medium: 'medium', low: 'low' };

const effortFor = (issue) => EFFORT_BY_CATEGORY[issue.category] ?? 'medium';

/** High or medium impact that can be shipped without writing new content. */
export const isQuickWin = (rec) => rec.effort === 'low' && rec.impact !== 'low';

const reachSuffix = (issue) => {
  if (issue.scope === 'site') return ' It is a site-wide setting, so one change fixes it everywhere.';
  if (issue.pageCount > 1) return ` It affects ${issue.pageCount} pages.`;
  return '';
};

/** One rule issue → one recommendation in the same shape the AI planner returns. */
function toRecommendation(issue) {
  return {
    title: issue.title,
    why: `${issue.message}${reachSuffix(issue)}`,
    how: issue.fix,
    impact: IMPACT_BY_PRIORITY[issue.priority] ?? 'medium',
    effort: effortFor(issue),
    pillar: issue.pillar,
    ruleId: issue.ruleId,
    pageCount: issue.pageCount ?? null,
  };
}

/** Quick wins first (they are what someone acts on today), then by impact, then by reach. */
const IMPACT_ORDER = { high: 0, medium: 1, low: 2 };
const EFFORT_ORDER = { low: 0, medium: 1, high: 2 };

function compareRecommendations(a, b) {
  return (
    IMPACT_ORDER[a.impact] - IMPACT_ORDER[b.impact] ||
    EFFORT_ORDER[a.effort] - EFFORT_ORDER[b.effort] ||
    (b.pageCount ?? 1) - (a.pageCount ?? 1)
  );
}

/** Plain-language sentence naming the weakest pillar and what it means. */
function weakestPillarSentence(scores) {
  const ranked = PILLARS.filter((pillar) => scores[pillar] != null).sort((a, b) => scores[a] - scores[b]);
  const weakest = ranked[0];
  if (!weakest) return '';
  return `${PILLAR_LABELS[weakest]} is the weakest at ${scores[weakest]}/100, which measures ${PILLAR_BLURBS[weakest]}.`;
}

/** Templated executive summary: scores, the weakest pillar, and the size of the fix list. */
export function buildSummary({ job, scores, recommendations, quickWins }) {
  const host = (() => {
    try {
      return new URL(job.url).hostname;
    } catch {
      return job.url;
    }
  })();
  const pages = job.pages?.length ?? 0;
  const pageWord = pages === 1 ? 'page' : 'pages';
  const named = PILLARS.filter((pillar) => scores[pillar] != null)
    .map((pillar) => `${PILLAR_LABELS[pillar]} ${scores[pillar]}`)
    .join(', ');

  const sentences = [
    `${host} scores ${scores.overall ?? 'n/a'}/100 overall across ${pages} crawled ${pageWord} (${named}).`,
    weakestPillarSentence(scores),
    recommendations.length
      ? `The rule engine found ${recommendations.length} ${recommendations.length === 1 ? 'issue' : 'issues'} worth acting on, ${quickWins.length} of which are quick wins that need no new content.`
      : 'No issues were found that need action.',
    'This summary was generated from the rule results without an AI model.',
  ];
  return sentences.filter(Boolean).join(' ');
}

/**
 * Builds the whole insights payload from `job.analysis` alone.
 * @param {object} job a finished crawl job with `analysis`
 * @param {object} [meta] extra fields to merge in (e.g. `reason` when this is standing in for a failed call)
 */
export function buildFallbackInsights(job, meta = {}) {
  const scores = analysisScores(job.analysis);
  const recommendations = allIssues(job.analysis)
    .map(toRecommendation)
    .sort(compareRecommendations)
    .slice(0, MAX_RECOMMENDATIONS);

  const quickWins = recommendations.filter(isQuickWin);
  const strategic = recommendations.filter((rec) => !isQuickWin(rec));

  // Same key set as the AI path, so the client never has to branch on `source` to render
  return {
    source: 'fallback',
    generatedAt: new Date().toISOString(),
    provider: null,
    model: null,
    usage: null,
    headline: null,
    scores,
    summary: buildSummary({ job, scores, recommendations, quickWins }),
    recommendations,
    quickWins,
    strategic,
    ...meta,
  };
}
