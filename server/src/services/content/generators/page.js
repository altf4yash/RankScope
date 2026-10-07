import { generateJson, isGrounded } from '../../ai/aiClient.js';
import { buildKeywordReport, textOf } from '../keywordReport.js';
import { briefFor, revisionFor, systemFor } from '../prompts.js';
import { articleJsonLd, faqPageJsonLd, howToJsonLd, normalizeSources } from './schema.js';

/**
 * A whole site page of a named type — the other half of a Phase 9 page gap.
 *
 * "You have no comparison page" is a finding; this turns it into the page. It is a separate generator
 * from `blog` because the two are not the same artefact: a comparison page is a decision tool built
 * around a table, a pricing page has to carry real figures or it cannot be cited on a price question,
 * and an FAQ page is a list of answers rather than an argument. Sending all of those through an
 * article prompt produces a blog post with the wrong title.
 */

/**
 * Per-type instructions. `PAGE_TYPES[].needs` in `competitors/profile.js` says what the page must
 * contain and is passed through in the brief; this adds how to build it.
 */
const TYPE_RULES = {
  faq: [
    'Write an FAQ page. Every H2 is a question a customer actually asks, in their words, not marketing phrasing.',
    'Answer each in 40–60 words that stand alone if lifted out of the page, then add detail only where it helps.',
    'Group questions so the most common come first. 10–15 questions.',
  ],
  comparison: [
    'Write a comparison page. It exists to help someone decide, so it must take a position.',
    'Build the central `comparisonTable` on the criteria buyers actually weigh, not on feature counts.',
    'Include a "which should you choose" section that answers plainly for 2–3 different reader situations.',
    'Be fair to the alternative. A comparison that finds no downside in our option is not trusted and not cited.',
  ],
  pricing: [
    'Write a pricing page. A page with no figure on it cannot be cited on a price question, which is the point of it.',
    'Put real numbers or a worked example in `comparisonTable`. Never write "contact us for pricing" as the answer.',
    'Say plainly what changes the price, and what is not included.',
  ],
  about: [
    'Write an About page that a generative engine can use to decide whether to trust the rest of the site.',
    'Cover who runs the company, since when, credentials, and regulator registration where it applies.',
    'Concrete and checkable throughout. No mission-statement filler.',
  ],
  contact: [
    'Write a Contact page. Postal address, phone and email must appear as real text, never as an image.',
    'Say what each channel is for and the response time to expect.',
  ],
  claims: [
    'Write a claims / process page. The process is numbered steps, in order, with no step skipped.',
    'For each step give the documents needed and the typical time it takes.',
    'Cover what happens when a claim is rejected, which is the question people search for most and find least.',
  ],
  glossary: [
    'Write a glossary. Each term is its own H2, with a one-or-two sentence definition directly under it.',
    'Definition questions are the cheapest citations to win, so the definition must be complete on its own.',
    '15–25 terms, alphabetical.',
  ],
  guide: [
    'Write a how-to guide as numbered steps in `steps`, each with a heading and what to do.',
    'Open with a TL;DR in `keyTakeaways` so the whole method is visible before the detail.',
  ],
  reviews: [
    'Write the structure of a reviews page: what to show, in what order, and what each entry must carry.',
    'Never invent reviews, names or ratings. Use clearly-marked placeholders where real content must go.',
  ],
};

const BASE_RULES = [
  'You are writing a complete website page that answer engines can quote.',
  '',
  'Structure rules:',
  '- Phrase most H2 headings as the question a reader would ask.',
  '- Open each section with a direct 40–60 word answer to its heading, then expand. That first block has to',
  '  stand alone as a complete answer if an engine lifts it out.',
  '- `body` is prose only. Never put a markdown heading (#, ##, ###) inside it.',
  '- `comparisonTable` is a markdown table when the page type calls for one, otherwise an empty string.',
  '- `slug` is lowercase and hyphenated, under 60 characters.',
  '- `metaDescription` is 140–160 characters and reads as a search snippet.',
  '- The FAQ holds 4–8 questions the page does not already answer under a heading. Answers are 40–60 words.',
].join('\n');

const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'SEO title, 30-60 characters' },
    h1: { type: 'string' },
    slug: { type: 'string' },
    metaDescription: { type: 'string', description: '140-160 characters' },
    keyTakeaways: { type: 'array', items: { type: 'string' } },
    intro: { type: 'string' },
    sections: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          heading: { type: 'string' },
          directAnswer: { type: 'string', description: '40-60 words that stand alone if lifted out' },
          body: { type: 'string', description: 'markdown prose, no headings' },
          table: { type: 'string', description: 'A markdown table for this section, or an empty string' },
        },
        required: ['heading', 'directAnswer', 'body', 'table'],
      },
    },
    steps: {
      type: 'array',
      description: 'Numbered steps for process and how-to pages; empty for other types',
      items: {
        type: 'object',
        properties: { heading: { type: 'string' }, body: { type: 'string' } },
        required: ['heading', 'body'],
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
  },
  required: ['title', 'h1', 'slug', 'metaDescription', 'keyTakeaways', 'intro', 'sections', 'steps', 'faq', 'conclusion', 'placeholders'],
};

const slugify = (value) =>
  String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');

/** `options.pageType` selects the per-type rules; anything unknown falls back to a generic page. */
export async function generatePage(options, { spend = null } = {}) {
  const typeRules = TYPE_RULES[options.pageType] ?? ['Write a clear, complete page on the topic.'];
  const rules = [BASE_RULES, '', `This page's type is "${options.pageType ?? 'general'}":`, ...typeRules.map((line) => `- ${line}`)].join('\n');

  const { data, usage, sources, model, provider } = await generateJson({
    label: `content:page:${options.pageType ?? 'general'}`,
    spend,
    system: systemFor(rules, { grounded: isGrounded() }),
    schema: SCHEMA,
    prompt: [
      briefFor(options),
      'Write the page.',
      // Present only on a second pass, and it carries the first attempt with it
      options.revision ? revisionFor(options.revision.previous, options.revision.notes) : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
  });

  const sections = data.sections || [];
  const steps = data.steps || [];
  const faq = data.faq || [];
  const slug = slugify(data.slug || data.title || options.topic);
  const publishedAt = new Date().toISOString();

  const content = {
    ...data,
    pageType: options.pageType ?? null,
    slug,
    sections,
    steps,
    faq,
    faqJsonLd: faqPageJsonLd(faq),
    sources: normalizeSources(sources),
    howToJsonLd: howToJsonLd(data.h1 ?? data.title ?? '', steps),
    articleJsonLd: articleJsonLd({
      title: data.title ?? '',
      description: data.metaDescription ?? '',
      author: options.author ?? options.audience ?? 'Editorial team',
      publishedAt,
    }),
  };

  const headings = [
    { level: 1, text: data.h1 ?? '' },
    ...sections.map((section) => ({ level: 2, text: section.heading })),
    ...steps.map((step) => ({ level: 3, text: step.heading })),
    ...faq.map((item) => ({ level: 3, text: item.question })),
  ];

  return {
    content,
    keywordReport: buildKeywordReport(
      {
        meta: { title: data.title ?? '', description: data.metaDescription ?? '' },
        headings: { items: headings },
        url: slug,
        content: {
          text: textOf(
            data.intro,
            data.keyTakeaways,
            sections.flatMap((section) => [section.directAnswer, section.body, section.table]),
            steps.map((step) => `${step.heading} ${step.body}`),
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

export function pageToMarkdown(content) {
  const parts = [
    `<!-- Page type: ${content.pageType ?? 'general'} -->`,
    `<!-- SEO title: ${content.title} -->`,
    `<!-- Slug: /${content.slug} -->`,
    `<!-- Meta description: ${content.metaDescription} -->`,
    `# ${content.h1}`,
  ];

  if (content.keyTakeaways?.length) {
    parts.push('> **In short**', content.keyTakeaways.map((point) => `> - ${point}`).join('\n'));
  }
  parts.push(content.intro);

  for (const section of content.sections || []) {
    parts.push(`## ${section.heading}`, section.directAnswer, section.body);
    if (section.table?.trim()) parts.push(section.table);
  }

  if (content.steps?.length) {
    parts.push('## Step by step');
    content.steps.forEach((step, index) => parts.push(`### ${index + 1}. ${step.heading}`, step.body));
  }

  if (content.faq?.length) {
    parts.push('## Frequently asked questions');
    for (const item of content.faq) parts.push(`### ${item.question}`, item.answer);
  }
  parts.push(content.conclusion);

  if (content.placeholders?.length) {
    parts.push(
      '## Before publishing, supply these',
      content.placeholders.map((item) => `- [ ] ${item}`).join('\n'),
    );
  }

  if (content.sources?.length) {
    parts.push(
      '## Sources',
      content.sources.map(({ index, url, title }) => `${index}. [${title || url}](${url})`).join('\n'),
    );
  }

  for (const [label, data] of [
    ['FAQPage JSON-LD', content.faqJsonLd],
    ['HowTo JSON-LD', content.howToJsonLd],
    ['Article JSON-LD', content.articleJsonLd],
  ]) {
    if (!data) continue;
    parts.push(
      `## ${label}`,
      ['```html', '<script type="application/ld+json">', JSON.stringify(data, null, 2), '</script>', '```'].join('\n'),
    );
  }
  return parts.filter(Boolean).join('\n\n');
}
