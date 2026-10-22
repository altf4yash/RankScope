import { config } from '../../../config/index.js';
import { learningStore } from '../../../store/learningStore.js';
import { marketingStore } from '../../../store/marketingStore.js';
import { logger } from '../../../utils/logger.js';
import { generateJson } from '../../ai/aiClient.js';
import { agentActor, recordEvent } from '../../audit/index.js';
import { marketOf } from '../brand/profile.js';
import { isTrendResearchConfigured, retrievedHosts } from '../research/trends.js';
import { FRIGHTENING } from './designed.js';
import { getKit } from './index.js';

/**
 * What social posts in the brand's industry and country look like now (the user, 2026-10-21: the engine must
 * understand the market, not only its own history). One search-grounded call a week (Perplexity, as the trend
 * research): short, actionable style notes for the art director, each kept only when a source it cites is among the
 * pages the engine really read (`retrievedHosts`), like the trend research. Notes are ideas the art director may
 * use where they suit a post; code still owns the words, safety, the brand and the budget. Stored with the design
 * lessons (`lessons.market`), which the weekly lessons task keeps. About a cent a run, so the task starts off.
 */

export const MAX_NOTES = 5;

const SYSTEM = [
  'You are a design researcher for a social media studio. You have live web search: use it.',
  'Report only what your search results support, and cite the exact URL of a result for every note.',
  'Do not include anything you cannot cite. An empty list is a correct answer.',
  'Prefer design and marketing trade press, platform announcements and recent case studies from the last 90 days.',
  'Each note is a concrete visual instruction an art director can use in one image prompt: layout, typography, colour, photography or illustration style, or post format. No slogans, no copy to write, no brand names.',
].join('\n');

const SOURCE = { type: 'object', properties: { title: { type: 'string' }, url: { type: 'string' } }, required: ['title', 'url'] };

export const TRENDS_SCHEMA = {
  type: 'object',
  properties: {
    notes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          note: { type: 'string', description: 'One concrete visual instruction, under 25 words' },
          why: { type: 'string', description: 'One sentence: what is changing, with the source' },
          sources: { type: 'array', items: SOURCE },
        },
        required: ['note', 'why', 'sources'],
      },
    },
  },
  required: ['notes'],
};

const clean = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const hostOf = (url) => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.hostname.replace(/^www\./, '').toLowerCase() : null;
  } catch {
    return null;
  }
};

/**
 * Keeps what the search supports and the art director may use: a cited source the engine read, nothing
 * frightening (image models draw what they read), and no quotation marks (whatever is quoted gets lettered).
 * Returns `{ notes, dropped }`. Pure.
 */
export function verifyDesignNotes(data, hosts) {
  const notes = [];
  const dropped = [];
  for (const entry of Array.isArray(data?.notes) ? data.notes : []) {
    const note = clean(entry?.note, 220).replace(/["“”]/g, '');
    const sources = (Array.isArray(entry?.sources) ? entry.sources : [])
      .filter((source) => hosts.has(hostOf(source?.url)))
      .map((source) => ({ title: clean(source.title, 160) || hostOf(source.url), url: source.url }))
      .slice(0, 2);
    if (!note) continue;
    if (!sources.length) dropped.push({ note, reason: entry?.sources?.length ? 'its sources were not among the pages the engine read' : 'it cited no source' });
    else if (FRIGHTENING.test(note)) dropped.push({ note, reason: 'it names something frightening' });
    else notes.push({ note, why: clean(entry?.why, 300), sources });
  }
  return { notes: notes.slice(0, MAX_NOTES), dropped };
}

const promptFor = ({ site, place, market, platforms, today }) =>
  [
    `Business: ${site.name} (${site.domain})`,
    site.industry ? `Industry: ${site.industry}` : '',
    site.categories?.length ? `Categories: ${site.categories.join(', ')}` : '',
    `Country: ${place || market}`,
    platforms.length ? `Channels: ${platforms.join(', ')}` : '',
    '',
    `Today is ${today}.`,
    `Up to ${MAX_NOTES} current design trends for social media posts (single images and carousels) in this industry and country,`,
    'from the last 90 days: what layouts, typography, colour, photography or illustration styles and post formats are getting',
    'attention and engagement now. Each note is something an art director can put in one image prompt.',
  ]
    .filter((line) => line !== '')
    .join('\n');

/**
 * The weekly `designtrends` task: one grounded search, verified notes stored with the design lessons, and the run in
 * the audit trail as the design agent (the agent report shows it). `{ skip }` without a Perplexity key.
 */
export async function runDesignTrends(site, { actor = agentActor('design-agent'), now = new Date() } = {}) {
  if (!isTrendResearchConfigured()) return { skip: 'design trends need a search-grounded engine (a Perplexity API key in Settings → AI)' };
  const [{ kit }, profile] = await Promise.all([getKit(site), marketingStore.getProfile(site.id)]);
  const prefs = profile?.contentPreferences ?? {};
  const platforms = prefs.platforms ?? Object.keys(prefs.postsPerPlatform ?? {});
  const { data, sources } = await generateJson({
    label: 'media:design-trends',
    provider: 'perplexity',
    system: SYSTEM,
    schema: TRENDS_SCHEMA,
    prompt: promptFor({ site, place: kit.setting, market: marketOf(profile, config.visibility.country), platforms, today: now.toISOString().slice(0, 10) }),
    spend: { siteId: site.id, feature: 'media' },
  });
  const { notes, dropped } = verifyDesignNotes(data, retrievedHosts(sources));
  const market = { notes, dropped: dropped.length, at: now.toISOString() };
  const stored = (await learningStore.designLessons.find({ siteId: site.id }))[0] ?? null;
  if (stored) await learningStore.designLessons.update(site.id, stored.id, { lessons: { ...(stored.lessons ?? {}), market } });
  else await learningStore.designLessons.insert({ siteId: site.id, lessons: { best: [], avoid: [], formats: [], measured: 0, designed: 0, market }, summary: null });
  const text = `${notes.length} design trend note(s) kept${dropped.length ? `, ${dropped.length} dropped (no source the search read, or unsafe)` : ''}`;
  logger.info(`Design trends: ${site.domain}: ${text}`);
  await recordEvent({
    actor,
    siteId: site.id,
    action: 'marketing.design.trends',
    entityType: 'marketing_design_lessons',
    entityId: site.id,
    summary: `Read the market for design trends: ${text}`,
    details: { why: 'A weekly look at how posts in this industry and country are designed now, so the art director can use what is working; only notes with a source the search read are kept.', notes, dropped },
  });
  return { text, notes, dropped };
}
