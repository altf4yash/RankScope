import { compareIssues, computeScore, countByPriority, evaluateRules, gradeFor, isIssue } from './scoring.js';

/**
 * Pillar-agnostic page and site analysis shared by SEO, AEO and GEO:
 * run page rules on every page, site rules once, then fold everything into one report.
 */

const PAGE_SCORE_WEIGHT = 0.7;
const MAX_ISSUE_PAGES = 100;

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

const toPassed = ({ ruleId, category, priority, title, message }) => ({ ruleId, category, priority, title, message });

/** A page is analyzable when the crawler extracted its HTML (failed and non-HTML pages are not). */
export const isAnalyzable = (page) => !page.error && Boolean(page.meta);

/** Runs one pillar's page rules against one crawled page. */
export function analyzePageRules(page, rules, ctx = {}) {
  const results = evaluateRules(rules, page, ctx);
  const score = computeScore(results);
  const issues = results.filter(isIssue).map(toIssue).sort(compareIssues);
  return {
    pageId: page.id,
    url: page.finalUrl || page.url,
    score,
    grade: gradeFor(score),
    counts: countByPriority(issues),
    issues,
    passed: results.filter((r) => r.status === 'pass').map(toPassed),
  };
}

/** Folds per-page results into one issue per rule, listing the pages it affects. */
function aggregatePageIssues(pageAnalyses) {
  const byRule = new Map();
  for (const analysis of pageAnalyses) {
    for (const issue of analysis.issues) {
      if (!byRule.has(issue.ruleId)) byRule.set(issue.ruleId, { ...issue, pages: [] });
      const entry = byRule.get(issue.ruleId);
      if (issue.status === 'fail') entry.status = 'fail';
      entry.pages.push({ pageId: analysis.pageId, url: analysis.url, status: issue.status, detail: issue.message });
    }
  }

  const total = pageAnalyses.length;
  return [...byRule.values()].map((entry) => {
    const pageCount = entry.pages.length;
    return {
      ...entry,
      scope: 'page',
      pageCount,
      message: total === 1 ? entry.pages[0].detail : `Affects ${pageCount} of ${total} pages`,
      value: total === 1 ? entry.value : pageCount,
      pages: entry.pages.slice(0, MAX_ISSUE_PAGES),
    };
  });
}

/**
 * Site-level report for one pillar.
 * score = 70% average page score + 30% site-level rules (either part alone when the other is missing).
 */
export function buildSiteAnalysis({ pillar, pageAnalyses, siteResults, pagesAnalyzed, pagesSkipped }) {
  const siteScore = computeScore(siteResults);
  const pageScores = pageAnalyses.map((a) => a.score).filter((s) => s != null);
  const pageAverage = pageScores.length ? pageScores.reduce((sum, s) => sum + s, 0) / pageScores.length : null;
  let score = null;
  if (pageAverage != null && siteScore != null) score = PAGE_SCORE_WEIGHT * pageAverage + (1 - PAGE_SCORE_WEIGHT) * siteScore;
  else score = pageAverage ?? siteScore;
  score = score == null ? null : Math.round(score);

  const siteIssues = siteResults.filter(isIssue).map((result) => ({
    ...toIssue(result),
    scope: 'site',
    pageCount: result.pages?.length ?? 0,
    pages: (result.pages || []).map((p) => ({ ...p, status: result.status })),
  }));
  const issues = [...siteIssues, ...aggregatePageIssues(pageAnalyses)].sort(compareIssues);

  // A rule "passed" when it applied somewhere and produced no issue anywhere
  const flagged = new Set(issues.map((issue) => issue.ruleId));
  const passed = new Map();
  for (const result of [...siteResults, ...pageAnalyses.flatMap((a) => a.passed)]) {
    if ((result.status ?? 'pass') === 'pass' && !flagged.has(result.ruleId) && !passed.has(result.ruleId)) {
      passed.set(result.ruleId, toPassed(result));
    }
  }

  return {
    pillar,
    analyzedAt: new Date().toISOString(),
    score,
    grade: gradeFor(score),
    breakdown: {
      pageAverage: pageAverage == null ? null : Math.round(pageAverage),
      siteChecks: siteScore,
    },
    counts: countByPriority(issues),
    issues,
    passed: [...passed.values()],
    pagesAnalyzed,
    pagesSkipped,
    pages: pageAnalyses,
  };
}

/** Runs a pillar over a finished crawl job: `analyzePage` on every analyzable page, site rules once. */
export function analyzeSitePillar(job, { pillar, siteRules, analyzePage }) {
  const allPages = job.pages || [];
  const pages = allPages.filter(isAnalyzable);
  const pageAnalyses = pages.map(analyzePage);
  const siteResults = evaluateRules(siteRules, { pages, allPages, siteChecks: job.siteChecks, options: job.options });
  return {
    pages,
    report: buildSiteAnalysis({
      pillar,
      pageAnalyses,
      siteResults,
      pagesAnalyzed: pages.length,
      pagesSkipped: allPages.length - pages.length,
    }),
  };
}

/** Lean API view: per-page detail is served with each page instead. */
export function toPillarSummary(result) {
  if (!result || result.error) return result ?? null;
  const { pages, ...rest } = result;
  return {
    ...rest,
    pages: pages.map(({ pageId, url, score, grade, counts }) => ({ pageId, url, score, grade, counts })),
  };
}
