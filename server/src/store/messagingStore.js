import { defineTable } from './tableStore.js';

/** Messaging through MSG91 (migration 038): per-site settings, every message, and who opted out. */

const settings = defineTable({
  table: 'messaging_settings',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    settings: { column: 'settings', type: 'json', fallback: {} },
    // The vault-sealed { authkey, webhookToken }; only services/messaging opens it
    secret: { column: 'secret' },
    updatedBy: { column: 'updated_by' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const messages = defineTable({
  table: 'messaging_messages',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    channel: { column: 'channel' },
    direction: { column: 'direction' },
    number: { column: 'msisdn' },
    template: { column: 'template' },
    params: { column: 'params', type: 'json', fallback: [] },
    body: { column: 'body' },
    status: { column: 'status' },
    requestId: { column: 'request_id' },
    error: { column: 'error' },
    purpose: { column: 'purpose' },
    ref: { column: 'ref' },
    reports: { column: 'report_log', type: 'json', fallback: [] },
    createdBy: { column: 'created_by' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const contacts = defineTable({
  table: 'messaging_contacts',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    number: { column: 'msisdn' },
    // The inbox (migration 039): a number that wrote to us is a conversation
    name: { column: 'name' },
    conversation: { column: 'conversation', fallback: 'open' },
    unread: { column: 'unread', type: 'number', fallback: 0 },
    optedOut: { column: 'opted_out', type: 'bool' },
    optedOutAt: { column: 'opted_out_at', type: 'datetime' },
    optNote: { column: 'opt_note' },
    lastInboundAt: { column: 'last_inbound_at', type: 'datetime' },
    lastMessageAt: { column: 'last_message_at', type: 'datetime' },
    lastPreview: { column: 'last_preview' },
    lastDirection: { column: 'last_direction' },
    lastIntent: { column: 'last_intent' },
    handledBy: { column: 'handled_by' },
    handledAt: { column: 'handled_at', type: 'datetime' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const replies = defineTable({
  table: 'messaging_replies',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    number: { column: 'msisdn' },
    inboundId: { column: 'inbound_id' },
    intent: { column: 'intent' },
    body: { column: 'body' },
    checks: { column: 'checks', type: 'json', fallback: [] },
    sources: { column: 'sources', type: 'json', fallback: [] },
    status: { column: 'status' },
    messageId: { column: 'message_id' },
    error: { column: 'error' },
    draftedBy: { column: 'drafted_by' },
    edited: { column: 'edited', type: 'bool' },
    costUsd: { column: 'cost_usd', type: 'number' },
    sentBy: { column: 'sent_by' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const TABLES = { settings, messages, contacts, replies };
const fresh = () => Object.fromEntries(Object.entries(TABLES).map(([name, table]) => [name, table.memory()]));
let active = fresh();

export function useMySqlMessaging(pool) {
  active = Object.fromEntries(Object.entries(TABLES).map(([name, table]) => [name, table.mysql(pool)]));
}

/** For tests: fresh in-memory tables. */
export function _resetMessaging() {
  active = fresh();
}

const proxy = (name) => new Proxy({}, { get: (_target, method) => (...args) => active[name][method](...args) });

export const messagingStore = {
  settings: proxy('settings'),
  messages: proxy('messages'),
  contacts: proxy('contacts'),
  replies: proxy('replies'),
};
