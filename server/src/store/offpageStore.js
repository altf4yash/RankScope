import { defineTable } from './tableStore.js';

/** M9 Off-page SEO (migration 021): backlinks found and checked, and how strong their domains are. */
const backlinks = defineTable({
  table: 'offpage_backlinks',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    sourceHash: { column: 'source_hash' },
    sourceUrl: { column: 'source_url' },
    sourceDomain: { column: 'source_domain' },
    targets: { column: 'targets', type: 'json', fallback: [] },
    anchor: { column: 'anchor' },
    origin: { column: 'origin' },
    status: { column: 'status' },
    linkType: { column: 'link_type' },
    checkResult: { column: 'check_result', type: 'json' },
    checkedAt: { column: 'checked_at', type: 'datetime' },
    firstSeenAt: { column: 'first_seen_at', type: 'datetime' },
    lastReportedAt: { column: 'last_reported_at', type: 'datetime' },
    lostAt: { column: 'lost_at', type: 'datetime' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const domains = defineTable({
  table: 'offpage_domains',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    domain: { column: 'domain' },
    pageRank: { column: 'page_rank', type: 'number' },
    globalRank: { column: 'global_rank', type: 'number' },
    referringDomains: { column: 'referring_domains', type: 'number' },
    checkedAt: { column: 'checked_at', type: 'datetime' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const TABLES = { backlinks, domains };
let active = Object.fromEntries(Object.entries(TABLES).map(([name, table]) => [name, table.memory()]));

export function useMySqlOffpage(pool) {
  active = Object.fromEntries(Object.entries(TABLES).map(([name, table]) => [name, table.mysql(pool)]));
}

/** For tests: fresh in-memory tables. */
export function _resetOffpage() {
  active = Object.fromEntries(Object.entries(TABLES).map(([name, table]) => [name, table.memory()]));
}

export const offpageStore = {
  get backlinks() {
    return active.backlinks;
  },
  get domains() {
    return active.domains;
  },
};
