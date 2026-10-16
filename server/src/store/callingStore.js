import { defineTable } from './tableStore.js';

/** The AI calling agent (migration 024): per-site settings, the calls, and what the agent may say. */

const profiles = defineTable({
  table: 'calling_profiles',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    settings: { column: 'settings', type: 'json', fallback: {} },
    updatedBy: { column: 'updated_by' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const calls = defineTable({
  table: 'calling_calls',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    enquiryRef: { column: 'enquiry_ref' },
    source: { column: 'source' },
    direction: { column: 'direction' },
    name: { column: 'name' },
    phone: { column: 'phone' },
    category: { column: 'category' },
    message: { column: 'message' },
    status: { column: 'status' },
    reason: { column: 'reason' },
    attemptCount: { column: 'attempt_count', type: 'number', fallback: 0 },
    maxAttempts: { column: 'max_attempts', type: 'number', fallback: 3 },
    nextAttemptAt: { column: 'next_attempt_at', type: 'datetime' },
    attempts: { column: 'attempts', type: 'json', fallback: [] },
    engine: { column: 'engine' },
    language: { column: 'language' },
    outcome: { column: 'outcome' },
    summary: { column: 'summary' },
    transcript: { column: 'transcript', type: 'json', fallback: [] },
    flags: { column: 'flags', type: 'json', fallback: [] },
    followups: { column: 'followups', type: 'json', fallback: [] },
    durationSeconds: { column: 'duration_seconds', type: 'number' },
    costUsd: { column: 'cost_usd', type: 'number' },
    recordingUrl: { column: 'recording_url' },
    // Where the enquiry came from and how it was greeted (migration 026)
    context: { column: 'context', type: 'json', fallback: {} },
    createdBy: { column: 'created_by' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const knowledge = defineTable({
  table: 'calling_knowledge',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    source: { column: 'source' },
    url: { column: 'url' },
    title: { column: 'title' },
    text: { column: 'text' },
    enabled: { column: 'enabled', type: 'bool' },
    jobId: { column: 'job_id' },
    createdBy: { column: 'created_by' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const fresh = () => ({ profiles: profiles.memory(), calls: calls.memory(), knowledge: knowledge.memory() });
let active = fresh();

export function useMySqlCalling(pool) {
  active = { profiles: profiles.mysql(pool), calls: calls.mysql(pool), knowledge: knowledge.mysql(pool) };
}

/** For tests: fresh in-memory tables. */
export function _resetCalling() {
  active = fresh();
}

const proxy = (name) => new Proxy({}, { get: (_target, method) => (...args) => active[name][method](...args) });

export const callingStore = {
  profiles: proxy('profiles'),
  calls: proxy('calls'),
  knowledge: proxy('knowledge'),
};
