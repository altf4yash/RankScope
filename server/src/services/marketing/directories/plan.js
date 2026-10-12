import { DIRECTORIES, FIELDS } from './catalog.js';

/**
 * Which directories suit one business, and every field of each one filled in. Pure.
 *
 * The facts (name, address, phone, hours, licence…) come from Brand → Facts and nothing else; a field
 * with no verified fact says so and links there, because a listing with an invented phone number is
 * worse than no listing. The words (descriptions, taglines, categories) come from one AI pass over the
 * whole set, and code fits them to each directory's own limit and rules.
 */

export const MISSING = '[add in Brand → Facts]';
const COUNTRY = { IN: 'India', US: 'United States', GB: 'United Kingdom', AU: 'Australia', CA: 'Canada', AE: 'United Arab Emirates', SG: 'Singapore', NZ: 'New Zealand', IE: 'Ireland' };
/** A discovered directory has no published form: these are what nearly every listing asks for. */
export const COMMON_FIELDS = ['name', 'category', 'address', 'phone', 'email', 'website', 'description'];
export const DISCOVERED_LIMIT = 500;

/** The city in an address: the last part before a PIN or ZIP code ("Wagholi, Pune - 412207" → Pune). Pure. */
export function cityFrom(address) {
  const parts = String(address ?? '')
    .replace(/[-–,]?\s*\b\d{5,6}\b.*$/, '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part && !/\d/.test(part));
  return parts.at(-1) ?? null;
}
const PRIORITY = { 1: 'Essential', 2: 'High', 3: 'Medium' };

const lower = (value) => String(value ?? '').toLowerCase();
const fact = (facts, pattern) => facts.find((entry) => pattern.test(entry.key ?? '') || pattern.test(entry.label ?? ''))?.value ?? null;
const factsLike = (facts, pattern) => facts.filter((entry) => pattern.test(entry.key ?? '') || pattern.test(entry.label ?? ''));

/**
 * What the business is, lower-cased, for matching industry words: its industry, categories, offering names
 * and the keyword. Never the summary or descriptions: prose mentions hospitals, vets and clinics without
 * the business being one (an insurer's summary matched a doctors' directory).
 */
export function industryText(brand = {}) {
  return lower(
    [brand.industry, ...(brand.categories ?? []), brand.keyword, ...(brand.offerings ?? []).flatMap((offering) => [offering.name, offering.category])]
      .filter(Boolean)
      .join(' · '),
  );
}

/** Whole-word match, so "app" does not match "apparel" and "vet" does not match "velvet". */
const hasWord = (text, word) => new RegExp(`(^|[^a-z])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`).test(text);
export const industryMatch = (entry, text) => entry.industries.includes('*') || entry.industries.some((word) => hasWord(text, lower(word)));
export const regionMatch = (entry, market) => entry.regions.includes('*') || entry.regions.includes(market);

/** The catalog entries that fit, best first: essentials, then industry-specific, then local, then the rest. */
export function matchDirectories(brand, catalog = DIRECTORIES) {
  const text = industryText(brand);
  const market = brand.market ?? 'IN';
  return catalog
    .filter((entry) => regionMatch(entry, market) && industryMatch(entry, text))
    .map((entry) => ({ entry, rank: entry.tier * 10 - (entry.industries.includes('*') ? 0 : 4) - (entry.regions.includes('*') ? 0 : 2) }))
    .sort((a, b) => a.rank - b.rank || a.entry.name.localeCompare(b.entry.name))
    .map(({ entry }) => entry);
}

/** The facts every listing draws on, from the verified facts and the brand. */
export function brandFacts(brand = {}) {
  const facts = brand.facts ?? [];
  const social = factsLike(facts, /facebook|instagram|linkedin|youtube|twitter|\bx\b|pinterest/i).map((entry) => entry.value);
  return {
    name: brand.name || null,
    address: fact(facts, /address/i),
    phone: fact(facts, /phone|mobile|tel/i),
    email: fact(facts, /e-?mail/i),
    website: brand.domain ? `https://${brand.domain}` : null,
    hours: fact(facts, /hours|timing|open/i),
    founded: fact(facts, /found|established|since|incorporat/i),
    registration: factsLike(facts, /licen[cs]e|registration|regn|irdai|cin\b|gst|rera|fssai|udyam/i)
      .map((entry) => `${entry.label}: ${entry.value}`)
      .join('\n') || null,
    serviceArea: fact(facts, /service area|serves|coverage/i) ?? COUNTRY[brand.market] ?? null,
    social: social.length ? social.join('\n') : null,
    logo: brand.logoUrl ?? null,
  };
}

const URL_PATTERN = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|in|co|net|org|io)(?:\/\S*)?\b/gi;
const PHONE_PATTERN = /(?:\+?\d[\d\s-]{8,}\d)/g;

/** A text with what this directory forbids taken out. */
function obey(text, rules = []) {
  let out = String(text ?? '');
  if (rules.includes('noUrls')) out = out.replace(URL_PATTERN, '');
  if (rules.includes('noPhone')) out = out.replace(PHONE_PATTERN, '');
  return out.replace(/\s+([.,;:])/g, '$1').replace(/\s{2,}/g, ' ').trim();
}

/** Cut at the last sentence, else word, that fits. */
export function trimTo(text, limit) {
  if (text.length <= limit) return text;
  const head = text.slice(0, limit);
  const sentence = head.lastIndexOf('. ');
  if (sentence > limit * 0.6) return head.slice(0, sentence + 1);
  const word = head.lastIndexOf(' ');
  return `${head.slice(0, word > 0 ? word : limit - 1).replace(/[,;:\s]+$/, '')}…`.slice(0, limit);
}

/**
 * The longest written text that fits `limit` after this directory's rules, else the nearest one cut to
 * fit. `texts` are `{ limit, text }` from the AI pass.
 */
export function fitText(texts = [], limit, rules = []) {
  const cleaned = texts.map((entry) => obey(entry.text, rules)).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!cleaned.length) return '';
  if (!limit) return cleaned[0];
  return cleaned.find((text) => text.length <= limit) ?? trimTo(cleaned[cleaned.length - 1], limit);
}

/** One directory's form, every field filled or marked missing. */
export function listingFields(entry, facts, written = {}) {
  const limits = entry.limits ?? {};
  const rules = entry.rules ?? [];
  return entry.fields.map((key) => {
    const field = { key, label: FIELDS[key]?.label ?? key, value: null, limit: null, approx: false };
    switch (key) {
      case 'description':
        field.limit = limits.description ?? DISCOVERED_LIMIT;
        field.approx = Boolean(limits.approx || !limits.description);
        field.value = fitText(written.descriptions, field.limit, rules) || null;
        break;
      case 'tagline':
        field.limit = limits.tagline ?? 80;
        field.approx = Boolean(limits.approx || !limits.tagline);
        field.value = fitText(written.taglines, field.limit, rules) || null;
        break;
      case 'category':
        field.value = written.categories?.[entry.id] ?? written.defaultCategory ?? null;
        field.note = 'Pick the closest match in their own category list.';
        break;
      case 'services':
        field.value = (written.services ?? []).join('\n') || null;
        break;
      case 'keywords':
        field.value = (written.keywords ?? []).join(', ') || null;
        break;
      case 'photos':
        field.value = null;
        field.note = 'Upload real photos: the office or shopfront, the team, the product in use. Stock photos hurt trust.';
        break;
      case 'name':
        field.value = facts.name;
        field.note = 'Exactly as on the website and every other listing.';
        break;
      default:
        field.value = facts[key] ?? null;
    }
    // A fact only a person can supply is marked, never guessed; photos are always the person's to add
    field.missing = !field.value && key !== 'photos';
    if (field.value && field.limit) {
      field.length = field.value.length;
      field.over = field.value.length > field.limit;
    }
    return field;
  });
}

/** What a field needs from Brand → Facts when it is empty. */
const FACT_FOR = { address: 'Address', phone: 'Phone', email: 'Email', hours: 'Opening hours', founded: 'Year founded', registration: 'Licence or registration number', social: 'Social profile links', logo: 'Logo (Brand kit)' };

/**
 * The whole result: every directory with its fields, ready to copy, and what is missing across them.
 * `discovered` come from the grounded search, each already opened by the crawler.
 */
export function buildDirectoryOutput({ brand, written = {}, discovered = [], discovery = null, catalog = DIRECTORIES }) {
  const facts = brandFacts(brand);
  const matched = matchDirectories(brand, catalog);
  const known = new Set(matched.map((entry) => entry.domain));
  const extra = discovered
    .filter((row) => !known.has(row.domain))
    .map((row) => ({
      id: `found-${row.domain}`,
      name: row.name,
      domain: row.domain,
      submitUrl: row.url,
      regions: [brand.market ?? 'IN'],
      industries: ['*'],
      kind: row.kind || 'business',
      tier: 3,
      cost: row.cost || 'Unknown',
      verify: row.why ? `Found by web search: ${row.why}` : 'Found by web search; check its terms before signing up.',
      fields: COMMON_FIELDS,
      limits: {},
      rules: [],
      source: 'search',
    }));

  const directories = [...matched, ...extra].map((entry) => {
    const fields = listingFields(entry, facts, written);
    const missing = fields.filter((field) => field.missing).map((field) => field.key);
    return {
      id: entry.id,
      name: entry.name,
      domain: entry.domain,
      submitUrl: entry.submitUrl,
      kind: entry.kind,
      tier: entry.tier,
      priority: PRIORITY[entry.tier] ?? 'Medium',
      cost: entry.cost,
      verify: entry.verify,
      importFrom: entry.importFrom ?? null,
      // Rules in words for the person; `noUrls`/`noPhone` are applied to the text and named once here
      rules: [
        ...(entry.rules ?? []).filter((rule) => !['noUrls', 'noPhone'].includes(rule)),
        ...((entry.rules ?? []).includes('noUrls') ? ['No links in the description (removed for you).'] : []),
        ...((entry.rules ?? []).includes('noPhone') ? ['No phone numbers in the description (removed for you).'] : []),
      ],
      source: entry.source ?? 'catalog',
      fields,
      missing,
      ready: fields.length - missing.length,
    };
  });

  // What blocks the most listings, so the one fix that helps most is named first
  const blockers = new Map();
  for (const row of directories) {
    for (const key of row.missing) if (FACT_FOR[key]) blockers.set(key, (blockers.get(key) ?? 0) + 1);
  }
  return {
    version: 2,
    market: brand.market ?? 'IN',
    country: COUNTRY[brand.market] ?? brand.market ?? null,
    facts,
    missingFacts: [...blockers.entries()].sort((a, b) => b[1] - a[1]).map(([key, count]) => ({ key, label: FACT_FOR[key], count })),
    directories,
    counts: {
      total: directories.length,
      essential: directories.filter((row) => row.tier === 1).length,
      fromSearch: extra.length,
    },
    services: written.services ?? [],
    keywords: written.keywords ?? [],
    discovery,
  };
}
