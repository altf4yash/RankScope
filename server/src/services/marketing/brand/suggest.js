import { normalizeInputUrl } from '../../../utils/url.js';
import { assertPublicUrl } from '../../../utils/ssrf.js';
import { HttpError } from '../../../utils/errors.js';
import { logger } from '../../../utils/logger.js';
import { generateJson, isAiConfigured } from '../../ai/aiClient.js';
import { crawlPage } from '../../crawler/crawler.js';
import { suggestFromPage } from '../../sites/inspect.js';
import { TONES } from './profile.js';

/**
 * "Draft the brand from the website" — a first version of the profile, read from the business's own
 * home and about pages.
 *
 * The same two rules as site autofill (`sites/inspect.js`), which this reuses:
 *   * **Suggestions, never writes.** Nothing is saved. The screen offers each suggestion next to the
 *     field it would fill, and a person accepts it. A wrong brand voice silently written into every
 *     later post is far worse than an empty field.
 *   * **Only from the pages.** The model is told to use what the pages say and nothing it may know
 *     about the company from elsewhere, and to leave a field empty rather than guess.
 *
 * Without an AI provider it still returns what markup and the site record can establish (the meta
 * description as a summary, the site's categories as offerings), with a warning instead of a 503.
 */

const RENDER = true;
const ABOUT_PATH = /\/(about|about-us|company|who-we-are|our-story)(\/|$)/i;
const TEXT_EXCERPT = 2500;

const SYSTEM = [
  'You draft a brand profile for a marketing team, from the business\'s own web pages.',
  '',
  'Use only what the pages say. Do not use anything you may know about the company from elsewhere.',
  'Leave a field empty (or an empty list) when the pages do not support it. Never invent prices,',
  'statistics, licence numbers, awards or customer names.',
  '',
  '- `summary`: two or three sentences on what the business does and for whom.',
  '- `positioning`: one or two sentences on why a customer would choose it, as the pages argue it.',
  `- \`voice.tone\`: exactly one of ${TONES.join(', ')} — whichever the pages' own writing is closest to.`,
  '- `voice.traits`: up to five adjectives describing how the pages sound.',
  '- `voice.do` / `voice.dont`: up to five short writing rules each, inferred from how the pages write.',
  '- `offerings`: the products or services the pages sell, each with a short description and up to four',
  '  benefits the pages actually claim. Use the site\'s own category names for `category` when one fits.',
  '- `personas`: up to three kinds of customer the pages speak to, with their goals and pains.',
  '- `brandTerms`: other names the business goes by on the pages, not the main name.',
].join('\n');

const STRINGS = { type: 'array', items: { type: 'string' } };

const SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    positioning: { type: 'string' },
    voice: {
      type: 'object',
      properties: { tone: { type: 'string' }, traits: STRINGS, do: STRINGS, dont: STRINGS },
      required: ['tone', 'traits', 'do', 'dont'],
    },
    offerings: {
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, category: { type: 'string' }, description: { type: 'string' }, benefits: STRINGS },
        required: ['name', 'category', 'description', 'benefits'],
      },
    },
    personas: {
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, description: { type: 'string' }, goals: STRINGS, pains: STRINGS },
        required: ['name', 'description', 'goals', 'pains'],
      },
    },
    brandTerms: STRINGS,
  },
  required: ['summary', 'positioning', 'voice', 'offerings', 'personas', 'brandTerms'],
};

const clean = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanList = (value, { items, max }) =>
  (Array.isArray(value) ? value : [])
    .map((entry) => clean(entry, max))
    .filter(Boolean)
    .filter((entry, index, all) => all.findIndex((other) => other.toLowerCase() === entry.toLowerCase()) === index)
    .slice(0, items);

/** A category the model named, mapped onto the site's own spelling, or null. */
const siteCategory = (value, categories) => {
  const wanted = clean(value, 100).toLowerCase();
  return wanted ? (categories.find((entry) => entry.toLowerCase() === wanted) ?? null) : null;
};

/**
 * A model's answer, cut down to what the profile parsers accept. Pure.
 *
 * Trimmed and capped rather than rejected: a suggestion with one over-long benefit is still useful,
 * and the person editing it is the real validator.
 */
export function cleanSuggestion(data = {}, site = {}) {
  const categories = site.categories ?? [];
  const tone = clean(data.voice?.tone, 40).toLowerCase();
  const name = clean(site.name, 200).toLowerCase();

  return {
    summary: clean(data.summary, 1000) || null,
    positioning: clean(data.positioning, 600) || null,
    voice: {
      tone: TONES.includes(tone) ? tone : null,
      traits: cleanList(data.voice?.traits, { items: 5, max: 40 }),
      do: cleanList(data.voice?.do, { items: 5, max: 200 }),
      dont: cleanList(data.voice?.dont, { items: 5, max: 200 }),
    },
    offerings: (Array.isArray(data.offerings) ? data.offerings : [])
      .map((entry) => ({
        name: clean(entry?.name, 200),
        category: siteCategory(entry?.category, categories),
        description: clean(entry?.description, 600) || null,
        benefits: cleanList(entry?.benefits, { items: 4, max: 200 }),
      }))
      .filter((entry) => entry.name)
      .slice(0, 8),
    personas: (Array.isArray(data.personas) ? data.personas : [])
      .map((entry) => ({
        name: clean(entry?.name, 120),
        description: clean(entry?.description, 400) || null,
        goals: cleanList(entry?.goals, { items: 4, max: 200 }),
        pains: cleanList(entry?.pains, { items: 4, max: 200 }),
      }))
      .filter((entry) => entry.name)
      .slice(0, 3),
    brandTerms: cleanList(data.brandTerms, { items: 8, max: 60 }).filter((term) => term.toLowerCase() !== name),
  };
}

/** What a person can establish without a model: the page's own description, the site's own categories. */
export function markupSuggestion(evidence, site = {}) {
  return {
    summary: clean(evidence?.description, 1000) || null,
    positioning: null,
    voice: { tone: null, traits: [], do: [], dont: [] },
    offerings: (site.categories ?? []).map((category) => ({ name: category, category, description: null, benefits: [] })),
    personas: [],
    brandTerms: [],
  };
}

/** The pages' evidence, rendered as the model reads it. */
function promptFor(site, pages) {
  const lines = [`Business: ${site.name} (${site.domain})`];
  if (site.industry) lines.push(`Industry: ${site.industry}`);
  if (site.categories?.length) lines.push(`The site's own categories: ${site.categories.join(', ')}`);
  for (const { url, evidence, text } of pages) {
    lines.push('', `--- Page: ${url} ---`);
    if (evidence.title) lines.push(`Title: ${evidence.title}`);
    if (evidence.description) lines.push(`Description: ${evidence.description}`);
    if (evidence.headings.length) lines.push(`Headings: ${evidence.headings.join(' · ')}`);
    if (evidence.nav.length) lines.push(`Navigation: ${evidence.nav.join(' · ')}`);
    if (text) lines.push(`Text: ${text}`);
  }
  return lines.join('\n');
}

async function readPage(url, domain) {
  const page = await crawlPage(url, { render: RENDER });
  if (page.error) return null;
  return {
    url: page.finalUrl || url,
    page,
    evidence: suggestFromPage(page, domain).evidence,
    text: clean(page.content?.text, TEXT_EXCERPT),
  };
}

/**
 * Reads the home page (and the about page when it links to one) and suggests a brand profile.
 *
 * @returns {Promise<{ suggestion, source, pages, usedAi, warnings, costUsd }>}
 */
export async function suggestBrand(site) {
  const startUrl = normalizeInputUrl(site.crawlDefaults?.startUrl || `https://${site.domain}`);
  await assertPublicUrl(startUrl);

  const home = await readPage(startUrl, site.domain);
  if (!home) throw new HttpError(422, `Could not read ${startUrl}`);

  const pages = [home];
  const aboutLink = (home.page.links?.items ?? []).find((link) => link.type === 'internal' && ABOUT_PATH.test(link.url));
  if (aboutLink) {
    const about = await readPage(aboutLink.url, site.domain).catch(() => null);
    if (about) pages.push(about);
  }

  const warnings = [];
  const words = pages.reduce((total, entry) => total + (entry.evidence.wordCount ?? 0), 0);
  if (words < 150) warnings.push(`The pages have only ${words} words of text, so there was little to read.`);

  const fallback = markupSuggestion(home.evidence, site);
  const read = pages.map((entry) => entry.url);

  if (!isAiConfigured()) {
    warnings.push('No AI provider is configured, so only the page description and the site\'s categories were used.');
    return { suggestion: fallback, source: 'markup', pages: read, usedAi: false, warnings, costUsd: null };
  }

  try {
    const { data, usage } = await generateJson({
      label: 'marketing:brand-suggest',
      system: SYSTEM,
      schema: SCHEMA,
      prompt: promptFor(site, pages),
      spend: { siteId: site.id, feature: 'brand' },
    });
    const suggestion = cleanSuggestion(data, site);
    // Markup still fills what the model left empty
    if (!suggestion.summary) suggestion.summary = fallback.summary;
    if (!suggestion.offerings.length) suggestion.offerings = fallback.offerings;

    logger.info(
      `Brand: suggested a profile for ${site.domain} from ${read.length} page(s) — ` +
        `${suggestion.offerings.length} offerings, ${suggestion.personas.length} personas`,
    );
    return { suggestion, source: 'ai', pages: read, usedAi: true, warnings, costUsd: usage?.cost?.total_cost ?? null };
  } catch (err) {
    logger.warn(`Brand: suggest for ${site.domain} failed: ${err.message}`);
    warnings.push(`Could not read the pages with AI (${err.message}), so only the page's own markup was used.`);
    return { suggestion: fallback, source: 'markup', pages: read, usedAi: false, warnings, costUsd: null };
  }
}
