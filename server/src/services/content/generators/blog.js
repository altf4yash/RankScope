import { generateJson, isGrounded } from '../../ai/aiClient.js';
import { buildKeywordReport, textOf } from '../keywordReport.js';
import { briefFor, lengthFor, revisionFor, systemFor } from '../prompts.js';
import { articleJsonLd, faqPageJsonLd, normalizeSources } from './schema.js';

// Re-exported: `faqPageJsonLd` lived here before `schema.js` existed, and callers still import it from here
export { faqPageJsonLd } from './schema.js';

/**
 * Blog article: SEO metadata, a key-takeaways box, H2/H3 sections, an FAQ and internal link suggestions.
 *
 * The article is written to pass our own AEO/GEO rules: question-shaped H2s, a 40–60 word direct answer
 * opening each section, and a TL;DR near the top are exactly what `aeo/rules.js` and `geo/rules.js` grade.
 */

const RULES = [
  'You are writing a blog article built to be quoted by answer engines.',
  '',
  'Structure rules, which exist because answer engines lift whole blocks:',
  '- Phrase most H2 headings as the question a reader would actually type or ask.',
  '- Open each section with a direct 40–60 word answer to its heading, then expand. The first block after a heading',
  '  has to stand alone as a complete answer if it is lifted out of the page.',
  '- `keyTakeaways`: 3–5 one-sentence points, each meaningful on its own, for a TL;DR box near the top.',
  '- The FAQ holds 4–6 questions the article does not already answer under a heading. Answers are 40–60 words.',
  '- `body` is prose only. Never put a markdown heading (#, ##, ###) inside it — subheadings belong in the',
  '  `subheadings` array, or they will be rendered twice.',
  '- `slug` is lowercase, hyphenated, under 60 characters, with no stop words.',
  '- `metaDescription` is 140–160 characters and reads as a search snippet, not a summary of the summary.',
  '- `internalLinks` suggests anchor text plus the kind of page it should point to. You do not know this site\'s',
  '  URLs, so describe the target ("your pricing page"), never invent a path.',
].join('\n');

const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'SEO title, 30-60 characters, keyword first' },
    h1: { type: 'string', description: 'On-page H1, may differ from the SEO title' },
    slug: { type: 'string' },
    metaDescription: { type: 'string', description: '140-160 characters' },
    keyTakeaways: { type: 'array', items: { type: 'string' } },
    intro: { type: 'string', description: 'Opening paragraphs, answering the topic within the first 100 words' },
    sections: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          heading: { type: 'string', description: 'H2, usually phrased as a question' },
          directAnswer: { type: 'string', description: '40-60 words that stand alone if lifted out' },
          body: { type: 'string', description: 'The rest of the section, in markdown' },
          subheadings: {
            type: 'array',
            items: {
              type: 'object',
              properties: { heading: { type: 'string' }, body: { type: 'string' } },
              required: ['heading', 'body'],
            },
          },
        },
        required: ['heading', 'directAnswer', 'body', 'subheadings'],
      },
    },
    faq: {
      type: 'array',
      items: {
        type: 'object',
        properties: { question: { type: 'string' }, answer: { type: 'string', description: '40-60 words' } },
        required: ['question', 'answer'],
      },
    },
    conclusion: { type: 'string' },
    placeholders: {
      type: 'array',
      description: 'One entry per [[token]] used in the copy: facts only the business can supply',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'kebab-case, matching the [[token]] in the text' },
          label: { type: 'string', description: 'What to ask the reviewer for' },
          hint: { type: 'string', description: 'Where they will find the value' },
        },
        required: ['id', 'label', 'hint'],
      },
    },
    internalLinks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          anchorText: { type: 'string' },
          target: { type: 'string', description: 'The kind of page this should link to, not a URL' },
        },
        required: ['anchorText', 'target'],
      },
    },
  },
  required: ['title', 'h1', 'slug', 'metaDescription', 'keyTakeaways', 'intro', 'sections', 'faq', 'conclusion', 'internalLinks', 'placeholders'],
};

const slugify = (value) =>
  String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');

export async function generateBlog(options, { spend = null } = {}) {
  const { data, usage, sources, model, provider } = await generateJson({
    label: 'content:blog',
    spend,
    system: systemFor(RULES, { grounded: isGrounded() }),
    schema: SCHEMA,
    prompt: [
      briefFor(options),
      `Write the article. Target length: ${lengthFor('blog', options.length)}.`,
      // Present only on a second pass, and it carries the first attempt with it
      options.revision ? revisionFor(options.revision.previous, options.revision.notes) : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
  });

  const sections = data.sections || [];
  const faq = data.faq || [];
  const content = {
    ...data,
    // A model-written slug can still come back with spaces or punctuation
    slug: slugify(data.slug || data.title || options.topic),
    sections,
    faq,
    faqJsonLd: faqPageJsonLd(faq),
    // The pages a grounded provider actually read. Attached to the content, not just to `meta`, so the
    // published page carries its sources as real links — which is what GEO's `citations` rule grades,
    // and what makes a figure in the copy checkable.
    sources: normalizeSources(sources),
    // Built in code for the same reason the FAQ markup is: the shape is fixed, a real CMS emits it
    // from the post's own metadata, and without it every draft fails the `article-schema` rule
    articleJsonLd: articleJsonLd({
      title: data.title ?? '',
      description: data.metaDescription ?? '',
      author: options.author ?? 'Editorial team',
      publishedAt: new Date().toISOString(),
      type: 'BlogPosting',
    }),
  };

  const headings = [
    { level: 1, text: data.h1 ?? '' },
    ...sections.flatMap((section) => [
      { level: 2, text: section.heading },
      ...(section.subheadings || []).map((sub) => ({ level: 3, text: sub.heading })),
    ]),
    ...faq.map((item) => ({ level: 3, text: item.question })),
  ];

  return {
    content,
    keywordReport: buildKeywordReport(
      {
        meta: { title: data.title ?? '', description: data.metaDescription ?? '' },
        headings: { items: headings },
        url: content.slug,
        content: {
          text: textOf(
            data.intro,
            data.keyTakeaways,
            sections.flatMap((section) => [
              section.directAnswer,
              section.body,
              ...(section.subheadings || []).map((sub) => sub.body),
            ]),
            faq.map((item) => `${item.question} ${item.answer}`),
            data.conclusion,
          ),
        },
      },
      options.keywords[0] ?? null,
    ),
    meta: { usage, sources, model, provider },
  };
}

export function blogToMarkdown(content) {
  const { title, h1, slug, metaDescription, keyTakeaways, intro, sections, faq, conclusion, internalLinks, faqJsonLd } = content;
  const parts = [
    `<!-- SEO title: ${title} -->`,
    `<!-- Slug: /${slug} -->`,
    `<!-- Meta description: ${metaDescription} -->`,
    `# ${h1}`,
  ];

  if (keyTakeaways?.length) {
    parts.push('> **Key takeaways**', (keyTakeaways || []).map((point) => `> - ${point}`).join('\n'));
  }
  parts.push(intro);

  for (const section of sections || []) {
    parts.push(`## ${section.heading}`, section.directAnswer, section.body);
    for (const sub of section.subheadings || []) parts.push(`### ${sub.heading}`, sub.body);
  }

  if (faq?.length) {
    parts.push('## Frequently asked questions');
    for (const item of faq) parts.push(`### ${item.question}`, item.answer);
  }
  parts.push(conclusion);

  if (internalLinks?.length) {
    parts.push(
      '## Suggested internal links',
      internalLinks.map(({ anchorText, target }) => `- "${anchorText}" → ${target}`).join('\n'),
    );
  }
  if (content.sources?.length) {
    parts.push(
      '## Sources',
      content.sources.map(({ index, url, title }) => `${index}. [${title || url}](${url})`).join('\n'),
    );
  }
  if (faqJsonLd) {
    parts.push('## FAQPage JSON-LD', ['```html', '<script type="application/ld+json">', JSON.stringify(faqJsonLd, null, 2), '</script>', '```'].join('\n'));
  }
  return parts.filter(Boolean).join('\n\n');
}
