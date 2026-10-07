import { defineTable } from './tableStore.js';

/** M8: what premium media cost each site (migration 019), for its monthly budget. */
const spend = defineTable({
  table: 'marketing_media_spend',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    contentId: { column: 'content_id' },
    kind: { column: 'kind' },
    provider: { column: 'provider' },
    model: { column: 'model' },
    units: { column: 'units', type: 'number' },
    costUsd: { column: 'cost_usd', type: 'number' },
    createdBy: { column: 'created_by' },
    createdAt: { column: 'created_at', type: 'datetime' },
  },
});

let active = spend.memory();

export function useMySqlMediaSpend(pool) {
  active = spend.mysql(pool);
}

/** For tests: a fresh in-memory table. */
export function _resetMediaSpend() {
  active = spend.memory();
}

export const mediaSpendStore = new Proxy({}, { get: (_target, name) => (...args) => active[name](...args) });
