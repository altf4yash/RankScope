import { generateJson, isGrounded } from '../../ai/aiClient.js';
import { buildKeywordReport, textOf } from '../keywordReport.js';
import { systemFor } from '../prompts.js';

/**
 * Rewrites an already-crawled page using its own SEO/AEO/GEO findings.
 *
 * This is the one generator with real source material, so the prompt carries the page's current
 * metadata, headings and opening text alongside the issues the rule engine raised — but never the
 * full page body, which would blow the token budget for no benefit.
 */

const MAX_ISSUES = 12;
const MAX_EXCERPT_WORDS = 400;
const MAX_HEADINGS = 25;

const RULES = [
  'You are rewriting an existing web page to fix specific audit findings.',
  '',
  'Rules:',
  '- You are given the page\'s current metadata, headings, an excerpt, and the issues an audit raised. Fix those issues.',
  '- Keep the page\'s existing subject, offer and audience. You are rewriting it, not replacing it with a different page.',
  '- Do not invent facts, figures, credentials or claims that are not in the excerpt. Where the page clearly needs a',
  '  specific number or proof point it does not have, write a bracketed placeholder like [add your figure].',
  '- `changes` explains what you changed and which issue it addresses, one entry per meaningful edit.',
  '- The added FAQ answers questions this page plainly leaves open, in 40–60 words each.',
  '',
  'One judgement you must make before rewriting:',
  '- If the target keyword does not match what this page is actually about, say so in `keywordFit` and do NOT',
  '  bend the page towards it. Forcing "pet insurance" onto a general insurance homepage makes the page worse',
  '  for every visitor and dilutes the topic for search engines. Optimize for the page\'s real subject instead,',
  '  and recommend a dedicated page for the keyword.',
].join('\n');

const SCHEMA = {
  type: 'object',
  properties: {
    keywordFit: {
      type: 'object',
      description: 'Whether the target keyword genuinely belongs on this page',
      properties: {
        matches: { type: 'boolean' },
        reason: { type: 'string', description: 'One sentence. When false, say what the page is actually about.' },
        recommendation: {
          type: 'string',
          description: 'When false, where the keyword should live instead. Empty string when it matches.',
        },
      },
      required: ['matches', 'reason', 'recommendation'],
    },
    title: { type: 'string', description: 'Rewritten SEO title, 30-60 characters' },
    metaDescription: { type: 'string', description: 'Rewritten meta description, 140-160 characters' },
    h1: { type: 'string' },
    intro: { type: 'string', description: 'Rewritten opening, answering the page topic in the first 100 words' },
    headingSuggestions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          current: { type: 'string', description: 'The existing heading, or an empty string when this is a new one' },
          suggested: { type: 'string' },
          why: { type: 'string' },
        },
        required: ['current', 'suggested', 'why'],
      },
    },
    faq: {
      type: 'array',
      items: {
        type: 'object',
        properties: { question: { type: 'string' }, answer: { type: 'string' } },
        required: ['question', 'answer'],
      },
    },
    changes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          what: { type: 'string' },
          addresses: { type: 'string', description: 'The issue title or ruleId this fixes' },
        },
        required: ['what', 'addresses'],
      },
    },
  },
  required: ['keywordFit', 'title', 'metaDescription', 'h1', 'intro', 'headingSuggestions', 'faq', 'changes'],
};

const clipWords = (text, max) => {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  return words.length > max ? `${words.slice(0, max).join(' ')}…` : words.join(' ');
};

/** The page, its headings and its issues, small enough to send. */
export function buildPageBrief(page, analyses) {
  const issues = ['seo', 'aeo', 'geo']
    .flatMap((pillar) => analyses?.[pillar]?.issues || [])
    .slice(0, MAX_ISSUES)
    .map((issue) => `- [${issue.pillar}/${issue.priority}] ${issue.title}: ${issue.message} → ${issue.fix}`);

  return [
    `URL: ${page.finalUrl || page.url}`,
    `Current title: ${page.meta?.title || '(none)'}`,
    `Current meta description: ${page.meta?.description || '(none)'}`,
    `Word count: ${page.content?.wordCount ?? 'unknown'}`,
    '',
    'Current headings:',
    ...(page.headings?.items || []).slice(0, MAX_HEADINGS).map((h) => `  H${h.level}: ${h.text}`),
    '',
    'Page excerpt:',
    clipWords(page.content?.text, MAX_EXCERPT_WORDS),
    '',
    'Issues the audit raised:',
    ...(issues.length ? issues : ['- (none)']),
  ].join('\n');
}

export async function generateOptimization(options, { page, analyses, spend = null }) {
  const keyword = options.keywords[0] ?? options.topic ?? null;
  const brief = buildPageBrief(page, analyses);

  const { data, usage, sources, model, provider } = await generateJson({
    label: 'content:optimize',
    spend,
    system: systemFor(RULES, { grounded: isGrounded() }),
    schema: SCHEMA,
    prompt: [
      brief,
      '',
      keyword ? `Primary keyword to optimize for: ${keyword}` : 'No target keyword was given; keep the page\'s own focus.',
      options.audience ? `Audience: ${options.audience}` : '',
      `Tone: ${options.tone}`,
      options.notes ? `Extra instructions from the author: ${options.notes}` : '',
      '',
      'Rewrite the page.',
    ]
      .filter(Boolean)
      .join('\n'),
  });

  const faq = data.faq || [];
  return {
    content: {
      ...data,
      faq,
      before: {
        url: page.finalUrl || page.url,
        title: page.meta?.title ?? null,
        metaDescription: page.meta?.description ?? null,
        h1: (page.headings?.items || []).find((h) => h.level === 1)?.text ?? null,
      },
    },
    keywordReport: buildKeywordReport(
      {
        meta: { title: data.title ?? '', description: data.metaDescription ?? '' },
        headings: {
          items: [
            { level: 1, text: data.h1 ?? '' },
            ...(data.headingSuggestions || []).map((item) => ({ level: 2, text: item.suggested })),
          ],
        },
        url: page.finalUrl || page.url,
        content: { text: textOf(data.intro, faq.map((item) => `${item.question} ${item.answer}`)) },
      },
      keyword,
    ),
    meta: { usage, sources, model, provider },
  };
}

export function optimizeToMarkdown(content) {
  const { before, title, metaDescription, h1, intro, headingSuggestions, faq, changes, keywordFit } = content;
  const parts = [`# Optimization for ${before?.url ?? 'this page'}`];

  // A keyword that does not belong on this page is the most important thing to say, so it leads.
  // Bending a page towards a mismatched keyword makes it worse for readers and dilutes it for search.
  if (keywordFit && keywordFit.matches === false) {
    parts.push(
      ['> **Keyword mismatch.**', keywordFit.reason, keywordFit.recommendation].filter(Boolean).join(' '),
    );
  }

  parts.push(
    '## Metadata',
    [
      '| Field | Before | After |',
      '|-------|--------|-------|',
      `| Title | ${before?.title || '(none)'} | ${title} |`,
      `| Meta description | ${before?.metaDescription || '(none)'} | ${metaDescription} |`,
      `| H1 | ${before?.h1 || '(none)'} | ${h1} |`,
    ].join('\n'),
    '## Rewritten intro',
    intro,
  );

  if (headingSuggestions?.length) {
    parts.push(
      '## Heading changes',
      headingSuggestions
        .map(({ current, suggested, why }) => `- ${current ? `"${current}" → ` : '(new) '}**${suggested}** — ${why}`)
        .join('\n'),
    );
  }
  if (faq?.length) {
    parts.push('## FAQ to add');
    for (const item of faq) parts.push(`### ${item.question}`, item.answer);
  }
  if (changes?.length) {
    parts.push('## What changed', changes.map(({ what, addresses }) => `- ${what} *(fixes: ${addresses})*`).join('\n'));
  }
  return parts.filter(Boolean).join('\n\n');
}
