import { config } from '../../../config/index.js';
import { logger } from '../../../utils/logger.js';
import { generateJson, isProviderConfigured } from '../../ai/aiClient.js';
import { addDays, daysBetween } from './seasonal.js';

/**
 * What is trending, and what is coming up, for one business — from a search-grounded engine only.
 *
 * Trends from a model without live search are its training data dressed up as news, so this always
 * asks Perplexity (whatever AI_PROVIDER is) and is skipped, with a reason, when there is no key.
 *
 * Grounded is not the same as true: a model can still name a source it did not read. So a trend is
 * kept only when at least one URL it cites is among the pages the engine actually retrieved for this
 * request (`search_results`), and a dated event only when its date falls inside the window asked about.
 */

const PROVIDER = 'perplexity';
const MAX_TRENDS = 8;
const MAX_EVENTS = 8;

const SYSTEM = [
  'You are a market researcher for a marketing team. You have live web search: use it.',
  '',
  'Report only what your search results support, and cite the exact URL of a result for every item.',
  'Do not include anything you cannot cite. An empty list is a correct answer.',
  'Prefer news, official announcements, regulators and reputable trade press from the last 60 days.',
  'Never invent statistics. Do not repeat the business\'s own marketing back as a trend.',
].join('\n');

const SOURCE = {
  type: 'object',
  properties: { title: { type: 'string' }, url: { type: 'string' } },
  required: ['title', 'url'],
};

const SCHEMA = {
  type: 'object',
  properties: {
    trends: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          topic: { type: 'string', description: 'Short topic name a content planner can act on' },
          whyNow: { type: 'string', description: 'One sentence: what changed recently, with the source' },
          momentum: { type: 'string', description: 'rising, steady or seasonal' },
          category: { type: 'string', description: "One of the business's categories, or empty" },
          questions: { type: 'array', items: { type: 'string' }, description: 'Questions people are asking about it' },
          sources: { type: 'array', items: SOURCE },
        },
        required: ['topic', 'whyNow', 'momentum', 'category', 'questions', 'sources'],
      },
    },
    events: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          date: { type: 'string', description: 'YYYY-MM-DD' },
          why: { type: 'string', description: 'Why it matters to this business' },
          source: SOURCE,
        },
        required: ['name', 'date', 'why', 'source'],
      },
    },
  },
  required: ['trends', 'events'],
};

const clean = (value, max = 300) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

const hostOf = (url) => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.hostname.replace(/^www\./, '').toLowerCase() : null;
  } catch {
    return null;
  }
};

/** The URLs the engine really retrieved, from `search_results` objects or a plain `citations` list. */
export function retrievedHosts(searchResults) {
  return new Set(
    (Array.isArray(searchResults) ? searchResults : [])
      .map((entry) => hostOf(typeof entry === 'string' ? entry : entry?.url))
      .filter(Boolean),
  );
}

/**
 * Keeps only what the search actually supports. Pure.
 *
 * @param {object} data       the model's JSON
 * @param {Set<string>} hosts `retrievedHosts(sources)`
 * @param {{ from: string, days: number, categories?: string[] }} window
 * @returns {{ items: object[], events: object[], dropped: { name: string, reason: string }[] }}
 */
export function verifyTrends(data, hosts, { from, days, categories = [] }) {
  const to = addDays(from, days);
  const cited = (source) => {
    const host = hostOf(source?.url);
    return host && hosts.has(host) ? { title: clean(source.title, 200) || host, url: source.url } : null;
  };
  const dropped = [];
  const drop = (name, reason) => dropped.push({ name: name || '(untitled)', reason });

  const items = [];
  for (const trend of Array.isArray(data?.trends) ? data.trends : []) {
    const sources = (Array.isArray(trend?.sources) ? trend.sources : []).map(cited).filter(Boolean);
    const topic = clean(trend?.topic, 160);
    if (!topic || !sources.length) {
      drop(topic, trend?.sources?.length ? 'its sources were not among the pages the engine read' : 'it cited no source');
      continue;
    }
    const momentum = ['rising', 'steady', 'seasonal'].includes(String(trend.momentum).toLowerCase())
      ? String(trend.momentum).toLowerCase()
      : 'steady';
    const category = categories.find((entry) => entry.toLowerCase() === clean(trend.category).toLowerCase()) ?? null;
    items.push({
      topic,
      whyNow: clean(trend.whyNow, 400),
      momentum,
      category,
      questions: (Array.isArray(trend.questions) ? trend.questions : []).map((question) => clean(question, 200)).filter(Boolean).slice(0, 4),
      sources: sources.slice(0, 3),
    });
  }

  const events = [];
  for (const event of Array.isArray(data?.events) ? data.events : []) {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(event?.date)) ? event.date : null;
    const source = cited(event?.source);
    const name = clean(event?.name, 160);
    if (!name || !date || date < from || date > to || !source) {
      drop(
        name,
        !date ? 'no valid date' : date < from || date > to ? `${date} is outside ${from} – ${to}` : 'its source was not among the pages the engine read',
      );
      continue;
    }
    events.push({ name, date, daysAway: daysBetween(from, date), why: clean(event.why, 300), source });
  }

  return { items: items.slice(0, MAX_TRENDS), events: events.sort((a, b) => a.date.localeCompare(b.date)).slice(0, MAX_EVENTS), dropped };
}

const promptFor = ({ site, brand, market, from, days, focus }) =>
  [
    `Business: ${site.name} (${site.domain})`,
    site.industry && `Industry: ${site.industry}`,
    `Market: ${market}`,
    site.audience && `Audience: ${site.audience}`,
    site.categories?.length && `Categories: ${site.categories.join(', ')}`,
    focus && `Competing first in: ${focus}`,
    brand.offerings.length && `Offerings: ${brand.offerings.filter((o) => o.active).map((o) => o.name).slice(0, 10).join(', ')}`,
    '',
    `Today is ${from}.`,
    `1. Up to ${MAX_TRENDS} topics trending in this market for this kind of business over the last 60 days: news,`,
    '   regulation changes, product changes, viral questions, shifts in what customers ask.',
    `2. Up to ${MAX_EVENTS} dated events between ${from} and ${addDays(from, days)} in ${market} that this business could`,
    '   create content around: festivals (with this year\'s exact date), regulatory deadlines, industry days, launches.',
  ]
    .filter((line) => line !== null && line !== undefined && line !== false && line !== 0)
    .join('\n');

export const isTrendResearchConfigured = () => isProviderConfigured(PROVIDER);

/**
 * @returns {Promise<{ available: boolean, reason?: string, items, events, dropped, costUsd, provider, model }>}
 */
export async function researchTrends({ site, brand, market, from, days = 56, focus = null }) {
  if (!isTrendResearchConfigured()) {
    return {
      available: false,
      reason: 'Trend research needs a search-grounded engine (a Perplexity API key in Settings → AI). Without one, trends are skipped rather than guessed.',
      items: [],
      events: [],
    };
  }

  try {
    const { data, sources, usage, model } = await generateJson({
      label: 'marketing:trends',
      provider: PROVIDER,
      system: SYSTEM,
      schema: SCHEMA,
      prompt: promptFor({ site, brand, market, from, days, focus }),
      spend: { siteId: site.id, feature: 'research' },
    });
    const verified = verifyTrends(data, retrievedHosts(sources), { from, days, categories: site.categories ?? [] });
    logger.info(
      `Research: ${site.domain} trends — ${verified.items.length} trends, ${verified.events.length} events kept, ${verified.dropped.length} dropped (${verified.dropped.map((d) => `${d.name}: ${d.reason}`).join('; ') || 'none'})`,
    );
    return {
      available: true,
      ...verified,
      costUsd: usage?.cost?.total_cost ?? null,
      provider: PROVIDER,
      model: model ?? config.ai.perplexity.model,
    };
  } catch (err) {
    logger.warn(`Research: ${site.domain} trend research failed: ${err.message}`);
    return { available: false, reason: `Trend research failed: ${err.message}`, items: [], events: [] };
  }
}
