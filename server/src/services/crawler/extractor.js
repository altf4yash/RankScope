import * as cheerio from 'cheerio';
import { isSameSite, toAbsoluteUrl } from '../../utils/url.js';

const MAX_IMAGES = 500;
const MAX_LINKS = 1000;
const MAX_TEXT_CHARS = 30000;
const WORDS_PER_MINUTE = 200;
const MAX_ANSWER_CHARS = 600;
const BYLINE_SELECTOR =
  '[rel~="author"], [itemprop="author"], .author, .byline, [class*="byline"], [class*="author-name"], [class*="post-author"]';

const BLOCK_TAGS =
  'p, div, section, article, main, header, footer, aside, nav, ul, ol, dl, li, dt, dd, table, caption, td, th, tr, br, hr, ' +
  'blockquote, pre, figure, figcaption, address, details, summary, form, fieldset, legend, label, button, select, option, ' +
  'h1, h2, h3, h4, h5, h6';

const clean = (text = '') => text.replace(/\s+/g, ' ').trim();

/**
 * Extracts everything the analysis phases need from one HTML document:
 * meta tags, headings, content, images, links and structured data.
 */
export function extractPageData(html, pageUrl) {
  const $ = cheerio.load(html);
  const baseHref = $('base[href]').attr('href');
  const baseUrl = toAbsoluteUrl(baseHref, pageUrl) || pageUrl;

  return {
    meta: extractMeta($, baseUrl),
    headings: extractHeadings($),
    content: extractContent(html),
    images: extractImages($, baseUrl),
    links: extractLinks($, baseUrl, pageUrl),
    schema: extractSchema($),
  };
}

export function extractMeta($, baseUrl) {
  const metaContent = (selector) => clean($(selector).first().attr('content') || '') || null;

  // <title> inside inline SVG icons labels the graphic, not the document
  const titles = $('title').filter((_, el) => $(el).closest('svg').length === 0);
  const title = clean(titles.first().text()) || null;
  const description = metaContent('meta[name="description" i]');

  const openGraph = {};
  $('meta[property^="og:" i]').each((_, el) => {
    const key = $(el).attr('property').slice(3).toLowerCase();
    const value = clean($(el).attr('content') || '');
    if (value && !(key in openGraph)) openGraph[key] = value;
  });

  const twitter = {};
  $('meta[name^="twitter:" i]').each((_, el) => {
    const key = $(el).attr('name').slice(8).toLowerCase();
    const value = clean($(el).attr('content') || '');
    if (value && !(key in twitter)) twitter[key] = value;
  });

  const hreflang = [];
  $('link[rel="alternate" i][hreflang]').each((_, el) => {
    hreflang.push({
      lang: $(el).attr('hreflang'),
      href: toAbsoluteUrl($(el).attr('href'), baseUrl),
    });
  });

  const charset =
    $('meta[charset]').attr('charset') ||
    ($('meta[http-equiv="content-type" i]').attr('content') || '').match(/charset=([\w-]+)/i)?.[1] ||
    null;

  return {
    title,
    titleLength: title?.length ?? 0,
    titleCount: titles.length,
    description,
    descriptionLength: description?.length ?? 0,
    descriptionCount: $('meta[name="description" i]').length,
    keywords: metaContent('meta[name="keywords" i]'),
    robots: metaContent('meta[name="robots" i]'),
    googlebot: metaContent('meta[name="googlebot" i]'),
    canonical: toAbsoluteUrl($('link[rel="canonical" i]').first().attr('href'), baseUrl),
    viewport: metaContent('meta[name="viewport" i]'),
    charset,
    lang: $('html').attr('lang') || null,
    author: metaContent('meta[name="author" i]'),
    generator: metaContent('meta[name="generator" i]'),
    favicon: toAbsoluteUrl($('link[rel~="icon" i]').first().attr('href'), baseUrl),
    publishedTime:
      metaContent('meta[property="article:published_time" i]') ||
      metaContent('meta[name="date" i]') ||
      null,
    modifiedTime:
      metaContent('meta[property="article:modified_time" i]') ||
      metaContent('meta[property="og:updated_time" i]') ||
      null,
    openGraph,
    twitter,
    hreflang,
  };
}

export function extractHeadings($) {
  const items = [];
  const counts = { h1: 0, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0 };
  const elements = [];
  let current = null;

  // Document order; the first paragraph after a heading (before the next one) is its "answer" (AEO)
  $('h1, h2, h3, h4, h5, h6, p, dd').each((_, el) => {
    const tag = el.name.toLowerCase();
    if (tag === 'p' || tag === 'dd') {
      if (current && current.answer === null) {
        const text = clean($(el).text());
        if (text) {
          current.answer = text.slice(0, MAX_ANSWER_CHARS);
          current.answerWords = countWords(text);
        }
      }
      return;
    }
    counts[tag] += 1;
    current = { level: Number(tag[1]), tag, text: clean($(el).text()), answer: null, answerWords: 0 };
    items.push(current);
    elements.push(el);
  });

  // Accordions (FAQ widgets) often put the answer in a <div>, not a <p>
  items.forEach((item, index) => {
    if (item.answer !== null) return;
    const text = siblingAnswer($, elements[index]);
    if (text) {
      item.answer = text.slice(0, MAX_ANSWER_CHARS);
      item.answerWords = countWords(text);
    }
  });

  return { items, counts, total: items.length };
}

const HEADINGS = 'h1, h2, h3, h4, h5, h6';

/** Text of the element right after a heading (or after its wrapper, up to 3 levels up), if it holds no headings. */
function siblingAnswer($, heading) {
  let node = $(heading);
  for (let level = 0; level < 3 && node.length; level++) {
    const next = node.next();
    if (next.length) {
      if (next.is(HEADINGS) || next.find(HEADINGS).length) return null;
      // Clone so removing scripts doesn't touch the shared document (JSON-LD is read from it later)
      const copy = next.clone();
      copy.find('script, style, noscript, template, svg').remove();
      copy.find(BLOCK_TAGS).prepend(' ').append(' ');
      return clean(copy.text()) || null;
    }
    node = node.parent();
    if (node.is('body, main, article, section')) return null;
  }
  return null;
}

const countWords = (text) => text.split(' ').filter((word) => /[\p{L}\p{N}]/u.test(word)).length;

export function extractContent(html) {
  const $ = cheerio.load(html);
  $('script, style, noscript, template, svg, iframe, canvas').remove();
  // cheerio's .text() glues adjacent blocks together ("Title</h1><p>Body" -> "TitleBody")
  $(BLOCK_TAGS).prepend(' ').append(' ');

  const scope = $('main').length ? $('main') : $('body');
  const bodyText = clean($('body').text());
  const mainText = clean(scope.text());
  const words = bodyText ? bodyText.split(' ').filter((word) => /[\p{L}\p{N}]/u.test(word)) : [];

  const paragraphs = $('p')
    .map((_, el) => clean($(el).text()))
    .get()
    .filter((text) => text.length > 0);

  return {
    wordCount: words.length,
    characterCount: bodyText.length,
    readingTimeMinutes: Math.max(1, Math.ceil(words.length / WORDS_PER_MINUTE)),
    paragraphCount: paragraphs.length,
    avgParagraphWords: paragraphs.length
      ? Math.round(paragraphs.reduce((sum, p) => sum + p.split(' ').length, 0) / paragraphs.length)
      : 0,
    listCount: $('ul, ol').length,
    orderedListCount: $('ol').length,
    tableCount: $('table').length,
    blockquoteCount: $('blockquote').length,
    hasBylineMarkup: $(BYLINE_SELECTOR).length > 0,
    hasMainElement: $('main').length > 0,
    hasArticleElement: $('article').length > 0,
    textToHtmlRatio: html.length ? Number(((bodyText.length / html.length) * 100).toFixed(2)) : 0,
    excerpt: (mainText || bodyText).slice(0, 400),
    text: (mainText || bodyText).slice(0, MAX_TEXT_CHARS),
    textTruncated: (mainText || bodyText).length > MAX_TEXT_CHARS,
  };
}

export function extractImages($, baseUrl) {
  const items = [];
  $('img').each((_, el) => {
    const $el = $(el);
    const rawSrc = $el.attr('src') || $el.attr('data-src') || $el.attr('data-lazy-src') || null;
    const alt = $el.attr('alt');
    items.push({
      src: rawSrc?.startsWith('data:') ? 'data:inline-image' : toAbsoluteUrl(rawSrc, baseUrl),
      alt: alt === undefined ? null : clean(alt),
      hasAlt: alt !== undefined,
      altEmpty: alt !== undefined && clean(alt) === '',
      title: $el.attr('title') || null,
      width: $el.attr('width') || null,
      height: $el.attr('height') || null,
      loading: $el.attr('loading') || null,
      hasSrcset: Boolean($el.attr('srcset')),
    });
  });

  return {
    items: items.slice(0, MAX_IMAGES),
    total: items.length,
    missingAlt: items.filter((img) => !img.hasAlt).length,
    emptyAlt: items.filter((img) => img.altEmpty).length,
    missingDimensions: items.filter((img) => !img.width || !img.height).length,
    lazyLoaded: items.filter((img) => img.loading === 'lazy').length,
  };
}

export function extractLinks($, baseUrl, pageUrl) {
  const siteHost = new URL(pageUrl).hostname;
  const items = [];
  const other = { mailto: 0, tel: 0, javascript: 0, fragment: 0 };

  $('a[href]').each((_, el) => {
    const $el = $(el);
    const href = ($el.attr('href') || '').trim();
    if (!href || href.startsWith('#')) return void other.fragment++;
    const scheme = href.toLowerCase().split(':')[0];
    if (scheme === 'mailto') return void other.mailto++;
    if (scheme === 'tel') return void other.tel++;
    if (scheme === 'javascript') return void other.javascript++;

    const url = toAbsoluteUrl(href, baseUrl);
    if (!url || !/^https?:/i.test(url)) return;

    const rel = ($el.attr('rel') || '').toLowerCase();
    const text = clean($el.text()) || clean($el.find('img').first().attr('alt') || '') || clean($el.attr('aria-label') || '');

    items.push({
      url: url.split('#')[0],
      text,
      type: isSameSite(url, siteHost) ? 'internal' : 'external',
      nofollow: rel.includes('nofollow'),
      sponsored: rel.includes('sponsored'),
      ugc: rel.includes('ugc'),
      newTab: $el.attr('target') === '_blank',
      emptyAnchor: !text,
    });
  });

  const internal = items.filter((link) => link.type === 'internal');
  const external = items.filter((link) => link.type === 'external');

  return {
    items: items.slice(0, MAX_LINKS),
    total: items.length,
    internal: internal.length,
    external: external.length,
    uniqueInternal: new Set(internal.map((link) => link.url)).size,
    uniqueExternal: new Set(external.map((link) => link.url)).size,
    nofollow: items.filter((link) => link.nofollow).length,
    emptyAnchor: items.filter((link) => link.emptyAnchor).length,
    other,
  };
}

export function extractSchema($) {
  const jsonLd = [];
  const types = new Set();

  $('script[type="application/ld+json" i]').each((_, el) => {
    const raw = $(el).contents().text().trim();
    if (!raw) return;
    try {
      const data = JSON.parse(raw);
      jsonLd.push({ valid: true, data });
      collectJsonLdTypes(data, types);
    } catch (err) {
      jsonLd.push({ valid: false, error: err.message, raw: raw.slice(0, 500) });
    }
  });

  const microdata = [];
  $('[itemscope][itemtype]').each((_, el) => {
    for (const type of ($(el).attr('itemtype') || '').split(/\s+/).filter(Boolean)) {
      const name = shortType(type);
      microdata.push(name);
      types.add(name);
    }
  });

  const rdfa = [];
  $('[typeof]').each((_, el) => {
    for (const type of ($(el).attr('typeof') || '').split(/\s+/).filter(Boolean)) {
      const name = shortType(type);
      rdfa.push(name);
      types.add(name);
    }
  });

  return {
    hasSchema: types.size > 0,
    types: [...types].sort(),
    jsonLd,
    jsonLdCount: jsonLd.length,
    invalidJsonLdCount: jsonLd.filter((block) => !block.valid).length,
    microdata: [...new Set(microdata)],
    rdfa: [...new Set(rdfa)],
  };
}

/** Walks JSON-LD (including @graph and nested entities) and records every @type. */
function collectJsonLdTypes(node, types, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 20) return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdTypes(item, types, depth + 1);
    return;
  }
  const type = node['@type'];
  if (type) for (const t of [].concat(type)) if (typeof t === 'string') types.add(shortType(t));
  for (const value of Object.values(node)) {
    if (value && typeof value === 'object') collectJsonLdTypes(value, types, depth + 1);
  }
}

function shortType(type) {
  return type.replace(/^https?:\/\/schema\.org\//i, '').replace(/^schema:/i, '');
}
