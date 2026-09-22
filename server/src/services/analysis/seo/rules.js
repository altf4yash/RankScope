/**
 * Page-level SEO rules. Each check gets a crawled page (see docs/DATA_MODEL.md) and
 * ctx = { keywords } (the page's keyword analysis from keywords.js).
 */

const pass = (message, value = null) => ({ status: 'pass', message, value });
const warn = (message, value = null) => ({ status: 'warn', message, value });
const fail = (message, value = null) => ({ status: 'fail', message, value });
const na = (message = null) => ({ status: 'na', message, value: null });

const rule = (definition) => ({ pillar: 'seo', ...definition });

const inRange = (length, min, max, label) => {
  if (length < min) return warn(`${label} is ${length} characters, shorter than the recommended ${min}–${max}`, length);
  if (length > max) return warn(`${label} is ${length} characters and may be truncated in search results (recommended ${min}–${max})`, length);
  return pass(`${label} is ${length} characters`, length);
};

const primaryKeyword = (ctx) => ctx.keywords?.primary ?? null;

// Below this, density swings wildly with every repetition and says nothing useful
const MIN_WORDS_FOR_DENSITY = 100;

// `present` skips the check when the element itself is missing (its own rule already reports that)
const keywordPlacementRule = ({ id, priority, title, where, field, present, fix }) =>
  rule({
    id,
    category: 'keywords',
    priority,
    title,
    fix,
    check: (page, ctx) => {
      const primary = primaryKeyword(ctx);
      if (!primary) return na('No primary keyword detected (set a target keyword on the crawl form)');
      if (!present(page)) return na(`No ${where}`);
      return primary.placement[field]
        ? pass(`"${primary.term}" appears in the ${where}`, primary.term)
        : fail(`"${primary.term}" does not appear in the ${where}`, primary.term);
    },
  });

export const seoPageRules = [
  // ── Meta ──────────────────────────────────────────────────────────────
  rule({
    id: 'title-missing',
    category: 'meta',
    priority: 'high',
    title: 'Title tag present',
    fix: 'Add a unique, descriptive <title> tag to the <head> of the page.',
    check: (page) => (page.meta.title ? pass('Page has a title tag', page.meta.title) : fail('Page has no <title> tag')),
  }),
  rule({
    id: 'title-length',
    category: 'meta',
    priority: 'medium',
    title: 'Title length',
    fix: 'Keep the title between 30 and 60 characters and put the primary keyword first.',
    check: (page) => (page.meta.title ? inRange(page.meta.titleLength, 30, 60, 'Title') : na('No title')),
  }),
  rule({
    id: 'title-multiple',
    category: 'meta',
    priority: 'medium',
    title: 'Single title tag',
    fix: 'Keep exactly one <title> tag in the <head>; remove duplicates added by plugins or templates.',
    check: (page) => {
      const count = page.meta.titleCount;
      if (!count) return na('No title');
      return count === 1 ? pass('Exactly one title tag', count) : fail(`Page has ${count} <title> tags`, count);
    },
  }),
  rule({
    id: 'description-missing',
    category: 'meta',
    priority: 'high',
    title: 'Meta description present',
    fix: 'Add a meta description that summarizes the page and invites the click.',
    check: (page) =>
      page.meta.description ? pass('Page has a meta description', page.meta.description) : fail('Page has no meta description'),
  }),
  rule({
    id: 'description-length',
    category: 'meta',
    priority: 'medium',
    title: 'Meta description length',
    fix: 'Write a meta description of 70–160 characters that includes the primary keyword.',
    check: (page) =>
      page.meta.description ? inRange(page.meta.descriptionLength, 70, 160, 'Meta description') : na('No meta description'),
  }),
  rule({
    id: 'viewport',
    category: 'meta',
    priority: 'high',
    title: 'Mobile viewport',
    fix: 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> so the page renders well on mobile.',
    check: (page) => {
      const viewport = page.meta.viewport;
      if (!viewport) return fail('No viewport meta tag: the page is not mobile-friendly');
      return /width\s*=\s*device-width/i.test(viewport)
        ? pass('Viewport is set to the device width', viewport)
        : warn('Viewport does not use width=device-width', viewport);
    },
  }),
  rule({
    id: 'lang',
    category: 'meta',
    priority: 'medium',
    title: 'Language declared',
    fix: 'Declare the page language on the root element, e.g. <html lang="en">.',
    check: (page) => (page.meta.lang ? pass(`Language is "${page.meta.lang}"`, page.meta.lang) : fail('No lang attribute on <html>')),
  }),
  rule({
    id: 'open-graph',
    category: 'meta',
    priority: 'low',
    title: 'Open Graph tags',
    fix: 'Add og:title, og:description and og:image so links shared on social media show a rich preview.',
    check: (page) => {
      const missing = ['title', 'description', 'image'].filter((key) => !page.meta.openGraph?.[key]);
      if (!missing.length) return pass('og:title, og:description and og:image are set');
      const list = missing.map((key) => `og:${key}`).join(', ');
      return missing.length === 3 ? fail('No Open Graph tags') : warn(`Missing ${list}`, list);
    },
  }),

  // ── Headings ──────────────────────────────────────────────────────────
  rule({
    id: 'h1-missing',
    category: 'headings',
    priority: 'high',
    title: 'H1 heading present',
    fix: 'Add one H1 that states the main topic of the page and includes the primary keyword.',
    check: (page) => {
      const h1s = page.headings.items.filter((h) => h.level === 1);
      if (!h1s.length) return fail('Page has no H1 heading');
      const withText = h1s.find((h) => h.text);
      return withText ? pass('Page has an H1', withText.text) : fail('The H1 heading is empty');
    },
  }),
  rule({
    id: 'h1-multiple',
    category: 'headings',
    priority: 'medium',
    title: 'Single H1',
    fix: 'Use a single H1 for the page topic and demote the other H1s to H2.',
    check: (page) => {
      const count = page.headings.counts.h1;
      if (!count) return na('No H1');
      return count === 1 ? pass('Exactly one H1', count) : warn(`Page has ${count} H1 headings`, count);
    },
  }),
  rule({
    id: 'heading-hierarchy',
    category: 'headings',
    priority: 'low',
    title: 'Heading hierarchy',
    fix: "Don't skip heading levels (e.g. H2 → H4); nest headings in order so the outline is clear.",
    check: (page) => {
      const { items } = page.headings;
      if (items.length < 2) return na('Fewer than two headings');
      const skips = [];
      for (let i = 1; i < items.length; i += 1) {
        if (items[i].level > items[i - 1].level + 1) skips.push(`${items[i - 1].tag} → ${items[i].tag}`);
      }
      if (!skips.length) return pass('Heading levels are nested in order');
      const shown = [...new Set(skips)].slice(0, 3).join(', ');
      return warn(`${skips.length} skipped heading level(s): ${shown}`, skips.length);
    },
  }),

  // ── Content ───────────────────────────────────────────────────────────
  rule({
    id: 'thin-content',
    category: 'content',
    priority: 'high',
    title: 'Content length',
    fix: 'Expand the page to at least 300 words of useful, original content that fully answers the search intent.',
    check: (page) => {
      const words = page.content.wordCount;
      if (words >= 300) return pass(`${words} words`, words);
      if (words >= 150) return warn(`Only ${words} words: thin content (aim for 300+)`, words);
      return fail(`Only ${words} words: very thin content (aim for 300+)`, words);
    },
  }),
  rule({
    id: 'text-html-ratio',
    category: 'content',
    priority: 'low',
    title: 'Text-to-HTML ratio',
    fix: 'Reduce markup bloat (inline scripts/styles, deeply nested wrappers) or add more visible text content.',
    check: (page) => {
      const ratio = page.content.textToHtmlRatio;
      return ratio >= 10 ? pass(`Text is ${ratio}% of the HTML`, ratio) : warn(`Text is only ${ratio}% of the HTML (aim for 10%+)`, ratio);
    },
  }),

  // ── Images ────────────────────────────────────────────────────────────
  rule({
    id: 'images-alt',
    category: 'images',
    priority: 'high',
    title: 'Image alt text',
    fix: 'Add descriptive alt text to every meaningful image (use alt="" only for purely decorative images).',
    check: (page) => {
      const { total, missingAlt } = page.images;
      if (!total) return na('No images');
      if (!missingAlt) return pass(`All ${total} images have an alt attribute`, 0);
      const message = `${missingAlt} of ${total} images have no alt attribute`;
      return missingAlt / total <= 0.2 ? warn(message, missingAlt) : fail(message, missingAlt);
    },
  }),
  rule({
    id: 'images-dimensions',
    category: 'images',
    priority: 'low',
    title: 'Image dimensions',
    fix: 'Set width and height attributes on images so the browser reserves space and layout shift (CLS) stays low.',
    check: (page) => {
      const { total, missingDimensions } = page.images;
      if (!total) return na('No images');
      return missingDimensions
        ? warn(`${missingDimensions} of ${total} images have no width/height`, missingDimensions)
        : pass('All images declare width and height', 0);
    },
  }),

  // ── Links ─────────────────────────────────────────────────────────────
  rule({
    id: 'internal-links',
    category: 'links',
    priority: 'medium',
    title: 'Internal links',
    fix: 'Link to at least 3 related pages on your site with descriptive anchor text to spread authority and help crawling.',
    check: (page) => {
      const count = page.links.uniqueInternal;
      if (count >= 3) return pass(`${count} unique internal links`, count);
      return count ? warn(`Only ${count} unique internal link(s)`, count) : fail('No internal links', 0);
    },
  }),
  rule({
    id: 'empty-anchors',
    category: 'links',
    priority: 'low',
    title: 'Link anchor text',
    fix: 'Give every link descriptive anchor text (or an aria-label / image alt for icon links).',
    check: (page) => {
      const count = page.links.emptyAnchor;
      return count ? warn(`${count} link(s) have no anchor text`, count) : pass('All links have anchor text', 0);
    },
  }),

  // ── Technical ─────────────────────────────────────────────────────────
  rule({
    id: 'http-status',
    category: 'technical',
    priority: 'high',
    title: 'HTTP status',
    fix: 'Make sure the page returns 200 OK; fix or redirect URLs that return errors.',
    check: (page) => {
      const { status } = page;
      if (status >= 200 && status < 300) return pass(`Returns HTTP ${status}`, status);
      return fail(status ? `Returns HTTP ${status}` : 'Page could not be fetched', status);
    },
  }),
  rule({
    id: 'noindex',
    category: 'technical',
    priority: 'high',
    title: 'Indexable by search engines',
    fix: 'Remove "noindex" from the meta robots tag / X-Robots-Tag header if this page should rank.',
    check: (page) => {
      const reasons = (page.indexability?.reasons || []).filter((reason) => /noindex/i.test(reason));
      return reasons.length ? fail(`Blocked from indexing: ${reasons.join('; ')}`) : pass('No noindex directive');
    },
  }),
  rule({
    id: 'canonical-missing',
    category: 'technical',
    priority: 'medium',
    title: 'Canonical tag present',
    fix: 'Add <link rel="canonical"> pointing to the preferred URL of this page (self-referencing is fine).',
    check: (page) => (page.meta.canonical ? pass('Canonical tag is set', page.meta.canonical) : warn('No canonical tag')),
  }),
  rule({
    id: 'canonical-mismatch',
    category: 'technical',
    priority: 'medium',
    title: 'Canonical points to this page',
    fix: 'If this page should rank, make its canonical self-referencing; otherwise make sure the canonical target is the intended page.',
    check: (page) => {
      if (!page.meta.canonical) return na('No canonical tag');
      const reasons = page.indexability?.reasons || [];
      if (reasons.includes('Canonical URL is invalid')) return fail('Canonical URL is invalid', page.meta.canonical);
      if (reasons.includes('Canonical points to a different URL')) {
        return warn(`Canonical points to another URL: ${page.meta.canonical}`, page.meta.canonical);
      }
      return pass('Canonical is self-referencing', page.meta.canonical);
    },
  }),
  rule({
    id: 'redirect-chain',
    category: 'technical',
    priority: 'low',
    title: 'Redirect chain',
    fix: 'Link directly to the final URL and collapse redirect chains into a single 301.',
    check: (page) => {
      const hops = page.redirectChain?.length ?? 0;
      if (hops <= 1) return pass(hops ? 'One redirect' : 'No redirects', hops);
      const message = `${hops} redirects before reaching the page`;
      return hops >= 3 ? fail(message, hops) : warn(message, hops);
    },
  }),
  rule({
    id: 'https',
    category: 'technical',
    priority: 'high',
    title: 'Served over HTTPS',
    fix: 'Serve the page over HTTPS and redirect HTTP to HTTPS with a 301.',
    check: (page) => {
      const url = page.finalUrl || page.url;
      return url.startsWith('https://') ? pass('Page uses HTTPS') : fail('Page is served over insecure HTTP', url);
    },
  }),
  rule({
    id: 'response-time',
    category: 'technical',
    priority: 'medium',
    title: 'Server response time',
    fix: 'Speed up the server response (caching, a CDN, faster hosting or lighter server-side rendering).',
    check: (page) => {
      const ms = page.responseTimeMs;
      if (ms == null) return na();
      if (ms < 800) return pass(`Responded in ${ms}ms`, ms);
      return ms < 2000 ? warn(`Slow response: ${ms}ms (aim for < 800ms)`, ms) : fail(`Very slow response: ${ms}ms (aim for < 800ms)`, ms);
    },
  }),
  rule({
    id: 'url-structure',
    category: 'technical',
    priority: 'low',
    title: 'URL structure',
    fix: 'Use short, lowercase, hyphen-separated URLs with few query parameters.',
    check: (page) => {
      const url = new URL(page.finalUrl || page.url);
      const problems = [];
      if (url.pathname.length >= 100) problems.push(`path is ${url.pathname.length} characters`);
      if (url.pathname !== url.pathname.toLowerCase()) problems.push('contains uppercase letters');
      if (url.pathname.includes('_')) problems.push('uses underscores instead of hyphens');
      const params = [...url.searchParams.keys()].length;
      if (params > 3) problems.push(`${params} query parameters`);
      return problems.length ? warn(`URL ${problems.join(', ')}`, url.pathname) : pass('URL is clean', url.pathname);
    },
  }),

  // ── Keywords ──────────────────────────────────────────────────────────
  keywordPlacementRule({
    id: 'keyword-in-title',
    priority: 'medium',
    title: 'Keyword in title',
    where: 'title',
    field: 'title',
    present: (page) => Boolean(page.meta.title),
    fix: 'Include the primary keyword in the title, ideally near the beginning.',
  }),
  keywordPlacementRule({
    id: 'keyword-in-h1',
    priority: 'medium',
    title: 'Keyword in H1',
    where: 'H1',
    field: 'h1',
    present: (page) => page.headings.counts.h1 > 0,
    fix: 'Include the primary keyword in the H1 heading.',
  }),
  keywordPlacementRule({
    id: 'keyword-in-description',
    priority: 'low',
    title: 'Keyword in meta description',
    where: 'meta description',
    field: 'description',
    present: (page) => Boolean(page.meta.description),
    fix: 'Mention the primary keyword naturally in the meta description (search engines bold matching terms).',
  }),
  rule({
    id: 'keyword-density',
    category: 'keywords',
    priority: 'low',
    title: 'Keyword density',
    fix: 'Use the primary keyword naturally: about 0.5–3% of the words. Use synonyms instead of repeating it.',
    check: (page, ctx) => {
      const primary = primaryKeyword(ctx);
      if (!primary) return na('No primary keyword detected');
      if (page.content.wordCount < MIN_WORDS_FOR_DENSITY) return na('Too little text to measure density');
      const { term, count, density } = primary;
      const summary = `"${term}" appears ${count} time(s): ${density}% density`;
      if (density > 4) return fail(`${summary}, which looks like keyword stuffing (aim for 0.5–3%)`, density);
      if (density > 3) return warn(`${summary}, slightly high (aim for 0.5–3%)`, density);
      if (density < 0.5) return warn(`${summary}, too low (aim for 0.5–3%)`, density);
      return pass(summary, density);
    },
  }),
];
