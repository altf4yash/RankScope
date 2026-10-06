import { specFor } from '../content/platforms.js';
import { sectionsTool } from './sections.js';
import { platformId, platformName, platformNames } from './style.js';

/**
 * Toolkit, "Plan & grow": Profile Optimizer, Keyword Mapper and Social Profile SEO (Postroom's PO, KM
 * and SS). Pure specs.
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

const HASHTAG = /#[\p{L}\p{N}_]+/gu;

export const keywordMapperTool = sectionsTool({
  id: 'keywords',
  group: 'Plan & grow',
  name: 'Keyword Mapper',
  job: 'Maps the words and hashtags your audience searches to where they belong: bio, captions, YouTube titles, tags and alt text.',
  note: 'Volume tiers are estimates, not measured search volumes. Check the big ones in each platform\'s search bar.',
  fields: [
    { key: 'topic', label: 'Product, service or topic', kind: 'textarea', required: true },
    { key: 'platforms', label: 'Platforms', kind: 'platforms', default: ['instagram', 'youtube', 'linkedin'] },
    { key: 'languages', label: 'Languages', kind: 'text', default: 'English, Hinglish' },
  ],
  task: (values, context) =>
    `A keyword and hashtag map. Topic: ${values.topic}. Audiences: ${(context.brand?.personas ?? []).map((persona) => persona.name).join('; ') || 'the brand\'s audiences'}. Platforms: ${platformNames(values.platforms)}. Languages: ${values.languages || 'English'}.`,
  sections: (values) => [
    'Keyword map: a table Keyword or phrase | Audience | Intent (discover, compare, buy, local) | Tier (broad, mid or niche, estimated) | Use it in, 15 to 20 rows.',
    `Hashtag sets: one \`copy\` block per platform (${platformNames(values.platforms)}), sized to that platform's range, hashtags only.`,
    values.platforms.includes('youtube') ? 'YouTube: `bullets` with a title formula and 10 tags; a `copy` block with the first 150 characters of a description.' : 'Search on each platform: `bullets` on how its search reads profiles and posts.',
    'Where to place them: `bullets`, one line each for bio, name field, captions, alt text, video file names and on-screen text.',
  ],
  finish: (out) => {
    // Each hashtag set is checked against the platform's range from the content registry
    for (const section of out.sections) {
      for (const block of section.copy) {
        const range = block.platform ? specFor(block.platform, 'post')?.limits?.hashtags : null;
        const count = block.text.match(HASHTAG)?.length ?? 0;
        if (range && count) block.hashtags = { count, range, ok: count >= range[0] && count <= range[1] };
      }
    }
    return out;
  },
  title: (values) => `Keywords: ${values.topic.slice(0, 60)}`,
});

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
export function organizationJsonLd({ name, domain, facts = [], platforms = [] }) {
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
    sameAs: platforms.map((platform) => SAME_AS[platform]).filter(Boolean),
  };
  return JSON.stringify(data, null, 2);
}

export const socialProfileSeoTool = sectionsTool({
  id: 'socialseo',
  group: 'Search & PR',
  name: 'Social Profile SEO',
  job: 'Fills every social profile so it ranks in platform search and Google, links back to your site, and points search engines and AI assistants to the same business.',
  note: 'The structured-data snippet is built by the app from your verified facts; replace the [placeholders] with your real profile links.',
  fields: [
    { key: 'platforms', label: 'Platforms', kind: 'platforms', required: true, default: ['instagram', 'facebook', 'linkedin', 'youtube'] },
    { key: 'keyword', label: 'Main keyword', kind: 'text', required: true, placeholder: 'e.g. pet insurance India' },
    { key: 'website', label: 'Website to link (optional)', kind: 'text' },
    { key: 'extra', label: 'Other profiles you have (optional)', kind: 'text', placeholder: 'e.g. Quora, Pinterest, Medium, Crunchbase' },
  ],
  task: (values, context) =>
    `Optimise ${context.brand?.name ?? 'the business'}'s profiles for search on ${platformNames(values.platforms)}${values.extra ? `, plus ${values.extra}` : ''}. Main keyword: ${values.keyword}. Website: ${values.website || `https://${context.brand?.domain ?? ''}`}. Do not write any JSON-LD or schema markup: the app adds it.`,
  sections: (values) => [
    `One section per platform (${platformNames(values.platforms)}), headed with the platform's name: a table Field | Exact text to use | Link to place, covering name or title, bio or about, website and link fields, services or specialities, highlights or featured sections, and pinned content. For YouTube add the channel description, links section and a video description template; for LinkedIn the company page and the founder's headline, about and featured.`,
    'Consistency rules: `bullets`, same name, logo, description and link everywhere.',
    'Monthly routine: `bullets`, 5 lines on what to post, where to answer questions and what to check.',
  ],
  finish: (out, values, context) => ({
    ...out,
    jsonLd: organizationJsonLd({
      name: context.brand?.name ?? context.brand?.domain ?? 'Your business',
      domain: (values.website || context.brand?.domain || '').replace(/^https?:\/\//, '').replace(/\/.*$/, ''),
      facts: context.brand?.facts ?? [],
      platforms: values.platforms.map(platformId).filter(Boolean),
    }),
  }),
  title: (values) => `Profile SEO: ${values.keyword} · ${platformNames(values.platforms)}`,
});
