/**
 * Renders a generated draft as the HTML a CMS would publish.
 *
 * This exists so a draft can be scored by the *real* extractor and the *real* rules rather than by a
 * parallel scoring path that reads the draft object directly. A second implementation would drift,
 * and a draft scoring 82 has to mean exactly what a crawled page scoring 82 means — otherwise the
 * number is decoration.
 *
 * The wrapper supplies what a real template would (`<html lang>`, viewport, canonical, Open Graph),
 * because those come from the site's template rather than from the writer. The rules that grade them
 * are excluded from a draft's score anyway (see `scoreDraft.js`); they are here so the markup the
 * extractor sees is well-formed rather than a fragment.
 */

import { blocksToHtml, escapeHtml, parseBlocks } from './markdownBlocks.js';

/**
 * Markdown → HTML for scoring.
 *
 * The parse lives in `markdownBlocks.js` and is shared with the publish adapter, so what we score and
 * what we ship come from one grammar. This function is only the HTML half of it.
 */
export const markdownToHtml = (markdown) => blocksToHtml(parseBlocks(markdown));

/** `<head>` a real template would emit, so the extractor sees a whole document. */
function head({ title, metaDescription, slug, lang = 'en', author, publishedAt }) {
  const canonical = `https://example.com/${String(slug ?? '').replace(/^\/+/, '')}`;
  return [
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(metaDescription)}">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta charset="utf-8">',
    `<link rel="canonical" href="${canonical}">`,
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    `<meta property="og:description" content="${escapeHtml(metaDescription)}">`,
    '<meta property="og:type" content="article">',
    author ? `<meta name="author" content="${escapeHtml(author)}">` : '',
    publishedAt ? `<meta property="article:published_time" content="${escapeHtml(publishedAt)}">` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

const jsonLdScript = (data) =>
  data ? `<script type="application/ld+json">${JSON.stringify(data)}</script>` : '';

/**
 * A draft as a full HTML document.
 *
 * `blog` and `page` share a shape (title, meta, intro, sections, faq), so one renderer covers both.
 * `publishedAt` and `author` default to now and the site name: a draft has no byline yet, and grading
 * it as if it will never have one would fail the GEO freshness and author rules for the wrong reason.
 */
export function draftToHtml(content, { author = null, publishedAt = new Date().toISOString() } = {}) {
  const sections = content.sections ?? [];
  const faq = content.faq ?? [];

  const body = [
    `<h1>${escapeHtml(content.h1 ?? content.title ?? '')}</h1>`,
    author ? `<p class="byline">By ${escapeHtml(author)}</p>` : '',
    publishedAt ? `<time datetime="${escapeHtml(publishedAt)}">${escapeHtml(publishedAt.slice(0, 10))}</time>` : '',
    content.keyTakeaways?.length
      ? `<div class="tldr"><p><strong>Key takeaways</strong></p><ul>${content.keyTakeaways
          .map((point) => `<li>${escapeHtml(point)}</li>`)
          .join('')}</ul></div>`
      : '',
    content.intro ? markdownToHtml(content.intro) : '',
  ];

  for (const section of sections) {
    body.push(`<h2>${escapeHtml(section.heading)}</h2>`);
    // The direct answer is its own paragraph: that is the block an answer engine lifts, and the
    // `direct-answer` rule measures the first paragraph after the heading
    if (section.directAnswer) body.push(`<p>${escapeHtml(section.directAnswer)}</p>`);
    if (section.body) body.push(markdownToHtml(section.body));
    for (const sub of section.subheadings ?? []) {
      body.push(`<h3>${escapeHtml(sub.heading)}</h3>`);
      if (sub.body) body.push(markdownToHtml(sub.body));
    }
    if (section.table) body.push(markdownToHtml(section.table));
  }

  if (faq.length) {
    body.push('<h2>Frequently asked questions</h2>');
    for (const item of faq) {
      body.push(`<h3>${escapeHtml(item.question)}</h3>`, `<p>${escapeHtml(item.answer)}</p>`);
    }
  }
  if (content.conclusion) body.push(markdownToHtml(content.conclusion));

  // Real outbound links to what the page cites. Rendered here rather than left in the draft's
  // metadata because a source list that never reaches the page is not a citation.
  if (content.sources?.length) {
    body.push(
      '<h2>Sources</h2>',
      `<ol>${content.sources
        .map((source) => `<li><a href="${escapeHtml(source.url)}" rel="nofollow">${escapeHtml(source.title || source.url)}</a></li>`)
        .join('')}</ol>`,
    );
  }

  const schemas = [content.faqJsonLd, content.articleJsonLd, content.howToJsonLd, content.jsonLd]
    .filter(Boolean)
    .map(jsonLdScript)
    .join('\n');

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    head({
      title: content.title ?? '',
      metaDescription: content.metaDescription ?? '',
      slug: content.slug ?? '',
      author,
      publishedAt,
    }),
    schemas,
    '</head>',
    '<body>',
    '<main>',
    ...body.filter(Boolean),
    '</main>',
    '</body>',
    '</html>',
  ].join('\n');
}
