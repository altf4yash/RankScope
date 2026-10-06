import { defineTable } from './tableStore.js';

/** Phase 11b: what the daily alerts task raised for a site (migration 017, `site_alerts`). */
const alerts = defineTable({
  table: 'site_alerts',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    kind: { column: 'kind' },
    severity: { column: 'severity' },
    fingerprint: { column: 'fingerprint' },
    title: { column: 'title' },
    detail: { column: 'detail', type: 'json', fallback: {} },
    status: { column: 'status' },
    dismissedBy: { column: 'dismissed_by' },
    dismissedAt: { column: 'dismissed_at', type: 'datetime' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

let active = alerts.memory();

export function useMySqlAlerts(pool) {
  active = alerts.mysql(pool);
}

/** For tests: a fresh in-memory table. */
export function _resetAlerts() {
  active = alerts.memory();
}

export const alertStore = new Proxy({}, { get: (_target, name) => (...args) => active[name](...args) });
