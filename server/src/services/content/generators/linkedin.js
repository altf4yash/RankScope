import { generateJson, isGrounded } from '../../ai/aiClient.js';
import { buildKeywordReport, textOf } from '../keywordReport.js';
import { briefFor, lengthFor, systemFor } from '../prompts.js';

/** LinkedIn post: a hook that survives the "see more" fold, short lines, one CTA, 3–5 hashtags. */

const RULES = [
  'You are writing a LinkedIn post.',
  '',
  'LinkedIn-specific rules:',
  '- The hook is the first 1–2 lines. LinkedIn truncates the rest behind "see more", so the hook has to earn the click',
  '  on its own: a surprising number, a contrarian claim, or a specific situation the reader recognises.',
  '- No hashtags, no emoji and no link in the hook.',
  '- One idea per line or short paragraph, with blank lines between them. Dense blocks do not get read.',
  '- Exactly one call to action at the end, and make it a real question or a specific next step.',
  '- 3 to 5 hashtags, specific to the niche rather than #business #success.',
  '- Do not write "I am excited to share" or open by announcing that you are posting.',
].join('\n');

const SCHEMA = {
  type: 'object',
  properties: {
    hook: { type: 'string', description: 'First 1-2 lines, shown above the fold' },
    body: { type: 'string', description: 'The post body after the hook, with blank lines between paragraphs' },
    callToAction: { type: 'string', description: 'One closing question or next step' },
    hashtags: { type: 'array', items: { type: 'string', description: 'Without the # character' } },
    hookAlternatives: { type: 'array', items: { type: 'string' }, description: '2 other hooks to A/B test' },
  },
  required: ['hook', 'body', 'callToAction', 'hashtags', 'hookAlternatives'],
};

export async function generateLinkedIn(options) {
  const { data, usage, sources, model, provider } = await generateJson({
    label: 'content:linkedin',
    system: systemFor(RULES, { grounded: isGrounded() }),
    schema: SCHEMA,
    prompt: `${briefFor(options)}\n\nWrite the post. Body length target: ${lengthFor('linkedin', options.length)}.`,
  });

  const hashtags = (data.hashtags || []).map((tag) => tag.replace(/^#/, ''));
  const content = { ...data, hashtags };

  return {
    content,
    keywordReport: buildKeywordReport(
      { content: { text: textOf(data.hook, data.body, data.callToAction) } },
      options.keywords[0] ?? null,
    ),
    meta: { usage, sources, model, provider },
  };
}

/** Markdown for the copy/download button — this is what someone pastes into LinkedIn. */
export function linkedInToMarkdown({ hook, body, callToAction, hashtags }) {
  return [hook, body, callToAction, (hashtags || []).map((tag) => `#${tag}`).join(' ')].filter(Boolean).join('\n\n');
}
