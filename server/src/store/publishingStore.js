import { defineTable } from './tableStore.js';

/** Approvals, publishing connections, channels and publish attempts (migration 009). */

const approvals = defineTable({
  table: 'marketing_approvals',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    contentId: { column: 'content_id' },
    version: { column: 'version', type: 'number' },
    contentHash: { column: 'content_hash' },
    decision: { column: 'decision' },
    note: { column: 'note' },
    actorId: { column: 'actor_id' },
    actorName: { column: 'actor_name' },
    createdAt: { column: 'created_at', type: 'datetime' },
  },
});

const connections = defineTable({
  table: 'marketing_connections',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    connector: { column: 'connector' },
    status: { column: 'status' },
    dataCentre: { column: 'data_centre' },
    accountLabel: { column: 'account_label' },
    settings: { column: 'settings', type: 'json', fallback: {} },
    credentials: { column: 'credentials' },
    connectedBy: { column: 'connected_by' },
    error: { column: 'error' },
    lastSyncedAt: { column: 'last_synced_at', type: 'datetime' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const channels = defineTable({
  table: 'marketing_channels',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    connectionId: { column: 'connection_id' },
    connector: { column: 'connector' },
    externalId: { column: 'external_id' },
    platform: { column: 'platform' },
    network: { column: 'network' },
    name: { column: 'name' },
    enabled: { column: 'enabled', type: 'bool' },
    details: { column: 'details', type: 'json', fallback: {} },
    lastSyncedAt: { column: 'last_synced_at', type: 'datetime' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const attempts = defineTable({
  table: 'marketing_publish_attempts',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    contentId: { column: 'content_id' },
    channelId: { column: 'channel_id' },
    connector: { column: 'connector' },
    action: { column: 'action' },
    attempt: { column: 'attempt', type: 'number' },
    idempotencyKey: { column: 'idempotency_key' },
    result: { column: 'result' },
    retryable: { column: 'retryable', type: 'bool' },
    externalId: { column: 'external_id' },
    externalUrl: { column: 'external_url' },
    error: { column: 'error' },
    response: { column: 'response', type: 'json' },
    actorName: { column: 'actor_name' },
    createdAt: { column: 'created_at', type: 'datetime' },
  },
});

/** One destination of one approved piece (migration 013): its own state, time, post id and link. */
const deliveries = defineTable({
  table: 'marketing_deliveries',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    contentId: { column: 'content_id' },
    channelId: { column: 'channel_id' },
    connector: { column: 'connector' },
    status: { column: 'status' },
    publishAt: { column: 'publish_at', type: 'datetime' },
    idempotencyKey: { column: 'idempotency_key' },
    externalId: { column: 'external_id' },
    publishedUrl: { column: 'published_url' },
    publishedAt: { column: 'published_at', type: 'datetime' },
    error: { column: 'error' },
    createdBy: { column: 'created_by' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

/** Every connection field except the sealed credentials, which no list or response ever reads. */
export const CONNECTION_PUBLIC_FIELDS = Object.keys(connections.spec.fields).filter((name) => name !== 'credentials');

let active = {
  approvals: approvals.memory(),
  connections: connections.memory(),
  channels: channels.memory(),
  attempts: attempts.memory(),
  deliveries: deliveries.memory(),
};

export function useMySqlPublishing(pool) {
  active = {
    approvals: approvals.mysql(pool),
    connections: connections.mysql(pool),
    channels: channels.mysql(pool),
    attempts: attempts.mysql(pool),
    deliveries: deliveries.mysql(pool),
  };
}

export const publishingStore = {
  get approvals() {
    return active.approvals;
  },
  get connections() {
    return active.connections;
  },
  get channels() {
    return active.channels;
  },
  get attempts() {
    return active.attempts;
  },
  get deliveries() {
    return active.deliveries;
  },
};
