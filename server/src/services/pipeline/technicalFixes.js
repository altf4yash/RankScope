/**
 * Turns audit issues into code someone can paste, rather than advice someone has to translate.
 *
 * The rule engine already says "no meta description" and "add a meta description that summarises the
 * page". That is correct and useless at 3pm on a Tuesday: the person fixing it still has to open the
 * page, read it, write 155 characters and get the tag right. These emitters produce the actual tag,
 * filled in from what the crawler already extracted.
 *
 * Every emitter is pure and works from a crawled page. Where a value cannot be derived from the page
 * — a description has to be written, not computed — the output carries an explicit `[write this]`
 * marker rather than a confident guess, and `needsWriting` is set so the UI can say which fixes are
 * paste-ready and which need a human sentence first.
 */

const escapeAttr = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const MIN_SEED_WORDS = 8;

const truncate = (text, max) => {
  const clean = String(text).replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  return `${cut.slice(0, cut.lastIndexOf(' '))}…`.trim();
};

const looksLikeProse = (text) => {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  return clean.length >= 40 && clean.split(' ').length >= MIN_SEED_WORDS;
};

/**
 * A seed for a meta description, taken from prose rather than from the page's raw text.
 *
 * The extracted text begins with the navigation on most sites, and splitting it on sentences does not
 * help: the first full stop usually lands *after* the nav, so the first "sentence" is the whole menu
 * plus a clause. The homepage of insurance.tommyandfurry.com produced exactly that.
 *
 * So the seed comes from fields that are prose by construction — the Open Graph description a
 * template usually sets, then the first paragraph under a heading, which the extractor already
 * captures as that heading's `answer`. When neither exists, there is no seed and the caller writes a
 * placeholder, which is the honest outcome.
 */
function proseSeed(page, max = 155) {
  const og = page.meta?.openGraph?.description;
  if (looksLikeProse(og)) return truncate(og, max);

  const answer = (page.headings?.items ?? []).map((heading) => heading.answer).find(looksLikeProse);
  return answer ? truncate(answer, max) : null;
}

const titleOf = (page) => page.meta?.title ?? page.headings?.items?.find((h) => h.level === 1)?.text ?? null;

// ---------------------------------------------------------------------------------------------------
// Emitters. One per rule id; each returns `{ language, code, needsWriting }` or null when it cannot help.

const EMITTERS = {
  'description-missing': (page) => {
    // The opening prose is the honest starting point for a description, but it is a draft, not a
    // finished snippet — a meta description written by truncation reads like truncation.
    const seed = proseSeed(page);
    return {
      language: 'html',
      needsWriting: true,
      code: `<meta name="description" content="${escapeAttr(seed ?? '[write 140–160 characters that earn the click]')}">`,
      note: seed
        ? "Seeded from the page's own prose. Rewrite it as a search snippet before shipping."
        : 'The page had no prose to seed from — only navigation and headings.',
    };
  },

  'description-length': (page) => ({
    language: 'html',
    needsWriting: true,
    code: `<meta name="description" content="${escapeAttr(page.meta?.description ?? '')}">`,
    note: `Currently ${page.meta?.descriptionLength ?? 0} characters. Target 140–160.`,
  }),

  'title-missing': (page) => {
    const h1 = page.headings?.items?.find((heading) => heading.level === 1)?.text;
    return {
      language: 'html',
      needsWriting: !h1,
      code: `<title>${escapeAttr(h1 ?? '[page title, 30–60 characters, keyword first]')}</title>`,
      note: h1 ? 'Taken from the page H1; shorten to 60 characters if needed.' : null,
    };
  },

  viewport: () => ({
    language: 'html',
    needsWriting: false,
    code: '<meta name="viewport" content="width=device-width, initial-scale=1">',
    note: 'Paste into <head>. No judgement needed: this tag is the same on every site.',
  }),

  lang: () => ({
    language: 'html',
    needsWriting: false,
    code: '<html lang="en">',
    note: 'Use the actual content language (en-IN for Indian English).',
  }),

  'canonical-missing': (page) => ({
    language: 'html',
    needsWriting: false,
    code: `<link rel="canonical" href="${escapeAttr(page.finalUrl || page.url)}">`,
    note: 'Self-referencing canonical, built from the URL the crawler finally landed on.',
  }),

  'open-graph': (page) => {
    const title = titleOf(page);
    const description = page.meta?.description;
    return {
      language: 'html',
      needsWriting: !title || !description,
      code: [
        `<meta property="og:title" content="${escapeAttr(title ?? '[title]')}">`,
        `<meta property="og:description" content="${escapeAttr(description ?? '[description]')}">`,
        `<meta property="og:url" content="${escapeAttr(page.finalUrl || page.url)}">`,
        '<meta property="og:type" content="website">',
        '<meta property="og:image" content="https://your-site/og-image.png">',
      ].join('\n'),
      note: 'og:image still needs a real 1200×630 image.',
    };
  },

  'faq-schema': (page) => {
    const questions = (page.headings?.items ?? [])
      .filter((heading) => heading.level >= 2 && /\?\s*$/.test(heading.text ?? '') && heading.answer)
      .slice(0, 10);
    if (!questions.length) return null;
    return {
      language: 'html',
      needsWriting: false,
      code: jsonLdBlock({
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: questions.map((heading) => ({
          '@type': 'Question',
          name: heading.text,
          acceptedAnswer: { '@type': 'Answer', text: heading.answer },
        })),
      }),
      note: `Built from the ${questions.length} question heading(s) already on the page and their answers.`,
    };
  },

  'article-schema': (page) => ({
    language: 'html',
    needsWriting: !page.meta?.author,
    code: jsonLdBlock({
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: titleOf(page) ?? '[headline]',
      description: page.meta?.description ?? undefined,
      author: { '@type': 'Person', name: page.meta?.author ?? '[author name]' },
      datePublished: page.meta?.publishedTime ?? '[YYYY-MM-DD]',
      dateModified: page.meta?.modifiedTime ?? page.meta?.publishedTime ?? '[YYYY-MM-DD]',
      mainEntityOfPage: { '@type': 'WebPage', '@id': page.finalUrl || page.url },
    }),
    note: page.meta?.author ? null : 'A named author is required: "Admin" and the company name do not count.',
  }),

  'breadcrumb-schema': (page) => {
    const segments = pathSegments(page.finalUrl || page.url);
    if (!segments.length) return null;
    let href = new URL(page.finalUrl || page.url).origin;
    const items = [{ name: 'Home', item: href }];
    for (const segment of segments) {
      href = `${href}/${segment}`;
      items.push({ name: segment.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()), item: href });
    }
    return {
      language: 'html',
      needsWriting: false,
      code: jsonLdBlock({
        '@context': 'https://schema.org',
        '@type': 'BreadcrumbList',
        itemListElement: items.map((entry, index) => ({
          '@type': 'ListItem',
          position: index + 1,
          name: entry.name,
          item: entry.item,
        })),
      }),
      note: 'Derived from the URL path. Rename the crumbs to match your real navigation labels.',
    };
  },

  'h1-missing': (page) => ({
    language: 'html',
    needsWriting: !page.meta?.title,
    code: `<h1>${escapeAttr(page.meta?.title ?? '[the page\'s one H1]')}</h1>`,
    note: 'One H1 per page. If the template renders the logo as an H1, change that to a div first.',
  }),

  'h1-multiple': (page) => ({
    language: 'text',
    needsWriting: true,
    code: (page.headings?.items ?? [])
      .filter((heading) => heading.level === 1)
      .map((heading, index) => `${index === 0 ? 'keep as <h1>' : 'demote to <h2>'}: ${heading.text}`)
      .join('\n'),
    note: 'Keep the H1 that names the page topic; the rest become H2s.',
  }),

  'heading-hierarchy': (page) => ({
    language: 'text',
    needsWriting: true,
    code: (page.headings?.items ?? [])
      .slice(0, 30)
      .map((heading) => `${'  '.repeat(Math.max(0, heading.level - 1))}h${heading.level}: ${heading.text}`)
      .join('\n'),
    note: 'The current outline. Levels must not skip (an h2 cannot be followed by an h4).',
  }),

  'images-alt': (page) => {
    const missing = (page.images?.items ?? []).filter((image) => !image.alt).slice(0, 15);
    if (!missing.length) return null;
    return {
      language: 'html',
      needsWriting: true,
      code: missing.map((image) => `<img src="${escapeAttr(image.src)}" alt="[what this image shows]">`).join('\n'),
      note: `${page.images?.missingAlt ?? missing.length} image(s) have no alt text. Describe the content, not the file.`,
    };
  },
};

function pathSegments(url) {
  try {
    return new URL(url).pathname.split('/').filter(Boolean);
  } catch {
    return [];
  }
}

const jsonLdBlock = (data) =>
  ['<script type="application/ld+json">', JSON.stringify(data, null, 2), '</script>'].join('\n');

/**
 * Emits applicable code for every issue on a page that has an emitter.
 *
 * Issues with no emitter are dropped rather than passed through as prose: this list is specifically
 * "fixes you can paste", and padding it with advice would make it just another issue list.
 *
 * @param {object} page    a crawled page
 * @param {object[]} issues that page's issues, from any pillar
 */
export function fixesForPage(page, issues = []) {
  const seen = new Set();
  const fixes = [];
  for (const issue of issues) {
    if (seen.has(issue.ruleId)) continue;
    const emitter = EMITTERS[issue.ruleId];
    if (!emitter) continue;
    seen.add(issue.ruleId);

    let emitted = null;
    try {
      emitted = emitter(page);
    } catch {
      // An emitter that throws on odd markup must never take the whole list with it
      emitted = null;
    }
    if (!emitted?.code) continue;

    fixes.push({
      ruleId: issue.ruleId,
      pillar: issue.pillar,
      priority: issue.priority,
      title: issue.title,
      problem: issue.message,
      ...emitted,
    });
  }
  return fixes;
}

/** Rule ids this module can emit code for; used by the UI to explain what is not covered. */
export const emittableRules = () => Object.keys(EMITTERS);
