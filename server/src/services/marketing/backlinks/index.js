import { metricsStore } from '../../../store/metricsStore.js';
import { competitorStore } from '../../../store/competitorStore.js';
import { offpageStore } from '../../../store/offpageStore.js';
import { logger } from '../../../utils/logger.js';
import { generateJson, isProviderConfigured } from '../../ai/aiClient.js';
import { registrableDomain } from '../../gsc/metrics.js';
import { aiCitedSources, scoreDomains } from '../../offpage/index.js';
import { domainOf } from '../links/shape.js';
import { readTarget } from './page.js';
import { assembleCandidates } from './plan.js';
import { PLATFORMS } from './platforms.js';

/**
 * Everything the Backlink Planner needs before its one writing pass: the candidates from the four
 * sources, each page opened, and each site's strength. Slow parts are capped: at most 45 pages read,
 * six at a time, and three grounded searches run together.
 */

const MAX_READS = 45;
/** Which pages to open first when there are more than the budget: the likeliest wins, then the rest. */
const READ_ORDER = { mention: 0, search: 1, cited: 2 };
const READS_AT_ONCE = 6;
const SEARCH = 'perplexity';
// Link schemes are spam whatever the engine calls them
const SPAMMY = /\b(buy|paid post|sponsored post|guest post(ing)? service|link insertion|pbn|backlinks? (service|package)|seo (agency|service)|bulk)\b/i;

const SEARCH_SCHEMA = {
  type: 'object',
  properties: {
    opportunities: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          url: { type: 'string', description: 'The exact page: the resource list, the association member page, the award entry page, the write-for-us page, the podcast guest page' },
          type: { type: 'string', description: 'Resource page, Association, Award, Guest article, Podcast, News coverage, Partner page or Community' },
          why: { type: 'string', description: 'One short line: why this page would link to this business' },
        },
        required: ['name', 'url', 'type', 'why'],
      },
    },
  },
  required: ['opportunities'],
};

export const isBacklinkSearchConfigured = () => isProviderConfigured(SEARCH);

/** Pages found by two grounded searches; only real, non-spam web addresses. */
async function searchOpportunities(site, { industry, country, target, known }) {
  if (!isBacklinkSearchConfigured()) return { found: [], note: 'Web search needs a Perplexity key (Settings → AI).', costUsd: null };
  const ask = (focus) =>
    generateJson({
      label: 'marketing:tool:backlink-discovery',
      provider: SEARCH,
      system: 'You find real link-building opportunities. Use live web search. Name only pages that exist today. Never name link-selling, paid-post or SEO services.',
      prompt: [`Business: ${industry || 'a business'} in ${country || 'India'}. Its page to promote: ${target}.`, `List up to 20 ${focus}.`, `Leave out: ${known.slice(0, 40).join(', ') || 'nothing'}.`, 'For each: the name, the exact URL of the page, its type, and one line on why it would link to this business.'].join('\n'),
      schema: SEARCH_SCHEMA,
      spend: { siteId: site.id, feature: 'tool' },
    });
  const answers = await Promise.allSettled([
    ask(`resource pages ("useful links", guides that list services), industry associations and member directories, and awards or rankings in ${country || 'the country'} that a business like this could appear on`),
    ask(`publications and blogs about ${industry || 'this industry'} that accept guest articles or expert contributions (give the write-for-us or contributor page), and podcasts that interview guests in this field`),
    ask(`news outlets, sections and journalists in ${country || 'the country'} who regularly cover ${industry || 'this industry'} (give the outlet's contact, tips or author page), and newsletters on the topic`),
  ]);
  const ok = answers.filter((answer) => answer.status === 'fulfilled').map((answer) => answer.value);
  if (!ok.length) return { found: [], note: `Web search did not answer (${String(answers[0].reason?.message ?? '').slice(0, 120)}).`, costUsd: null };
  const found = ok
    .flatMap((answer) => answer.data?.opportunities ?? [])
    .filter((row) => /^https?:\/\//i.test(String(row?.url ?? '')) && domainOf(row.url) && !SPAMMY.test(`${row.name} ${row.why} ${row.url}`));
  return { found, note: null, costUsd: ok.reduce((sum, answer) => sum + (answer.usage?.cost?.total_cost ?? 0), 0) || null };
}

/** Runs `work` over `items`, `limit` at a time. */
async function inBatches(items, limit, work) {
  const out = [];
  for (let i = 0; i < items.length; i += limit) out.push(...(await Promise.all(items.slice(i, i + limit).map(work))));
  return out;
}

/**
 * @returns {Promise<{ candidates, reads, strengths, discovery, costUsd }>}
 */
export async function prepareBacklinks(site, { target, industry, country, market, discover = true }) {
  const own = registrableDomain(domainOf(site.domain) ?? site.domain);
  const [links, cited, rivals] = await Promise.all([
    metricsStore.links.find({ siteId: site.id }),
    aiCitedSources(site, { limit: 30 }).catch(() => ({ rows: [] })),
    competitorStore.list(site.id).catch(() => []),
  ]);
  // A competitor the person tracks will not link to us, however often AI answers cite it. This list, not a
  // model's judgement, decides: asked to name rivals, the model dropped Indiatimes and Moneycontrol
  const trackedRivals = new Set(rivals.filter((row) => row.kind === 'competitor' && row.status === 'tracked').map((row) => registrableDomain(row.domain)));
  cited.rows = cited.rows.filter((row) => !trackedRivals.has(registrableDomain(row.domain)));
  const tracked = links.map((link) => registrableDomain(link.siteUrl ?? '')).filter(Boolean);
  // Mentions already in the tracker and not yet won
  const mentions = links.filter((link) => link.type === 'Unlinked mention' && link.url && link.status !== 'live');

  const search = discover ? await searchOpportunities(site, { industry, country, target, known: [...tracked, ...cited.rows.map((row) => row.domain)] }) : { found: [], note: null, costUsd: null };
  const candidates = assembleCandidates({ mentions, cited: cited.rows, found: search.found, platforms: PLATFORMS, market, own, tracked });

  // Open each page (platforms are known; their page is the sign-up itself)
  const toRead = candidates
    .filter((row) => row.source !== 'platform')
    .sort((a, b) => READ_ORDER[a.source] - READ_ORDER[b.source])
    .slice(0, MAX_READS);
  const results = await inBatches(toRead, READS_AT_ONCE, (row) => readTarget(row.url, { domain: own, brand: site.name }));
  const reads = Object.fromEntries(toRead.map((row, index) => [row.id, results[index]]));

  // Strength: Open PageRank, cached 30 days per site (free); never blocks the plan
  const roots = [...new Set(candidates.map((row) => row.root))];
  await scoreDomains(site, { extra: roots }).catch((err) => logger.warn(`Backlinks: strength not scored: ${err.message}`));
  const domains = await offpageStore.domains.find({ siteId: site.id }).catch(() => []);
  const strengths = Object.fromEntries(domains.filter((row) => row.pageRank != null).map((row) => [row.domain, row.pageRank]));

  const unreadable = toRead.filter((row) => reads[row.id] && !reads[row.id].readable).length;
  return {
    candidates,
    reads,
    strengths,
    costUsd: search.costUsd,
    discovery: {
      searched: discover && isBacklinkSearchConfigured(),
      fromSearch: candidates.filter((row) => row.source === 'search').length,
      read: toRead.length,
      unreadable,
      note: search.note ?? (unreadable ? `${unreadable} page(s) would not open for our crawler (often bot protection); open them in a browser.` : null),
    },
  };
}
