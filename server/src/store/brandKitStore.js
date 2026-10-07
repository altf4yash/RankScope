import { defineTable } from './tableStore.js';

/** M8: a site's brand kit for the images the marketing agent draws (migration 018). */
const kits = defineTable({
  table: 'marketing_brand_kits',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    kit: { column: 'kit', type: 'json', fallback: {} },
    updatedBy: { column: 'updated_by' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

let active = kits.memory();

export function useMySqlBrandKits(pool) {
  active = kits.mysql(pool);
}

/** For tests: a fresh in-memory table. */
export function _resetBrandKits() {
  active = kits.memory();
}

export const brandKitStore = new Proxy({}, { get: (_target, name) => (...args) => active[name](...args) });
