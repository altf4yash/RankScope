import { specFor } from '../content/platforms.js';
import { sectionsTool } from './sections.js';
import { platformId, platformName, platformNames } from './style.js';
import { liveProfiles } from '../dashboard/collect.js';
import { gatherKeywords } from '../keywords/index.js';
import { checkProfile, FACT_FIELDS, fitField, liveValues, PROFILE_PLATFORMS, profileUrl } from '../profiles/platforms.js';

/**
 * Toolkit: Keyword Mapper and Social Profile SEO (which absorbed the Profile Optimizer in M10: it reads the
 * live profiles instead of asking for a pasted bio). Profile Optimizer's spec stays for its stored runs.
 */

// ---------------------------------------------------------------------------------------------------
// Profile Optimizer

/** Profile field limits (characters), per platform: the name or headline field, and the bio or about. */
export const PROFILE_LIMITS = {
  instagram: { name: 30, bio: 150 },
  facebook: { name: 75, bio: 101 },
  linkedin: { name: 220, bio: 2600 },
  x: { name: 50, bio: 160 },
  youtube: { name: 100, bio: 1000 },
  google_business: { name: 100, bio: 750 },
};

export const PROFILE_GOALS = ['Get enquiries / DMs', 'Get followers', 'Drive website visits', 'Get partner sign-ups', 'Build authority'];

const isNameField = (label) => /\b(name|headline|title)\b/i.test(label ?? '');

export const profileOptimizerTool = sectionsTool({
  id: 'profile',
  group: 'Plan & grow',
  name: 'Profile Optimizer',
  job: 'Audits a bio, headline or channel description and rewrites it within the platform\'s limits, with a call to action that captures leads.',
  note: 'Character counts and limits are worked out by the app, not the AI.',
  fields: [
    { key: 'platform', label: 'Platform', kind: 'platform', default: 'instagram' },
    { key: 'current', label: 'Current bio / headline / about', kind: 'textarea', required: true },
    { key: 'goal', label: 'Main goal of the profile', kind: 'select', options: PROFILE_GOALS, default: PROFILE_GOALS[0] },
  ],
  task: (values) => {
    const limits = PROFILE_LIMITS[values.platform];
    return [
      `Optimise this ${platformName(values.platform)} profile. Goal: ${values.goal}.`,
      `Limits: the ${values.platform === 'linkedin' ? 'headline' : 'name field'} is ${limits.name} characters, the ${values.platform === 'linkedin' ? 'About section' : 'bio'} ${limits.bio}.`,
      'CURRENT TEXT:',
      '"""',
      values.current,
      '"""',
    ].join('\n');
  },
  sections: (values) => [
    'Audit: a table Check | Verdict (good, weak or missing) | Note, for: what you do, who it is for, proof, keywords, call to action, compliance disclosure, personality.',
    `Rewrites: 3 \`copy\` blocks labelled "Bio option 1" to "Bio option 3", each within ${PROFILE_LIMITS[values.platform].bio} characters.`,
    `${values.platform === 'linkedin' ? 'Headline' : 'Name field'}: 2 \`copy\` blocks labelled "${values.platform === 'linkedin' ? 'Headline' : 'Name field'} option 1" and "… option 2" that add a search keyword, each within ${PROFILE_LIMITS[values.platform].name} characters.`,
    'Also fix: bullets with one concrete suggestion each for the link in bio, highlights or featured section, pinned post, profile picture and banner, pointing to lead capture where it fits.',
  ],
  limitFor: (block, _section, values) => PROFILE_LIMITS[values.platform]?.[isNameField(block.label) ? 'name' : 'bio'] ?? null,
  title: (values) => `${platformName(values.platform)} profile · ${values.goal}`,
});

// ---------------------------------------------------------------------------------------------------
// Keyword Mapper

const INTENTS = ['discover', 'compare', 'buy', 'local', 'help'];

/** The writing pass: intent and placement per keyword, and hashtag sets. The keywords and numbers are code's. */
export const keywordWritingSchema = {
  type: 'object',
  properties: {
    keywords: { type: 'array', items: { type: 'object', properties: { keyword: { type: 'string' }, intent: { type: 'string' }, useIn: { type: 'string' } }, required: ['keyword', 'intent', 'useIn'] } },
    hashtags: { type: 'array', items: { type: 'object', properties: { platform: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } }, required: ['platform', 'tags'] } },
    youtubeTitle: { type: 'string' },
  },
  required: ['keywords', 'hashtags', 'youtubeTitle'],
};

/** Code's pass: measured keywords with the model's intent and placement; hashtag sets checked against each platform's range. Pure. */
export function finishKeywords(data, values, context = {}) {
  const measured = context.prepared?.keywords ?? [];
  const written = new Map((data?.keywords ?? []).map((row) => [String(row.keyword ?? '').toLowerCase().trim(), row]));
  const keywords = measured.map((row) => {
    const extra = written.get(row.keyword.toLowerCase().trim());
    const intent = INTENTS.find((entry) => entry === String(extra?.intent ?? '').toLowerCase().trim()) ?? null;
    return { ...row, intent, useIn: String(extra?.useIn ?? '').trim() || null };
  });
  const hashtags = (data?.hashtags ?? [])
    .map((row) => {
      const platform = platformId(row.platform);
      if (!platform || !values.platforms.includes(platform)) return null;
      const tags = [...new Set((row.tags ?? []).map((tag) => `#${String(tag).replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '')}`).filter((tag) => tag.length > 1))];
      const range = specFor(platform, 'post')?.limits?.hashtags ?? null;
      const kept = range ? tags.slice(0, range[1]) : tags;
      return { platform, label: platformName(platform), tags: kept, range, ok: !range || (kept.length >= range[0] && kept.length <= range[1]) };
    })
    .filter(Boolean);
  return {
    version: 2,
    focus: values.topic || null,
    sources: context.prepared?.sources ?? null,
    period: context.prepared?.period ?? null,
    keywords,
    hashtags,
    youtubeTitle: values.platforms.includes('youtube') ? String(data?.youtubeTitle ?? '').trim() || null : null,
  };
}

export const keywordMapperTool = {
  id: 'keywords',
  group: 'Plan & grow',
  name: 'Keyword Mapper',
  job: 'Lists the words your audience really uses, from your own data: Google searches you appear for (with impressions, position and the page that ranks), questions AI assistants are asked where you are not cited, and searches competitors win. Each gets its intent and where to use it, plus hashtag sets per platform. One click adds the top ones to the plan’s topics.',
  note: 'Every number is measured (Search Console, AI visibility, competitor crawls), never estimated.',
  writes: true,
  fields: [
    { key: 'topic', label: 'Focus (optional)', kind: 'text', placeholder: 'e.g. dog insurance', hint: 'Only keywords containing these words. Empty: everything.' },
    { key: 'platforms', label: 'Platforms', kind: 'platforms', default: ['instagram', 'youtube', 'linkedin'] },
    { key: 'languages', label: 'Languages', kind: 'text', default: 'English, Hinglish' },
  ],
  prepare: async (values, _context, site) => ({ ...(await gatherKeywords(site, { focus: values.topic ?? '' })), costUsd: null }),
  schema: keywordWritingSchema,
  prompt: (values, context) => {
    const keywords = (context.prepared?.keywords ?? []).slice(0, 40);
    return [
      context.digest,
      '',
      '# Task: what to do with these keywords',
      `Platforms: ${platformNames(values.platforms)}. Languages: ${values.languages || 'English'}.`,
      keywords.length ? '' : 'No measured keywords yet (no Search Console data, AI questions or gaps): base the hashtags on the brand digest and return an empty keyword list.',
      '1. keywords: for each keyword below, its intent (discover, compare, buy, local or help) and where to use it, in a few words (e.g. "Instagram bio and Reel captions", "YouTube title", "a blog FAQ").',
      `2. hashtags: one set per platform (${platformNames(values.platforms)}), from these keywords and the brand's topics, sized to the platform.`,
      values.platforms.includes('youtube') ? '3. youtubeTitle: one title formula using the top keyword.' : '3. youtubeTitle: "".',
      '',
      ...keywords.map((row) => `- ${row.keyword} (${row.source}${row.impressions ? `, ${row.impressions} impressions` : ''})`),
    ].join('\n');
  },
  finish: finishKeywords,
  actions: [{ id: 'addTopics', label: 'Add the top 10 to the plan’s topics' }],
  title: (values) => `Keywords${values.topic ? `: ${values.topic.slice(0, 60)}` : ''}`,
};

// ---------------------------------------------------------------------------------------------------
// Social Profile SEO

const SAME_AS = {
  facebook: 'https://www.facebook.com/[your-page]',
  instagram: 'https://www.instagram.com/[your-handle]',
  linkedin: 'https://www.linkedin.com/company/[your-company]',
  x: 'https://x.com/[your-handle]',
  youtube: 'https://www.youtube.com/@[your-channel]',
  google_business: 'https://g.page/[your-profile]',
};

/** A verified fact whose key looks like `kind` (phone, email, address…). Pure. */
const factLike = (facts, pattern) => facts.find((fact) => pattern.test(fact.key) || pattern.test(fact.label ?? ''))?.value ?? null;

/**
 * Organization JSON-LD for the website, built by code from what the brand verified. The model is not
 * asked for it: a schema block with an invented phone number is worse than none. Pure.
 */
export function organizationJsonLd({ name, domain, facts = [], platforms = [], sameAs = [] }) {
  const phone = factLike(facts, /phone|mobile|tel/i);
  const email = factLike(facts, /e-?mail/i);
  const address = factLike(facts, /address/i);
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name,
    url: `https://${domain}/`,
    ...(phone ? { telephone: phone } : {}),
    ...(email ? { email } : {}),
    ...(address ? { address } : {}),
    // The live profile links when n8n has read them, else placeholders to replace
    sameAs: sameAs.length ? sameAs : platforms.map((platform) => SAME_AS[platform]).filter(Boolean),
  };
  return JSON.stringify(data, null, 2);
}

/** The writing pass: suggested words per platform field. Facts (website, phone, email) are code's. */
export const profileWritingSchema = {
  type: 'object',
  properties: {
    profiles: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          platform: { type: 'string' },
          fields: { type: 'array', items: { type: 'object', properties: { key: { type: 'string' }, value: { type: 'string' } }, required: ['key', 'value'] } },
          why: { type: 'string' },
        },
        required: ['platform', 'fields', 'why'],
      },
    },
  },
  required: ['profiles'],
};

/**
 * Code's pass: each platform's fields with the live value beside the suggestion, limits counted, the fact
 * fields from the brand, and the score before and after by code (`checkProfile`). Pure.
 */
export function finishProfiles(data, values, context = {}) {
  const brand = context.brand ?? {};
  const website = values.website || (brand.domain ? `https://${brand.domain}` : null);
  const live = context.prepared?.live ?? {};
  const facts = brand.facts ?? [];
  const fact = (pattern) => facts.find((entry) => pattern.test(entry.key ?? '') || pattern.test(entry.label ?? ''))?.value ?? null;
  const factValues = { website, phone: fact(/phone|mobile|tel/i), email: fact(/e-?mail/i) };
  const written = new Map((data?.profiles ?? []).map((row) => [platformId(row.platform) ?? row.platform, row]));
  const ctx = { keyword: values.keyword, brand: brand.name, domain: website ?? brand.domain };

  const profiles = values.platforms.map(platformId).filter((platform) => PROFILE_PLATFORMS[platform]).map((platform) => {
    const spec = PROFILE_PLATFORMS[platform];
    const profile = live[platform] ?? null;
    const current = liveValues(profile);
    const suggestions = Object.fromEntries((written.get(platform)?.fields ?? []).map((field) => [field.key, String(field.value ?? '').trim()]));
    const fields = spec.fields.map((field) => {
      // Facts are the brand's; words are fitted to the field by code (the model wrote a 35-character name for a 30 limit)
      const fitted = FACT_FIELDS.has(field.key) ? { value: factValues[field.key] ?? null, trimmed: false } : fitField(field.key, suggestions[field.key], field.limit);
      const suggested = fitted.value || null;
      return {
        ...field,
        current: current?.[field.key] ?? null,
        suggested,
        trimmed: fitted.trimmed,
        length: suggested ? suggested.length : 0,
        over: Boolean(field.limit && suggested && suggested.length > field.limit),
        changed: Boolean(suggested) && String(suggested).trim() !== String(current?.[field.key] ?? '').trim(),
      };
    });
    const after = Object.fromEntries(fields.map((field) => [field.key, field.suggested ?? field.current]));
    return {
      platform,
      label: spec.label,
      readable: spec.readable,
      editUrl: spec.editUrl(profile?.targetId ?? null),
      live: Boolean(profile),
      targetId: profile?.targetId ?? null,
      fields,
      why: written.get(platform)?.why ?? null,
      before: current ? checkProfile(platform, current, ctx) : null,
      after: checkProfile(platform, after, ctx),
    };
  });

  const sameAs = Object.entries(live).map(([platform, profile]) => profileUrl(platform, profile)).filter(Boolean);
  return {
    version: 2,
    keyword: values.keyword,
    website,
    readAt: context.prepared?.readAt ?? null,
    blocker: context.prepared?.blocker ?? null,
    profiles,
    jsonLd: organizationJsonLd({
      name: brand.name ?? brand.domain ?? 'Your business',
      domain: (website || brand.domain || '').replace(/^https?:\/\//, '').replace(/\/.*$/, ''),
      facts,
      platforms: sameAs.length ? [] : values.platforms.map(platformId).filter(Boolean),
      sameAs,
    }),
  };
}

export const socialProfileSeoTool = {
  id: 'socialseo',
  group: 'Search & PR',
  name: 'Social Profile SEO',
  job: 'Reads your live Facebook, Instagram and YouTube profiles (through n8n) and suggests every field within each platform’s limits: name, bio, keywords, links. Each profile is scored by code before and after, with the link to its settings and a “Check again” that reads it back to confirm the change. Also builds the structured data that ties them to your website.',
  note: 'Website, phone and email come from the brand, never from the AI. LinkedIn, X and Google Business are not read automatically yet: compare by eye.',
  writes: true,
  fields: [
    { key: 'platforms', label: 'Platforms', kind: 'platforms', required: true, default: ['instagram', 'facebook', 'youtube', 'linkedin'] },
    { key: 'keyword', label: 'Main keyword', kind: 'text', required: true, placeholder: 'e.g. pet insurance India' },
    { key: 'website', label: 'Website to link (optional)', kind: 'text' },
    { key: 'goal', label: 'Main goal of the profiles', kind: 'select', options: PROFILE_GOALS, default: PROFILE_GOALS[0] },
  ],
  /** The profiles as they are live now, from the last n8n read. */
  prepare: async (_values, _context, site) => {
    const { blocker, readAt, accounts } = await liveProfiles(site);
    const live = {};
    for (const account of accounts) if (!live[account.platform]) live[account.platform] = account;
    return { blocker, readAt, live, costUsd: null };
  },
  schema: profileWritingSchema,
  prompt: (values, context) => {
    const live = context.prepared?.live ?? {};
    return [
      context.digest,
      '',
      `# Task: profile fields for ${context.brand?.name ?? 'the business'}`,
      `Main keyword: ${values.keyword}. Goal: ${values.goal}.`,
      'For each platform below, write each field (except website, phone and email: the app fills those). Stay within every limit. Improve on the current text where there is one: keep what works, fix what is missing (the keyword, one clear action, who it is for). The name field keeps the real business name; add a keyword only where the platform allows it (Instagram\'s name field). No figures that are not in the digest. why: one line on what changed.',
      '',
      ...values.platforms
        .map(platformId)
        .filter((platform) => PROFILE_PLATFORMS[platform])
        .flatMap((platform) => {
          const spec = PROFILE_PLATFORMS[platform];
          const current = liveValues(live[platform]);
          return [
            `## ${platform} (${spec.label})`,
            ...spec.fields.filter((field) => !FACT_FIELDS.has(field.key)).map((field) => `- ${field.key}${field.limit ? ` (max ${field.limit})` : ''}: current = ${current?.[field.key] ? JSON.stringify(current[field.key].slice(0, 600)) : 'unknown'}`),
          ];
        }),
    ].join('\n');
  },
  finish: finishProfiles,
  title: (values) => `Profile SEO: ${values.keyword} · ${platformNames(values.platforms)}`,
};
