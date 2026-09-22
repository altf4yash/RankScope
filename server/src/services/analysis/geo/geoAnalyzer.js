import { analyzePageRules, analyzeSitePillar } from '../pillarAnalyzer.js';
import { externalSources, findAuthor, findStatistics, isEditorial, pageDates } from '../signals.js';
import { geoPageRules } from './rules.js';
import { geoSiteRules } from './siteRules.js';

const isoDate = (date) => (date ? date.toISOString().slice(0, 10) : null);

/** The raw GEO signals found on a page (shown in the UI next to the issues). */
function pageSignals(page) {
  const { published, modified } = pageDates(page);
  const sources = externalSources(page);
  return {
    editorial: isEditorial(page),
    author: findAuthor(page)?.name ?? null,
    published: isoDate(published),
    modified: isoDate(modified),
    statistics: findStatistics(page.content.text).slice(0, 10),
    authoritativeSources: sources.authoritative.slice(0, 10),
    externalSources: sources.authoritative.length + sources.other.length,
  };
}

/** GEO analysis of one crawled page. `now` makes freshness deterministic in tests. */
export function analyzePageGeo(page, { now = new Date() } = {}) {
  return { ...analyzePageRules(page, geoPageRules, { now }), signals: pageSignals(page) };
}

/** GEO analysis of a whole crawl job (70% page average + 30% site rules). */
export function analyzeSiteGeo(job, { now = new Date() } = {}) {
  const { report } = analyzeSitePillar(job, {
    pillar: 'geo',
    siteRules: geoSiteRules,
    analyzePage: (page) => analyzePageGeo(page, { now }),
  });
  return {
    ...report,
    aiCrawlers: job.siteChecks?.aiCrawlers ?? null,
    llmsTxt: job.siteChecks?.llmsTxt ?? null,
  };
}
