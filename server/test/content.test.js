import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blogToMarkdown, faqPageJsonLd } from '../src/services/content/generators/blog.js';
import { linkedInToMarkdown } from '../src/services/content/generators/linkedin.js';
import { buildPageBrief, optimizeToMarkdown } from '../src/services/content/generators/optimize.js';
import { youTubeToMarkdown } from '../src/services/content/generators/youtube.js';
import { buildKeywordReport, textOf } from '../src/services/content/keywordReport.js';
import { FORMATS, parseContentOptions } from '../src/services/content/options.js';
import { briefFor, lengthFor } from '../src/services/content/prompts.js';
import { toMarkdown } from '../src/services/content/index.js';
import { AiProviderError, describeProviderError } from '../src/services/ai/providers.js';

const filler = (count, word = 'content') => Array.from({ length: count }, () => word).join(' ');

test('parseContentOptions applies defaults and normalizes keywords', () => {
  const options = parseContentOptions('blog', { topic: '  Marathon training  ', keywords: 'Running Shoes, running shoes , trail' });

  assert.equal(options.topic, 'Marathon training');
  // Comma strings are what the UI's single input produces; duplicates go case-insensitively
  assert.deepEqual(options.keywords, ['Running Shoes', 'trail']);
  assert.equal(options.tone, 'professional');
  assert.equal(options.length, 'medium');
});

test('parseContentOptions accepts an array of keywords too', () => {
  const options = parseContentOptions('linkedin', { topic: 'x', keywords: ['a', 'b'], tone: 'FRIENDLY', length: 'long' });
  assert.deepEqual(options.keywords, ['a', 'b']);
  assert.equal(options.tone, 'friendly');
  assert.equal(options.length, 'long');
});

test('parseContentOptions rejects bad input with 400s', () => {
  const bad = (format, body, match) => assert.throws(() => parseContentOptions(format, body), match);

  bad('blog', {}, /topic/);
  bad('blog', { topic: 'x', tone: 'sarcastic' }, /tone/);
  bad('blog', { topic: 'x', length: 'epic' }, /length/);
  bad('blog', { topic: 'x', keywords: Array.from({ length: 11 }, (_, i) => `k${i}`) }, /At most 10 keywords/);
  assert.throws(() => parseContentOptions('tiktok', { topic: 'x' }), /Unknown content format/);
});

test('optimize needs a crawled page, not a topic', () => {
  assert.throws(() => parseContentOptions('optimize', { topic: 'x' }), /jobId.*pageId/);
  const options = parseContentOptions('optimize', { jobId: 'j1', pageId: 'p1' });
  assert.equal(options.jobId, 'j1');
  assert.equal(options.pageId, 'p1');
  // optimize is the one format that does not require a topic
  assert.equal(options.topic, null);
});

test('briefFor names the primary keyword separately from the rest', () => {
  const brief = briefFor(parseContentOptions('blog', { topic: 'Trail running', keywords: ['trail shoes', 'grip', 'mud'] }));
  assert.match(brief, /Primary keyword: trail shoes/);
  assert.match(brief, /Secondary keywords: grip, mud/);
  assert.match(brief, /Target length: 1200–1600 words/);
});

test('lengthFor is format-specific and falls back to medium', () => {
  assert.equal(lengthFor('linkedin', 'short'), '120–160 words');
  assert.equal(lengthFor('blog', 'long'), '2000–2500 words');
  assert.equal(lengthFor('blog', 'nonsense'), '1200–1600 words');
  assert.equal(lengthFor('optimize', 'medium'), '');
});

test('FAQPage JSON-LD is valid schema.org built from the FAQ items', () => {
  const jsonLd = faqPageJsonLd([{ question: 'How long?', answer: 'About 16 weeks.' }]);

  assert.equal(jsonLd['@context'], 'https://schema.org');
  assert.equal(jsonLd['@type'], 'FAQPage');
  assert.equal(jsonLd.mainEntity.length, 1);
  assert.deepEqual(jsonLd.mainEntity[0], {
    '@type': 'Question',
    name: 'How long?',
    acceptedAnswer: { '@type': 'Answer', text: 'About 16 weeks.' },
  });
  // It round-trips, which is what matters for pasting into a page
  assert.deepEqual(JSON.parse(JSON.stringify(jsonLd)), jsonLd);
  assert.equal(faqPageJsonLd([]), null);
});

test('keyword report measures density and placement of generated copy', () => {
  const report = buildKeywordReport(
    {
      meta: { title: 'Trail shoes that grip', description: 'Picking trail shoes.' },
      headings: { items: [{ level: 1, text: 'Trail shoes' }] },
      content: { text: `Trail shoes matter. ${filler(100)} trail shoes again.` },
    },
    'trail shoes',
  );

  assert.equal(report.primary.term, 'trail shoes');
  assert.equal(report.primary.source, 'target');
  assert.equal(report.primary.placement.title, true);
  assert.equal(report.primary.placement.h1, true);
  assert.equal(report.primary.placement.firstWords, true);
  assert.equal(report.band, 'ok');
});

test('keyword report flags stuffing and thin usage', () => {
  const stuffed = buildKeywordReport({ content: { text: `trail shoes ${filler(20)} trail shoes trail shoes` } }, 'trail shoes');
  assert.equal(stuffed.band, 'high');
  assert.match(stuffed.verdict, /stuffing/);

  const thin = buildKeywordReport({ content: { text: `trail shoes ${filler(600)}` } }, 'trail shoes');
  assert.equal(thin.band, 'low');

  const none = buildKeywordReport({ content: { text: filler(50) } }, null);
  assert.equal(none.band, 'none');
  assert.equal(none.primary, null);
});

test('textOf flattens nested parts and drops empties', () => {
  assert.equal(textOf('a', ['b', null, 'c'], '', undefined, 'd'), 'a\n\nb\n\nc\n\nd');
});

test('LinkedIn markdown is paste-ready with hashed tags', () => {
  const markdown = linkedInToMarkdown({
    hook: 'Most runners overtrain.',
    body: 'Here is why.',
    callToAction: 'What is your weekly mileage?',
    hashtags: ['running', 'marathon'],
  });
  assert.equal(markdown, 'Most runners overtrain.\n\nHere is why.\n\nWhat is your weekly mileage?\n\n#running #marathon');
});

test('YouTube markdown carries timestamps, b-roll and metadata', () => {
  const markdown = youTubeToMarkdown({
    titles: ['How to train'],
    hook: 'You are training wrong.',
    chapters: [{ timestamp: '0:00', title: 'Intro', script: 'Welcome.', bRoll: 'Shoe close-up' }],
    description: 'A guide.',
    tags: ['running'],
  });
  assert.match(markdown, /### 0:00 — Intro/);
  assert.match(markdown, /\*B-roll: Shoe close-up\*/);
  assert.match(markdown, /## Description/);
});

const BLOG = {
  title: 'Trail Shoes Guide',
  h1: 'How to pick trail shoes',
  slug: 'trail-shoes-guide',
  metaDescription: 'Pick trail shoes that grip.',
  keyTakeaways: ['Grip matters most.'],
  intro: 'Trail shoes differ from road shoes.',
  sections: [
    {
      heading: 'What makes a trail shoe different?',
      directAnswer: 'Deeper lugs and a stiffer plate.',
      body: 'More detail here.',
      subheadings: [{ heading: 'Lug depth', body: 'Deeper is grippier.' }],
    },
  ],
  faq: [{ question: 'How long do they last?', answer: 'About 500 miles.' }],
  conclusion: 'Pick for your terrain.',
  internalLinks: [{ anchorText: 'our shoe finder', target: 'your product finder page' }],
  faqJsonLd: faqPageJsonLd([{ question: 'How long do they last?', answer: 'About 500 miles.' }]),
};

test('blog markdown carries metadata, structure and pasteable JSON-LD', () => {
  const markdown = blogToMarkdown(BLOG);

  assert.match(markdown, /<!-- SEO title: Trail Shoes Guide -->/);
  assert.match(markdown, /<!-- Slug: \/trail-shoes-guide -->/);
  assert.match(markdown, /^# How to pick trail shoes$/m);
  assert.match(markdown, /^## What makes a trail shoe different\?$/m);
  assert.match(markdown, /^### Lug depth$/m);
  assert.match(markdown, /## Frequently asked questions/);
  assert.match(markdown, /"our shoe finder" → your product finder page/);
  assert.match(markdown, /<script type="application\/ld\+json">/);

  // The embedded JSON-LD must still parse after being rendered into the page
  const embedded = markdown.match(/<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/)[1];
  assert.equal(JSON.parse(embedded)['@type'], 'FAQPage');
});

test('optimize markdown shows a before/after table', () => {
  const markdown = optimizeToMarkdown({
    before: { url: 'https://example.com/shoes', title: 'Shoes', metaDescription: null, h1: 'Shoes' },
    title: 'Trail Shoes That Grip',
    metaDescription: 'A better description.',
    h1: 'How to pick trail shoes',
    intro: 'Rewritten opening.',
    headingSuggestions: [{ current: 'Features', suggested: 'What makes a trail shoe different?', why: 'Question format' }],
    faq: [{ question: 'How long?', answer: '500 miles.' }],
    changes: [{ what: 'Rewrote the title', addresses: 'title-length' }],
  });

  assert.match(markdown, /\| Title \| Shoes \| Trail Shoes That Grip \|/);
  assert.match(markdown, /\| Meta description \| \(none\) \| A better description\. \|/);
  assert.match(markdown, /"Features" → \*\*What makes a trail shoe different\?\*\*/);
  assert.match(markdown, /\*\(fixes: title-length\)\*/);
});

test('buildPageBrief sends issues and an excerpt, not the whole page', () => {
  const page = {
    url: 'https://example.com/shoes',
    meta: { title: 'Shoes', description: null },
    headings: { items: [{ level: 1, text: 'Shoes' }, { level: 2, text: 'Features' }] },
    content: { text: filler(900, 'word'), wordCount: 900 },
  };
  const analyses = {
    seo: { issues: [{ pillar: 'seo', priority: 'high', title: 'Missing description', message: 'No meta description', fix: 'Add one.' }] },
    aeo: { issues: [] },
    geo: { issues: [] },
  };

  const brief = buildPageBrief(page, analyses);
  assert.match(brief, /Current title: Shoes/);
  assert.match(brief, /Current meta description: \(none\)/);
  assert.match(brief, /H2: Features/);
  assert.match(brief, /\[seo\/high\] Missing description/);
  // The 900-word body is clipped rather than sent whole
  assert.ok(brief.split(/\s+/).length < 600, 'brief must stay small');
  assert.match(brief, /…/);
});

test('buildPageBrief handles a page with no analysis at all', () => {
  const brief = buildPageBrief({ url: 'https://example.com', meta: {}, headings: {}, content: {} }, null);
  assert.match(brief, /Issues the audit raised:\n- \(none\)/);
});

test('toMarkdown dispatches per format and rejects unknown ones', () => {
  assert.match(toMarkdown('blog', BLOG), /^# How to pick trail shoes$/m);
  assert.throws(() => toMarkdown('tiktok', {}), /Unknown content format/);
  assert.deepEqual(FORMATS, ['linkedin', 'youtube', 'blog', 'optimize', 'page']);
});

test('provider errors become our status and our wording, not the provider\'s', () => {
  const daily = describeProviderError(new AiProviderError('429 long google prose https://ai.google.dev/x', { status: 429, quotaScope: 'day' }));
  assert.equal(daily.status, 429);
  assert.match(daily.message, /daily request quota/);
  assert.ok(!daily.message.includes('http'), 'must not leak documentation URLs');

  assert.equal(describeProviderError(new AiProviderError('x', { status: 429 })).status, 429);
  assert.equal(describeProviderError(new AiProviderError('x', { status: 503 })).status, 503);

  // A bad key is a server-side misconfiguration, so 502 rather than passing 401 to the caller
  assert.equal(describeProviderError(new AiProviderError('x', { status: 401 })).status, 502);

  // A provider's 400 means WE built a bad request; surfacing it as 400 would blame the caller
  const badRequest = describeProviderError(new AiProviderError('400 invalid schema', { status: 400 }));
  assert.equal(badRequest.status, 502);

  const long = describeProviderError(new AiProviderError('z'.repeat(400)));
  assert.ok(long.message.length < 200, 'long provider prose must be clipped');
});

test('a grounded provider\'s inline [1] markers get a reference list to point at', () => {
  // Perplexity writes "[1][6]" into the prose. Without a Sources list those markers point at nothing,
  // which is worse than no citation at all.
  const markdown = blogToMarkdown({
    ...BLOG,
    sources: [
      { index: 1, url: 'https://www.rei.com/learn/trail-shoes.html', title: 'REI: How to choose trail running shoes' },
      { index: 2, url: 'https://runrepeat.com/guides', title: null },
    ],
  });

  assert.match(markdown, /## Sources/);
  assert.match(markdown, /1\. \[REI: How to choose trail running shoes\]\(https:\/\/www\.rei\.com\/learn\/trail-shoes\.html\)/);
  // A source with no title still has to be linkable
  assert.match(markdown, /2\. \[https:\/\/runrepeat\.com\/guides\]\(https:\/\/runrepeat\.com\/guides\)/);

  // An ungrounded provider returns no sources, so the section must not appear at all
  assert.ok(!blogToMarkdown(BLOG).includes('## Sources'));
});

test('optimize leads with a keyword mismatch instead of bending the page', () => {
  // Forcing "pet insurance" onto a general insurance homepage makes the page worse for every visitor
  // and dilutes its topic, so the warning has to come before the rewrite it qualifies.
  const markdown = optimizeToMarkdown({
    before: { url: 'https://example.com/', title: 'All insurance', metaDescription: null, h1: 'Insurance' },
    keywordFit: {
      matches: false,
      reason: 'This is a general insurance homepage covering car, bike, health and life.',
      recommendation: 'Target "pet insurance india" on a dedicated pet insurance page.',
    },
    title: 'Compare Insurance Online',
    metaDescription: 'Compare plans.',
    h1: 'Compare insurance',
    intro: 'Rewritten.',
    headingSuggestions: [],
    faq: [],
    changes: [],
  });

  assert.match(markdown, /\*\*Keyword mismatch\.\*\*/);
  assert.match(markdown, /dedicated pet insurance page/);
  // It must appear before the metadata table, or it reads as a footnote to advice already given
  assert.ok(markdown.indexOf('Keyword mismatch') < markdown.indexOf('## Metadata'));

  // A matching keyword produces no warning at all
  const ok = optimizeToMarkdown({
    before: { url: 'https://example.com/', title: 'x', metaDescription: null, h1: 'x' },
    keywordFit: { matches: true, reason: 'The page is about pet insurance.', recommendation: '' },
    title: 'x', metaDescription: 'x', h1: 'x', intro: 'x', headingSuggestions: [], faq: [], changes: [],
  });
  assert.ok(!ok.includes('Keyword mismatch'));
});
