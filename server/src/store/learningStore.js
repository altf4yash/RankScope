import { defineTable } from './tableStore.js';

/** M12, the learning loop: a forecast per calendar item, and a record of each run (migration 027). */

const forecasts = defineTable({
  table: 'marketing_forecasts',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    planId: { column: 'plan_id' },
    planItemId: { column: 'plan_item_id' },
    contentId: { column: 'content_id' },
    platform: { column: 'platform' },
    format: { column: 'format' },
    scheduledDate: { column: 'scheduled_date', type: 'date' },
    predicted: { column: 'predicted', type: 'json' },
    basis: { column: 'basis', type: 'json' },
    early: { column: 'early', type: 'json' },
    final: { column: 'final', type: 'json' },
    verdict: { column: 'verdict' },
    frozenAt: { column: 'frozen_at', type: 'datetime' },
    acted: { column: 'acted', type: 'json' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const runs = defineTable({
  table: 'marketing_loop_runs',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    status: { column: 'status' },
    summary: { column: 'summary' },
    findings: { column: 'findings', type: 'json', fallback: [] },
    checks: { column: 'checks', type: 'json', fallback: [] },
    changes: { column: 'changes', type: 'json', fallback: [] },
    researchRunId: { column: 'research_run_id' },
    costUsd: { column: 'cost_usd', type: 'number' },
    error: { column: 'error' },
    createdBy: { column: 'created_by' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

// Migration 030: what the art director learned from this brand's own designs (media/lessons.js), one row per site
const designLessons = defineTable({
  table: 'marketing_design_lessons',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    lessons: { column: 'lessons', type: 'json' },
    summary: { column: 'summary' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const TABLES = { forecasts, runs, designLessons };
let active = Object.fromEntries(Object.entries(TABLES).map(([name, table]) => [name, table.memory()]));

export function useMySqlLearning(pool) {
  active = Object.fromEntries(Object.entries(TABLES).map(([name, table]) => [name, table.mysql(pool)]));
}

export const learningStore = {
  get forecasts() {
    return active.forecasts;
  },
  get runs() {
    return active.runs;
  },
  get designLessons() {
    return active.designLessons;
  },
};
