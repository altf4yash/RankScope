import { config } from '../../../config/index.js';
import { focusStore } from '../../../store/focusStore.js';
import { planningStore, RUN_SUMMARY_FIELDS } from '../../../store/planningStore.js';
import { publicationStore } from '../../../store/publicationStore.js';
import { HttpError } from '../../../utils/errors.js';
import { logger } from '../../../utils/logger.js';
import { recordEvent } from '../../audit/index.js';
import { focusContext, focusStanceOf } from '../../competitors/focus.js';
import { pageKey } from '../../gsc/metrics.js';
import { buildOverview } from '../../gsc/report.js';
import { articleUrlFor } from '../../publish/liveCheck.js';
import { withBrandTerms } from '../brand/index.js';
import { buildBrandContext } from '../brand/context.js';
import { learnedFor } from '../learning/model.js';
import { marketOf, timezoneOf } from '../brand/profile.js';
import { rankOpportunities } from './opportunities.js';
import { tagsFor, upcomingMoments, vocabularyOf } from './seasonal.js';
import { researchTrends } from './trends.js';

/**
 * The Marketing Research Agent.
 *
 * Gathers what the platform already knows (search demand, AI visibility, competitor gaps, what we
 * published and how it did) plus the seasonal calendar and, when a grounded engine is configured,
 * live trends — and ranks it all into opportunities. The deterministic part costs nothing and always
 * runs; only the trend step is a paid call, and it can be switched off per run.
 *
 * A run is stored whole, so a plan made from it can always show the evidence it was made from, even
 * after newer research has replaced it.
 */

/** How far ahead the calendar and the trend search look. */
export const LOOKAHEAD_DAYS = 56;

/** Today's date where the business is, not where the server is. */
export function todayIn(timezone, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (type) => parts.find((part) => part.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** What we already published and how Google has seen it, for "repurpose what works" opportunities. */
async function performanceOf(site) {
  const publications = await publicationStore.list(site.id, { status: null });
  if (!publications.length) return { published: [] };

  let pages = [];
  try {
    pages = (await buildOverview(await withBrandTerms(site), { days: 28 })).pages ?? [];
  } catch {
    pages = [];
  }
  const byKey = new Map(pages.map((page) => [pageKey(page.page), page]));

  return {
    published: publications.map((publication) => {
      const url = articleUrlFor(site, publication.slug);
      const seen = byKey.get(pageKey(url));
      return {
        title: publication.article?.title ?? publication.slug,
        slug: publication.slug,
        url,
        status: publication.status,
        liveStatus: publication.live?.status ?? null,
        impressions: seen?.impressions ?? 0,
        clicks: seen?.clicks ?? 0,
      };
    }),
  };
}

/**
 * Runs the research agent for one site and stores the result.
 *
 * @param {object} site
 * @param {object} [options] `{ includeTrends, actor }`
 */
export async function runResearch(site, { includeTrends = true, actor = null } = {}) {
  const context = await buildBrandContext(site);
  const profile = context.brand.profile;
  const market = marketOf(profile, config.visibility.country);
  const today = todayIn(timezoneOf(profile, market));

  const vocabulary = vocabularyOf({
    industry: site.industry,
    categories: site.categories ?? [],
    offerings: context.brand.offerings,
    summary: profile.summary,
  });
  const moments = upcomingMoments({ from: today, days: LOOKAHEAD_DAYS, tags: tagsFor(vocabulary), market });

  const [performance, trends, focusRow, learned] = await Promise.all([
    performanceOf(site),
    includeTrends
      ? researchTrends({ site, brand: context.brand, market, from: today, days: LOOKAHEAD_DAYS, focus: context.focus?.category })
      : Promise.resolve({ available: false, reason: 'Trend research was not requested for this run.', items: [], events: [] }),
    focusStore.get(site.id),
    learnedFor(site),
  ]);

  const focus = focusContext(focusRow, site);
  const prefs = profile.contentPreferences ?? {};
  const signals = {
    today,
    market,
    search: context.search,
    visibility: context.visibility,
    gaps: context.gaps,
    performance,
    moments,
  };
  const { opportunities, excluded } = rankOpportunities(
    { ...signals, trends },
    {
      stanceOf: (text) => focusStanceOf(text, focus),
      prioritize: prefs.topicsToPrioritize ?? [],
      avoid: prefs.topicsToAvoid ?? [],
      sourceLifts: learned.sources,
    },
  );

  const run = await planningStore.researchRuns.insert({
    siteId: site.id,
    status: 'done',
    includeTrends,
    opportunityCount: opportunities.length,
    signals: { ...signals, excluded },
    trends,
    opportunities,
    costUsd: trends.costUsd ?? null,
    provider: trends.provider ?? null,
    model: trends.model ?? null,
    createdBy: actor?.username ?? actor?.name ?? null,
    finishedAt: new Date().toISOString(),
  });

  recordEvent({
    actor,
    agent: 'research-agent',
    siteId: site.id,
    action: 'marketing.research',
    entityType: 'research_run',
    entityId: run.id,
    summary: `Found ${opportunities.length} opportunities${trends.available ? `, ${trends.items.length} trends` : ''}`,
    details: { costUsd: run.costUsd, trends: trends.available, excluded: excluded.length },
  });
  logger.info(`Research: ${site.domain} — ${opportunities.length} opportunities${run.costUsd ? `, $${run.costUsd.toFixed(4)}` : ''}`);
  return run;
}

/** Runs for the screen's history, newest first. Summary columns only. */
export async function listResearch(site, { limit = 20 } = {}) {
  const rows = await planningStore.researchRuns.find({ siteId: site.id }, { fields: RUN_SUMMARY_FIELDS });
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
}

export async function getResearch(site, runId) {
  const run = await planningStore.researchRuns.get(site.id, runId);
  if (!run) throw new HttpError(404, 'Research run not found');
  return run;
}

/** The newest finished run, or null. */
export async function latestResearch(site) {
  const [newest] = await listResearch(site, { limit: 1 });
  return newest ? planningStore.researchRuns.get(site.id, newest.id) : null;
}
