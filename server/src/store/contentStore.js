import { defineTable } from './tableStore.js';

/** Marketing content items and their version history (migration 005). */

const content = defineTable({
  table: 'marketing_content',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    planId: { column: 'plan_id' },
    planItemId: { column: 'plan_item_id' },
    ideaId: { column: 'idea_id' },
    campaignId: { column: 'campaign_id' },
    parentId: { column: 'parent_id' },
    sourcePublicationId: { column: 'source_publication_id' },
    draftId: { column: 'draft_id' },
    platform: { column: 'platform' },
    format: { column: 'format' },
    topic: { column: 'topic' },
    title: { column: 'title' },
    body: { column: 'body', type: 'json' },
    text: { column: 'text' },
    media: { column: 'media', type: 'json', fallback: [] },
    hashtags: { column: 'hashtags', type: 'json', fallback: [] },
    quality: { column: 'quality', type: 'json' },
    brief: { column: 'brief', type: 'json' },
    status: { column: 'status' },
    approvalStatus: { column: 'approval_status' },
    scheduledDate: { column: 'scheduled_date', type: 'date' },
    scheduledTime: { column: 'scheduled_time' },
    timezone: { column: 'timezone' },
    profileVersion: { column: 'profile_version', type: 'number' },
    version: { column: 'version', type: 'number' },
    provider: { column: 'provider' },
    model: { column: 'model' },
    costUsd: { column: 'cost_usd', type: 'number' },
    error: { column: 'error' },
    createdBy: { column: 'created_by' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const versions = defineTable({
  table: 'marketing_content_versions',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    contentId: { column: 'content_id' },
    version: { column: 'version', type: 'number' },
    body: { column: 'body', type: 'json' },
    text: { column: 'text' },
    quality: { column: 'quality', type: 'json' },
    reason: { column: 'reason' },
    createdBy: { column: 'created_by' },
    createdAt: { column: 'created_at', type: 'datetime' },
  },
});

/** A list row: everything but the heavy copy, so a list of 200 items is not 200 articles. */
export const CONTENT_LIST_FIELDS = [
  'id', 'siteId', 'planId', 'planItemId', 'ideaId', 'campaignId', 'parentId', 'sourcePublicationId', 'draftId',
  'platform', 'format', 'topic', 'title', 'media', 'hashtags', 'quality', 'status', 'approvalStatus',
  'scheduledDate', 'scheduledTime', 'timezone', 'version', 'provider', 'model', 'costUsd', 'error',
  'createdBy', 'createdAt', 'updatedAt',
];

let active = { content: content.memory(), versions: versions.memory() };

export function useMySqlContent(pool) {
  active = { content: content.mysql(pool), versions: versions.mysql(pool) };
}

export const contentStore = {
  get items() {
    return active.content;
  },
  get versions() {
    return active.versions;
  },
};
