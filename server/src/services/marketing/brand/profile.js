import { HttpError } from '../../../utils/errors.js';
import { TONES } from '../../content/options.js';

/**
 * The brand profile: validation, normalisation and completeness. Pure.
 *
 * The marketing agents read this to know how a business talks, what it sells, who it sells to, what
 * it wants from marketing and what it must never say. Nothing in here is specific to an industry —
 * the platform is used by several businesses, so a regulator, a disclaimer or a banned claim is data
 * a business enters, never a rule in code.
 *
 * Validation follows `content/options.js`: trimmed strings with hard length caps, lists deduplicated
 * case-insensitively, enums checked, and a 400 that names the field rather than a silent truncation.
 */

/** Where content can go. Shared by preferences, personas and, later, the channel connectors. */
export const PLATFORMS = ['facebook', 'instagram', 'linkedin', 'youtube', 'x', 'google_business', 'blog', 'website'];

export const CONTENT_FORMATS = ['post', 'carousel', 'reel', 'short', 'story', 'video', 'article', 'page'];

export const OBJECTIVE_METRICS = ['awareness', 'traffic', 'leads', 'engagement', 'conversions', 'retention', 'authority'];

export const PRIORITIES = ['high', 'medium', 'low'];

export const EMOJI_POLICIES = ['none', 'sparing', 'natural'];

export { TONES };

/** The same shape as a generator's `[[token]]` id, so a verified fact can later fill a token. */
export const FACT_KEY = /^[a-z0-9][a-z0-9-]{0,48}$/;

// ---------------------------------------------------------------------------------------------------
// Field parsers

function text(value, field, max) {
  if (value == null) return null;
  if (typeof value !== 'string') throw new HttpError(400, `"${field}" must be a string`);
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > max) throw new HttpError(400, `"${field}" must be at most ${max} characters`);
  return trimmed;
}

/** A list of short strings; also accepts one newline- or comma-separated string from a textarea. */
function list(value, field, { maxItems = 20, maxLength = 200, separator = /\n/ } = {}) {
  if (value == null) return [];
  const raw = Array.isArray(value) ? value : String(value).split(separator);
  const seen = new Set();
  const out = [];
  for (const entry of raw) {
    if (entry == null) continue;
    const item = String(entry).trim();
    if (!item) continue;
    if (item.length > maxLength) throw new HttpError(400, `Each "${field}" entry must be at most ${maxLength} characters`);
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  if (out.length > maxItems) throw new HttpError(400, `"${field}" can have at most ${maxItems} entries`);
  return out;
}

function oneOf(value, field, allowed, fallback = null) {
  if (value == null || value === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (!allowed.includes(normalized)) throw new HttpError(400, `"${field}" must be one of ${allowed.join(', ')}`);
  return normalized;
}

function subset(value, field, allowed) {
  return list(value, field, { maxItems: allowed.length, maxLength: 40, separator: /[\n,]/ }).map((entry) =>
    oneOf(entry, field, allowed),
  );
}

function object(value, field) {
  if (value == null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, `"${field}" must be an object`);
  return value;
}

function integer(value, field, { min, max }) {
  if (value == null || value === '') return null;
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new HttpError(400, `"${field}" must be a whole number from ${min} to ${max}`);
  }
  return number;
}

function httpUrl(value, field) {
  const raw = text(value, field, 2048);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
  } catch {
    // fall through to the error below
  }
  throw new HttpError(400, `"${field}" must be an http(s) URL`);
}

// ---------------------------------------------------------------------------------------------------
// The profile

export function parseVoice(value) {
  const voice = object(value, 'voice');
  return {
    // The generators already speak these five tones, so the brand's tone feeds them unchanged
    tone: oneOf(voice.tone, 'voice.tone', TONES),
    traits: list(voice.traits, 'voice.traits', { maxItems: 8, maxLength: 40, separator: /[\n,]/ }),
    do: list(voice.do, 'voice.do', { maxItems: 15 }),
    dont: list(voice.dont, 'voice.dont', { maxItems: 15 }),
    preferredTerms: list(voice.preferredTerms, 'voice.preferredTerms', { maxItems: 30, maxLength: 60, separator: /[\n,]/ }),
    bannedTerms: list(voice.bannedTerms, 'voice.bannedTerms', { maxItems: 50, maxLength: 60, separator: /[\n,]/ }),
    emoji: oneOf(voice.emoji, 'voice.emoji', EMOJI_POLICIES),
    languages: list(voice.languages, 'voice.languages', { maxItems: 5, maxLength: 40, separator: /[\n,]/ }),
  };
}

export function parseObjectives(value) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new HttpError(400, '"objectives" must be an array');
  if (value.length > 10) throw new HttpError(400, '"objectives" can have at most 10 entries');
  return value
    .map((entry, index) => {
      const item = object(entry, `objectives[${index}]`);
      const goal = text(item.goal, `objectives[${index}].goal`, 200);
      if (!goal) return null;
      return {
        goal,
        metric: oneOf(item.metric, `objectives[${index}].metric`, OBJECTIVE_METRICS),
        target: text(item.target, `objectives[${index}].target`, 120),
        priority: oneOf(item.priority, `objectives[${index}].priority`, PRIORITIES, 'medium'),
      };
    })
    .filter(Boolean);
}

/** An ISO 3166 alpha-2 country, uppercased. */
function market(value) {
  const code = text(value, 'contentPreferences.market', 2);
  if (!code) return null;
  if (!/^[A-Za-z]{2}$/.test(code)) throw new HttpError(400, '"contentPreferences.market" must be a two-letter country code, like IN');
  return code.toUpperCase();
}

/** An IANA time zone the runtime knows, like "Asia/Kolkata". */
function timezone(value) {
  const zone = text(value, 'contentPreferences.timezone', 64);
  if (!zone) return null;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return zone;
  } catch {
    throw new HttpError(400, `"${zone}" is not a time zone (use a name like Asia/Kolkata)`);
  }
}

/** Where a business sells when it has not said: the market the visibility tracker measures. */
const MARKET_TIMEZONE = { IN: 'Asia/Kolkata', US: 'America/New_York', GB: 'Europe/London', AU: 'Australia/Sydney', AE: 'Asia/Dubai', SG: 'Asia/Singapore' };

export const marketOf = (profile, fallback = 'IN') => profile?.contentPreferences?.market ?? fallback;
export const timezoneOf = (profile, fallbackMarket = 'IN') =>
  profile?.contentPreferences?.timezone ?? MARKET_TIMEZONE[marketOf(profile, fallbackMarket)] ?? 'UTC';

/**
 * What we recommend per channel, posts a week. Reach on Instagram and Facebook comes from posting most days;
 * a blog article or a Google Business post a week is plenty. A head start the Brand screen offers, never
 * applied on its own: every post costs a writing call and a person's approval.
 */
export const RECOMMENDED_CADENCE = Object.freeze({ instagram: 7, facebook: 5, linkedin: 3, youtube: 3, x: 5, google_business: 2, blog: 1, website: 1 });
/** At most three a day on one channel. */
export const MAX_PER_PLATFORM = 21;

/** Posts a week per channel, `{ instagram: 7, blog: 1 }`; a zero or an empty value is left out. */
function cadence(value) {
  const map = object(value, 'contentPreferences.postsPerPlatform');
  const out = {};
  for (const [platform, count] of Object.entries(map)) {
    if (!PLATFORMS.includes(platform)) throw new HttpError(400, `"contentPreferences.postsPerPlatform" has an unknown platform "${platform}"`);
    const number = integer(count, `contentPreferences.postsPerPlatform.${platform}`, { min: 0, max: MAX_PER_PLATFORM });
    if (number) out[platform] = number;
  }
  return out;
}

export function parseContentPreferences(value) {
  const prefs = object(value, 'contentPreferences');
  return {
    market: market(prefs.market),
    timezone: timezone(prefs.timezone),
    platforms: subset(prefs.platforms, 'contentPreferences.platforms', PLATFORMS),
    formats: subset(prefs.formats, 'contentPreferences.formats', CONTENT_FORMATS),
    postsPerWeek: integer(prefs.postsPerWeek, 'contentPreferences.postsPerWeek', { min: 0, max: 50 }),
    postsPerPlatform: cadence(prefs.postsPerPlatform),
    ctas: list(prefs.ctas, 'contentPreferences.ctas', { maxItems: 10, maxLength: 120 }),
    // Stored without the #, the way the LinkedIn generator already stores them
    hashtags: list(prefs.hashtags, 'contentPreferences.hashtags', { maxItems: 30, maxLength: 40, separator: /[\n,\s]+/ }).map(
      (tag) => tag.replace(/^#+/, ''),
    ).filter(Boolean),
    topicsToPrioritize: list(prefs.topicsToPrioritize, 'contentPreferences.topicsToPrioritize', { maxItems: 20, maxLength: 120 }),
    topicsToAvoid: list(prefs.topicsToAvoid, 'contentPreferences.topicsToAvoid', { maxItems: 20, maxLength: 120 }),
    // The reference category (the senior's proposal, 2026-10-22: motor and health posts should still carry the pet
    // brand): posts on other categories carry it in this share, chosen by code (planning/blend.js)
    referenceCategory: text(prefs.referenceCategory, 'contentPreferences.referenceCategory', 60),
    referenceShare: integer(prefs.referenceShare, 'contentPreferences.referenceShare', { min: 0, max: 100 }),
  };
}

export function parseCompliance(value) {
  const compliance = object(value, 'compliance');
  return {
    regulator: text(compliance.regulator, 'compliance.regulator', 200),
    disclaimers: list(compliance.disclaimers, 'compliance.disclaimers', { maxItems: 10, maxLength: 500 }),
    bannedClaims: list(compliance.bannedClaims, 'compliance.bannedClaims', { maxItems: 30 }),
    reviewNotes: text(compliance.reviewNotes, 'compliance.reviewNotes', 2000),
  };
}

/** Fields `PATCH /profile` accepts, and the parser for each. A field left out of the body is untouched. */
const PROFILE_FIELDS = {
  summary: (value) => text(value, 'summary', 4000),
  positioning: (value) => text(value, 'positioning', 2000),
  voice: parseVoice,
  objectives: parseObjectives,
  contentPreferences: parseContentPreferences,
  compliance: parseCompliance,
  brandTerms: (value) => list(value, 'brandTerms', { maxItems: 20, maxLength: 60, separator: /[\n,]/ }),
};

export const PROFILE_FIELD_NAMES = Object.keys(PROFILE_FIELDS);

/** The profile a site has before anyone has written one. `version: 0` means "never saved". */
export const emptyProfile = (siteId = null) => ({
  siteId,
  summary: null,
  positioning: null,
  voice: parseVoice({}),
  objectives: [],
  contentPreferences: parseContentPreferences({}),
  compliance: parseCompliance({}),
  brandTerms: [],
  version: 0,
  updatedBy: null,
  createdAt: null,
  updatedAt: null,
});

/**
 * Validates a partial profile update.
 * @returns {object} only the fields present in `body`, each normalised
 */
export function parseProfilePatch(body = {}) {
  const patch = {};
  for (const [field, parse] of Object.entries(PROFILE_FIELDS)) {
    if (body[field] !== undefined) patch[field] = parse(body[field]);
  }
  if (!Object.keys(patch).length) {
    throw new HttpError(400, `Nothing to update. Send any of: ${PROFILE_FIELD_NAMES.join(', ')}`);
  }
  return patch;
}

// ---------------------------------------------------------------------------------------------------
// Offerings, personas, facts

/** A category has to be one the site already sells, matched case-insensitively and stored as the site spells it. */
function siteCategory(value, site) {
  const category = text(value, 'category', 100);
  if (!category) return null;
  const allowed = site?.categories ?? [];
  const match = allowed.find((entry) => entry.toLowerCase() === category.toLowerCase());
  if (!match) {
    throw new HttpError(
      400,
      allowed.length
        ? `"${category}" is not one of this site's categories (${allowed.join(', ')})`
        : 'This site has no categories yet; add them on the site first, or leave the category empty',
    );
  }
  return match;
}

/**
 * @param {object} body
 * @param {object} site  for the category check
 * @param {{ partial?: boolean }} [options] true for PATCH: only present fields are returned
 */
export function parseOfferingInput(body = {}, site, { partial = false } = {}) {
  const has = (key) => !partial || body[key] !== undefined;
  const out = {};
  if (has('name')) {
    out.name = text(body.name, 'name', 200);
    if (!out.name) throw new HttpError(400, '"name" is required');
  }
  if (has('category')) out.category = siteCategory(body.category, site);
  if (has('description')) out.description = text(body.description, 'description', 4000);
  if (has('benefits')) out.benefits = list(body.benefits, 'benefits', { maxItems: 12 });
  if (has('audience')) out.audience = text(body.audience, 'audience', 500);
  if (has('url')) out.url = httpUrl(body.url, 'url');
  if (has('active')) out.active = body.active === undefined ? true : Boolean(body.active);
  if (has('sortOrder')) out.sortOrder = integer(body.sortOrder, 'sortOrder', { min: 0, max: 10_000 }) ?? 0;
  return out;
}

export function parsePersonaInput(body = {}, { partial = false } = {}) {
  const has = (key) => !partial || body[key] !== undefined;
  const out = {};
  if (has('name')) {
    out.name = text(body.name, 'name', 120);
    if (!out.name) throw new HttpError(400, '"name" is required');
  }
  if (has('description')) out.description = text(body.description, 'description', 2000);
  if (has('goals')) out.goals = list(body.goals, 'goals', { maxItems: 10 });
  if (has('pains')) out.pains = list(body.pains, 'pains', { maxItems: 10 });
  if (has('objections')) out.objections = list(body.objections, 'objections', { maxItems: 10 });
  if (has('channels')) out.channels = subset(body.channels, 'channels', PLATFORMS);
  return out;
}

/**
 * A verified business fact. The key is validated against the token grammar so that the fact a person
 * enters here is the same id a generator writes as `[[licence-number]]`.
 */
export function parseFactInput(key, body = {}) {
  const factKey = String(key ?? '').trim().toLowerCase();
  if (!FACT_KEY.test(factKey)) {
    throw new HttpError(400, 'A fact key is lowercase letters, digits and hyphens, like "licence-number"');
  }
  const label = text(body.label, 'label', 200);
  if (!label) throw new HttpError(400, '"label" is required');
  const value = text(body.value, 'value', 2000);
  if (!value) throw new HttpError(400, '"value" is required');
  return { key: factKey, label, value, source: text(body.source, 'source', 500), verified: body.verified === true };
}

// ---------------------------------------------------------------------------------------------------
// Completeness

/**
 * How much of the brand the agents can rely on, section by section.
 *
 * Shown on the Brand screen as a checklist rather than a bare percentage, because "add a persona" is
 * actionable and "62%" is not. Compliance and facts are optional for an unregulated business and say
 * so in their hint, but they still count: a regulated one that skips them is exactly the case to flag.
 */
export function completeness({ site = {}, profile = emptyProfile(), offerings = [], personas = [], facts = [], competitors = 0 }) {
  const voice = profile.voice ?? {};
  const prefs = profile.contentPreferences ?? {};
  const compliance = profile.compliance ?? {};

  const sections = [
    {
      id: 'basics',
      label: 'Business basics',
      done: Boolean(site.industry && site.audience && profile.summary),
      hint: 'Industry and audience on the site, plus a summary of what the business does.',
    },
    { id: 'positioning', label: 'Positioning', done: Boolean(profile.positioning), hint: 'Why a customer should choose this business.' },
    {
      id: 'voice',
      label: 'Brand voice',
      done: Boolean(voice.tone && (voice.do?.length || voice.dont?.length)),
      hint: 'A tone, plus at least one thing to do or avoid when writing.',
    },
    { id: 'offerings', label: 'Products and services', done: offerings.length > 0, hint: 'What the business sells.' },
    { id: 'audience', label: 'Audience personas', done: personas.length > 0, hint: 'Who buys, what they want, what stops them.' },
    { id: 'objectives', label: 'Marketing objectives', done: (profile.objectives ?? []).length > 0, hint: 'What marketing should achieve.' },
    { id: 'channels', label: 'Channels', done: (prefs.platforms ?? []).length > 0, hint: 'Which platforms to plan content for.' },
    {
      id: 'compliance',
      label: 'Compliance rules',
      done: Boolean(compliance.regulator || compliance.disclaimers?.length || compliance.bannedClaims?.length),
      hint: 'Disclaimers and claims to avoid. Essential for a regulated business.',
    },
    { id: 'facts', label: 'Verified facts', done: facts.length > 0, hint: 'Licence numbers, contact details, prices — facts the AI must never invent.' },
    { id: 'competitors', label: 'Competitors', done: competitors > 0, hint: 'Tracked on the Competitors screen; reused here, not entered twice.' },
  ];

  const done = sections.filter((section) => section.done).length;
  return { score: Math.round((done / sections.length) * 100), done, total: sections.length, sections };
}
