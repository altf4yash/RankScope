import { parseBlocks } from '../pipeline/markdownBlocks.js';

/**
 * Maps a generated draft onto the website's `Article` shape
 * (`tommyandfurry-new-frontend/src/data/blog/types.ts`).
 *
 * The two designs already agree on the important things, because both were built around the same
 * AEO rules: their `summary` is "answer-first lines answer engines lift", which is our
 * `keyTakeaways`; their per-section shape wants a direct answer under each heading, which is our
 * `directAnswer`. So this is mostly a rename, plus turning our markdown bodies into their block union.
 *
 * Pure. Anything a person must decide is not guessed — it comes back in `warnings` so the publish
 * preview and the PR body can say so out loud.
 */

/** Their union: h2 | h3 | p | ul | ol | note | table. Nothing else renders. */
const HEADING_LEVEL_H3 = 3;

/**
 * Their renderer understands exactly two inline marks: `**bold**` and `[label](/path)`. Anything else
 * would print literally on the page, so italics and code spans are flattened to plain text rather
 * than shipped as stray asterisks and backticks.
 */
export function normalizeInline(text) {
  return String(text ?? '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(^|\W)\*([^*\n]+)\*(?!\*)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

const para = (text) => ({ type: 'p', text: normalizeInline(text) });

/** Neutral parser blocks -> their ArticleBlock union. */
function toArticleBlocks(markdown, { caption = '' } = {}) {
  return parseBlocks(markdown).map((block) => {
    switch (block.kind) {
      case 'heading':
        return block.level >= HEADING_LEVEL_H3
          ? { type: 'h3', text: normalizeInline(block.text) }
          : { type: 'h2', text: normalizeInline(block.text) };
      case 'ul':
      case 'ol':
        return { type: block.kind, items: block.items.map(normalizeInline) };
      case 'table':
        return {
          type: 'table',
          caption: normalizeInline(caption),
          head: block.head.map(normalizeInline),
          rows: block.rows.map((row) => row.map(normalizeInline)),
        };
      // They have no plain blockquote; a pulled-out quote is closest to an untitled note
      case 'quote':
        return { type: 'note', tone: 'tip', title: 'Worth knowing', text: normalizeInline(block.text) };
      default:
        return para(block.text);
    }
  });
}

/**
 * The website's `ArticleTopic` is a closed union, but the site sells eleven categories, so a mapping
 * is unavoidable.
 *
 * `site.publish.topicMap` is the real answer — the `publish` JSON column has existed since Phase 6
 * for exactly this. These patterns are only the fallback for a site with nothing configured, so the
 * first publish is not blocked on setting config. Anything unmapped lands on `defaultTopic` and the
 * caller is warned: silently filing a pet-insurance guide under "Insurance basics" would be wrong,
 * and invisible.
 *
 * @param {string} category
 * @param {{topicMap?:Record<string,string>, defaultTopic?:string}} [publish]
 */
const TOPIC_RULES = [
  [/motor|car|bike|vehicle|two.?wheeler/i, 'motor'],
  [/health|medical|mediclaim|hospital/i, 'health'],
  [/\blife\b|term insurance|ulip/i, 'life'],
  [/\bpet\b|\bdog\b|\bcat\b/i, 'pet'],
];

export function topicFor(category, publish = {}) {
  const text = String(category ?? '').trim();
  const fallback = publish.defaultTopic ?? 'basics';
  if (!text) return { topic: fallback, exact: false };

  // Configured map wins, matched case-insensitively so "Pet" and "pet" behave the same
  const entry = Object.entries(publish.topicMap ?? {}).find(([key]) => key.toLowerCase() === text.toLowerCase());
  if (entry) return { topic: entry[1], exact: true };

  for (const [pattern, topic] of TOPIC_RULES) if (pattern.test(text)) return { topic, exact: true };
  return { topic: fallback, exact: false };
}

/**
 * The cover image. Served from the website's `public/` folder, so it is a plain path string rather
 * than a Vite asset import — which is what their `cover.src: string` already is at build time, so
 * nothing on their side changes.
 */
export function coverFor({ topic, title, cover, publish = {} }) {
  if (cover?.src) return { cover, isDefault: false };
  const src = publish.coversByTopic?.[topic] ?? publish.defaultCover ?? null;
  return src ? { cover: { src, alt: title }, isDefault: true } : { cover: null, isDefault: true };
}

const today = () => new Date().toISOString().slice(0, 10);

const slugify = (value) =>
  String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');

// Their `description` doubles as the meta description and the card blurb
const DESCRIPTION_MIN = 120;
const DESCRIPTION_MAX = 160;

/**
 * @param {object} draft   a stored draft (`content`, `brief`, `title`)
 * @param {object} options `{ cover, author, publishedAt }`
 * @returns {{ article: object, warnings: string[] }}
 */
export function toArticle(draft, { cover = null, publishedAt = today(), publish = {} } = {}) {
  const content = draft.content ?? {};
  const brief = draft.brief ?? {};
  const warnings = [];

  const body = [];
  if (content.intro) body.push(...toArticleBlocks(content.intro));

  for (const section of content.sections ?? []) {
    if (section.heading) body.push({ type: 'h2', text: normalizeInline(section.heading) });
    // The answer-first block, which is what both their design and our AEO rules are built around
    if (section.directAnswer) body.push(para(section.directAnswer));
    if (section.body) body.push(...toArticleBlocks(section.body));
    if (section.table?.trim()) body.push(...toArticleBlocks(section.table, { caption: section.heading }));
    for (const sub of section.subheadings ?? []) {
      if (sub.heading) body.push({ type: 'h3', text: normalizeInline(sub.heading) });
      if (sub.body) body.push(...toArticleBlocks(sub.body));
    }
  }

  if (content.steps?.length) {
    body.push({ type: 'h2', text: 'Step by step' });
    content.steps.forEach((step, index) => {
      body.push({ type: 'h3', text: `${index + 1}. ${normalizeInline(step.heading)}` });
      if (step.body) body.push(...toArticleBlocks(step.body));
    });
  }

  if (content.conclusion) body.push(...toArticleBlocks(content.conclusion));

  // Real outbound links to what the copy cites. Their renderer opens an http href as a normal link,
  // so this survives as actual citations rather than as a list of bare strings.
  const sources = (content.sources ?? []).filter((source) => source?.url);
  if (sources.length) {
    body.push({ type: 'h2', text: 'Sources' });
    body.push({ type: 'ul', items: sources.map((s) => `[${normalizeInline(s.title || s.url)}](${s.url})`) });
  }

  const title = normalizeInline(content.h1 || content.title || draft.title);
  const category = brief.evidence?.category ?? brief.pageType ?? draft.topic;
  const { topic, exact } = topicFor(category, publish);
  if (!exact) {
    warnings.push(
      `topic fell back to "${topic}" because "${category ?? 'uncategorised'}" is not in this site's ` +
        'topicMap — add it to the site\'s publish config, or set the topic by hand before publishing',
    );
  }

  const description = normalizeInline(content.metaDescription);
  if (description.length < DESCRIPTION_MIN || description.length > DESCRIPTION_MAX) {
    warnings.push(`description is ${description.length} characters; their type wants ${DESCRIPTION_MIN}–${DESCRIPTION_MAX}`);
  }

  const resolved = coverFor({ topic, title, cover, publish });
  if (!resolved.cover) {
    warnings.push('no cover image and no default configured — set publish.defaultCover, or the article page renders a broken image');
  } else if (resolved.isDefault) {
    warnings.push(`using the default cover for "${topic}" (${resolved.cover.src}) — swap in a real image when there is one`);
  }

  if (content.placeholders?.length) {
    warnings.push(`${content.placeholders.length} unresolved placeholder(s) in the copy: ${content.placeholders.join('; ')}`);
  }

  const article = {
    slug: slugify(content.slug || content.title || draft.title),
    title,
    description,
    topic,
    ...(brief.evidence?.category ? { category: String(brief.evidence.category).toLowerCase() } : {}),
    publishedAt,
    updatedAt: publishedAt,
    cover: resolved.cover ?? { src: '', alt: title },
    keywords: (brief.keywords ?? []).map(normalizeInline).filter(Boolean),
    summary: (content.keyTakeaways ?? []).map(normalizeInline).filter(Boolean),
    body,
    faqs: (content.faq ?? [])
      .filter((item) => item?.question && item?.answer)
      .map((item) => ({ q: normalizeInline(item.question), a: normalizeInline(item.answer) })),
  };

  if (!article.summary.length) warnings.push('no summary lines — their "In short" box will be empty');
  if (!article.faqs.length) warnings.push('no FAQs — the page will carry no FAQPage structured data');

  return { article, warnings };
}
