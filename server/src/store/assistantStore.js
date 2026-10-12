import { defineTable } from './tableStore.js';

/** M11: each person's conversation with the assistant, per site (migration 023). */
const messages = defineTable({
  table: 'assistant_messages',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    userName: { column: 'user_name' },
    role: { column: 'role' },
    content: { column: 'content' },
    data: { column: 'data', type: 'json', fallback: {} },
    costUsd: { column: 'cost_usd', type: 'number' },
    createdAt: { column: 'created_at', type: 'datetime' },
  },
});

let active = messages.memory();

export function useMySqlAssistant(pool) {
  active = messages.mysql(pool);
}

/** For tests: a fresh in-memory table. */
export function _resetAssistant() {
  active = messages.memory();
}

export const assistantStore = new Proxy({}, { get: (_target, name) => (...args) => active[name](...args) });
