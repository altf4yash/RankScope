import { domainOf, linkType } from '../links/shape.js';
import { stripCitationMarkers } from '../quality/names.js';
import { newFigures } from '../quality/reach.js';
import { sectionsTool } from './sections.js';
import { humanTells } from './style.js';

/**
 * Toolkit, "Search & PR": Press Release, Directory Kit and Backlink Planner (Postroom's PR, DK and BL).
 * Their lists go to the link tracker by an action in `tools/index.js`. Pure specs.
 */

const STR = { type: 'string' };
const STRINGS = { type: 'array', items: STR };
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties) });
const list = (items) => ({ type: 'array', items });
const strings = (value, max = 12) => (Array.isArray(value) ? value : []).map((entry) => String(entry ?? '').trim()).filter(Boolean).slice(0, max);
const pick = (value, options, fallback) => options.find((option) => option.toLowerCase() === String(value ?? '').toLowerCase().trim()) ?? fallback;

// ---------------------------------------------------------------------------------------------------
// Press Release

export const STORY_KINDS = ['Launch', 'Partnership', 'Funding', 'Milestone', 'Award or recognition', 'Data or research we have', 'Expert comment on a news story'];
export const OUTLET_KINDS = ['National business media', 'Startup and tech media', 'Trade media for our industry', 'Lifestyle media', 'Local media (our city and state)', 'All of these'];

export const pressReleaseTool = sectionsTool({
  id: 'pr',
  group: 'Search & PR',
  name: 'Press Release',
  job: 'Checks whether your news is really news, finds the strongest angle, and writes the press release, a pitch email for journalists, the outlets that cover it and the posts to share it.',
  note: 'Journalists decide what is published. Paid placements must be labelled sponsored or press release, never passed off as reporting. Any figure in the release that you did not give is flagged.',
  fields: [
    { key: 'news', label: 'What is the news?', kind: 'textarea', required: true },
    { key: 'kind', label: 'Type of story', kind: 'select', options: STORY_KINDS, default: STORY_KINDS[0] },
    { key: 'outlets', label: 'Who should cover it', kind: 'select', options: OUTLET_KINDS, default: 'All of these' },
    { key: 'date', label: 'Release date (optional)', kind: 'text', placeholder: 'e.g. 6 October 2026' },
    { key: 'facts', label: 'Numbers and facts you can confirm (optional)', kind: 'textarea' },
  ],
  task: (values, context) =>
    [
      `A digital PR package for ${context.brand?.name ?? 'the business'}. The news: ${values.news}. Type: ${values.kind}. Target media: ${values.outlets}. Release date: ${values.date || new Date().toISOString().slice(0, 10)}.`,
      `Confirmed facts and numbers: ${values.facts || 'none beyond the news itself; write [verify] where a number would help'}. Use no other figures.`,
      'Quotes: one from the brand\'s spokesperson, marked [draft quote for approval]. Never invent quotes from partners or customers, and never invent journalist names or email addresses.',
    ].join('\n'),
  sections: () => [
    'Is it news?: `text`, an honest 3-line check: what makes a journalist care, what is weak, and a stronger angle if there is one (a trend, a local angle, data, a problem it solves).',
    'Headlines: 3 `copy` blocks, in news style (no hype words, no exclamation marks).',
    'Press release: one `copy` block labelled "Press release": a dateline, a lead paragraph answering who, what, when, where and why in 2 sentences, 3 to 4 short body paragraphs, the spokesperson quote, an "About" boilerplate, a media contact line with placeholders and any required disclosure. 350 to 500 words.',
    'Pitch email: one `copy` block, a subject line then a body under 120 words, with a [journalist name] placeholder and one line on why it fits their beat.',
    'Who to pitch: a table Outlet | Section or beat | Why it fits, real and well-known outlets only. `text`: find the right reporter on the outlet\'s site or LinkedIn.',
    'Distribution: `bullets`, earned pitching first; then wire or press-release sites as an option, saying paid placements carry a sponsored label and their links are usually nofollow.',
    'Share it: one `copy` block each for LinkedIn, X and Facebook.',
    'After it\'s out: `bullets`, log every coverage link in the link tracker, reshare from founders\' profiles, use "As featured in" only for real coverage.',
  ],
  finish: (out, values) => {
    const given = `${values.news}\n${values.facts ?? ''}\n${values.date ?? ''}`;
    for (const section of out.sections) {
      for (const block of section.copy) {
        const added = newFigures(given, block.text).filter((figure) => !/^20\d\d$/.test(figure));
        if (added.length) block.invented = added;
        if (/press release/i.test(block.label) && /["“]/.test(block.text) && !/draft quote for approval/i.test(block.text)) {
          block.unmarkedQuote = 'Contains a quote not marked [draft quote for approval]: get the speaker to approve it before it goes out.';
        }
      }
    }
    return out;
  },
  postsIn: /share it/i,
  actions: [{ id: 'addOutlets', label: 'Add outlets to the link tracker' }],
  title: (values) => `Press release: ${values.kind} · ${values.news.slice(0, 50)}`,
});

// ---------------------------------------------------------------------------------------------------
// Directory Kit (structured; NAP comes from the brand's verified facts, never the model)

export const DIRECTORY_SCOPES = ['All relevant directories', 'Local listings (Google, Bing, Apple, JustDial)', 'Business and startup directories', 'Industry and B2B directories', 'Software and SaaS directories'];
export const PRIORITIES = ['High', 'Medium', 'Low'];
export const COSTS = ['Free', 'Freemium', 'Paid'];
const DESCRIPTION_LIMITS = { short: 160, medium: 500, long: 750 };

export const directorySchema = object({
  descriptions: object({ short: STR, medium: STR, long: STR }),
  categories: STRINGS,
  keywords: STRINGS,
  directories: list(object({ name: STR, url: STR, type: STR, priority: STR, cost: STR, fill: STR })),
  rules: STRINGS,
});

const MISSING = '[add in Brand → Facts]';
const fact = (facts, pattern) => facts.find((entry) => pattern.test(entry.key) || pattern.test(entry.label ?? ''))?.value ?? null;

/** Name, address, phone, email and website, from the brand. Pure. */
export function napFrom(brand = {}) {
  const facts = brand.facts ?? [];
  return {
    name: brand.name || MISSING,
    address: fact(facts, /address/i) ?? MISSING,
    phone: fact(facts, /phone|mobile|tel/i) ?? MISSING,
    email: fact(facts, /e-?mail/i) ?? MISSING,
    website: brand.domain ? `https://${brand.domain}` : MISSING,
  };
}

/** Code's pass: NAP from facts, real domains only, one row per domain, lengths counted. Pure. */
export function finishDirectory(data, values, context = {}) {
  const tidy = stripCitationMarkers(data ?? {});
  const tracked = new Set((context.links ?? []).map((link) => link.siteUrl).filter(Boolean));
  const seen = new Set();
  const directories = [];
  let dropped = 0;
  for (const entry of tidy.directories ?? []) {
    const domain = domainOf(entry?.url);
    // A directory without a real domain cannot be submitted to or checked; a repeat is one listing
    if (!domain || !String(entry?.name ?? '').trim() || seen.has(domain)) {
      dropped += 1;
      continue;
    }
    seen.add(domain);
    directories.push({
      name: String(entry.name).trim().slice(0, 120),
      url: domain,
      type: String(entry.type ?? '').trim() || 'Business',
      priority: pick(entry.priority, PRIORITIES, 'Medium'),
      cost: pick(entry.cost, COSTS, 'Free'),
      fill: String(entry.fill ?? '').trim(),
      tracked: tracked.has(domain),
    });
  }
  directories.sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority));
  const descriptions = Object.fromEntries(
    Object.entries(DESCRIPTION_LIMITS).map(([key, limit]) => {
      const text = String(tidy.descriptions?.[key] ?? '').trim();
      return [key, { text, length: text.length, limit, over: text.length > limit, tells: humanTells(text) }];
    }),
  );
  const nap = napFrom(context.brand);
  return {
    nap,
    napMissing: Object.entries(nap).filter(([, value]) => value === MISSING).map(([key]) => key),
    descriptions,
    categories: strings(tidy.categories, 8),
    keywords: strings(tidy.keywords, 12),
    directories,
    dropped,
    rules: strings(tidy.rules, 6),
  };
}

export const directoryKitTool = {
  id: 'directory',
  group: 'Search & PR',
  name: 'Directory Kit',
  job: 'Prepares consistent listings for the business directories that matter: the same name, address and phone everywhere, descriptions in three lengths, categories, and a prioritised list you add to the link tracker in one click.',
  note: 'Name, address, phone and email come from Brand → Facts, never from the AI. Use real, reputable directories only: bulk submission services create spam links.',
  writes: true,
  context: ['links'],
  fields: [
    { key: 'scope', label: 'Which directories', kind: 'select', options: DIRECTORY_SCOPES, default: DIRECTORY_SCOPES[0] },
    { key: 'keyword', label: 'Main keyword (optional)', kind: 'text', placeholder: 'e.g. pet insurance' },
    { key: 'extra', label: 'Anything else to know (optional)', kind: 'textarea', placeholder: 'e.g. registered with Startup India, GST registered, office hours' },
  ],
  schema: directorySchema,
  prompt: (values, context) =>
    [
      context.digest,
      '',
      `# Task: directory listings for ${context.brand?.name ?? 'the business'}`,
      `Scope: ${values.scope}. Main keyword: ${values.keyword || 'choose from the brand'}. Extra facts: ${values.extra || 'none'}.`,
      'Do not write the business name, address, phone or email: the app fills them from the verified facts.',
      'List 15 to 25 real, well-known, reputable directories and listing sites that suit this business and its country (local listings, business and startup directories, industry and B2B directories, software directories where relevant). Never link farms or bulk-submission sites. Each: its name, its domain (e.g. justdial.com), type, priority (High, Medium, Low), cost (Free, Freemium, Paid), and what to fill in with one tip. Do not say whether a link is followed.',
      `Also: descriptions in three lengths (up to ${DESCRIPTION_LIMITS.short}, ${DESCRIPTION_LIMITS.medium} and ${DESCRIPTION_LIMITS.long} characters), 5 to 8 categories to pick, 8 to 12 keywords, and 4 to 6 consistency rules.`,
    ].join('\n'),
  finish: finishDirectory,
  actions: [{ id: 'addLinks', label: 'Add all to the link tracker' }],
  title: (values) => `Directory kit: ${values.scope}`,
};

// ---------------------------------------------------------------------------------------------------
// Backlink Planner (structured)

export const BACKLINK_GOALS = ['Rank for a search phrase', 'Build trust and authority', 'Referral traffic and leads', 'Get cited by AI assistants'];
export const EFFORTS = ['Low', 'Medium', 'High'];

/** Always on the avoid list. */
export const NEVER_LINKS = [
  { line: 'Buying links', match: /\b(buy|paid|purchas\w*)\b.*\blinks?\b/i },
  { line: 'Private blog networks (PBNs)', match: /\b(pbns?|private blog)/i },
  { line: 'Link exchanges and swaps', match: /\b(exchange|swap)/i },
  { line: 'Comment and forum spam', match: /\bspam\b/i },
  { line: 'Bulk directory submissions', match: /\bbulk\b/i },
];

export const backlinkSchema = object({
  opportunities: list(object({ site: STR, type: STR, how: STR, target: STR, effort: STR })),
  outreach: list(object({ for: STR, subject: STR, body: STR })),
  linkableAsset: STR,
  avoid: STRINGS,
});

/** Code's pass: known types and efforts, the avoid list always complete. Pure. */
export function finishBacklinks(data, values) {
  const tidy = stripCitationMarkers(data ?? {});
  const avoid = strings(tidy.avoid, 8);
  for (const rule of NEVER_LINKS) {
    if (!avoid.some((line) => rule.match.test(line))) avoid.push(rule.line);
  }
  return {
    target: values.target,
    opportunities: (tidy.opportunities ?? [])
      .filter((row) => String(row?.site ?? '').trim())
      .slice(0, 25)
      .map((row) => ({
        site: String(row.site).trim().slice(0, 190),
        domain: domainOf(row.site),
        type: linkType(row.type),
        how: String(row.how ?? '').trim(),
        target: String(row.target ?? '').trim() || values.target,
        effort: pick(row.effort, EFFORTS, 'Medium'),
      })),
    outreach: (tidy.outreach ?? [])
      .filter((row) => String(row?.body ?? '').trim())
      .map((row) => ({ for: String(row.for ?? '').trim(), subject: String(row.subject ?? '').trim(), body: String(row.body).trim(), tells: humanTells(row.body) })),
    linkableAsset: String(tidy.linkableAsset ?? '').trim(),
    avoid,
  };
}

export const backlinkPlannerTool = {
  id: 'backlinks',
  group: 'Search & PR',
  name: 'Backlink Planner',
  job: 'Finds real places that would link to your site: partners, associations, awards, podcasts, journalist requests, guest articles and resource pages, with the outreach email for each kind.',
  note: 'Earned links only. Bought links, private blog networks and mass link swaps break Google\'s spam policies.',
  writes: true,
  fields: [
    { key: 'target', label: 'Page you want links to', kind: 'text', required: true, placeholder: 'e.g. https://example.com/pet-insurance' },
    { key: 'goal', label: 'Goal', kind: 'select', options: BACKLINK_GOALS, default: BACKLINK_GOALS[0] },
    { key: 'assets', label: 'Partners, associations, awards, data you already have (optional)', kind: 'textarea' },
  ],
  schema: backlinkSchema,
  prompt: (values, context) =>
    [
      context.digest,
      '',
      `# Task: backlinks to ${values.target}`,
      `Goal: ${values.goal}. Existing partners, memberships, awards and data: ${values.assets || 'none given'}.`,
      '15 to 20 specific opportunities a small company can realistically win this quarter: partner and client pages, industry associations and member directories, award pages, podcasts and YouTube shows, journalist-request platforms, guest articles on relevant sites, resource pages, unlinked brand mentions, community answers that genuinely help, and one original-data idea the media would cite. Name real sites where you can (with their domain), otherwise describe the kind of site precisely. Never paid links, PBNs, link exchanges, comment spam or bulk directories.',
      'Each opportunity: site, type, how to get it in one line, which of our pages it should link to, effort (Low, Medium, High).',
      '`outreach`: one email per kind of opportunity, subject and body under 120 words, human, specific, with [placeholders].',
      '`linkableAsset`: one original data or report idea and the headline a journalist could use. `avoid`: 4 short lines.',
    ].join('\n'),
  finish: finishBacklinks,
  actions: [{ id: 'addLinks', label: 'Add all to the link tracker' }],
  title: (values) => `Backlinks to ${values.target.replace(/^https?:\/\//, '').slice(0, 60)}`,
};
