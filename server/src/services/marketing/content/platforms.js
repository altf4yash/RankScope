/**
 * The platform registry: what one piece of content looks like on each platform. Pure data + pure
 * helpers.
 *
 * One engine writes every format; what differs per platform lives here, once — the JSON shape the
 * model must return, the rules it is told, the limits the quality check enforces, the media a person
 * must shoot or design, and how the piece renders as copy. Adding a platform is adding an entry, not a
 * generator.
 *
 * `route: 'draft'` means the piece is long-form and goes through the existing drafts pipeline (scored
 * by the SEO/AEO/GEO page rules and published through the content API) instead of being stored as a
 * social item.
 */

// ---------------------------------------------------------------------------------------------------
// Shared schema pieces. Every key is required (OpenAI strict mode); "empty" is an empty string or list.

const STR = { type: 'string' };
const STRINGS = { type: 'array', items: STR };

const MEDIA = {
  type: 'array',
  description: 'What a person must shoot or design for this piece',
  items: {
    type: 'object',
    properties: {
      type: { type: 'string', description: 'image, video, graphic, thumbnail or slide' },
      description: { type: 'string', description: 'What it shows, specific enough to brief a designer' },
      aspectRatio: STR,
      altText: { type: 'string', description: 'Alt text for accessibility' },
      search: { type: 'string', description: 'Two or three plain words to find it in a stock photo library: the subject only, e.g. "woman laptop kitchen", "dog owner sofa"' },
      photo: {
        type: 'string',
        description:
          'For an image: one sentence for a camera, used to make it with an AI photo model. Show what this post is about, in a real place that fits it, a simple background. When the post is about an animal, the animal on its own, happy and looking at the camera, with no person (a person holding or touching an animal comes out with extra hands), e.g. "A happy golden retriever lying on a sofa in a sunlit living room". Otherwise one warm moment with one or two people, the emotion named (relief, joy, trust), e.g. "A calm advisor explaining a plan to a reassured customer across an office desk". Nothing that carries words (documents, screens, signs, logos), no crowds. Empty for a video.',
      },
    },
    required: ['type', 'description', 'aspectRatio', 'altText', 'search', 'photo'],
  },
};

const PLACEHOLDERS = {
  type: 'array',
  items: {
    type: 'object',
    properties: { id: STR, label: STR, hint: STR },
    required: ['id', 'label', 'hint'],
  },
};

const SLIDES = {
  type: 'array',
  items: { type: 'object', properties: { heading: STR, body: STR }, required: ['heading', 'body'] },
};

const SCENES = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      seconds: { type: 'number', description: 'How long this scene runs' },
      visual: { type: 'string', description: 'What is on screen' },
      voiceover: STR,
      onScreenText: { type: 'string', description: 'At most 8 words' },
      search: { type: 'string', description: 'Two or three plain words to find footage for it in a stock video library: the subject only, e.g. "doctor talking patient", "vet examining puppy"' },
      photo: {
        type: 'string',
        description:
          'One sentence for a camera, used to make this scene as an AI photo when no stock footage fits: the moment this line of the voiceover is about, in a real place that fits the line. An animal on its own with no person (a person touching an animal comes out with extra hands); otherwise one or two people, the emotion named. Nothing that carries words (documents, screens, signs). E.g. "A beagle resting on a vet clinic table" or "A worried young man sitting alone at his kitchen table late at night".',
      },
    },
    required: ['seconds', 'visual', 'voiceover', 'onScreenText', 'search', 'photo'],
  },
};

const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties) });

// ---------------------------------------------------------------------------------------------------
// Rendering helpers

const tags = (list) => (list ?? []).filter(Boolean).map((tag) => `#${String(tag).replace(/^#+/, '')}`).join(' ');
const join = (...parts) => parts.flat().filter((part) => part != null && String(part).trim()).join('\n\n');
const totalSeconds = (scenes) => (scenes ?? []).reduce((sum, scene) => sum + (Number(scene.seconds) || 0), 0);

// ---------------------------------------------------------------------------------------------------
// Builders for the shapes several platforms share

const VOICE_BEATS = [
  'Write for someone scrolling: the first line has to stop the thumb on its own.',
  'One idea per piece. Say something specific to this business; a line any competitor could post is filler.',
  // Found in the first live run: captions ended on the call to action, then `cta` added it again
  'The call to action goes in `cta` only. Do not also end the caption or body with it: it is shown once, after them.',
];

function captionPost({ platform, format = 'post', label, max, recommended, hashtags, aspect, rules, captionKey = 'caption' }) {
  return {
    platform,
    format,
    label,
    route: 'social',
    aspect,
    limits: { text: max, recommendedText: recommended, hashtags },
    disclaimerField: captionKey,
    rules: [...VOICE_BEATS, ...rules],
    schema: object({ [captionKey]: STR, cta: STR, hashtags: STRINGS, media: MEDIA, placeholders: PLACEHOLDERS }),
    fields: [
      { key: captionKey, label: 'Caption', kind: 'textarea' },
      { key: 'cta', label: 'Call to action', kind: 'text' },
      { key: 'hashtags', label: 'Hashtags', kind: 'hashtags' },
    ],
    textOf: (body) => join(body[captionKey], body.cta, tags(body.hashtags)),
    checkText: (body) => join(body[captionKey], body.cta, tags(body.hashtags)),
  };
}

function carousel({ platform, label, slides, hashtags, aspect, rules }) {
  return {
    platform,
    format: 'carousel',
    label,
    route: 'social',
    aspect,
    limits: { text: 2200, recommendedText: 600, hashtags, slides },
    disclaimerField: 'caption',
    rules: [
      ...VOICE_BEATS,
      `${slides[0]}–${slides[1]} slides. Slide 1 puts the hook in its heading (at most 10 words; its body may be empty). One idea per slide in at most 30 words. The last slide is the call to action.`,
      'The caption sums the carousel up in two or three lines and repeats the call to action.',
      ...rules,
    ],
    schema: object({ slides: SLIDES, caption: STR, cta: STR, hashtags: STRINGS, media: MEDIA, placeholders: PLACEHOLDERS }),
    fields: [
      { key: 'slides', label: 'Slides', kind: 'slides' },
      { key: 'caption', label: 'Caption', kind: 'textarea' },
      { key: 'cta', label: 'Call to action', kind: 'text' },
      { key: 'hashtags', label: 'Hashtags', kind: 'hashtags' },
    ],
    textOf: (body) =>
      join(
        (body.slides ?? []).map((slide, index) => `Slide ${index + 1}: ${slide.heading}${slide.body ? `\n${slide.body}` : ''}`),
        body.caption,
        body.cta,
        tags(body.hashtags),
      ),
    checkText: (body) => join(body.caption, body.cta, tags(body.hashtags)),
  };
}

function shortVideo({ platform, format, label, seconds, hashtags, rules = [], withTitle = false }) {
  return {
    platform,
    format,
    label,
    route: 'social',
    aspect: '9:16',
    limits: { text: 2200, recommendedText: 300, hashtags, seconds, title: withTitle ? 100 : null },
    disclaimerField: 'caption',
    rules: [
      `A vertical video of at most ${seconds} seconds in total. The hook lands in the first 3 seconds, spoken and on screen.`,
      'Scenes of 2–6 seconds. On-screen text of at most 8 words, readable with the sound off. End on the call to action.',
      'Describe what is filmed in `visual` concretely enough to shoot it; do not script stock footage clichés.',
      ...rules,
    ],
    schema: object({
      ...(withTitle ? { title: STR } : {}),
      hook: STR,
      scenes: SCENES,
      caption: STR,
      cta: STR,
      hashtags: STRINGS,
      media: MEDIA,
      placeholders: PLACEHOLDERS,
    }),
    fields: [
      ...(withTitle ? [{ key: 'title', label: 'Title', kind: 'text' }] : []),
      { key: 'hook', label: 'Hook (first 3 seconds)', kind: 'text' },
      { key: 'scenes', label: 'Scenes', kind: 'scenes' },
      { key: 'caption', label: 'Caption', kind: 'textarea' },
      { key: 'cta', label: 'Call to action', kind: 'text' },
      { key: 'hashtags', label: 'Hashtags', kind: 'hashtags' },
    ],
    textOf: (body) =>
      join(
        body.title,
        `Hook: ${body.hook ?? ''}`,
        (body.scenes ?? []).map(
          (scene, index) =>
            `${index + 1}. (${scene.seconds}s) ${scene.visual}${scene.voiceover ? `\n   VO: ${scene.voiceover}` : ''}${scene.onScreenText ? `\n   On screen: ${scene.onScreenText}` : ''}`,
        ),
        body.caption,
        body.cta,
        tags(body.hashtags),
      ),
    // Length limits apply to the caption that is posted; the spoken script is still reviewed for
    // compliance through `textOf`, and its length is judged in seconds instead
    checkText: (body) => join(body.caption, body.cta, tags(body.hashtags)),
    seconds: (body) => totalSeconds(body.scenes),
  };
}

function story({ platform, label }) {
  return {
    platform,
    format: 'story',
    label,
    route: 'social',
    aspect: '9:16',
    // Across all frames: 3–5 frames of one short line each is ~250–450 characters
    limits: { text: 900, recommendedText: 450, hashtags: [0, 3], frames: [3, 5] },
    disclaimerField: 'footnote',
    rules: [
      '3–5 frames, one short line each. Suggest one interactive sticker (poll, question or quiz) where it fits.',
      'The last frame carries the call to action.',
    ],
    schema: object({
      frames: { type: 'array', items: object({ text: STR, visual: STR }) },
      sticker: STR,
      footnote: { type: 'string', description: 'Small print on the last frame, or empty' },
      cta: STR,
      hashtags: STRINGS,
      media: MEDIA,
      placeholders: PLACEHOLDERS,
    }),
    fields: [
      { key: 'frames', label: 'Frames', kind: 'frames' },
      { key: 'sticker', label: 'Sticker', kind: 'text' },
      { key: 'footnote', label: 'Small print', kind: 'text' },
      { key: 'cta', label: 'Call to action', kind: 'text' },
    ],
    textOf: (body) =>
      join(
        (body.frames ?? []).map((frame, index) => `Frame ${index + 1}: ${frame.text}${frame.visual ? ` [${frame.visual}]` : ''}`),
        body.sticker && `Sticker: ${body.sticker}`,
        body.footnote,
        body.cta,
      ),
    checkText: (body) => join((body.frames ?? []).map((frame) => frame.text), body.footnote, body.cta),
  };
}

// ---------------------------------------------------------------------------------------------------
// The registry

const SPECS = [
  captionPost({
    platform: 'facebook',
    label: 'Facebook post',
    max: 63206,
    recommended: 600,
    hashtags: [0, 3],
    aspect: '1.91:1 or 4:5',
    captionKey: 'text',
    rules: ['40–120 words, conversational. 0–3 hashtags at most; Facebook does not reward more.'],
  }),
  carousel({ platform: 'facebook', label: 'Facebook carousel', slides: [3, 10], hashtags: [0, 3], aspect: '1:1', rules: [] }),
  shortVideo({ platform: 'facebook', format: 'reel', label: 'Facebook Reel', seconds: 90, hashtags: [0, 5] }),
  story({ platform: 'facebook', label: 'Facebook Story' }),
  shortVideo({ platform: 'facebook', format: 'video', label: 'Facebook video', seconds: 180, hashtags: [0, 3], withTitle: true }),

  captionPost({
    platform: 'instagram',
    label: 'Instagram post',
    max: 2200,
    recommended: 900,
    hashtags: [3, 8],
    aspect: '4:5',
    rules: [
      'The first 125 characters carry the hook: Instagram cuts the caption there.',
      'Short paragraphs with line breaks. Links are not clickable in captions, so point to the link in bio.',
      '3–8 specific hashtags at the end, never generic ones like #insurance or #love.',
    ],
  }),
  carousel({ platform: 'instagram', label: 'Instagram carousel', slides: [5, 10], hashtags: [3, 8], aspect: '4:5', rules: ['Links are not clickable in captions; point to the link in bio.'] }),
  shortVideo({ platform: 'instagram', format: 'reel', label: 'Instagram Reel', seconds: 90, hashtags: [3, 8] }),
  story({ platform: 'instagram', label: 'Instagram Story' }),

  {
    platform: 'linkedin',
    format: 'post',
    label: 'LinkedIn post',
    route: 'social',
    aspect: '1.91:1 or 1:1',
    limits: { text: 3000, recommendedText: 1300, hashtags: [3, 5], hook: 210 },
    disclaimerField: 'body',
    rules: [
      'The hook is the first 1–2 lines and at most 210 characters: LinkedIn hides the rest behind "see more".',
      'No hashtags, emoji or link in the hook. One idea per short paragraph, blank lines between them.',
      'The body continues from the hook; it is shown right after it, so never restate the hook in the body.',
      'Exactly one call to action at the end: a real question or a specific next step. 3–5 niche hashtags.',
      'Do not open by announcing the post ("I am excited to share").',
    ],
    schema: object({ hook: STR, body: STR, cta: STR, hashtags: STRINGS, media: MEDIA, placeholders: PLACEHOLDERS }),
    fields: [
      { key: 'hook', label: 'Hook (above "see more")', kind: 'textarea' },
      { key: 'body', label: 'Body', kind: 'textarea' },
      { key: 'cta', label: 'Call to action', kind: 'text' },
      { key: 'hashtags', label: 'Hashtags', kind: 'hashtags' },
    ],
    textOf: (body) => join(body.hook, body.body, body.cta, tags(body.hashtags)),
    checkText: (body) => join(body.hook, body.body, body.cta, tags(body.hashtags)),
  },
  carousel({
    platform: 'linkedin',
    label: 'LinkedIn document carousel',
    slides: [6, 12],
    hashtags: [3, 5],
    aspect: '4:5',
    rules: ['It is uploaded as a PDF document, so each slide must stand on its own when read silently.'],
  }),
  {
    platform: 'linkedin',
    format: 'article',
    label: 'LinkedIn article',
    route: 'social',
    aspect: '1.91:1',
    limits: { text: 12000, recommendedText: 7000, hashtags: [3, 5], title: 100 },
    disclaimerField: 'conclusion',
    rules: [
      '600–1000 words, with a headline and 3–5 sections under plain subheadings.',
      'Open with the answer or the claim, not a warm-up. End with one call to action.',
    ],
    schema: object({
      title: STR,
      intro: STR,
      sections: { type: 'array', items: object({ heading: STR, body: STR }) },
      conclusion: STR,
      cta: STR,
      hashtags: STRINGS,
      media: MEDIA,
      placeholders: PLACEHOLDERS,
    }),
    fields: [
      { key: 'title', label: 'Headline', kind: 'text' },
      { key: 'intro', label: 'Opening', kind: 'textarea' },
      { key: 'sections', label: 'Sections', kind: 'sections' },
      { key: 'conclusion', label: 'Close', kind: 'textarea' },
      { key: 'cta', label: 'Call to action', kind: 'text' },
      { key: 'hashtags', label: 'Hashtags', kind: 'hashtags' },
    ],
    textOf: (body) =>
      join(`# ${body.title ?? ''}`, body.intro, (body.sections ?? []).map((section) => `## ${section.heading}\n\n${section.body}`), body.conclusion, body.cta, tags(body.hashtags)),
    checkText: (body) => join(body.title, body.intro, (body.sections ?? []).map((section) => section.body), body.conclusion, body.cta),
  },
  shortVideo({ platform: 'linkedin', format: 'video', label: 'LinkedIn video', seconds: 90, hashtags: [3, 5] }),

  {
    platform: 'youtube',
    format: 'video',
    label: 'YouTube video',
    route: 'social',
    aspect: '16:9',
    limits: { text: 5000, recommendedText: 2000, hashtags: [0, 3], title: 100, tags: [8, 15] },
    disclaimerField: 'description',
    rules: [
      'Five title options, each at most 60 characters, the keyword early. A 0–15 second hook that states the payoff.',
      'Chapters with timestamps starting at 0:00, each with the script for that chapter and the b-roll to film.',
      'The first two lines of the description carry the value (they show before "more"); then the chapters.',
      '8–15 specific tags. Describe the thumbnail in media: at most 4 words of text on it.',
    ],
    schema: object({
      titles: STRINGS,
      hook: STR,
      chapters: { type: 'array', items: object({ time: STR, heading: STR, script: STR, broll: STR, search: { type: 'string', description: 'Two or three plain words to find the b-roll in a stock video library' } }) },
      description: STR,
      tags: STRINGS,
      cta: STR,
      hashtags: STRINGS,
      media: MEDIA,
      placeholders: PLACEHOLDERS,
    }),
    fields: [
      { key: 'titles', label: 'Title options', kind: 'list' },
      { key: 'hook', label: 'Hook (0–15s)', kind: 'textarea' },
      { key: 'chapters', label: 'Chapters', kind: 'chapters' },
      { key: 'description', label: 'Description', kind: 'textarea' },
      { key: 'tags', label: 'Tags', kind: 'list' },
      { key: 'cta', label: 'Call to action', kind: 'text' },
    ],
    textOf: (body) =>
      join(
        (body.titles ?? []).map((title, index) => `Title ${index + 1}: ${title}`),
        `Hook: ${body.hook ?? ''}`,
        (body.chapters ?? []).map((chapter) => `${chapter.time} ${chapter.heading}\n${chapter.script}${chapter.broll ? `\nB-roll: ${chapter.broll}` : ''}`),
        body.description,
        body.tags?.length ? `Tags: ${body.tags.join(', ')}` : null,
        body.cta,
      ),
    checkText: (body) => join(body.titles, body.hook, (body.chapters ?? []).map((chapter) => chapter.script), body.description, body.cta),
  },
  shortVideo({ platform: 'youtube', format: 'short', label: 'YouTube Short', seconds: 60, hashtags: [1, 3], withTitle: true }),

  {
    platform: 'x',
    format: 'post',
    label: 'X post',
    route: 'social',
    aspect: '16:9',
    limits: { text: 280, recommendedText: 240, hashtags: [0, 2], thread: 5 },
    disclaimerField: 'thread',
    rules: [
      'The post stands alone in at most 280 characters, hashtags included. 0–2 hashtags.',
      'Add a thread of up to 4 follow-up posts only when the point needs it; each also at most 280 characters.',
    ],
    schema: object({ text: STR, thread: STRINGS, cta: STR, hashtags: STRINGS, media: MEDIA, placeholders: PLACEHOLDERS }),
    fields: [
      { key: 'text', label: 'Post', kind: 'textarea' },
      { key: 'thread', label: 'Thread (one post per line)', kind: 'list' },
      { key: 'hashtags', label: 'Hashtags', kind: 'hashtags' },
    ],
    textOf: (body) => join(join(body.text, tags(body.hashtags)), (body.thread ?? []).map((post, index) => `${index + 2}/ ${post}`)),
    // The limit applies to the first post as it would be posted
    checkText: (body) => join(body.text, tags(body.hashtags)),
  },
  shortVideo({ platform: 'x', format: 'video', label: 'X video', seconds: 60, hashtags: [0, 2] }),

  {
    platform: 'google_business',
    format: 'post',
    label: 'Google Business Profile post',
    route: 'social',
    aspect: '4:3',
    limits: { text: 1500, recommendedText: 600, hashtags: [0, 0] },
    disclaimerField: 'text',
    rules: [
      '100–300 words. Lead with what is useful to someone searching for this business nearby.',
      'No phone numbers in the text (Google rejects them; use the button). No hashtags.',
      '`button` is one of BOOK, ORDER, SHOP, LEARN_MORE, SIGN_UP, CALL.',
    ],
    schema: object({ text: STR, button: STR, cta: STR, hashtags: STRINGS, media: MEDIA, placeholders: PLACEHOLDERS }),
    fields: [
      { key: 'text', label: 'Post', kind: 'textarea' },
      { key: 'button', label: 'Button', kind: 'text' },
      { key: 'cta', label: 'Call to action', kind: 'text' },
    ],
    textOf: (body) => join(body.text, body.cta, body.button && `[${body.button}]`),
    checkText: (body) => join(body.text, body.cta),
  },

  {
    platform: 'website',
    format: 'page',
    label: 'Landing page',
    route: 'social',
    aspect: '16:9',
    limits: { text: 30000, recommendedText: 12000, hashtags: [0, 0], title: 60, metaDescription: [120, 160] },
    disclaimerField: 'disclaimers',
    scored: true,
    rules: [
      'A landing page for one offer and one action. Headline states the outcome; subheadline says for whom.',
      'Benefit sections as questions a buyer asks, each answered in its first 40–60 words, then detail.',
      'Testimonials, ratings, prices and partner names only as [[tokens]]: never invent them.',
      'An FAQ of 4–6 real objections. One call to action, repeated at the end.',
      '`title` is the meta title (at most 60 characters); `metaDescription` is 120–160 characters.',
    ],
    schema: object({
      title: STR,
      metaDescription: STR,
      slug: STR,
      h1: STR,
      subheadline: STR,
      intro: STR,
      sections: { type: 'array', items: object({ heading: STR, directAnswer: STR, body: STR }) },
      faq: { type: 'array', items: object({ question: STR, answer: STR }) },
      cta: STR,
      conclusion: STR,
      disclaimers: STR,
      hashtags: STRINGS,
      media: MEDIA,
      placeholders: PLACEHOLDERS,
    }),
    fields: [
      { key: 'h1', label: 'Headline', kind: 'text' },
      { key: 'subheadline', label: 'Subheadline', kind: 'text' },
      { key: 'intro', label: 'Opening', kind: 'textarea' },
      { key: 'sections', label: 'Sections', kind: 'sections' },
      { key: 'faq', label: 'FAQ', kind: 'faq' },
      { key: 'cta', label: 'Call to action', kind: 'text' },
      { key: 'conclusion', label: 'Close', kind: 'textarea' },
      { key: 'disclaimers', label: 'Disclaimers', kind: 'textarea' },
      { key: 'title', label: 'Meta title', kind: 'text' },
      { key: 'metaDescription', label: 'Meta description', kind: 'textarea' },
    ],
    textOf: (body) =>
      join(
        `# ${body.h1 ?? ''}`,
        body.subheadline,
        body.intro,
        (body.sections ?? []).map((section) => `## ${section.heading}\n\n${section.directAnswer}\n\n${section.body}`),
        body.faq?.length ? ['## FAQ', ...body.faq.map((item) => `**${item.question}**\n${item.answer}`)] : null,
        body.cta && `**${body.cta}**`,
        body.conclusion,
        body.disclaimers,
      ),
    checkText: (body) =>
      join(body.h1, body.subheadline, body.intro, (body.sections ?? []).map((s) => [s.directAnswer, s.body]), (body.faq ?? []).map((f) => f.answer), body.cta, body.conclusion, body.disclaimers),
  },

  // Long-form articles go through the existing drafts pipeline
  { platform: 'blog', format: 'article', label: 'Blog article', route: 'draft', aspect: '16:9', limits: {}, rules: [], fields: [] },
  { platform: 'website', format: 'article', label: 'Website article', route: 'draft', aspect: '16:9', limits: {}, rules: [], fields: [] },
];

const BY_KEY = new Map(SPECS.map((spec) => [`${spec.platform}/${spec.format}`, spec]));

/** The spec for a platform and format, or null. */
export const specFor = (platform, format) => BY_KEY.get(`${platform}/${format}`) ?? null;

/** Every platform/format the engine can write, for the UI. */
export const listSpecs = () =>
  SPECS.map(({ platform, format, label, route, aspect, limits, fields }) => ({ platform, format, label, route, aspect, limits, fields }));

export { tags as hashtagLine, totalSeconds };
