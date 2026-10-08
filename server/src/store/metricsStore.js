import { defineTable } from './tableStore.js';

/** What automation tools send in, and the numbers the dashboard reads (migration 010). */

const inbound = defineTable({
  table: 'marketing_inbound',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    connectionId: { column: 'connection_id' },
    source: { column: 'source' },
    kind: { column: 'kind' },
    payload: { column: 'payload', type: 'json' },
    status: { column: 'status' },
    error: { column: 'error' },
    createdAt: { column: 'created_at', type: 'datetime' },
  },
});

const metrics = defineTable({
  table: 'marketing_metrics',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    platform: { column: 'platform' },
    metricDate: { column: 'metric_date', type: 'date' },
    followers: { column: 'followers', type: 'number' },
    views: { column: 'views', type: 'number' },
    likes: { column: 'likes', type: 'number' },
    comments: { column: 'comments', type: 'number' },
    shares: { column: 'shares', type: 'number' },
    watchMinutes: { column: 'watch_minutes', type: 'number' },
    // Migration 011: platform-specific figures (YouTube watch hours over 12 months, Shorts views…)
    extra: { column: 'extra', type: 'json', fallback: {} },
    source: { column: 'source' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const postMetrics = defineTable({
  table: 'marketing_post_metrics',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    contentId: { column: 'content_id' },
    platform: { column: 'platform' },
    externalId: { column: 'external_id' },
    url: { column: 'url' },
    views: { column: 'views', type: 'number' },
    likes: { column: 'likes', type: 'number' },
    comments: { column: 'comments', type: 'number' },
    shares: { column: 'shares', type: 'number' },
    watchMinutes: { column: 'watch_minutes', type: 'number' },
    source: { column: 'source' },
    measuredAt: { column: 'measured_at', type: 'datetime' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const targets = defineTable({
  table: 'marketing_targets',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    targets: { column: 'targets', type: 'json', fallback: {} },
    updatedBy: { column: 'updated_by' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

/** A run of a marketing tool (migration 012): Growth Planner now, Postroom's other modules in phase 7. */
const toolRuns = defineTable({
  table: 'marketing_tool_runs',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    toolId: { column: 'tool_id' },
    title: { column: 'title' },
    input: { column: 'input', type: 'json', fallback: {} },
    output: { column: 'output', type: 'json' },
    status: { column: 'status' },
    error: { column: 'error' },
    provider: { column: 'provider' },
    model: { column: 'model' },
    costUsd: { column: 'cost_usd', type: 'number' },
    createdBy: { column: 'created_by' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

/** A person in the leads pipeline (migration 014). */
const leads = defineTable({
  table: 'marketing_leads',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    name: { column: 'name' },
    contact: { column: 'contact' },
    phone: { column: 'phone' },
    email: { column: 'email' },
    platform: { column: 'platform' },
    segment: { column: 'segment' },
    intent: { column: 'intent' },
    stage: { column: 'stage' },
    need: { column: 'need' },
    nextStep: { column: 'next_step' },
    notes: { column: 'notes' },
    source: { column: 'source' },
    activity: { column: 'activity', type: 'json', fallback: [] },
    followups: { column: 'followups', type: 'json', fallback: [] },
    plan: { column: 'plan', type: 'json' },
    optedOut: { column: 'opted_out', type: 'bool' },
    lastInboundAt: { column: 'last_inbound_at', type: 'datetime' },
    nextDue: { column: 'next_due', type: 'datetime' },
    createdBy: { column: 'created_by' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

/** A place that should link to the site, and what the crawler found there (migration 014). */
const links = defineTable({
  table: 'marketing_links',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    siteName: { column: 'site_name' },
    siteUrl: { column: 'site_url' },
    type: { column: 'type' },
    status: { column: 'status' },
    url: { column: 'url' },
    target: { column: 'target' },
    linkType: { column: 'link_type' },
    notes: { column: 'notes' },
    // Outreach (migration 021): who to write to, and when to follow up
    contact: { column: 'contact' },
    followUpAt: { column: 'follow_up_at', type: 'date' },
    source: { column: 'source' },
    checkResult: { column: 'check_result', type: 'json' },
    checkedAt: { column: 'checked_at', type: 'datetime' },
    createdBy: { column: 'created_by' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const TABLES = { inbound, metrics, postMetrics, targets, toolRuns, leads, links };
let active = Object.fromEntries(Object.entries(TABLES).map(([name, table]) => [name, table.memory()]));

export function useMySqlMetrics(pool) {
  active = Object.fromEntries(Object.entries(TABLES).map(([name, table]) => [name, table.mysql(pool)]));
}

export const metricsStore = {
  get inbound() {
    return active.inbound;
  },
  get metrics() {
    return active.metrics;
  },
  get postMetrics() {
    return active.postMetrics;
  },
  get targets() {
    return active.targets;
  },
  get toolRuns() {
    return active.toolRuns;
  },
  get leads() {
    return active.leads;
  },
  get links() {
    return active.links;
  },
};
