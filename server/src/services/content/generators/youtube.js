import { generateJson, isGrounded } from '../../ai/aiClient.js';
import { buildKeywordReport, textOf } from '../keywordReport.js';
import { briefFor, lengthFor, systemFor } from '../prompts.js';

/** YouTube script: title options, a 0–15s hook, timestamped chapters, description and tags. */

const RULES = [
  'You are writing a YouTube video script and its metadata.',
  '',
  'YouTube-specific rules:',
  '- The hook covers the first 15 seconds and decides whether anyone watches. State what the viewer will be able to do',
  '  by the end, or open on the problem. Never open with "Hey guys, welcome back to the channel".',
  '- Titles: 5 options under 60 characters. Specific beats clever. No ALL CAPS, at most one bracketed qualifier.',
  '- Chapters need real timestamps in M:SS or H:MM:SS, starting at 0:00, spaced plausibly for the target length.',
  '- The script body is spoken words, not stage directions. Mark visuals separately in `bRoll` when one is needed.',
  '- The description opens with 2 sentences that work as a search snippet, then the chapter list.',
  '- Tags: 8–12, lowercase, mixing broad and long-tail.',
].join('\n');

const SCHEMA = {
  type: 'object',
  properties: {
    titles: { type: 'array', items: { type: 'string' }, description: '5 options, under 60 characters each' },
    hook: { type: 'string', description: 'Spoken words for the first 0-15 seconds' },
    chapters: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          timestamp: { type: 'string', description: 'M:SS or H:MM:SS, first is 0:00' },
          title: { type: 'string' },
          script: { type: 'string', description: 'The spoken words for this chapter' },
          bRoll: { type: 'string', description: 'Visual suggestion, or an empty string' },
        },
        required: ['timestamp', 'title', 'script', 'bRoll'],
      },
    },
    description: { type: 'string', description: 'Video description, snippet-worthy first 2 sentences' },
    tags: { type: 'array', items: { type: 'string' } },
  },
  required: ['titles', 'hook', 'chapters', 'description', 'tags'],
};

export async function generateYouTube(options) {
  const { data, usage, sources, model, provider } = await generateJson({
    label: 'content:youtube',
    system: systemFor(RULES, { grounded: isGrounded() }),
    schema: SCHEMA,
    prompt: `${briefFor(options)}\n\nWrite the script and metadata for ${lengthFor('youtube', options.length)}.`,
  });

  const chapters = data.chapters || [];
  return {
    content: { ...data, chapters },
    keywordReport: buildKeywordReport(
      {
        meta: { title: data.titles?.[0] ?? '', description: data.description ?? '' },
        headings: { items: chapters.map((chapter) => ({ level: 2, text: chapter.title })) },
        content: { text: textOf(data.hook, chapters.map((chapter) => chapter.script), data.description) },
      },
      options.keywords[0] ?? null,
    ),
    meta: { usage, sources, model, provider },
  };
}

export function youTubeToMarkdown({ titles, hook, chapters, description, tags }) {
  const parts = [
    '## Title options',
    (titles || []).map((title) => `- ${title}`).join('\n'),
    '## Hook (0:00–0:15)',
    hook,
    '## Script',
  ];
  for (const chapter of chapters || []) {
    parts.push(`### ${chapter.timestamp} — ${chapter.title}`, chapter.script);
    if (chapter.bRoll) parts.push(`*B-roll: ${chapter.bRoll}*`);
  }
  parts.push('## Description', description);
  parts.push('## Tags', (tags || []).join(', '));
  return parts.filter(Boolean).join('\n\n');
}
