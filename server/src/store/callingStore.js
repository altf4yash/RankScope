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
    // When the review agent read it (migration 028), so no call is reviewed twice
    reviewedAt: { column: 'reviewed_at', type: 'datetime' },
    createdBy: { column: 'created_by' },
    // Reviewed by exception (migration 036): what real calls relied on, and what a person read and found right
    usedCount: { column: 'used_count', type: 'number' },
    lastUsedAt: { column: 'last_used_at', type: 'datetime' },
    reviewedAt: { column: 'reviewed_at', type: 'datetime' },
    reviewedBy: { column: 'reviewed_by' },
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
    // Reviewed by exception (migration 036): what real calls relied on, and what a person read and found right
    usedCount: { column: 'used_count', type: 'number' },
    lastUsedAt: { column: 'last_used_at', type: 'datetime' },
    reviewedAt: { column: 'reviewed_at', type: 'datetime' },
    reviewedBy: { column: 'reviewed_by' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

/** What the review agent proposes (migration 028): a brief to accept, a Muktam rule to paste, or a hint. */
const suggestions = defineTable({
  table: 'calling_suggestions',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    kind: { column: 'kind' },
    target: { column: 'target' },
    title: { column: 'title' },
    problem: { column: 'problem' },
    evidence: { column: 'evidence', type: 'json', fallback: [] },
    change: { column: 'change_data', type: 'json', fallback: {} },
    status: { column: 'status' },
    costUsd: { column: 'cost_usd', type: 'number' },
    decidedBy: { column: 'decided_by' },
    decidedAt: { column: 'decided_at', type: 'datetime' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

/** A callback a customer agreed on a call: the advisor is reminded, then connected at the time (migration 031). */
const callbacks = defineTable({
  table: 'calling_callbacks',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    callId: { column: 'call_id' },
    enquiryRef: { column: 'enquiry_ref' },
    name: { column: 'name' },
    phone: { column: 'phone' },
    topic: { column: 'topic' },
    said: { column: 'said' },
    dueAt: { column: 'due_at', type: 'datetime' },
    advisor: { column: 'advisor', type: 'json', fallback: null },
    status: { column: 'status' },
    remindedAt: { column: 'reminded_at', type: 'datetime' },
    attempts: { column: 'attempts', type: 'json', fallback: [] },
    note: { column: 'note' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const TABLES = { profiles, calls, knowledge, suggestions, callbacks };
const fresh = () => Object.fromEntries(Object.entries(TABLES).map(([name, table]) => [name, table.memory()]));
let active = fresh();

export function useMySqlCalling(pool) {
  active = Object.fromEntries(Object.entries(TABLES).map(([name, table]) => [name, table.mysql(pool)]));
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
  suggestions: proxy('suggestions'),
  callbacks: proxy('callbacks'),
};
