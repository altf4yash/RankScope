/**
 * Pure content signals shared by the AEO and GEO rules. Every function takes a crawled page
 * (see docs/DATA_MODEL.md) and never throws on missing optional fields.
 */

export const pass = (message, value = null, pages) => ({ status: 'pass', message, value, ...(pages ? { pages } : {}) });
export const warn = (message, value = null, pages) => ({ status: 'warn', message, value, ...(pages ? { pages } : {}) });
export const fail = (message, value = null, pages) => ({ status: 'fail', message, value, ...(pages ? { pages } : {}) });
export const na = (message = null) => ({ status: 'na', message, value: null });

export const plural = (count, word, suffix = 's') => `${count} ${word}${count === 1 ? '' : suffix}`;

// Wh-words make a question on their own; auxiliary verbs only with a question mark ("Do more with less")
const WH_START = /^(who|what|when|where|why|how|which|whose|whom)\b/i;
const AUX_START = /^(can|could|does|do|did|is|are|was|were|should|will|would|may|might|has|have|am|shall)\b/i;
// "What we do", "How we work", "Who we are": section labels, not questions people ask
const ABOUT_US = /^(who|what|how|where|why|when)\s+(we|our|us|i)\b/i;

export function isQuestion(text = '') {
  const value = text.replace(/\s+/g, ' ').trim();
  if (value.length < 4 || value.length > 200) return false;
  if (value.endsWith('?')) return true;
  return WH_START.test(value) && !AUX_START.test(value) && !ABOUT_US.test(value);
}

export const questionHeadings = (page) => (page.headings?.items || []).filter((h) => h.level >= 2 && isQuestion(h.text));

/** Every JSON-LD object on the page, including @graph members and nested entities. */
export function jsonLdNodes(page) {
  const nodes = [];
  const visit = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 20) return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    nodes.push(node);
    for (const value of Object.values(node)) if (value && typeof value === 'object') visit(value, depth + 1);
  };
  for (const block of page.schema?.jsonLd || []) if (block.valid) visit(block.data, 0);
  return nodes;
}

const typesOf = (node) => [].concat(node['@type'] || []).filter((t) => typeof t === 'string').map((t) => t.replace(/^.*[/:]/, ''));

export const nodesOfType = (page, types) => jsonLdNodes(page).filter((node) => typesOf(node).some((t) => types.includes(t)));

export const hasSchemaType = (page, types) => (page.schema?.types || []).some((type) => types.includes(type));

export const ARTICLE_TYPES = ['Article', 'BlogPosting', 'NewsArticle', 'TechArticle', 'ScholarlyArticle', 'Report', 'LiveBlogPosting', 'OpinionNewsArticle', 'AnalysisNewsArticle'];
export const ORGANIZATION_TYPES = ['Organization', 'Corporation', 'LocalBusiness', 'OnlineBusiness', 'OnlineStore', 'NGO', 'EducationalOrganization', 'GovernmentOrganization', 'NewsMediaOrganization', 'ProfessionalService', 'Store', 'Restaurant', 'MedicalOrganization'];

export function pathnameOf(page) {
  try {
    return new URL(page.finalUrl || page.url).pathname;
  } catch {
    return '/';
  }
}

export const isHomePage = (page) => pathnameOf(page).replace(/\/(index\.\w+)?$/, '') === '';

const EDITORIAL_PATH = /\/(blog|news|articles?|posts?|insights|stories|guides?|learn|resources|magazine|journal)(\/|$)/i;

/**
 * Editorial pages (articles, posts, guides) are held to authorship, dating and depth rules
 * that don't make sense for a home, product or contact page.
 */
export function isEditorial(page) {
  if (isHomePage(page)) return false;
  if (hasSchemaType(page, ARTICLE_TYPES)) return true;
  if ((page.meta?.openGraph?.type || '').toLowerCase() === 'article') return true;
  const words = page.content?.wordCount ?? 0;
  if (page.meta?.publishedTime && words >= 300) return true;
  if (EDITORIAL_PATH.test(pathnameOf(page)) && pathnameOf(page).split('/').filter(Boolean).length >= 2 && words >= 300) return true;
  return Boolean(page.content?.hasArticleElement && words >= 600);
}

const firstString = (values) => values.find((value) => typeof value === 'string' && value.trim()) ?? null;

function parseDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Published / modified dates from meta tags, falling back to JSON-LD. */
export function pageDates(page) {
  const nodes = jsonLdNodes(page);
  const published = parseDate(page.meta?.publishedTime) ?? parseDate(firstString(nodes.map((n) => n.datePublished)));
  const modified = parseDate(page.meta?.modifiedTime) ?? parseDate(firstString(nodes.map((n) => n.dateModified)));
  return { published, modified, latest: modified && (!published || modified > published) ? modified : published };
}

/** Author from meta, JSON-LD `author`, byline markup or a "By Jane Doe" pattern near the top. */
export function findAuthor(page) {
  if (page.meta?.author) return { source: 'meta', name: page.meta.author };
  for (const node of jsonLdNodes(page)) {
    const author = [].concat(node.author || []).find(Boolean);
    if (!author) continue;
    const name = typeof author === 'string' ? author : author.name;
    if (name) return { source: 'schema', name: String(name) };
  }
  if (page.content?.hasBylineMarkup) return { source: 'markup', name: null };
  const top = (page.content?.text || '').slice(0, 1500);
  // Case-sensitive on purpose: bylines read "By Jane Doe", while prose uses a lowercase "by"
  // ("information collected by Acme Insurance"), which only counts after written/posted/… by.
  const byline = top.match(/(?:\bBy|\b(?:[Ww]ritten|[Pp]osted|[Aa]uthored|[Rr]eviewed|[Ee]dited) by|\b[Aa]uthor:)\s+([A-Z][\p{L}'’-]+(?:\s+[A-Z][\p{L}'’.-]+){1,2})/u);
  if (byline) return { source: 'byline', name: byline[1] };
  return null;
}

// Numbers that carry information: percentages, money, large quantities, ratios and multipliers
const STAT_PATTERN =
  /(?:[$€£¥]\s?\d[\d,.]*(?:\s?(?:million|billion|trillion|bn|k|m)\b)?)|(?:\b\d[\d,.]*\s?(?:%|percent\b|per cent\b|percentage points?\b))|(?:\b\d[\d,.]*\s?(?:thousand|million|billion|trillion)\b)|(?:\b\d+(?:\.\d+)?x\b)|(?:\b\d+\s(?:in|out of)\s\d+\b)/gi;

export function findStatistics(text = '') {
  const matches = text.match(STAT_PATTERN) || [];
  return [...new Set(matches.map((m) => m.trim().replace(/[.,]+$/, '').toLowerCase()))];
}

const QUOTE_PATTERN =
  /[“"][^“”"]{20,400}[”"]\s*(?:[,—–-]\s*)?(?:said|says|explains?|explained|notes?|noted|wrote|writes|according to|told)\b|\b(?:said|says|explained|noted|wrote|according to [^,.]{2,60}),?\s*[“"][^“”"]{20,400}[”"]/i;

export const hasQuotation = (page) => (page.content?.blockquoteCount ?? 0) > 0 || QUOTE_PATTERN.test(page.content?.text || '');

// Domains AI engines treat as primary or authoritative sources
// Matched whole, so `nhs.uk` counts as well as `www.nhs.uk`
const AUTHORITATIVE_SUFFIXES = ['gc.ca', 'europa.eu', 'nhs.uk'];

/**
 * Government and academic hosts, matched by pattern rather than by a list of suffixes.
 *
 * The list this replaces held `.gov.uk`, `.gov.au` and `.ac.uk` but nothing for India, so
 * `irdai.gov.in` — the regulator every page on an Indian insurance site cites — scored as an
 * ordinary outbound link, and a draft citing it fifteen times failed "cites authoritative sources".
 */
const PUBLIC_SECTOR = /(^|\.)(gov|edu|mil|int)$|(^|\.)(gov|govt|gob|gouv|go|edu|ac|nic|res)\.[a-z]{2,3}$/;
const AUTHORITATIVE_DOMAINS = [
  'wikipedia.org', 'nature.com', 'science.org', 'sciencedirect.com', 'springer.com', 'wiley.com', 'nejm.org', 'thelancet.com',
  'bmj.com', 'jamanetwork.com', 'arxiv.org', 'pubmed.ncbi.nlm.nih.gov', 'ncbi.nlm.nih.gov', 'researchgate.net', 'scholar.google.com',
  'reuters.com', 'apnews.com', 'bbc.com', 'bbc.co.uk', 'nytimes.com', 'wsj.com', 'ft.com', 'economist.com', 'bloomberg.com',
  'theguardian.com', 'washingtonpost.com', 'forbes.com', 'hbr.org', 'mckinsey.com', 'gartner.com', 'statista.com', 'pewresearch.org',
  'worldbank.org', 'imf.org', 'oecd.org', 'un.org', 'w3.org', 'ietf.org', 'iso.org', 'mozilla.org', 'developer.mozilla.org',
  'developers.google.com', 'support.google.com', 'schema.org',
];
const SOCIAL_DOMAINS = ['facebook.com', 'twitter.com', 'x.com', 'instagram.com', 'linkedin.com', 'youtube.com', 'tiktok.com', 'pinterest.com', 'reddit.com', 'threads.net', 'wa.me', 'whatsapp.com', 't.me'];

const hostOf = (url) => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
};
const matchesDomain = (host, domain) => host === domain || host.endsWith(`.${domain}`);

export const isAuthoritativeHost = (host) =>
  PUBLIC_SECTOR.test(host) ||
  AUTHORITATIVE_SUFFIXES.some((suffix) => matchesDomain(host, suffix)) ||
  AUTHORITATIVE_DOMAINS.some((d) => matchesDomain(host, d));

/** Unique external hosts linked from the page, split into authoritative and other (social excluded). */
export function externalSources(page) {
  const hosts = new Set(
    (page.links?.items || [])
      .filter((link) => link.type === 'external' && !link.sponsored)
      .map((link) => hostOf(link.url))
      .filter((host) => host && !SOCIAL_DOMAINS.some((d) => matchesDomain(host, d))),
  );
  const authoritative = [...hosts].filter(isAuthoritativeHost);
  return { authoritative, other: [...hosts].filter((host) => !authoritative.includes(host)) };
}

const SUMMARY_PATTERN = /\b(tl;?\s?dr|key takeaways?|summary|in summary|in short|at a glance|in brief|the bottom line|bottom line|quick answer|short answer|overview|highlights)\b/i;

/** A summary / TL;DR block near the top: a heading with those words, or the phrase in the opening text. */
export function hasSummaryNearTop(page) {
  const headings = page.headings?.items || [];
  const early = headings.slice(0, 4);
  if (early.some((h) => SUMMARY_PATTERN.test(h.text))) return true;
  return SUMMARY_PATTERN.test((page.content?.text || '').slice(0, 1200));
}

const HOWTO_PATTERN = /\b(how to|step[- ]by[- ]step|tutorial|instructions|walkthrough|recipe)\b/i;

/** Instructional pages (how-to guides, tutorials) that qualify for HowTo markup. */
export function isInstructional(page) {
  const title = `${page.meta?.title || ''} ${(page.headings?.items || []).find((h) => h.level === 1)?.text || ''}`;
  if (HOWTO_PATTERN.test(title)) return true;
  const steps = (page.headings?.items || []).filter((h) => /^step\s*\d+/i.test(h.text)).length;
  return steps >= 3;
}

export const hasSpeakable = (page) => jsonLdNodes(page).some((node) => 'speakable' in node);

export const monthsBetween = (from, to) => (to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24 * 30.44);
