import { aiSpendStore } from '../../store/aiSpendStore.js';
import { logger } from '../../utils/logger.js';

/**
 * The AI spend ledger (migration 020). `generateJson` writes one row per paid call, so what a site has
 * spent is what it was charged, whatever was deleted since. Read spend from here, never by summing the
 * cost fields of rows that can be deleted.
 */

/** The provider's own reported charge, or null when it reports none (only Perplexity does today). */
export const costOf = (usage) => {
  const cost = Number(usage?.cost?.total_cost);
  return Number.isFinite(cost) && cost > 0 ? cost : null;
};

/** Records one call. Never throws: losing a ledger row must not lose the answer that was paid for. */
export async function recordAiSpend({ siteId = null, feature = null, label = null, provider = null, model = null, entityType = null, entityId = null }, costUsd) {
  if (!(costUsd > 0)) return null;
  try {
    return await aiSpendStore.insert({
      siteId,
      feature: String(feature ?? label?.split(':')[0] ?? 'ai').slice(0, 40),
      label: label ? String(label).slice(0, 120) : null,
      provider,
      model: model ? String(model).slice(0, 120) : null,
      entityType,
      entityId,
      costUsd: Number(costUsd.toFixed(5)),
      source: 'call',
    });
  } catch (err) {
    logger.warn(`AI spend: could not record $${costUsd} for ${label ?? feature}: ${err.message}`);
    return null;
  }
}

const sum = (rows) => Number(rows.reduce((total, row) => total + (Number(row.costUsd) || 0), 0).toFixed(5));

/** What a site has spent on AI calls, optionally one feature (content, plan, …) and since a date. */
export async function aiSpent(siteId, { feature = null, since = null } = {}) {
  const rows = await aiSpendStore.find({ siteId, ...(feature ? { feature } : {}) }, since ? { range: { field: 'createdAt', from: since } } : {});
  return sum(rows);
}
