/**
 * JSON-LD built in code rather than asked of the model.
 *
 * schema.org shapes are fixed, so generating them here is always valid, costs no tokens, and cannot
 * drift from what the page actually renders — a model asked for FAQ markup will occasionally produce
 * markup for a question the page does not contain.
 *
 * Shared by every generator, so `blog.js` and `page.js` do not have to import from each other.
 */

export function faqPageJsonLd(faq = []) {
  if (!faq.length) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faq.map(({ question, answer }) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: { '@type': 'Answer', text: answer },
    })),
  };
}

export function howToJsonLd(name, steps = []) {
  if (!steps.length) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name,
    step: steps.map((step, index) => ({
      '@type': 'HowToStep',
      position: index + 1,
      name: step.heading,
      text: step.body,
    })),
  };
}

/**
 * Article/BlogPosting markup.
 *
 * Without it every draft fails the `article-schema` rule, which is the right verdict for a page that
 * would really ship unattributed and the wrong one for a draft a CMS will stamp on publish. The
 * byline is the site or its editorial team, never an invented person.
 */
export function articleJsonLd({ title, description, url, author, publishedAt, type = 'Article' }) {
  return {
    '@context': 'https://schema.org',
    '@type': type,
    headline: title,
    ...(description ? { description } : {}),
    ...(url ? { mainEntityOfPage: { '@type': 'WebPage', '@id': url } } : {}),
    author: { '@type': 'Organization', name: author },
    datePublished: publishedAt,
    dateModified: publishedAt,
  };
}

/**
 * The sources a grounded provider read, normalized to one shape.
 *
 * Perplexity returns either `search_results` objects or a bare `citations` array of URLs depending on
 * the model, so callers cannot rely on either. Attaching the result to the generated content (rather
 * than leaving it in `meta`) is what lets the published page carry real outbound links to what it
 * cites — the thing GEO's `citations` rule grades, and the thing that makes a figure checkable.
 */
export function normalizeSources(sources) {
  if (!Array.isArray(sources) || !sources.length) return null;
  return sources.map((entry, index) =>
    typeof entry === 'string'
      ? { index: index + 1, url: entry, title: null }
      : { index: index + 1, url: entry.url ?? null, title: entry.title ?? null },
  ).filter((entry) => entry.url);
}
