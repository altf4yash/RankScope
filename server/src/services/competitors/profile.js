import { analysisScores } from '../analysis/runAnalysis.js';
import { extractKeywords } from '../analysis/seo/keywords.js';

/**
 * Turns a finished crawl into the compact profile the gap report reads.
 *
 * The point is to answer "what kinds of pages does this site have, and what does it write about"
 * without keeping the crawl itself around: a 25-page competitor crawl is megabytes of extracted text,
 * and the report only ever needs a few hundred bytes of it. Profiles are cached on the competitor row
 * and rebuilt whenever it is re-crawled.
 *
 * Pure: pages in, profile out. Same function is used on our own crawl to build the baseline, so both
 * sides of every gap are measured identically — a gap that is really a difference in how we classify
 * is worse than no gap report at all.
 */

/**
 * Page types worth having, in the order a report should read them. Matched on the URL path first
 * (where site owners are explicit) and the title/H1 second.
 *
 * `needs` is what the page must contain to count as real, and is what Phase 10 will brief a writer
 * with. It is deliberately concrete: "add an FAQ page" is not an instruction, "answer the 10 questions
 * below in 40–60 words each with FAQPage JSON-LD" is.
 */
export const PAGE_TYPES = [
  {
    id: 'faq',
    label: 'FAQ',
    path: /(^|\/)(faq|faqs|frequently-asked|questions|help-centre|help-center)(\/|$|\.)/i,
    text: /\bfaqs?\b|frequently asked/i,
    needs: 'Question headings with a 40–60 word answer under each, plus FAQPage JSON-LD. This is the single page type answer engines quote most.',
  },
  {
    id: 'about',
    label: 'About',
    path: /(^|\/)(about|about-us|who-we-are|our-story|company)(\/|$|\.)/i,
    text: /\babout us\b|who we are|our story/i,
    needs: 'Who runs the company, since when, credentials and regulator registration. Generative engines use it to decide whether to trust the rest of the site.',
  },
  {
    id: 'contact',
    label: 'Contact',
    path: /(^|\/)(contact|contact-us|support|reach-us)(\/|$|\.)/i,
    text: /\bcontact us\b|get in touch/i,
    needs: 'A postal address, phone and email in real text (not an image), with Organization JSON-LD carrying the same values.',
  },
  {
    id: 'comparison',
    label: 'Comparison',
    // `-vs-` mid-slug too: comparison pages are almost always named `/blog/a-vs-b`
    path: /(^|\/)(compare|comparison|versus|best-)|[-/]vs[-/]/i,
    text: /\bvs\.?\b|\bversus\b|\bcompare\b|\bbest\b.*\bfor\b/i,
    needs: 'A table comparing the real options on the criteria buyers ask about. "x vs y" and "best x for y" are the highest-intent questions answer engines get.',
  },
  {
    id: 'pricing',
    label: 'Pricing',
    path: /(^|\/)(pricing|plans|price|cost|premium|quote)(\/|$|\.)/i,
    text: /\bpricing\b|\bplans\b|how much does/i,
    needs: 'Real numbers or a worked example, not "contact us". A page with no figure cannot be cited on a price question.',
  },
  {
    id: 'guide',
    label: 'Guide / how-to',
    path: /(^|\/)(guide|guides|how-to|howto|learn|resources|knowledge)(\/|$|\.)/i,
    text: /\bhow to\b|\bguide\b|step[- ]by[- ]step/i,
    needs: 'Numbered steps with HowTo JSON-LD, and a TL;DR before the first heading.',
  },
  {
    id: 'blog',
    label: 'Blog / articles',
    path: /(^|\/)(blog|articles|news|insights|posts|stories)(\/|$|\.)/i,
    text: null,
    needs: 'Dated, bylined articles with Article JSON-LD. Freshness and a named author are two of the strongest generative-engine signals.',
  },
  {
    id: 'glossary',
    label: 'Glossary',
    path: /(^|\/)(glossary|terms|dictionary|definitions|jargon)(\/|$|\.)/i,
    text: /\bglossary\b|what does .* mean/i,
    needs: 'One short definition per term, each under its own heading. Definition questions are the cheapest citations to win.',
  },
  {
    id: 'reviews',
    label: 'Reviews / testimonials',
    path: /(^|\/)(reviews?|testimonials?|ratings?|customer-stories)(\/|$|\.)/i,
    text: /\btestimonials?\b|customer reviews/i,
    needs: 'Named, attributable reviews with Review or AggregateRating JSON-LD.',
  },
  {
    id: 'claims',
    label: 'Claims / process',
    path: /(^|\/)(claim|claims|file-a-claim|process)(\/|$|\.)/i,
    text: /\bclaims?\b.*\b(process|file|settle)/i,
    needs: 'The end-to-end process as numbered steps, with documents needed and typical timelines.',
  },
  {
    id: 'legal',
    label: 'Policy / legal',
    path: /(^|\/)(privacy|terms|legal|disclaimer|cookie)(\/|$|\.)/i,
    text: /privacy policy|terms of (use|service)/i,
    needs: 'Required for trust, but never a ranking or citation opportunity.',
  },
];

// Pages that are legally required and never worth a "they have it, we do not" finding
const NON_OPPORTUNITY = new Set(['legal']);

const pathOf = (url) => {
  try {
    return new URL(url).pathname;
  } catch {
    return String(url ?? '');
  }
};

/**
 * The page types one page satisfies. A page can be several: `/blog/health-insurance-vs-mediclaim`
 * is both a blog post and a comparison, and both are real coverage.
 */
export function classifyPage(page) {
  const path = pathOf(page.finalUrl || page.url);
  const text = `${page.meta?.title ?? ''} ${page.headings?.items?.find((h) => h.level === 1)?.text ?? ''}`;
  const hits = PAGE_TYPES.filter((type) => type.path.test(path) || (type.text && type.text.test(text)));

  // An FAQ block on any page counts as FAQ coverage even without an /faq URL: it is what gets cited
  if (!hits.some((type) => type.id === 'faq') && hasFaqBlock(page)) {
    hits.push(PAGE_TYPES.find((type) => type.id === 'faq'));
  }
  return hits.map((type) => type.id);
}

/** Three or more question headings, or FAQPage markup: an FAQ by behaviour rather than by URL. */
export function hasFaqBlock(page) {
  if ((page.schema?.types ?? []).includes('FAQPage')) return true;
  const questions = (page.headings?.items ?? []).filter((item) => item.level >= 2 && /\?\s*$/.test(item.text ?? ''));
  return questions.length >= 3;
}

const TOPIC_LIMIT = 40;

/**
 * What a site writes about, as the phrases that recur across its pages.
 *
 * Built from titles and H2/H3s rather than body text on purpose: body text is dominated by navigation
 * and boilerplate that repeats on every page, which would make every site's topics identical. Headings
 * are what the site itself says each page is about.
 */
export function extractTopics(pages, { limit = TOPIC_LIMIT } = {}) {
  const texts = pages
    .filter((page) => !page.error)
    .map((page) => {
      const headings = (page.headings?.items ?? [])
        .filter((item) => item.level >= 1 && item.level <= 3)
        .map((item) => item.text)
        .join('. ');
      return `${page.meta?.title ?? ''}. ${headings}`;
    });

  // `topPhrases` needs a phrase twice, which one page's headings almost never do, so the phrases come
  // from the whole corpus and each page is then checked for them. Page count, not occurrence count,
  // is what ranks: a phrase sitting in the nav of all 25 pages is one topic, not twenty-five.
  const phrases = extractKeywords(texts.join('. '), limit * 2).topPhrases;
  const haystacks = texts.map((text) => ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `);

  return phrases
    .filter((entry) => entry.term.split(' ').length >= 2)
    .map((entry) => ({
      phrase: entry.term,
      count: entry.count,
      pages: haystacks.filter((text) => text.includes(` ${entry.term} `)).length,
    }))
    .filter((topic) => topic.pages >= 1)
    .sort((a, b) => b.pages - a.pages || b.count - a.count)
    .slice(0, limit);
}

/**
 * Everything the gap report needs about one site, ours or a competitor's.
 * @param {{ pages: object[], analysis?: object, summary?: object }} job a finished crawl
 */
export function buildProfile(job) {
  const pages = (job.pages ?? []).filter((page) => !page.error);

  const coverage = new Map(PAGE_TYPES.map((type) => [type.id, { type: type.id, label: type.label, pages: [] }]));
  for (const page of pages) {
    for (const id of classifyPage(page)) {
      coverage.get(id)?.pages.push({ url: page.finalUrl || page.url, title: page.meta?.title ?? null });
    }
  }

  const schemaTypes = {};
  for (const page of pages) {
    for (const type of page.schema?.types ?? []) schemaTypes[type] = (schemaTypes[type] ?? 0) + 1;
  }

  return {
    pagesCrawled: (job.pages ?? []).length,
    pagesSucceeded: pages.length,
    avgWordCount: pages.length ? Math.round(pages.reduce((total, page) => total + (page.content?.wordCount ?? 0), 0) / pages.length) : 0,
    // Only types with at least one page; the report needs both sides, so absence is computed there
    pageTypes: [...coverage.values()]
      .filter((entry) => entry.pages.length)
      .map((entry) => ({ ...entry, count: entry.pages.length, pages: entry.pages.slice(0, 5) })),
    schemaTypes,
    topics: extractTopics(pages),
    scores: analysisScores(job.analysis),
  };
}

export { NON_OPPORTUNITY };
