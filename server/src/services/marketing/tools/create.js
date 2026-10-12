import { newFigures } from '../quality/reach.js';
import { sectionsTool } from './sections.js';
import { humanTells, platformName, platformNames } from './style.js';
import { findDiscussions } from '../comments/index.js';

/**
 * Toolkit, "Create": Viral Kit, Hook Extractor, Comment Drafter and Story Builder (Postroom's VK, HX,
 * CD and SB). Pure specs; `tools/index.js` runs them.
 */

const STR = { type: 'string' };
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties) });
const list = (items) => ({ type: 'array', items });
const persona = { key: 'segment', label: 'Audience', kind: 'persona', placeholder: 'Who it is for' };
const URL_IN_TEXT = /\bhttps?:\/\/\S+|\bwww\.\S+/gi;
const HAS_URL = /\bhttps?:\/\/\S+|\bwww\.\S+/i;

// ---------------------------------------------------------------------------------------------------
// Viral Kit

export const VIRAL_FORMATS = ['Reel', 'Carousel with music', 'UGC video (customer or creator)', 'Story with music', 'Static post with music'];
export const ACCOUNT_TYPES = ['Business account (licensed music only)', 'Creator account'];

function formatSection(format) {
  if (/Carousel/.test(format)) return 'Slides: a table Slide | On-slide text (12 words max) | Visual | Why it keeps them swiping, 7 to 10 slides. Slide 1 is the hook, the second-last the most saveable, the last the call to action plus any required disclosure. Then one line on which part of the track to use.';
  if (/UGC/.test(format)) return 'Creator brief: who to cast; talking points in their own words (not a script); must-say and must-not-say lines from the compliance rules; a shot list; length and aspect ratio; deliverables; the paid-partnership disclosure (#ad or #collab and the platform\'s Paid partnership label); written consent and usage rights. For a regulated business (insurance, finance, health), pay creators a flat fee for the content, never a commission per sale. Then the outreach DM to the creator as `copy`.';
  if (/Story/.test(format)) return 'Frames: a table Frame | Visual | Text (12 words max) | Sticker | Where the music sits.';
  return 'Shot list: a table Time | Shot | On-screen text | Audio cue (beat, drop, voiceover line). Timings add up to 15 to 30 seconds unless the idea needs more.';
}

export const viralKitTool = sectionsTool({
  id: 'viral',
  group: 'Create',
  name: 'Viral Kit',
  job: 'Picks the audio, hook and structure for a Reel, carousel, UGC video or Story, checks trending audio you paste against the account\'s music rights, and adds what makes people share, save and remix it.',
  note: 'Business accounts on Instagram cannot use most popular label music. Confirm a track is available to your account in the app before you film.',
  fields: [
    { key: 'format', label: 'Format', kind: 'select', options: VIRAL_FORMATS, default: 'Reel' },
    persona,
    { key: 'topic', label: 'What is it about?', kind: 'textarea', required: true },
    { key: 'account', label: 'Instagram account type', kind: 'select', options: ACCOUNT_TYPES, default: ACCOUNT_TYPES[0] },
    { key: 'audio', label: 'Trending audio you have spotted (optional)', kind: 'textarea', placeholder: 'Names from Instagram\'s trending audio list, and how people are using them' },
    { key: 'creator', label: 'Who appears or makes it (optional)', kind: 'text', placeholder: 'e.g. a customer, a team member, a paid creator' },
  ],
  task: (values) =>
    [
      `A viral kit for a ${values.format}. Audience: ${values.segment || 'the brand\'s main audience'}. Topic: ${values.topic}. Account: ${values.account}. Who appears or makes it: ${values.creator || 'not decided'}.`,
      `Trending audio the team has spotted: ${values.audio || 'none pasted'}.`,
      'Music rights: Instagram business accounts may only use commercially licensed music (the Meta Sound Collection) or original audio; popular label songs risk muting, removal and copyright claims, and switching to a creator account to promote a business does not make that use legal. You cannot see live trends: never name a song as "trending now" unless the team pasted it.',
    ].join('\n'),
  sections: (values) => [
    `Audio: ${values.audio ? 'a table Audio | Fits this idea? | Safe for this account? (yes / check in app / no, with the reason) | How to use it. Then' : ''} 3 audio routes as bullets: a mood and search terms for the Meta Sound Collection, an original-audio or voiceover format the brand can own, and a trending-sound format to look for in the app. Say where cuts should land on the beat.`,
    'Hook (first 1.5 seconds): 3 options as bullets, each with what is on screen and the text overlay.',
    formatSection(values.format),
    'Caption: one `copy` block for Instagram, ready to paste, with hashtags and any required disclosure.',
    'Make it travel: bullets with the share, save and comment triggers for this piece, a Collab-post partner idea, whether to allow remixes, and a comment-keyword DM idea. The pinned comment as `copy`.',
    'Post and test: bullets on when to post, two variants to test against each other (Trial Reels shows a Reel to non-followers first), and what number at 24 hours means it is working.',
  ],
  postsIn: /caption/i,
  // M10: the answer becomes ideas in the plan, not text to copy
  actions: [{ id: 'addIdeas', label: 'Add to the plan' }],
  title: (values) => `Viral kit: ${values.format} · ${values.topic.slice(0, 60)}`,
});

// ---------------------------------------------------------------------------------------------------
// Hook Extractor

export const hookExtractorTool = sectionsTool({
  id: 'hooks',
  group: 'Create',
  name: 'Hook Extractor',
  job: 'Pulls the strongest opening lines out of a long piece: a blog, a podcast or webinar transcript, a product page.',
  note: 'Hooks may only use facts in your source. Any hook that adds a figure is flagged.',
  fields: [
    { key: 'source', label: 'Paste the source content', kind: 'textarea', required: true, max: 12000 },
    { key: 'platforms', label: 'Platforms', kind: 'platforms', default: ['instagram', 'linkedin'] },
    { key: 'count', label: 'How many hooks?', kind: 'select', options: ['6', '10', '15'], default: '10' },
  ],
  task: (values) =>
    [`From the source below, extract ${values.count} hooks for ${platformNames(values.platforms)}. Use only facts that are in the source: add no numbers or claims.`, '', 'SOURCE:', '"""', values.source, '"""'].join('\n'),
  sections: () => [
    'One section per kind of hook that fits, from: Curiosity, Contrarian, Number or fact, Story, Question, Pain point (skip kinds with none). Each hook is a `copy` block: `text` is the hook line, `label` is "Open with: <what the viewer sees in the first 2 seconds>", `platform` is where it works best.',
    'Top 3 to test first: bullets, each the hook and a one-line reason.',
  ],
  finish: (out, values) => {
    for (const section of out.sections) {
      for (const block of section.copy) {
        // A hook may only use what the source says
        const added = newFigures(values.source, block.text);
        if (added.length) block.invented = added;
      }
    }
    return out;
  },
  // M10: the answer becomes ideas in the plan, not text to copy
  actions: [{ id: 'addIdeas', label: 'Add to the plan' }],
  title: (values) => `Hooks (${values.count}) for ${platformNames(values.platforms)}`,
});

// ---------------------------------------------------------------------------------------------------
// Comment Drafter

export const COMMENT_INTENTS = ['Add value / insight', 'Ask a smart question', 'Respectfully disagree', 'Congratulate', 'Share a related experience'];

const commentSections = sectionsTool({
  id: 'comment',
  group: 'Create',
  name: 'Comment Drafter',
  job: 'Drafts thoughtful comments to leave on other people\'s posts, so the brand shows up where its audience already is.',
  note: 'Comments never pitch and never carry links; any link the model adds is removed.',
  fields: [
    { key: 'platform', label: 'Platform', kind: 'platform', default: 'linkedin' },
    { key: 'post', label: 'The post you are commenting on', kind: 'textarea', required: true },
    { key: 'author', label: 'Who wrote it?', kind: 'text', placeholder: 'e.g. a vet with 40k followers' },
    { key: 'intent', label: 'Your intent', kind: 'select', options: COMMENT_INTENTS, default: COMMENT_INTENTS[0] },
  ],
  task: (values) =>
    [`Comments to post on someone else's ${platformName(values.platform)} post. Author: ${values.author || 'unknown'}. Intent: ${values.intent}.`, '', 'THE POST:', '"""', values.post, '"""'].join('\n'),
  sections: () => [
    'Comments: 5 `copy` blocks of different lengths (one short, three medium, one longer), `label` "Short · <tone in 3 words>" and so on. Each sounds human, adds something specific, never pitches, never includes a link, never flatters emptily.',
    'Follow-up: one `copy` block, the reply to post if the author responds.',
  ],
  finish: (out) => {
    for (const section of out.sections) {
      for (const block of section.copy) {
        if (HAS_URL.test(block.text)) {
          block.text = block.text.replace(URL_IN_TEXT, '').replace(/[ \t]{2,}/g, ' ').trim();
          block.length = block.text.length;
          block.removed = 'A link was removed: comments on other people\'s posts should not carry one.';
        }
      }
    }
    return out;
  },
  title: (values) => `Comments for a ${platformName(values.platform)} post · ${values.intent}`,
});

/** Find mode: a comment for each conversation found. Pure. */
const discussionSchema = {
  type: 'object',
  properties: {
    comments: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, options: { type: 'array', items: { type: 'string' } }, why: { type: 'string' } }, required: ['id', 'options', 'why'] } },
  },
  required: ['comments'],
};

/** Code's pass in find mode: links removed from every comment, the conversations kept as found. Pure. */
export function finishDiscussions(data, values, context = {}) {
  const targets = context.prepared?.targets ?? [];
  const written = new Map((data?.comments ?? []).map((row) => [String(row.id), row]));
  return {
    version: 2,
    topic: values.topic || null,
    note: context.prepared?.note ?? null,
    targets: targets.map((target) => {
      const row = written.get(target.id);
      const options = (row?.options ?? []).map((text) => String(text ?? '').replace(URL_IN_TEXT, '').replace(/[ \t]{2,}/g, ' ').trim()).filter(Boolean).slice(0, 3);
      return { ...target, options, why: String(row?.why ?? '').trim() || null };
    }),
  };
}

/**
 * Comment Drafter (M10): with a pasted post, comments for it (as before); with none, it finds recent
 * conversations where the audience is and writes a comment for each, to open and post.
 */
export const commentDrafterTool = {
  ...commentSections,
  job: 'Finds recent public conversations where your audience talks about your topics (Reddit, Quora, LinkedIn, forums, blogs) and drafts a helpful comment for each, with a link to open it. Or paste one post and get comments for it.',
  note: 'Comments never pitch and never carry links; any link the model adds is removed. Post them yourself: no platform lets an app comment on other people’s posts.',
  fields: [
    { key: 'topic', label: 'What to look for', kind: 'text', placeholder: 'e.g. pet insurance claims', hint: 'Used when no post is pasted below.' },
    { key: 'platform', label: 'Platform', kind: 'platform', default: 'linkedin' },
    { key: 'post', label: 'Or paste one post to comment on (optional)', kind: 'textarea' },
    { key: 'author', label: 'Who wrote it? (optional)', kind: 'text', placeholder: 'e.g. a vet with 40k followers' },
    { key: 'intent', label: 'Your intent', kind: 'select', options: COMMENT_INTENTS, default: COMMENT_INTENTS[0] },
  ],
  prepare: async (values, context, site) => (values.post ? { targets: [], note: null, costUsd: null } : findDiscussions(site, { topic: values.topic, country: context.brand.country, audience: (context.brand.personas ?? []).map((persona) => persona.name).join(', ') })),
  schema: (values) => (values.post ? commentSections.schema : discussionSchema),
  prompt: (values, context) => {
    if (values.post) return commentSections.prompt(values, context);
    const targets = context.prepared?.targets ?? [];
    return [
      context.digest,
      '',
      `# Task: comments to join these conversations, as ${context.brand?.name ?? 'the business'}. Intent: ${values.intent}.`,
      'For each conversation: 2 or 3 comment options (one short, one fuller) that answer or add something specific from what the business knows, in the voice of a helpful expert. Never pitch, never include a link, never claim a figure that is not in the digest. why: one line on why this one is worth joining.',
      targets.length ? '' : 'There are no conversations: return an empty list.',
      ...targets.map((target) => `- ${target.id} | ${target.where} | ${target.title} | ${(target.summary || target.snippet || '').slice(0, 300)}`),
    ].join('\n');
  },
  finish: (data, values, context) => (values.post ? commentSections.finish(data, values, context) : finishDiscussions(data, values, context)),
  title: (values) => (values.post ? commentSections.title(values) : `Conversations to join: ${values.topic || 'brand topics'}`),
};

// ---------------------------------------------------------------------------------------------------
// Story Builder (structured: frames)

export const STORY_PLATFORMS = ['instagram', 'facebook'];
export const STORY_GOALS = ['DMs and leads', 'Engagement (votes and replies)', 'Send people to a new post or reel', 'Launch or offer', 'Behind the scenes', 'Teach one thing'];

/** The interactive stickers each platform's Stories really have. */
export const STICKERS = {
  instagram: ['Poll', 'Quiz', 'Question', 'Emoji slider', 'Countdown', 'Link', 'Mention'],
  facebook: ['Poll', 'Question', 'Link', 'Mention'],
};

export const storySchema = object({
  title: STR,
  frames: list(object({ type: STR, visual: STR, text: STR, sticker: STR, stickerContent: STR, note: STR })),
  highlight: object({ name: STR, cover: STR }),
  dmFollowup: STR,
  postTime: STR,
});

const wordCount = (text) => String(text ?? '').trim().split(/\s+/).filter(Boolean).length;

/** Instagram cuts Highlight names at 15 characters: cut at a word instead of mid-word. Pure. */
export function highlightName(value) {
  const name = String(value ?? '').trim();
  if (name.length <= 15) return name;
  const cut = name.slice(0, 16).replace(/\s+\S*$/, '').trim();
  return cut || name.slice(0, 15);
}

/** Code's pass over a story plan: the frame count asked for, real stickers only, limits counted. Pure. */
export function finishStories(data, values) {
  const allowed = STICKERS[values.platform] ?? [];
  const frames = (data.frames ?? []).slice(0, Number(values.frames)).map((frame, index) => {
    const asked = String(frame?.sticker ?? '').trim();
    const sticker = allowed.find((name) => name.toLowerCase() === asked.toLowerCase()) ?? 'None';
    const text = String(frame?.text ?? '').trim();
    return {
      n: index + 1,
      type: String(frame?.type ?? 'Photo').trim() || 'Photo',
      visual: String(frame?.visual ?? '').trim(),
      text,
      words: wordCount(text),
      tooLong: wordCount(text) > 12,
      sticker,
      stickerContent: sticker === 'None' ? '' : String(frame?.stickerContent ?? '').trim(),
      // Said, not silently dropped: the model asked for a sticker this platform does not have
      unsupported: asked && asked.toLowerCase() !== 'none' && sticker === 'None' ? `${platformName(values.platform)} Stories have no "${asked}" sticker.` : null,
      note: String(frame?.note ?? '').trim(),
    };
  });
  const dm = String(data.dmFollowup ?? '').trim();
  return {
    title: String(data.title ?? '').trim(),
    platform: values.platform,
    frames,
    short: frames.length < Number(values.frames) ? `Asked for ${values.frames} frames; ${frames.length} came back.` : null,
    hasSticker: frames.some((frame) => frame.sticker !== 'None'),
    highlight: { name: highlightName(data.highlight?.name), cover: String(data.highlight?.cover ?? '').trim() },
    dmFollowup: { text: dm, tells: humanTells(dm) },
    postTime: String(data.postTime ?? '').trim(),
  };
}

export const storyBuilderTool = {
  id: 'stories',
  group: 'Create',
  name: 'Story Builder',
  job: 'Plans a frame-by-frame Story for Instagram or Facebook, with interactive stickers that start conversations, a Highlight to save it to, and the DM to send everyone who replies.',
  writes: true,
  fields: [
    { key: 'platform', label: 'Where', kind: 'platform', options: STORY_PLATFORMS, default: 'instagram' },
    persona,
    { key: 'topic', label: 'What is the story about?', kind: 'textarea', required: true },
    { key: 'goal', label: 'Goal', kind: 'select', options: STORY_GOALS, default: STORY_GOALS[0] },
    { key: 'frames', label: 'Number of frames', kind: 'select', options: ['3', '5', '7'], default: '5' },
    { key: 'link', label: 'Link sticker goes to (optional)', kind: 'text', placeholder: 'e.g. a landing page or WhatsApp chat link' },
  ],
  schema: storySchema,
  prompt: (values, context) =>
    [
      context.digest,
      '',
      `# Task: a ${values.frames}-frame ${platformName(values.platform)} Story`,
      `Audience: ${values.segment || 'the brand\'s main audience'}. Topic: ${values.topic}. Goal: ${values.goal}. Link destination: ${values.link || 'none given; suggest one'}.`,
      `Frame 1 must stop the tap-through. Use at least one interactive sticker ${platformName(values.platform)} Stories actually have (${STICKERS[values.platform].join(', ')}), and end on one clear action. Put any required disclosure on the last frame.`,
      'Each frame: type (Photo, Video, Text or Boomerang), what is on screen, on-screen text of 12 words or fewer, the sticker ("None" if none) and its question and options, and a note on why the frame is there and what to do with responses.',
      'Also: a Highlight to save it to (name of 15 characters or fewer, and a cover idea), the DM to send people who vote, reply or react, and when to post as a starting point to test.',
    ].join('\n'),
  finish: finishStories,
  // M10: the answer becomes ideas in the plan, not text to copy
  actions: [{ id: 'addIdeas', label: 'Add to the plan' }],
  title: (values) => `${platformName(values.platform)} Story (${values.frames} frames) · ${values.topic.slice(0, 50)}`,
};
