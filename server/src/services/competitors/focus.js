/**
 * The focus category: win one category first, then widen.
 *
 * A four-category insurer competing on all four at once competes with Policybazaar on all four and
 * loses all four. Our own visibility sweeps say the categories are not equally hard — pet questions
 * were answered from 11 distinct domains against 15 for life — so the cheapest route to being cited
 * anywhere is to be the best page on the narrowest category and widen from a position that exists.
 *
 * **Nothing here is about insurance, or about pet.** A category is whatever a site put in
 * `sites.categories`, and the vocabulary that identifies one is built from that label at runtime, so
 * a site whose categories are "KYC", "Onboarding" and "Reporting" gets the same behaviour with no
 * code change. `CATEGORY_LEXICON` below is a head start for the insurance categories we happen to
 * run today — extra terms, never the source of truth — and any site can supply its own through the
 * focus row's `terms`.
 *
 * What a focus does is tilt, never filter. Everything stays visible and rankable; a gap in the focus
 * category rises, a gap that plainly belongs to a *different one of this site's categories* falls,
 * and a gap that belongs to no category in particular — a pricing page, a contact page — is left
 * exactly where it was, because those serve the focus too.
 *
 * Pure: no store, no model, no request.
 */

import { matchesTerms } from '../../utils/url.js';

/**
 * Extra vocabulary for categories we already run, so matching does not depend on the label alone.
 *
 * "Motor" as a word barely appears on a page about car insurance; "IDV", "NCB" and "two-wheeler" are
 * what actually distinguish it. Keyed by the lowercased first word of a category label, and purely
 * additive — a site with none of these categories loses nothing.
 */
export const CATEGORY_LEXICON = {
  pet: ['dog', 'dogs', 'puppy', 'puppies', 'cat', 'cats', 'kitten', 'kittens', 'vet', 'vets', 'veterinary', 'canine', 'feline', 'breed', 'breeds', 'microchip', 'neuter', 'spay'],
  motor: ['car', 'cars', 'bike', 'bikes', 'two-wheeler', 'two wheeler', 'vehicle', 'vehicles', 'idv', 'ncb', 'no claim bonus', 'third-party', 'third party', 'rto', 'own damage', 'zero depreciation', 'puc'],
  health: ['medical', 'mediclaim', 'hospital', 'hospitals', 'hospitalisation', 'hospitalization', 'illness', 'opd', 'ayush', 'pre-existing', 'day care', 'room rent', 'maternity', 'critical illness'],
  life: ['term plan', 'term insurance', 'death benefit', 'maturity', 'nominee', 'endowment', 'ulip', 'sum assured', 'whole life', 'money back', 'annuity', 'pension'],
  travel: ['trip', 'baggage', 'visa', 'overseas', 'flight', 'passport', 'itinerary'],
  home: ['property', 'household', 'burglary', 'contents cover'],
  business: ['commercial', 'liability', 'marine', 'fleet', 'workmen', 'professional indemnity'],
};

/** Words too common to identify anything, so a category called "Insurance plans" is not everything. */
const GENERIC = new Set(['insurance', 'cover', 'coverage', 'plan', 'plans', 'policy', 'policies', 'service', 'services', 'product', 'products', 'solution', 'solutions', 'general', 'other', 'misc']);

const clean = (value) => String(value ?? '').toLowerCase().replace(/[_/]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Category key for a label as a site writes it ("Pet cover" → `pet`). */
export const categoryKey = (label) => clean(label).split(' ')[0];

const singular = (word) => (word.length > 4 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word);

/**
 * The words that identify one category, derived from its own label plus whatever we know.
 *
 * The label carries most of the signal for any site: a category called "Onboarding" is identified by
 * the word "onboarding", and that costs nothing to know. Generic words are dropped so a category
 * named "Insurance plans" does not match every page on an insurance site.
 */
export function termsForCategory(label, extra = {}) {
  const full = clean(label);
  const words = full
    .split(' ')
    .filter((word) => word.length >= 4 && !GENERIC.has(word))
    .flatMap((word) => [word, singular(word)]);

  // "Insurance plans" is as useless a term as "insurance": a label made only of generic words
  // identifies nothing, so it contributes nothing rather than matching every page on the site.
  const allGeneric = full.split(' ').every((word) => GENERIC.has(word));

  const key = categoryKey(label);
  const terms = [
    ...(allGeneric ? [] : [full]),
    ...words,
    ...(CATEGORY_LEXICON[key] ?? []),
    ...(extra[key] ?? []),
  ].map(clean);

  return [...new Set(terms)].filter(Boolean);
}

/**
 * Everything the tilt needs, resolved once against the site it belongs to.
 *
 * The site's own categories are what a gap is measured against — not a fixed list — which is what
 * makes this work for a site that sells nothing resembling insurance.
 *
 * @param {object|null} focus the stored focus row `{ category, terms, startedAt }`
 * @param {object} site the site row, for `categories`
 * @returns {object|null} `{ category, startedAt, vocabulary: { [label]: string[] } }`
 */
export function focusContext(focus, site = {}) {
  if (!focus?.category) return null;

  const categories = site.categories?.length ? site.categories : [focus.category];
  return {
    category: focus.category,
    startedAt: focus.startedAt ?? null,
    vocabulary: Object.fromEntries(
      categories.map((label) => [label, termsForCategory(label, focus.terms ?? {})]),
    ),
  };
}

/** Which of this site's categories a piece of text plausibly belongs to. */
export function categoriesIn(text, ctx) {
  const haystack = clean(text);
  if (!haystack || !ctx) return [];
  return Object.entries(ctx.vocabulary)
    .filter(([, terms]) => matchesTerms(haystack, terms))
    .map(([label]) => label);
}

/**
 * Where one piece of text sits relative to the focus.
 *
 * `neutral` is the case that matters most and the one a naive filter gets wrong: "add a pricing page"
 * names no category, and it is not off-focus — it is the page the focus category needs.
 *
 * @returns {'on'|'off'|'neutral'}
 */
export function focusStanceOf(text, ctx) {
  if (!ctx?.category) return 'neutral';
  const found = categoriesIn(text, ctx);
  if (!found.length) return 'neutral';
  return found.includes(ctx.category) ? 'on' : 'off';
}

/** Added to a gap in the focus category. Enough to lift it past a near-tie, not enough to bury demand. */
const FOCUS_BOOST = 20;

/** A gap that belongs to a category we are not competing in yet keeps half its priority. */
const OFF_FOCUS_FACTOR = 0.5;

/** The text a queue entry should be judged on: its title plus whatever names a subject in its detail. */
export function textOfGap(item) {
  const detail = item.detail ?? {};
  return [item.title, detail.query, detail.topic, detail.category, detail.label, detail.needs]
    .filter(Boolean)
    .join(' ');
}

/**
 * Re-ranks a gap queue around the focus category.
 *
 * Every entry keeps its original priority under `basePriority` and gains a `focus` stance, so the UI
 * can show what the tilt did and a reader can disagree with it. Nothing is dropped: widening the
 * focus later must not need a re-crawl, only a different setting.
 *
 * @param {object[]} queue from `buildQueue`
 * @param {object|null} ctx from `focusContext`
 */
export function applyFocus(queue, ctx) {
  if (!ctx?.category) return queue.map((item) => ({ ...item, focus: 'neutral', basePriority: item.priority }));

  return queue
    .map((item) => {
      const stance = focusStanceOf(textOfGap(item), ctx);
      const priority =
        stance === 'on'
          ? Math.min(100, item.priority + FOCUS_BOOST)
          : stance === 'off'
            ? Math.round(item.priority * OFF_FOCUS_FACTOR)
            : item.priority;

      const reasons = [...(item.reasons ?? [])];
      if (stance === 'on') reasons.unshift(`in your focus category (${ctx.category})`);
      if (stance === 'off') reasons.push(`outside your focus category (${ctx.category})`);

      return { ...item, priority, basePriority: item.priority, focus: stance, reasons };
    })
    .sort((a, b) => b.priority - a.priority);
}

/**
 * The instruction a focus adds to a brief.
 *
 * Only for `on` and `neutral` gaps. Forcing "write this for pet" onto a gap that is plainly about
 * motor insurance would produce a page about neither, and the point of a focus is to write fewer,
 * better pages — not to bend every page towards one word.
 */
export function focusNote(stance, ctx, siteName) {
  if (!ctx?.category || stance === 'off') return null;
  const label = ctx.category.toLowerCase();
  if (stance === 'on') {
    return (
      `${siteName} is concentrating on ${label} right now, and this page is part of that. Write it as the ` +
      `best page on the ${label} case specifically — real ${label} examples, real numbers, and the questions ` +
      'buyers in that category actually ask.'
    );
  }
  return (
    `${siteName} is concentrating on ${label} right now. This page serves every category, so lead with the ` +
    `${label} case and cover the others briefly rather than giving all of them equal weight.`
  );
}

/**
 * URL-path terms for the focus, used to steer a crawl.
 *
 * A competitor crawl is capped at 25 pages. Spending those on `/pet-insurance/*` rather than on
 * whatever the navigation happens to link first is the difference between a profile of their pet
 * offering and a profile of their home page.
 */
export const focusTerms = (ctx) => (ctx?.category ? (ctx.vocabulary[ctx.category] ?? []) : []);
