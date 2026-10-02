/**
 * Seasonal moments: dates and seasons a business can plan content around. Pure.
 *
 * Only dates that are knowable in advance live here — fixed observances ("International Dog Day,
 * 26 August"), rule-based ones ("Mother's Day, second Sunday of May") and broad seasons ("monsoon").
 * Festivals on a lunar calendar (Diwali, Holi, Eid, Raksha Bandhan) move every year; guessing their
 * dates would put a Diwali post a fortnight late, so they come from grounded trend research instead,
 * with a source.
 *
 * Nothing here is chosen per industry in code. Each moment carries tags, and a moment is relevant to
 * a business when its own vocabulary (industry, categories, offerings) matches a tag. A pet insurer
 * gets International Dog Day; a lending API does not, and gets the financial-year end instead.
 */

/** Words that identify each tag in a business's own description. Additive: a tag also matches itself. */
export const TAG_TERMS = {
  pet: ['pet', 'pets', 'dog', 'dogs', 'cat', 'cats', 'puppy', 'kitten', 'vet', 'veterinary', 'animal'],
  health: ['health', 'medical', 'hospital', 'mediclaim', 'wellness', 'clinic', 'doctor', 'diagnostic', 'pharmacy', 'fitness'],
  insurance: ['insurance', 'insurer', 'policy', 'cover', 'broker', 'premium'],
  finance: ['finance', 'financial', 'loan', 'loans', 'lending', 'credit', 'bank', 'banking', 'fintech', 'investment', 'wealth', 'tax', 'payments'],
  tax: ['tax', 'taxes', 'gst', 'itr'],
  motor: ['motor', 'car', 'cars', 'bike', 'vehicle', 'vehicles', 'auto', 'two-wheeler'],
  travel: ['travel', 'trip', 'flight', 'holiday', 'tourism', 'visa'],
  property: ['property', 'home', 'house', 'real estate', 'housing'],
  education: ['education', 'school', 'college', 'course', 'learning', 'student'],
  retail: ['retail', 'shop', 'store', 'ecommerce', 'e-commerce', 'fashion', 'gifting'],
  compliance: ['compliance', 'kyc', 'verification', 'regtech', 'aml', 'onboarding', 'identity'],
  business: ['business', 'sme', 'msme', 'enterprise', 'startup', 'b2b', 'commercial'],
  life: ['life', 'term', 'family', 'retirement'],
};

/**
 * Fixed and rule-based dates. `markets` uses ISO country codes; `global` applies everywhere.
 * `tags: []` with `general: true` marks a moment almost any brand can join, weighted low.
 * `rule` is `{ month, weekday (0=Sun), nth, offsetDays? }` for dates like "second Sunday of May".
 */
export const OBSERVANCES = [
  { id: 'new-year', name: "New Year's Day", month: 1, day: 1, markets: ['global'], tags: [], general: true },
  { id: 'road-safety-week-in', name: 'National Road Safety Week', month: 1, day: 11, markets: ['IN'], tags: ['motor', 'insurance'] },
  { id: 'republic-day-in', name: 'Republic Day', month: 1, day: 26, markets: ['IN'], tags: [], general: true },
  { id: 'world-cancer-day', name: 'World Cancer Day', month: 2, day: 4, markets: ['global'], tags: ['health', 'life'] },
  { id: 'safer-internet-day', name: 'Safer Internet Day', month: 2, day: 10, markets: ['global'], tags: ['compliance', 'finance'] },
  { id: 'womens-day', name: "International Women's Day", month: 3, day: 8, markets: ['global'], tags: [], general: true },
  { id: 'consumer-rights-day', name: 'World Consumer Rights Day', month: 3, day: 15, markets: ['global'], tags: ['insurance', 'finance', 'retail'] },
  { id: 'world-health-day', name: 'World Health Day', month: 4, day: 7, markets: ['global'], tags: ['health'] },
  { id: 'national-pet-day', name: 'National Pet Day', month: 4, day: 11, markets: ['global'], tags: ['pet'] },
  { id: 'earth-day', name: 'Earth Day', month: 4, day: 22, markets: ['global'], tags: [], general: true },
  { id: 'mothers-day', name: "Mother's Day", rule: { month: 5, weekday: 0, nth: 2 }, markets: ['IN', 'US', 'global'], tags: ['life', 'health', 'retail'] },
  { id: 'msme-day', name: 'MSME Day', month: 6, day: 27, markets: ['global'], tags: ['business', 'finance'] },
  { id: 'fathers-day', name: "Father's Day", rule: { month: 6, weekday: 0, nth: 3 }, markets: ['IN', 'US', 'global'], tags: ['life', 'retail'] },
  { id: 'yoga-day', name: 'International Yoga Day', month: 6, day: 21, markets: ['global'], tags: ['health'] },
  { id: 'doctors-day-in', name: "National Doctors' Day", month: 7, day: 1, markets: ['IN'], tags: ['health'] },
  { id: 'cat-day', name: 'International Cat Day', month: 8, day: 8, markets: ['global'], tags: ['pet'] },
  { id: 'independence-day-in', name: 'Independence Day', month: 8, day: 15, markets: ['IN'], tags: [], general: true },
  { id: 'dog-day', name: 'International Dog Day', month: 8, day: 26, markets: ['global'], tags: ['pet'] },
  { id: 'world-heart-day', name: 'World Heart Day', month: 9, day: 29, markets: ['global'], tags: ['health', 'life'] },
  { id: 'world-animal-day', name: 'World Animal Day', month: 10, day: 4, markets: ['global'], tags: ['pet'] },
  { id: 'mental-health-day', name: 'World Mental Health Day', month: 10, day: 10, markets: ['global'], tags: ['health'] },
  { id: 'world-diabetes-day', name: 'World Diabetes Day', month: 11, day: 14, markets: ['global'], tags: ['health'] },
  { id: 'black-friday', name: 'Black Friday', rule: { month: 11, weekday: 4, nth: 4, offsetDays: 1 }, markets: ['global'], tags: ['retail'] },
  { id: 'christmas', name: 'Christmas', month: 12, day: 25, markets: ['global'], tags: [], general: true },
];

/** Seasons are windows, not days. `from`/`to` are month/day; a window may wrap the year end. */
export const SEASONS = [
  {
    id: 'fy-end-in',
    name: 'Financial year end (tax-saving season)',
    from: { month: 1, day: 1 },
    to: { month: 3, day: 31 },
    markets: ['IN'],
    tags: ['tax', 'finance', 'insurance', 'life', 'health'],
    note: 'Indian taxpayers buy deductible products and close their books before 31 March.',
  },
  {
    id: 'summer-travel-in',
    name: 'Summer holidays',
    from: { month: 4, day: 15 },
    to: { month: 6, day: 15 },
    markets: ['IN'],
    tags: ['travel', 'pet', 'health'],
    note: 'Family travel, and heat-related care for people and pets.',
  },
  {
    id: 'monsoon-in',
    name: 'Monsoon',
    from: { month: 6, day: 1 },
    to: { month: 9, day: 30 },
    markets: ['IN'],
    tags: ['motor', 'health', 'property', 'pet', 'travel'],
    note: 'Flooding, vehicle damage, waterborne and vector-borne illness, ticks on pets.',
  },
  {
    id: 'festive-season-in',
    name: 'Festive season',
    from: { month: 9, day: 25 },
    to: { month: 11, day: 20 },
    markets: ['IN'],
    tags: ['retail', 'motor', 'finance', 'property', 'pet'],
    note: 'Peak buying season, including vehicles and homes; fireworks stress for pets. Exact festival dates vary by year.',
  },
  {
    id: 'year-end',
    name: 'Year-end holidays',
    from: { month: 12, day: 15 },
    to: { month: 1, day: 5 },
    markets: ['global'],
    tags: ['travel', 'retail'],
    note: 'Holiday travel and gifting; also the moment for year-in-review content.',
  },
  {
    id: 'q4-budgets',
    name: 'Planning and budget season',
    from: { month: 10, day: 1 },
    to: { month: 12, day: 15 },
    markets: ['global'],
    tags: ['business', 'compliance'],
    note: 'B2B buyers set next year\'s budgets and vendor shortlists.',
  },
];

const pad = (value) => String(value).padStart(2, '0');
const isoDate = (date) => `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
const utc = (year, month, day) => new Date(Date.UTC(year, month - 1, day));
const addDays = (iso, days) => isoDate(new Date(new Date(`${iso}T00:00:00Z`).getTime() + days * 86_400_000));
export const daysBetween = (fromIso, toIso) =>
  Math.round((new Date(`${toIso}T00:00:00Z`) - new Date(`${fromIso}T00:00:00Z`)) / 86_400_000);

/** The date of a rule like "second Sunday of May" in a given year. */
export function ruleDate(year, { month, weekday, nth, offsetDays = 0 }) {
  const first = utc(year, month, 1);
  const shift = (weekday - first.getUTCDay() + 7) % 7;
  return addDays(isoDate(utc(year, month, 1 + shift + (nth - 1) * 7)), offsetDays);
}

/**
 * The words a business describes itself with, lowercased: industry, categories, offerings and their
 * categories. This is what decides which moments are "for" it.
 */
export function vocabularyOf({ industry = null, categories = [], offerings = [], summary = null } = {}) {
  const text = [industry, summary, ...categories, ...offerings.flatMap((offering) => [offering.name, offering.category])]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return ` ${text.replace(/[^a-z0-9-]+/g, ' ')} `;
}

/** The tags a business's vocabulary matches. */
export function tagsFor(vocabulary) {
  return Object.entries(TAG_TERMS)
    .filter(([tag, terms]) => [tag, ...terms].some((term) => vocabulary.includes(` ${term} `)))
    .map(([tag]) => tag);
}

const appliesTo = (markets, market) => markets.includes('global') || markets.includes(market);

/**
 * Moments in the window `[from, from + days]` for one business.
 *
 * @param {object} params
 * @param {string} params.from   'YYYY-MM-DD'
 * @param {number} [params.days] how far ahead to look
 * @param {string[]} params.tags what the business is about (`tagsFor(vocabularyOf(...))`)
 * @param {string} params.market ISO country code
 * @returns {{ id, name, kind: 'day'|'season', date, endDate?, daysAway, relevance: 'direct'|'general', matched: string[], note? }[]}
 */
export function upcomingMoments({ from, days = 56, tags = [], market = 'IN' }) {
  const to = addDays(from, days);
  const startYear = Number(from.slice(0, 4));
  const out = [];
  const relevanceOf = (moment) => {
    const matched = moment.tags.filter((tag) => tags.includes(tag));
    if (matched.length) return { relevance: 'direct', matched };
    return moment.general ? { relevance: 'general', matched: [] } : null;
  };

  // Last year too: a season that wraps the year end (15 Dec – 5 Jan) is still live on 2 January
  for (const year of [startYear - 1, startYear, startYear + 1]) {
    for (const moment of OBSERVANCES) {
      if (!appliesTo(moment.markets, market)) continue;
      const date = moment.rule ? ruleDate(year, moment.rule) : isoDate(utc(year, moment.month, moment.day));
      if (date < from || date > to) continue;
      const fit = relevanceOf(moment);
      if (!fit) continue;
      out.push({ id: `${moment.id}-${year}`, name: moment.name, kind: 'day', date, daysAway: daysBetween(from, date), ...fit });
    }

    for (const season of SEASONS) {
      if (!appliesTo(season.markets, market)) continue;
      const start = isoDate(utc(year, season.from.month, season.from.day));
      const wraps = season.to.month < season.from.month;
      const end = isoDate(utc(wraps ? year + 1 : year, season.to.month, season.to.day));
      // A season counts when any of it overlaps the window, and its date is when it is live for us
      if (end < from || start > to) continue;
      const fit = relevanceOf(season);
      if (!fit) continue;
      out.push({
        id: `${season.id}-${year}`,
        name: season.name,
        kind: 'season',
        date: start < from ? from : start,
        endDate: end,
        daysAway: Math.max(0, daysBetween(from, start)),
        note: season.note,
        ...fit,
      });
    }
  }

  const seen = new Set();
  return out
    .filter((moment) => (seen.has(moment.id) ? false : seen.add(moment.id)))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export { addDays, isoDate };
