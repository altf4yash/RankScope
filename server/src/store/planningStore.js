import { defineTable } from './tableStore.js';

/**
 * Marketing research and planning: research runs, plans, campaigns, ideas and calendar items.
 * Shapes are declared once in `tableStore` specs; validation lives in `services/marketing/planning`.
 */

const base = {
  id: { column: 'id' },
  siteId: { column: 'site_id' },
  createdAt: { column: 'created_at', type: 'datetime' },
};

const researchRuns = defineTable({
  table: 'marketing_research_runs',
  fields: {
    ...base,
    status: { column: 'status' },
    includeTrends: { column: 'include_trends', type: 'bool' },
    opportunityCount: { column: 'opportunity_count', type: 'number' },
    signals: { column: 'signals', type: 'json' },
    trends: { column: 'trends', type: 'json' },
    opportunities: { column: 'opportunities', type: 'json', fallback: [] },
    costUsd: { column: 'cost_usd', type: 'number' },
    provider: { column: 'provider' },
    model: { column: 'model' },
    error: { column: 'error' },
    createdBy: { column: 'created_by' },
    finishedAt: { column: 'finished_at', type: 'datetime' },
  },
});

const plans = defineTable({
  table: 'marketing_plans',
  fields: {
    ...base,
    researchRunId: { column: 'research_run_id' },
    periodStart: { column: 'period_start', type: 'date' },
    periodEnd: { column: 'period_end', type: 'date' },
    status: { column: 'status' },
    summary: { column: 'summary' },
    // Migration 033: the person's theme or direction for the plan
    theme: { column: 'theme' },
    // Migration 034: 'person' | 'agent'
    themeBy: { column: 'theme_by' },
    warnings: { column: 'warnings', type: 'json', fallback: [] },
    source: { column: 'source' },
    provider: { column: 'provider' },
    model: { column: 'model' },
    costUsd: { column: 'cost_usd', type: 'number' },
    createdBy: { column: 'created_by' },
    acceptedBy: { column: 'accepted_by' },
    acceptedAt: { column: 'accepted_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const campaigns = defineTable({
  table: 'marketing_campaigns',
  fields: {
    ...base,
    planId: { column: 'plan_id' },
    name: { column: 'name' },
    objective: { column: 'objective' },
    goals: { column: 'goals', type: 'json', fallback: [] },
    channels: { column: 'channels', type: 'json', fallback: [] },
    brief: { column: 'brief', type: 'json' },
    description: { column: 'description' },
    offeringId: { column: 'offering_id' },
    personaId: { column: 'persona_id' },
    startDate: { column: 'start_date', type: 'date' },
    endDate: { column: 'end_date', type: 'date' },
    status: { column: 'status' },
    source: { column: 'source' },
    createdBy: { column: 'created_by' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const ideas = defineTable({
  table: 'marketing_ideas',
  fields: {
    ...base,
    planId: { column: 'plan_id' },
    campaignId: { column: 'campaign_id' },
    researchRunId: { column: 'research_run_id' },
    title: { column: 'title' },
    angle: { column: 'angle' },
    platform: { column: 'platform' },
    format: { column: 'format' },
    plannedDate: { column: 'planned_date', type: 'date' },
    personaId: { column: 'persona_id' },
    offeringId: { column: 'offering_id' },
    cta: { column: 'cta' },
    rationale: { column: 'rationale' },
    opportunity: { column: 'opportunity', type: 'json' },
    priority: { column: 'priority' },
    status: { column: 'status' },
    source: { column: 'source' },
    createdBy: { column: 'created_by' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const items = defineTable({
  table: 'marketing_plan_items',
  fields: {
    ...base,
    planId: { column: 'plan_id' },
    ideaId: { column: 'idea_id' },
    contentId: { column: 'content_id' },
    scheduledDate: { column: 'scheduled_date', type: 'date' },
    scheduledTime: { column: 'scheduled_time' },
    timezone: { column: 'timezone' },
    platform: { column: 'platform' },
    format: { column: 'format' },
    title: { column: 'title' },
    notes: { column: 'notes' },
    status: { column: 'status' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const TABLES = { researchRuns, plans, campaigns, ideas, items };

/** The run list never reads the JSON blobs: a list of twenty runs is a list of dates and counts. */
export const RUN_SUMMARY_FIELDS = [
  'id', 'siteId', 'status', 'includeTrends', 'opportunityCount', 'costUsd', 'provider', 'model', 'error', 'createdBy', 'createdAt', 'finishedAt',
];

let active = Object.fromEntries(Object.entries(TABLES).map(([name, table]) => [name, table.memory()]));

export function useMySqlPlanning(pool) {
  active = Object.fromEntries(Object.entries(TABLES).map(([name, table]) => [name, table.mysql(pool)]));
}

/** `planningStore.ideas.find(...)` etc. Each property is a table: insert, insertMany, get, find, update, remove, removeWhere. */
export const planningStore = {
  get researchRuns() {
    return active.researchRuns;
  },
  get plans() {
    return active.plans;
  },
  get campaigns() {
    return active.campaigns;
  },
  get ideas() {
    return active.ideas;
  },
  get items() {
    return active.items;
  },
};
