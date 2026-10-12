import { stripCitationMarkers } from '../quality/names.js';
import { newFigures } from '../quality/reach.js';
import { sectionsTool } from './sections.js';
import { humanTells } from './style.js';
import { discoverDirectories } from '../directories/discover.js';
import { brandFacts, buildDirectoryOutput, cityFrom, matchDirectories } from '../directories/plan.js';
import { prepareBacklinks } from '../backlinks/index.js';
import { buildBacklinkOutput } from '../backlinks/plan.js';
import { findOutlets, wiresFor } from '../pr/index.js';

/**
 * Toolkit, "Search & PR": Press Release, Directory Kit and Backlink Planner (Postroom's PR, DK and BL).
 * Their lists go to the link tracker by an action in `tools/index.js`. The Directory Kit and Backlink Planner do
 * their slow work (web search, opening pages) in `prepare`; everything else here is pure.
 */

const STR = { type: 'string' };
const STRINGS = { type: 'array', items: STR };
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties) });
const list = (items) => ({ type: 'array', items });
const strings = (value, max = 12) => (Array.isArray(value) ? value : []).map((entry) => String(entry ?? '').trim()).filter(Boolean).slice(0, max);

// ---------------------------------------------------------------------------------------------------
// Press Release

export const STORY_KINDS = ['Launch', 'Partnership', 'Funding', 'Milestone', 'Award or recognition', 'Data or research we have', 'Expert comment on a news story'];
export const OUTLET_KINDS = ['National business media', 'Startup and tech media', 'Trade media for our industry', 'Lifestyle media', 'Local media (our city and state)', 'All of these'];

const pressReleaseSpec = sectionsTool({
  id: 'pr',
  group: 'Search & PR',
  name: 'Press Release',
  job: 'Checks whether your news is really news, writes the release and the pitch, and finds where it goes: real outlets that cover it (each page opened for a contact, with the pitch ready to email) and the wire services with their links and cost. Coverage is picked up by the news-mentions task.',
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

/** Press Release (M10): the writing pass as before, plus real outlets with contacts and the wire services. */
export const pressReleaseTool = {
  ...pressReleaseSpec,
  fields: [...pressReleaseSpec.fields, { key: 'discover', label: 'Find outlets by web search', kind: 'select', options: ['Yes, find outlets that cover it', 'No, just the release'], default: 'Yes, find outlets that cover it', hint: 'Two web searches (about $0.02); every outlet page is opened for a contact.' }],
  prepare: async (values, context, site) => {
    if (values.discover === 'No, just the release') return { outlets: [], note: null, costUsd: null };
    return findOutlets(site, { news: values.news, kind: values.kind, outlets: values.outlets, industry: [context.brand.industry, ...(context.brand.categories ?? [])].filter(Boolean).join(', '), country: context.brand.country });
  },
  finish: (data, values, context = {}) => {
    const out = pressReleaseSpec.finish(data, values, context);
    const pitch = out.sections.flatMap((section) => section.copy ?? []).find((block) => /pitch/i.test(`${block.label} `) || /pitch/i.test(block.text?.slice(0, 40) ?? ''));
    return { ...out, version: 2, pitch: pitch?.text ?? null, outlets: context.prepared?.outlets ?? [], outletNote: context.prepared?.note ?? null, wires: wiresFor(context.brand?.market ?? 'IN') };
  },
};

// ---------------------------------------------------------------------------------------------------
// Directory Kit: the directories, their links, fields and facts are code's (`directories/`); the model writes the words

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

export const DISCOVERY_CHOICES = ['Yes, search the web for more', 'No, only the known directories'];

/** What the writing pass returns: words only. The directories, links, fields and facts are code's. */
export const directoryWritingSchema = object({
  descriptions: list(object({ limit: { type: 'number' }, text: STR })),
  taglines: list(object({ limit: { type: 'number' }, text: STR })),
  categories: list(object({ id: STR, category: STR })),
  defaultCategory: STR,
  services: STRINGS,
  keywords: STRINGS,
});

/** The lengths the writer is asked for: every description and tagline limit among the directories, merged when close. Pure. */
export function lengthsFor(directories, key, fallback) {
  const limits = [...new Set(directories.map((entry) => entry.limits?.[key]).filter(Boolean))].sort((a, b) => a - b);
  const merged = [];
  for (const limit of limits.length ? limits : [fallback]) {
    // 150 and 160 need one text, not two
    if (!merged.length || limit > merged[merged.length - 1] * 1.25) merged.push(limit);
    else merged[merged.length - 1] = Math.min(merged[merged.length - 1], limit);
  }
  return merged;
}

/** The writing pass's answer, cleaned and checked: lengths counted, AI-sounding phrases flagged. Pure. */
export function cleanWriting(data = {}) {
  const tidy = stripCitationMarkers(data ?? {});
  const texts = (rows) => (Array.isArray(rows) ? rows : []).map((row) => ({ limit: Number(row?.limit) || null, text: String(row?.text ?? '').trim() })).filter((row) => row.text);
  return {
    descriptions: texts(tidy.descriptions),
    taglines: texts(tidy.taglines),
    categories: Object.fromEntries((tidy.categories ?? []).filter((row) => row?.id && row?.category).map((row) => [String(row.id), String(row.category).trim().slice(0, 80)])),
    defaultCategory: String(tidy.defaultCategory ?? '').trim().slice(0, 80) || null,
    services: strings(tidy.services, 10).map((entry) => entry.slice(0, 60)),
    keywords: strings(tidy.keywords, 12),
  };
}

/** Code's pass: every directory with its own fields, from the facts and the written words. Pure. */
export function finishDirectory(data, values, context = {}) {
  const output = buildDirectoryOutput({
    brand: { ...context.brand, keyword: values.keyword ?? null },
    written: cleanWriting(data),
    discovered: context.prepared?.found ?? [],
    discovery: context.prepared ? { searched: context.prepared.searched, asked: context.prepared.asked, kept: context.prepared.kept, note: context.prepared.note } : null,
  });
  // Directories already in the link tracker, by domain (the screen also reads the tracker live)
  const tracked = new Set((context.links ?? []).map((link) => link.siteUrl).filter(Boolean));
  output.directories = output.directories.map((row) => ({ ...row, tracked: tracked.has(row.domain) }));
  output.tells = humanTells(cleanWriting(data).descriptions.map((row) => row.text).join(' '));
  return output;
}

export const directoryKitTool = {
  id: 'directory',
  group: 'Search & PR',
  name: 'Directory Kit',
  job: 'Finds every directory that suits the business (maps, social, review, local, industry and B2B sites, plus more by web search), with the link to each one’s sign-up page and its own form filled in from your verified facts, within that directory’s limits and rules. Each goes to the link tracker, and the crawler confirms the listing once it is live.',
  note: 'Name, address, phone, hours and licence numbers come from Brand → Facts, never from the AI. Directories are a checked list kept in the app; ones found by web search are opened before they are shown.',
  writes: true,
  context: ['links'],
  fields: [
    { key: 'keyword', label: 'Main keyword (optional)', kind: 'text', placeholder: 'e.g. pet insurance', hint: 'What customers search for. Used for categories and tags, never stuffed into the business name.' },
    { key: 'discover', label: 'Find more directories by web search', kind: 'select', options: DISCOVERY_CHOICES, default: DISCOVERY_CHOICES[0], hint: 'One web search (about $0.01); every page it suggests is opened before it is shown.' },
    { key: 'extra', label: 'Anything else to know (optional)', kind: 'textarea', placeholder: 'e.g. registered with Startup India, GST registered, office hours' },
  ],
  /** Before the writing pass: which directories fit, and more of them from the web. */
  prepare: async (values, context, site) => {
    const matched = matchDirectories(context.brand);
    if (values.discover === DISCOVERY_CHOICES[1]) return { found: [], searched: false, asked: 0, kept: 0, costUsd: null, note: null, matched };
    const found = await discoverDirectories(site, {
      country: context.brand.country,
      city: cityFrom(brandFacts(context.brand).address),
      industry: [context.brand.industry, ...(context.brand.categories ?? []), values.keyword].filter(Boolean).join(', '),
      known: matched.map((entry) => entry.domain),
    });
    return { ...found, matched };
  },
  schema: directoryWritingSchema,
  prompt: (values, context) => {
    const matched = context.prepared?.matched ?? matchDirectories(context.brand);
    const all = [...matched, ...(context.prepared?.found ?? []).map((row) => ({ id: `found-${row.domain}`, name: row.name, kind: row.kind, limits: {} }))];
    const descriptionLengths = lengthsFor(matched, 'description', 500);
    const taglineLengths = lengthsFor(matched, 'tagline', 80);
    return [
      context.digest,
      '',
      `# Task: the words for ${all.length} directory listings of ${context.brand?.name ?? 'the business'}`,
      `Main keyword: ${values.keyword || 'choose from the brand'}. Extra facts: ${values.extra || 'none'}.`,
      'Do not write the business name, address, phone, email, hours or licence numbers: the app fills them from the verified facts.',
      `1. descriptions: one description for each of these lengths, each as close to its limit as reads well and never over it: ${descriptionLengths.join(', ')} characters. Plain facts about what the business does, for whom and where; no prices, offers, links, phone numbers or superlatives you cannot prove.`,
      `2. taglines: one for each length: ${taglineLengths.join(', ')} characters.`,
      '3. categories: for each directory below, the category the business should pick in that directory, in the words that directory uses (for example Google Business Profile: "Insurance broker"). defaultCategory: the one to use anywhere else.',
      '4. services: up to 10 products or services, a few words each. keywords: 8 to 12 search terms customers use.',
      '',
      'Directories (id: name, kind):',
      ...all.slice(0, 80).map((entry) => `- ${entry.id}: ${entry.name} (${entry.kind})`),
    ].join('\n');
  },
  finish: finishDirectory,
  actions: [{ id: 'addLinks', label: 'Add all to the link tracker', auto: true }],
  title: (values) => `Directory kit${values.keyword ? `: ${values.keyword}` : ''}`,
};

// ---------------------------------------------------------------------------------------------------
// Backlink Planner: the opportunities, their pages and contacts are code's (`backlinks/`); the model writes the emails

export const BACKLINK_GOALS = ['Rank for a search phrase', 'Build trust and authority', 'Referral traffic and leads', 'Get cited by AI assistants'];

/** Always on the avoid list. */
export const NEVER_LINKS = [
  { line: 'Buying links', match: /\b(buy|paid|purchas\w*)\b.*\blinks?\b/i },
  { line: 'Private blog networks (PBNs)', match: /\b(pbns?|private blog)/i },
  { line: 'Link exchanges and swaps', match: /\b(exchange|swap)/i },
  { line: 'Comment and forum spam', match: /\bspam\b/i },
  { line: 'Bulk directory submissions', match: /\bbulk\b/i },
];

export const BACKLINK_DISCOVERY = ['Yes, search the web for more', 'No, only what the app already knows'];

/** The writing pass: an outreach email per opportunity, written from that page; the targets themselves are code's. */
export const backlinkWritingSchema = object({
  outreach: list(object({ id: STR, subject: STR, body: STR, angle: STR })),
  expertTopics: STRINGS,
  linkableAsset: STR,
  avoid: STRINGS,
});

/** The avoid list, always complete. Pure. */
export function avoidList(lines) {
  const avoid = strings(lines, 8);
  for (const rule of NEVER_LINKS) {
    if (!avoid.some((line) => rule.match.test(line))) avoid.push(rule.line);
  }
  return avoid;
}

/** Code's pass: the opportunities, reads and strengths from `prepare`, the emails from the model. Pure. */
export function finishBacklinks(data, values, context = {}) {
  const tidy = stripCitationMarkers(data ?? {});
  const outreach = Object.fromEntries(
    (tidy.outreach ?? [])
      .filter((row) => row?.id && String(row.body ?? '').trim())
      // The model often repeats "Subject: …" as the body's first line; the subject has its own field
      .map((row) => [String(row.id), { subject: String(row.subject ?? '').trim().slice(0, 120), body: String(row.body).trim().replace(/^subject:[^\n]*\n+/i, '').trim(), angle: String(row.angle ?? '').trim().slice(0, 200) || null }]),
  );
  const prepared = context.prepared ?? {};
  const output = buildBacklinkOutput({
    target: values.target,
    candidates: prepared.candidates ?? [],
    reads: prepared.reads ?? {},
    strengths: prepared.strengths ?? {},
    written: { outreach, expertTopics: strings(tidy.expertTopics, 6), linkableAsset: String(tidy.linkableAsset ?? '').trim() },
    avoid: avoidList(tidy.avoid),
    discovery: prepared.discovery ?? null,
  });
  output.opportunities = output.opportunities.map((row) => (row.outreach ? { ...row, outreach: { ...row.outreach, tells: humanTells(row.outreach.body) } } : row));
  return output;
}

export const backlinkPlannerTool = {
  id: 'backlinks',
  group: 'Search & PR',
  name: 'Backlink Planner',
  job: 'Finds real pages that would link to you: articles that already name you, sites AI answers cite for your questions, resource pages, associations, awards, guest-article and podcast pages, and journalist-request platforms. Each page is opened to find who to write to and whether it already links; each gets an outreach email written from that page. Everything goes to the link tracker, and the crawler confirms the link once it is placed.',
  note: 'Earned links only. Bought links, private blog networks and mass link swaps break Google\'s spam policies.',
  writes: true,
  fields: [
    { key: 'target', label: 'Page you want links to', kind: 'text', required: true, placeholder: 'e.g. https://example.com/pet-insurance' },
    { key: 'goal', label: 'Goal', kind: 'select', options: BACKLINK_GOALS, default: BACKLINK_GOALS[0] },
    { key: 'discover', label: 'Find more pages by web search', kind: 'select', options: BACKLINK_DISCOVERY, default: BACKLINK_DISCOVERY[0], hint: 'Three web searches (about $0.03); every page is opened before it is shown.' },
    { key: 'assets', label: 'Partners, associations, awards, data you already have (optional)', kind: 'textarea' },
  ],
  prepare: async (values, context, site) =>
    prepareBacklinks(site, {
      target: values.target,
      industry: [context.brand.industry, ...(context.brand.categories ?? [])].filter(Boolean).join(', '),
      country: context.brand.country,
      market: context.brand.market,
      discover: values.discover !== BACKLINK_DISCOVERY[1],
    }),
  schema: backlinkWritingSchema,
  prompt: (values, context) => {
    const candidates = (context.prepared?.candidates ?? []).filter((row) => row.source !== 'platform').slice(0, 30);
    const reads = context.prepared?.reads ?? {};
    return [
      context.digest,
      '',
      `# Task: outreach for links to ${values.target}`,
      `Goal: ${values.goal}. Existing partners, memberships, awards and data: ${values.assets || 'none given'}.`,
      '1. outreach: for each opportunity below, one email: a subject (under 70 characters) and a body under 120 words. Write it to that page: mention what the page actually covers (its title and snippet), why our page helps its readers, and one clear ask. For an unlinked mention, thank them for the mention and ask for the link. No flattery, no fake familiarity, no figures that are not in the digest. Sign with [Your name], {brand}. angle: the one-line reason this page would link.'.replace('{brand}', context.brand?.name ?? 'the business'),
      '2. expertTopics: 3 to 6 topics the business can credibly comment on for journalists.',
      '3. linkableAsset: one original data or report idea a journalist would cite, with its headline. avoid: 4 short lines.',
      '',
      'Opportunities (id | type | name | page title | what the page says):',
      ...candidates.map((row) => `- ${row.id} | ${row.type} | ${row.name} | ${reads[row.id]?.title ?? '(could not open)'} | ${(reads[row.id]?.snippet ?? row.why ?? '').slice(0, 300)}`),
    ].join('\n');
  },
  finish: finishBacklinks,
  actions: [{ id: 'addLinks', label: 'Add all to the link tracker', auto: true }],
  title: (values) => `Backlinks to ${values.target.replace(/^https?:\/\//, '').slice(0, 60)}`,
};
