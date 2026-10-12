import { defineTable } from './tableStore.js';

/** M10 Inbox: comments and messages, each with its drafted and approved reply (migration 022). */
const inbox = defineTable({
  table: 'marketing_inbox',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    platform: { column: 'platform' },
    externalId: { column: 'external_id' },
    postId: { column: 'post_id' },
    contentId: { column: 'content_id' },
    account: { column: 'account' },
    channel: { column: 'channel' },
    author: { column: 'author' },
    message: { column: 'message' },
    receivedAt: { column: 'received_at', type: 'datetime' },
    source: { column: 'source' },
    status: { column: 'status' },
    risk: { column: 'risk' },
    flags: { column: 'flags', type: 'json', fallback: [] },
    reply: { column: 'reply' },
    privateReply: { column: 'private_reply' },
    escalation: { column: 'escalation' },
    draftedAt: { column: 'drafted_at', type: 'datetime' },
    sentAt: { column: 'sent_at', type: 'datetime' },
    sentBy: { column: 'sent_by' },
    sentId: { column: 'sent_id' },
    error: { column: 'error' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

let active = inbox.memory();

export function useMySqlInbox(pool) {
  active = inbox.mysql(pool);
}

/** For tests: a fresh in-memory table. */
export function _resetInbox() {
  active = inbox.memory();
}

export const inboxStore = new Proxy({}, { get: (_target, name) => (...args) => active[name](...args) });
