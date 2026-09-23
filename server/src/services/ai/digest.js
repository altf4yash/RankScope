import { PILLARS, analysisScores } from '../analysis/runAnalysis.js';

/**
 * Builds the compact, token-bounded view of a finished crawl that every AI agent is fed.
 * Rule results only: never raw HTML, never page content. Target is well under ~6k tokens.
 */

const MAX_ISSUES_PER_PILLAR = 8;
const MAX_WEAK_PAGES = 5;
const MAX_TEXT = 220;

const clip = (text, max = MAX_TEXT) => {
  if (!text) return null;
  const value = String(text).replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};

/** One issue, flattened to the fields an agent can actually reason about. */
const toDigestIssue = (issue) => ({
  ruleId: issue.ruleId,
  pillar: issue.pillar,
  category: issue.category,
  priority: issue.priority,
  status: issue.status,
  scope: issue.scope,
  title: issue.title,
  detail: clip(issue.message),
  fix: clip(issue.fix),
  pageCount: issue.pageCount ?? null,
});

/**
 * Issues are already sorted high → low priority, fail before warn, widest reach first,
 * so taking the head keeps the ones worth spending tokens on.
 */
function pillarDigest(result) {
  if (!result) return null;
  if (result.error) return { error: result.error };
  const issues = result.issues || [];
  return {
    score: result.score,
    grade: result.grade,
    counts: result.counts,
    breakdown: result.breakdown,
    issues: issues.slice(0, MAX_ISSUES_PER_PILLAR).map(toDigestIssue),
    omittedIssues: Math.max(0, issues.length - MAX_ISSUES_PER_PILLAR),
    passedCount: (result.passed || []).length,
  };
}

/** The handful of site facts that change the advice (HTTPS, robots, sitemap, llms.txt, AI crawlers). */
function siteFacts(siteChecks) {
  if (!siteChecks) return null;
  const bots = siteChecks.aiCrawlers?.bots || [];
  // Blocking a training bot is a legitimate choice; blocking a search bot hides the site from answer engines
  const blockedSearchBots = bots.filter((bot) => !bot.allowed && bot.purpose === 'search').map((bot) => bot.agent);
  return {
    usesHttps: siteChecks.https?.usesHttps ?? null,
    validCertificate: siteChecks.https?.validCertificate ?? null,
    hsts: siteChecks.https?.hsts ?? null,
    robotsTxt: Boolean(siteChecks.robots?.exists),
    sitemap: Boolean(siteChecks.sitemap?.exists),
    sitemapUrlCount: siteChecks.sitemap?.urlCount ?? null,
    llmsTxt: Boolean(siteChecks.llmsTxt?.exists),
    blockedAiCrawlers: siteChecks.aiCrawlers?.blocked ?? [],
    blockedSearchBots,
  };
}

/** The lowest-scoring pages by overall pillar average, so recommendations can name real URLs. */
function weakestPages(analysis) {
  const byPage = new Map();
  for (const pillar of PILLARS) {
    for (const page of analysis?.[pillar]?.pages || []) {
      if (page.score == null) continue;
      if (!byPage.has(page.pageId)) byPage.set(page.pageId, { pageId: page.pageId, url: page.url, scores: {} });
      byPage.get(page.pageId).scores[pillar] = page.score;
    }
  }
  return [...byPage.values()]
    .map((page) => {
      const values = Object.values(page.scores);
      return { ...page, average: Math.round(values.reduce((sum, s) => sum + s, 0) / values.length) };
    })
    .sort((a, b) => a.average - b.average)
    .slice(0, MAX_WEAK_PAGES);
}

/**
 * @param {object} job a finished crawl job with `analysis`
 * @returns {object} the agent input: site facts, scores, top issues per pillar, weakest pages
 */
export function buildDigest(job) {
  const analysis = job.analysis || {};
  return {
    site: {
      url: job.url,
      targetKeyword: job.options?.targetKeyword ?? null,
      pagesCrawled: job.pages?.length ?? 0,
      pagesAnalyzed: analysis.seo?.pagesAnalyzed ?? null,
      checks: siteFacts(job.siteChecks),
    },
    scores: analysisScores(analysis),
    pillars: Object.fromEntries(PILLARS.map((pillar) => [pillar, pillarDigest(analysis[pillar])])),
    weakestPages: weakestPages(analysis),
  };
}

/** Every non-passing issue across all pillars, already ordered by priority — the fallback's raw material. */
export function allIssues(analysis) {
  return PILLARS.flatMap((pillar) => analysis?.[pillar]?.issues || []);
}
