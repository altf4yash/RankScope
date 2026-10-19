import { config } from '../../../config/index.js';
import { contentStore } from '../../../store/contentStore.js';
import { learningStore } from '../../../store/learningStore.js';
import { marketingStore } from '../../../store/marketingStore.js';
import { metricsStore } from '../../../store/metricsStore.js';
import { planningStore } from '../../../store/planningStore.js';
import { logger } from '../../../utils/logger.js';
import { emptyProfile, marketOf, timezoneOf } from '../brand/profile.js';
import { DEFAULT_TARGETS } from '../dashboard/metrics.js';
import { bestTimes, buildModel, findings, postOutcomes, predict, sourceLifts } from './forecast.js';

/**
 * The site's history, read once into the model the planner, the research and the loop share.
 *
 * Kept apart from `index.js` (the loop that changes plans) so planning can read it without importing
 * the code that edits plans: the two would otherwise import each other.
 */

const PIECE_FIELDS = ['id', 'platform', 'format', 'title', 'text', 'ideaId', 'planItemId', 'scheduledTime', 'publishedAt', 'status'];

export async function loadHistory(site, { now = new Date() } = {}) {
  const [pieces, postMetrics, ideas, targetRow, profileRow] = await Promise.all([
    contentStore.items.find({ siteId: site.id, status: 'published' }, { fields: PIECE_FIELDS }),
    metricsStore.postMetrics.find({ siteId: site.id }),
    planningStore.ideas.find({ siteId: site.id }),
    metricsStore.targets.find({ siteId: site.id }).then((rows) => rows[0] ?? null),
    marketingStore.getProfile(site.id),
  ]);
  const profile = profileRow ?? emptyProfile(site.id);
  const timezone = timezoneOf(profile, marketOf(profile, config.visibility.country));
  const targets = { ...DEFAULT_TARGETS, ...(targetRow?.targets ?? {}) };
  const outcomes = postOutcomes({ pieces, postMetrics, ideas, timezone, now });
  return { pieces, postMetrics, ideas, outcomes, targets, profile, timezone, model: buildModel(outcomes, targets) };
}

/**
 * What planning reads: the model, the lessons as lines for the planner's prompt, and each channel's
 * best measured hour. Never throws: a plan made without lessons is still a plan.
 */
export async function learnedFor(site) {
  try {
    const { model } = await loadHistory(site);
    return {
      model,
      lines: findings(model, { limit: 10 }).map((finding) => finding.text),
      times: Object.fromEntries(Object.entries(bestTimes(model)).map(([platform, best]) => [platform, best.time])),
      sources: sourceLifts(model),
    };
  } catch (err) {
    logger.warn(`Learning: ${site.domain} could not read the history: ${err.message}`);
    return { model: buildModel([], DEFAULT_TARGETS), lines: [], times: {}, sources: {} };
  }
}

/** The forecast for one calendar item, from the model. */
export function forecastFor(item, idea, model) {
  return predict({ platform: item.platform, format: item.format, source: idea?.opportunity?.source ?? (idea ? 'manual' : null), time: item.scheduledTime }, model);
}

/**
 * Writes (or refreshes) the forecast of each item. A frozen forecast (the post is out) is never moved:
 * a prediction that changes after the fact is not a prediction.
 */
export async function forecastItems(site, items, { model = null, ideas = null } = {}) {
  if (!items.length) return [];
  const usedModel = model ?? (await loadHistory(site)).model;
  const ideaList = ideas ?? (await planningStore.ideas.find({ siteId: site.id }));
  const ideaById = new Map(ideaList.map((idea) => [idea.id, idea]));
  const existing = new Map((await learningStore.forecasts.find({ siteId: site.id })).map((row) => [row.planItemId, row]));

  const out = [];
  for (const item of items) {
    const current = existing.get(item.id);
    if (current?.frozenAt) {
      out.push(current);
      continue;
    }
    const { predicted, basis } = forecastFor(item, ideaById.get(item.ideaId), usedModel);
    const fields = {
      planId: item.planId,
      contentId: item.contentId ?? current?.contentId ?? null,
      platform: item.platform,
      format: item.format,
      scheduledDate: item.scheduledDate,
      predicted,
      basis,
    };
    out.push(current ? await learningStore.forecasts.update(site.id, current.id, fields) : await learningStore.forecasts.insert({ ...fields, siteId: site.id, planItemId: item.id, verdict: 'pending' }));
  }
  return out;
}
