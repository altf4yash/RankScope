import { logger } from '../../utils/logger.js';
import { analyzeSiteAeo } from './aeo/aeoAnalyzer.js';
import { analyzeSiteGeo } from './geo/geoAnalyzer.js';
import { toPillarSummary } from './pillarAnalyzer.js';
import { gradeFor } from './scoring.js';
import { analyzeSiteSeo } from './seo/seoAnalyzer.js';

const ANALYZERS = { seo: analyzeSiteSeo, aeo: analyzeSiteAeo, geo: analyzeSiteGeo };

export const PILLARS = Object.keys(ANALYZERS);

/**
 * Runs every rule-based analyzer over a finished crawl (anything with { pages, siteChecks, options }).
 * One analyzer failing never breaks the crawl: its slot becomes { error }.
 */
export function runAnalysis(job) {
  const analysis = {};
  for (const [pillar, analyze] of Object.entries(ANALYZERS)) {
    try {
      analysis[pillar] = analyze(job);
    } catch (err) {
      logger.error(`${pillar.toUpperCase()} analysis failed for ${job.id ?? job.url}:`, err);
      analysis[pillar] = { pillar, error: err.message };
    }
  }
  return analysis;
}

/** Overall score: the plain average of the pillar scores that exist (SEO, AEO and GEO weigh the same). */
export function overallScore(analysis) {
  const scores = PILLARS.map((pillar) => analysis?.[pillar]?.score).filter((score) => score != null);
  const score = scores.length ? Math.round(scores.reduce((sum, s) => sum + s, 0) / scores.length) : null;
  return { score, grade: gradeFor(score) };
}

/** { seo, aeo, geo, overall } scores; a pillar that failed or never ran is null. */
export function analysisScores(analysis) {
  const scores = Object.fromEntries(PILLARS.map((pillar) => [pillar, analysis?.[pillar]?.score ?? null]));
  return { ...scores, overall: overallScore(analysis).score };
}

/** Compact score view used in job lists and socket events. */
export function toAnalysisSummary(analysis) {
  if (!analysis) return null;
  const summary = {};
  for (const pillar of PILLARS) {
    const result = analysis[pillar];
    if (!result) continue;
    summary[pillar] = result.error ? { error: result.error } : { score: result.score, grade: result.grade, counts: result.counts };
  }
  summary.overall = overallScore(analysis);
  return summary;
}

/** Site-level reports of every pillar without per-page detail (job detail and /full views). */
export function toAnalysisDetail(analysis) {
  if (!analysis) return null;
  const detail = {};
  for (const pillar of PILLARS) if (analysis[pillar]) detail[pillar] = toPillarSummary(analysis[pillar]);
  detail.overall = overallScore(analysis);
  return detail;
}

/** One page's analysis in every pillar ({ seo, aeo, geo }, each null when missing). */
export function pageAnalyses(analysis, pageId) {
  return Object.fromEntries(
    PILLARS.map((pillar) => [pillar, analysis?.[pillar]?.pages?.find((page) => page.pageId === pageId) ?? null]),
  );
}
