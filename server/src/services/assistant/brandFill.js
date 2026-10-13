import { config } from '../../config/index.js';
import { jobStore } from '../../store/index.js';
import { generateJson, nonSearchingProvider } from '../ai/aiClient.js';
import { getBrand } from '../marketing/brand/index.js';
import { CONTENT_FORMATS, EMOJI_POLICIES, marketOf, OBJECTIVE_METRICS, PLATFORMS, timezoneOf, TONES } from '../marketing/brand/profile.js';
import { brandFill } from './actions.js';
import { findBrandAssets } from './brandAssets.js';
import { factsToConfirm } from './siteFacts.js';

/**
 * "Fill the brand" without depending on the conversation model's format.
 *
 * Found live (2026-10-13): asked "Fill Brand tab" twice on the Audience tab, the assistant once proposed a
 * full fill card and once described the drafts and said "Apply puts them into the form", with no card and
 * no form on that tab. So when a person asks for it, code takes over: a dedicated step drafts every empty
 * section in a fixed schema, the card is always attached, and the answer is written by code from that draft,
 * so it always says what the card will do.
 *
 * The drafts come from the brand's own data and the site's own crawled pages only. Facts (licence numbers,
 * phone, address, prices) and objective targets are never drafted.
 */

/** Is this a request for the brand kit's logo or colours ("fetch the logo and colours from the website")? Pure. */
export function isKitRequest(message) {
  const text = String(message ?? '');
  return /\b(logo|colou?rs?|brand kit|palette)\b/i.test(text) && /\b(fill|fetch|get|set|import|pull|find|add|use|take|grab|apply)\b/i.test(text);
}

/**
 * The brand kit card: the logo and colours from the website, for what the kit does not have yet (no logo;
 * a colour still at the neutral default). Null when there is nothing to offer.
 */
export async function draftKitFill(site) {
  const { getKit } = await import('../marketing/media/index.js');
  const { defaultKit } = await import('../marketing/media/kit.js');
  const { kit } = await getKit(site);
  const neutral = defaultKit({ ...site, country: site.country ?? config.visibility.country }).colors;
  const needLogo = !kit.logo;
  const needColors = ['primary', 'accent'].filter((key) => String(kit.colors?.[key]).toLowerCase() === String(neutral[key]).toLowerCase());
  if (!needLogo && !needColors.length) return { params: null, reason: 'The brand kit already has its logo and colours.' };
  const assets = await findBrandAssets(site);
  const params = {};
  if (needLogo && assets.logo) {
    if (assets.logo.url) params.logoUrl = assets.logo.url;
    else if (assets.logo.svg) params.logoSvg = assets.logo.svg;
    params.logoSource = assets.logo.source;
  }
  const colors = Object.fromEntries(needColors.filter((key) => assets.colors[key]).map((key) => [key, assets.colors[key]]));
  if (Object.keys(colors).length) params.colors = colors;
  params.from = assets.from;
  return { params: params.logoUrl || params.logoSvg || params.colors ? params : null, reason: assets.from ? 'No logo or brand colours could be read from the website.' : 'The website could not be opened.' };
}

/** The kit card's lines for the answer. Pure. */
export function describeKitFill(params) {
  if (!params) return [];
  const parts = [];
  if (params.logoUrl || params.logoSvg) parts.push(`the logo (from ${params.logoSource ?? 'the website'})`);
  if (params.colors?.primary) parts.push(`primary colour ${params.colors.primary}`);
  if (params.colors?.accent) parts.push(`accent colour ${params.colors.accent}`);
  return [`- **Brand kit:** ${parts.join(', ')}. The second card shows them; Apply sets them.`];
}

/** Is this a request to fill in the brand? Pure. */
export function isBrandFillRequest(message, screen = {}) {
  const text = String(message ?? '');
  const asks = /\b(fill|complete|finish|populate|draft|remaining|left|missing|empty)\b/i.test(text);
  const aboutBrand = /\bbrand\b/i.test(text) || (/\/brand\b/.test(String(screen.path ?? '')) && /\b(tab|this|everything|all|it|fields?|remaining|left|missing)\b/i.test(text));
  return asks && aboutBrand;
}

const STR = { type: 'string' };
const LIST = { type: 'array', items: STR };
export const FILL_SCHEMA = {
  type: 'object',
  properties: {
    summary: STR,
    positioning: STR,
    voice: {
      type: 'object',
      properties: { tone: { type: 'string', enum: TONES }, traits: LIST, do: LIST, dont: LIST, preferredTerms: LIST, bannedTerms: LIST, emoji: { type: 'string', enum: EMOJI_POLICIES }, languages: LIST },
      required: ['tone', 'traits', 'do', 'dont', 'preferredTerms', 'bannedTerms', 'emoji', 'languages'],
    },
    objectives: { type: 'array', items: { type: 'object', properties: { goal: STR, metric: { type: 'string', enum: OBJECTIVE_METRICS }, priority: { type: 'string', enum: ['high', 'medium', 'low'] } }, required: ['goal', 'metric', 'priority'] } },
    contentPreferences: {
      type: 'object',
      properties: { platforms: { type: 'array', items: { type: 'string', enum: PLATFORMS } }, formats: { type: 'array', items: { type: 'string', enum: CONTENT_FORMATS } }, postsPerWeek: { type: 'integer' }, ctas: LIST, hashtags: LIST, topicsToPrioritize: LIST, topicsToAvoid: LIST },
      required: ['platforms', 'formats', 'postsPerWeek', 'ctas', 'hashtags', 'topicsToPrioritize', 'topicsToAvoid'],
    },
    compliance: { type: 'object', properties: { regulator: STR, disclaimers: LIST, bannedClaims: LIST }, required: ['regulator', 'disclaimers', 'bannedClaims'] },
    offerings: { type: 'array', items: { type: 'object', properties: { name: STR, description: STR, benefits: LIST, audience: STR }, required: ['name', 'description', 'benefits', 'audience'] } },
    personas: { type: 'array', items: { type: 'object', properties: { name: STR, description: STR, goals: LIST, pains: LIST, objections: LIST, channels: { type: 'array', items: { type: 'string', enum: PLATFORMS } } }, required: ['name', 'description', 'goals', 'pains', 'objections', 'channels'] } },
  },
  required: ['summary', 'positioning', 'voice', 'objectives', 'contentPreferences', 'compliance', 'offerings', 'personas'],
};

const SYSTEM = [
  'You draft the missing parts of a business\'s marketing brand profile, for a person to confirm.',
  'Use only what the BRAND and the PAGES say. Do not use anything you may know about the company from elsewhere, and do not invent facts: no licence or registration numbers, phone numbers, addresses, prices, customer numbers or results.',
  'Write only the sections listed as MISSING; return the others empty ("" or []).',
  'Offerings are what the business sells, named as its pages name them (at most 8). Personas are the kinds of customer the pages speak to (at most 5).',
  'For a regulated business (insurance, lending, health, investments), compliance names the regulator the pages mention and the disclaimers and claims to avoid that such a business needs; leave the regulator empty if no page names one.',
  'Plain, specific language in the brand\'s own terms. No marketing fluff.',
  'Keep list items short: topics, calls to action and rules under 100 characters each; terms, traits and languages a few words; hashtags one word.',
].join('\n');

const clip = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** The site's own pages, briefly: what the drafts may draw on. */
async function pagesDigest(site) {
  const latest = (await jobStore.history(site.id, 30).catch(() => [])).at(-1);
  if (!latest) return '(the site has not been crawled yet)';
  const job = await jobStore.get(latest.jobId).catch(() => null);
  return (job?.pages ?? [])
    .filter((page) => !page.error && page.meta?.title)
    .slice(0, 30)
    .map((page) => `- ${page.finalUrl || page.url} | ${clip(page.meta.title, 120)} | ${clip(page.meta?.description || page.content?.excerpt, 260)}`)
    .join('\n');
}

const blank = (value) => value == null || value === '' || (Array.isArray(value) && !value.length);
const anyBlank = (object, keys) => keys.some((key) => blank(object?.[key]));

/**
 * The parts of the profile with anything still empty: a section the completeness bar counts as done can
 * still have empty fields (a voice with a tone but no languages), and "fill all details" means those too.
 */
function missingSections(brand) {
  const profile = brand.profile ?? {};
  return [
    blank(profile.summary) && 'summary',
    blank(profile.positioning) && 'positioning',
    anyBlank(profile.voice, ['tone', 'traits', 'do', 'dont', 'preferredTerms', 'bannedTerms', 'emoji', 'languages']) && 'voice',
    blank(profile.objectives) && 'objectives',
    anyBlank(profile.contentPreferences, ['market', 'timezone', 'platforms', 'formats', 'postsPerWeek', 'ctas', 'hashtags', 'topicsToPrioritize', 'topicsToAvoid']) && 'contentPreferences',
    anyBlank(profile.compliance, ['regulator', 'disclaimers', 'bannedClaims']) && 'compliance',
    blank(brand.offerings) && 'offerings',
    blank(brand.personas) && 'personas',
  ].filter(Boolean);
}

/**
 * Drafts the fill. Returns `{ params, missing }`; `params` is null when nothing is missing.
 * `listsOnly` keeps the profile out (its form is open on the screen, and the assistant fills that instead).
 */
export async function draftBrandFill(site) {
  const brand = await getBrand(site);
  const sections = brand.completeness?.sections ?? [];
  // Facts the website already states, found by code, offered for the person to confirm (never saved here)
  const found = factsToConfirm(site, brand.facts ?? []).catch(() => []);
  const missing = missingSections(brand);
  if (!missing.length) return { params: null, missing, sections, facts: await found, costUsd: 0 };
  const profile = brand.profile ?? {};
  const prompt = [
    `BUSINESS: ${site.name ?? site.domain} (${site.domain}) · industry: ${site.industry ?? 'unknown'} · audience: ${site.audience ?? 'unknown'} · categories: ${(site.categories ?? []).join(', ') || 'none'}`,
    `MISSING (draft only these; inside a section, only its empty fields are used): ${missing.join(', ')}`,
    '',
    'BRAND (what is already there):',
    `summary: ${clip(profile.summary, 800) || '(empty)'}`,
    `positioning: ${clip(profile.positioning, 400) || '(empty)'}`,
    `offerings: ${(brand.offerings ?? []).map((offering) => offering.name).join('; ') || '(none)'}`,
    `personas: ${(brand.personas ?? []).map((persona) => persona.name).join('; ') || '(none)'}`,
    '',
    'PAGES (the site\'s own pages: URL | title | description):',
    await pagesDigest(site),
  ].join('\n');
  const generated = await generateJson({ label: 'assistant:brand-fill', system: SYSTEM, prompt, schema: FILL_SCHEMA, provider: nonSearchingProvider(), spend: { siteId: site.id, feature: 'assistant' } });
  const data = generated.data ?? {};
  // Only the missing sections go on the card, and only what would actually change once cleaned
  const params = Object.fromEntries(Object.entries(data).filter(([key]) => missing.includes(key)));
  // Defaults the app already uses are put on the card to confirm, never asked as questions: the market the
  // visibility tracker measures, and that market's time zone
  const prefs = profile.contentPreferences ?? {};
  if (blank(prefs.market) || blank(prefs.timezone)) {
    const market = prefs.market || marketOf(profile, config.visibility.country);
    params.contentPreferences = { ...(params.contentPreferences ?? {}), ...(blank(prefs.market) ? { market } : {}), ...(blank(prefs.timezone) ? { timezone: timezoneOf({ contentPreferences: { market } }, market) } : {}) };
  }
  const { patch, offerings, personas } = brandFill(brand, params, site);
  // A section comes back whole (what was there plus what is new); the card carries only the new parts, so
  // its review never shows something already written as if it were being added
  const onlyNew = Object.fromEntries(
    Object.entries(patch).map(([field, value]) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? [field, Object.fromEntries(Object.entries(value).filter(([key, entry]) => blank(profile[field]?.[key]) && !blank(entry)))]
        : [field, value],
    ),
  );
  const effective = { ...onlyNew, ...(offerings.length ? { offerings } : {}), ...(personas.length ? { personas } : {}) };
  return { params: Object.keys(effective).length ? effective : null, missing, sections, facts: await found, costUsd: generated.usage?.cost?.total_cost ?? 0 };
}

/**
 * A fact found on the site, as a question whose answer box already holds the value: the person checks it
 * against the page and presses Confirm (or corrects it first). Pure.
 */
export const factQuestion = (fact) => ({
  question: `${fact.label}: found on your website. Is this right?`,
  example: '',
  factLabel: fact.label,
  factKey: fact.key,
  value: fact.value,
  source: fact.url,
});

/** The Profile & voice form's own names for the fields (ProfileForm.jsx). */
export const FIELD_LABELS = {
  voice: { tone: 'tone', traits: 'personality', do: 'always', dont: 'never', preferredTerms: 'preferred terms', bannedTerms: 'banned words', emoji: 'emoji', languages: 'languages' },
  contentPreferences: { market: 'market', timezone: 'time zone', platforms: 'platforms', formats: 'formats', postsPerWeek: 'posts per week', ctas: 'calls to action', hashtags: 'hashtags', topicsToPrioritize: 'priority topics', topicsToAvoid: 'topics to avoid' },
  compliance: { regulator: 'regulator', disclaimers: 'disclaimers', bannedClaims: 'claims to avoid' },
};

/** Sections a fill cannot do, and where the person does them. */
const BY_HAND = {
  facts: 'Verified facts: licence number, phone, address and prices are yours to give (answer the questions below, or Brand → Facts)',
  competitors: 'Competitors: added and crawled on the Competitors screen',
  basics: 'Business basics: industry and audience are set on the site (Sites → Edit)',
};

const list = (items, max = 6) => {
  const names = items.filter(Boolean).slice(0, max);
  return `${names.join(', ')}${items.length > max ? `, and ${items.length - max} more` : ''}`;
};

/**
 * The answer, written by code: where each of the brand's sections stands, then what the card adds, then
 * what is the person's to do. It always says what the card will do, because it is built from the card. Pure.
 */
export function describeBrandFill(params, sections = [], facts = [], kitLines = []) {
  const done = sections.filter((section) => section.done).map((section) => section.label);
  const todo = sections.filter((section) => !section.done);
  const status = sections.length
    ? [`**Already filled (${done.length} of ${sections.length}):** ${done.join(', ') || 'nothing yet'}`, `**Still to fill:** ${todo.map((section) => section.label).join(', ') || 'nothing'}`, '']
    : [];
  const byHand = todo.filter((section) => BY_HAND[section.id] && !(section.id === 'facts' && facts.length)).map((section) => `- ${BY_HAND[section.id]}`);
  const factPart = facts.length ? ['', `**Found on your website, confirm below:** ${facts.map((fact) => `${fact.label} (${fact.value})`).join(', ')}. Each is saved as a verified fact once you confirm it.`] : [];
  const handPart = [...factPart, ...(byHand.length ? ['', '**Yours to do:**', ...byHand] : [])];
  if (!params) return [...status, kitLines.length ? 'The profile has no empty fields left to fill.' : 'There are no empty fields the card can fill.', ...kitLines, ...handPart].join('\n');
  const lines = [];
  if (params.offerings?.length) lines.push(`- **Products and services:** ${list(params.offerings.map((offering) => offering.name))}`);
  if (params.personas?.length) lines.push(`- **Audience personas:** ${list(params.personas.map((persona) => persona.name))}`);
  if (params.summary) lines.push(`- **Summary:** ${clip(params.summary, 160)}${params.summary.length > 160 ? '…' : ''}`);
  if (params.positioning) lines.push(`- **Positioning:** ${clip(params.positioning, 160)}${params.positioning.length > 160 ? '…' : ''}`);
  const named = (object, labels) => Object.keys(object ?? {}).map((key) => labels[key] ?? key).join(', ');
  if (params.voice && Object.keys(params.voice).length) lines.push(`- **Brand voice:** ${named(params.voice, FIELD_LABELS.voice)}`);
  if (params.objectives?.length) lines.push(`- **Objectives:** ${list(params.objectives.map((objective) => objective.goal), 3)} (targets are yours to set)`);
  if (params.contentPreferences && Object.keys(params.contentPreferences).length) lines.push(`- **Channels and content:** ${named(params.contentPreferences, FIELD_LABELS.contentPreferences)}`);
  if (params.compliance && Object.keys(params.compliance).length) lines.push(`- **Compliance:** ${named(params.compliance, FIELD_LABELS.compliance)}`);
  return [
    ...status,
    '**The card fills every empty field, from your website** (Review shows each value; Apply adds them; nothing already written is changed):',
    ...lines,
    ...kitLines,
    ...handPart,
  ].join('\n');
}
