import {
  externalSources,
  fail,
  findAuthor,
  findStatistics,
  hasQuotation,
  hasSummaryNearTop,
  isEditorial,
  monthsBetween,
  na,
  pageDates,
  pass,
  plural,
  warn,
} from '../signals.js';

/**
 * Page-level GEO (Generative Engine Optimization) rules: would ChatGPT, Perplexity or Google's
 * AI Overviews trust and cite this page? Each check gets a crawled page and ctx = { now: Date }.
 */

const rule = (definition) => ({ pillar: 'geo', ...definition });

// Below this there is too little text to expect data, sources or quotes
const MIN_WORDS = 150;
const tooThin = (page) => (page.content.wordCount < MIN_WORDS ? na(`Under ${MIN_WORDS} words of content`) : null);

const formatDate = (date) => date.toISOString().slice(0, 10);

export const geoPageRules = [
  // ── Authority ─────────────────────────────────────────────────────────
  rule({
    id: 'author-present',
    category: 'authority',
    priority: 'high',
    title: 'Named author',
    fix: 'Show a byline with the author\'s name linking to a bio page, and add `author` (a Person with name and url) to the Article JSON-LD.',
    check: (page) => {
      const author = findAuthor(page);
      if (author) return pass(author.name ? `Author: ${author.name} (${author.source})` : 'Author byline markup found', author.name);
      if (!isEditorial(page)) return na('Not an editorial page');
      return fail('No author found (meta author, schema author or byline)');
    },
  }),
  rule({
    id: 'citations',
    category: 'authority',
    priority: 'high',
    title: 'Cites authoritative sources',
    fix: 'Back key claims with links to primary sources: research papers, .gov/.edu data, standards bodies and respected publishers.',
    check: (page) => {
      const thin = tooThin(page);
      if (thin) return thin;
      const { authoritative, other } = externalSources(page);
      if (authoritative.length >= 2) return pass(`Links to ${authoritative.slice(0, 4).join(', ')}`, authoritative.length);
      if (authoritative.length === 1) return warn(`Only one authoritative source (${authoritative[0]})`, 1);
      if (other.length >= 2) return warn(`Links to ${plural(other.length, 'external site')}, none recognized as authoritative`, 0);
      // One unrecognized source is still a citation. Saying "no outbound citations" here sent us
      // looking for a missing sources list on a page that had fifteen links on it.
      if (other.length === 1) return warn(`Cites ${other[0]} only, which is not a recognized authority`, 0);
      return isEditorial(page) ? fail('No outbound citations to sources', 0) : warn('No outbound citations to sources', 0);
    },
  }),
  rule({
    id: 'quotations',
    category: 'authority',
    priority: 'medium',
    title: 'Expert quotations',
    fix: 'Include attributed quotes from experts or customers (in a <blockquote> or "…", said Name) — generative engines readily cite quoted statements.',
    check: (page) => {
      const thin = tooThin(page);
      if (thin) return thin;
      return hasQuotation(page) ? pass('Quoted statements found') : fail('No quotations or blockquotes');
    },
  }),

  // ── Citability ────────────────────────────────────────────────────────
  rule({
    id: 'statistics',
    category: 'citability',
    priority: 'high',
    title: 'Statistics and data points',
    fix: 'Add concrete numbers (percentages, amounts, counts) with their source; pages with specific statistics are cited far more often by AI answers.',
    check: (page) => {
      const thin = tooThin(page);
      if (thin) return thin;
      const stats = findStatistics(page.content.text);
      const sample = stats.slice(0, 4).join(', ');
      if (stats.length >= 3) return pass(`${plural(stats.length, 'data point')}: ${sample}`, stats.length);
      if (stats.length) return warn(`Only ${plural(stats.length, 'data point')}: ${sample}`, stats.length);
      return fail('No statistics or figures in the text', 0);
    },
  }),
  rule({
    id: 'content-depth',
    category: 'citability',
    priority: 'high',
    title: 'Content depth',
    fix: 'Cover the topic comprehensively: articles should run 800+ words with definitions, examples and data; landing pages need at least 300 words of real content.',
    check: (page) => {
      const words = page.content.wordCount;
      const [good, ok] = isEditorial(page) ? [800, 400] : [300, 150];
      const kind = isEditorial(page) ? 'article' : 'page';
      if (words >= good) return pass(`${words} words`, words);
      if (words >= ok) return warn(`${words} words; a ${kind} should have ${good}+`, words);
      return fail(`Only ${words} words; a ${kind} should have ${good}+`, words);
    },
  }),
  rule({
    id: 'structured-sections',
    category: 'citability',
    priority: 'medium',
    title: 'Clear H2 sections',
    fix: 'Organize the content into at least three H2 sections, each covering one subtopic, so engines can extract self-contained passages.',
    check: (page) => {
      const thin = tooThin(page);
      if (thin) return thin;
      const count = page.headings.counts.h2;
      if (count >= 3) return pass(plural(count, 'H2 section'), count);
      if (count >= 1) return warn(`Only ${plural(count, 'H2 section')}`, count);
      return fail('No H2 sections', 0);
    },
  }),
  rule({
    id: 'summary-tldr',
    category: 'citability',
    priority: 'low',
    title: 'Summary / key takeaways near the top',
    fix: 'Open long pages with a short "Key takeaways" or "TL;DR" block that states the main answer in 2–4 sentences or bullets.',
    check: (page) => {
      if (page.content.wordCount < 500) return na('Under 500 words');
      return hasSummaryNearTop(page) ? pass('Summary section near the top') : fail('No summary, TL;DR or key takeaways near the top');
    },
  }),

  // ── Freshness ─────────────────────────────────────────────────────────
  rule({
    id: 'publish-date',
    category: 'freshness',
    priority: 'medium',
    title: 'Publish date declared',
    fix: 'Expose the publish date in `article:published_time` and `datePublished` (plus `dateModified` when updated), and show it on the page.',
    check: (page) => {
      const { published, modified } = pageDates(page);
      if (published) return pass(`Published ${formatDate(published)}`, formatDate(published));
      if (modified) return warn(`Only a modified date (${formatDate(modified)}), no publish date`, formatDate(modified));
      if (!isEditorial(page)) return na('Not an editorial page');
      return fail('No publish date in meta tags or schema');
    },
  }),
  rule({
    id: 'freshness',
    category: 'freshness',
    priority: 'high',
    title: 'Recently updated',
    fix: 'Review and update the content at least yearly (new data, current examples) and bump `dateModified` when you do.',
    check: (page, ctx) => {
      const { latest } = pageDates(page);
      // A missing date is reported by publish-date; don't penalize it twice
      if (!latest) return na('No date to judge freshness');
      const months = Math.max(0, monthsBetween(latest, ctx.now ?? new Date()));
      const age = months < 1 ? 'this month' : `${Math.round(months)} month(s) ago`;
      if (months <= 12) return pass(`Last updated ${formatDate(latest)} (${age})`, formatDate(latest));
      if (months <= 24) return warn(`Last updated ${formatDate(latest)} (${age})`, formatDate(latest));
      return fail(`Last updated ${formatDate(latest)}, over two years ago`, formatDate(latest));
    },
  }),
];
