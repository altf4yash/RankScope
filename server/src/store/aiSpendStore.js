import { defineTable } from './tableStore.js';

/**
 * Every paid AI call (migration 020), kept for good: spend is read from here, never from the rows a
 * call produced, so deleting a piece does not take its cost off the total or the monthly budget.
 */
const spend = defineTable({
  table: 'ai_spend',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    feature: { column: 'feature' },
    provider: { column: 'provider' },
    model: { column: 'model' },
    label: { column: 'label' },
    entityType: { column: 'entity_type' },
    entityId: { column: 'entity_id' },
    costUsd: { column: 'cost_usd', type: 'number' },
    source: { column: 'source' },
    createdAt: { column: 'created_at', type: 'datetime' },
  },
});

let active = spend.memory();

export function useMySqlAiSpend(pool) {
  active = spend.mysql(pool);
}

/** For tests: a fresh in-memory table. */
export function _resetAiSpend() {
  active = spend.memory();
}

export const aiSpendStore = new Proxy({}, { get: (_target, name) => (...args) => active[name](...args) });
