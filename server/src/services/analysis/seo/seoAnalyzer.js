import { analyzePageRules, analyzeSitePillar, toPillarSummary } from '../pillarAnalyzer.js';
import { analyzePageKeywords, extractKeywords } from './keywords.js';
import { seoPageRules } from './rules.js';
import { seoSiteRules } from './siteRules.js';

export { isAnalyzable } from '../pillarAnalyzer.js';

/** SEO analysis of one crawled page. */
export function analyzePageSeo(page, { targetKeyword = null } = {}) {
  const keywords = analyzePageKeywords(page, targetKeyword);
  return { ...analyzePageRules(page, seoPageRules, { keywords }), keywords };
}

function siteKeywords(pages, pageAnalyses, targetKeyword) {
  const text = pages.map((page) => page.content.text).join('\n');
  const { topKeywords, topPhrases } = extractKeywords(text);

  let primary = null;
  let source = null;
  if (targetKeyword) {
    primary = pageAnalyses.find((a) => a.keywords.primary)?.keywords.primary.term ?? null;
    source = 'target';
  } else {
    // The most common auto-detected primary keyword across pages
    const votes = new Map();
    for (const { keywords } of pageAnalyses) {
      if (keywords.primary) votes.set(keywords.primary.term, (votes.get(keywords.primary.term) || 0) + 1);
    }
    primary = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    source = primary ? 'auto' : null;
  }
  return { primary, source, topKeywords, topPhrases };
}

/** SEO analysis of a whole crawl job (see pillarAnalyzer.buildSiteAnalysis for the scoring). */
export function analyzeSiteSeo(job) {
  const targetKeyword = job.options?.targetKeyword || null;
  const { pages, report } = analyzeSitePillar(job, {
    pillar: 'seo',
    siteRules: seoSiteRules,
    analyzePage: (page) => analyzePageSeo(page, { targetKeyword }),
  });
  return {
    ...report,
    keywords: siteKeywords(pages, report.pages, targetKeyword),
    targetKeyword,
  };
}

export const toSeoSummary = toPillarSummary;
