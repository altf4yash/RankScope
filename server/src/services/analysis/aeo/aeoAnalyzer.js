import { analyzePageRules, analyzeSitePillar } from '../pillarAnalyzer.js';
import { questionHeadings } from '../signals.js';
import { aeoPageRules } from './rules.js';
import { aeoSiteRules } from './siteRules.js';

/** The question headings on a page and the first paragraph answering each (shown in the UI). */
function pageQuestions(page) {
  return questionHeadings(page)
    .slice(0, 20)
    .map(({ tag, text, answer, answerWords }) => ({ tag, text, answer: answer?.slice(0, 300) ?? null, answerWords }));
}

/** AEO analysis of one crawled page. */
export function analyzePageAeo(page) {
  return { ...analyzePageRules(page, aeoPageRules), questions: pageQuestions(page) };
}

/** AEO analysis of a whole crawl job (70% page average + 30% site rules). */
export function analyzeSiteAeo(job) {
  const { report } = analyzeSitePillar(job, { pillar: 'aeo', siteRules: aeoSiteRules, analyzePage: analyzePageAeo });
  return report;
}
