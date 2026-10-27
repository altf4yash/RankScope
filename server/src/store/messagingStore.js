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

const templates = defineTable({
  table: 'messaging_templates',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    channel: { column: 'channel' },
    name: { column: 'name' },
    language: { column: 'language' },
    category: { column: 'category' },
    purpose: { column: 'purpose' },
    body: { column: 'body' },
    header: { column: 'header_text' },
    footer: { column: 'footer_text' },
    buttons: { column: 'buttons', type: 'json', fallback: [] },
    samples: { column: 'samples', type: 'json', fallback: [] },
    meanings: { column: 'meanings', type: 'json', fallback: [] },
    checks: { column: 'checks', type: 'json', fallback: [] },
    status: { column: 'status' },
    providerId: { column: 'provider_id' },
    dltTemplateId: { column: 'dlt_template_id' },
    msg91TemplateId: { column: 'msg91_template_id' },
    rejectedReason: { column: 'rejected_reason' },
    draftedBy: { column: 'drafted_by' },
    submittedBy: { column: 'submitted_by' },
    submittedAt: { column: 'submitted_at', type: 'datetime' },
    approvedAt: { column: 'approved_at', type: 'datetime' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const campaigns = defineTable({
  table: 'messaging_campaigns',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    name: { column: 'name' },
    channel: { column: 'channel' },
    templateName: { column: 'template_name' },
    templateRef: { column: 'template_ref' },
    language: { column: 'language' },
    category: { column: 'category' },
    variableCount: { column: 'variable_count', type: 'number', fallback: 0 },
    variableMap: { column: 'variable_map', type: 'json', fallback: [] },
    audience: { column: 'audience', type: 'json', fallback: {} },
    estimate: { column: 'estimate', type: 'json', fallback: null },
    status: { column: 'status' },
    approvalHash: { column: 'approval_hash' },
    consentNote: { column: 'consent_note' },
    approvedBy: { column: 'approved_by' },
    approvedAt: { column: 'approved_at', type: 'datetime' },
    startedAt: { column: 'started_at', type: 'datetime' },
    finishedAt: { column: 'finished_at', type: 'datetime' },
    pausedReason: { column: 'paused_reason' },
    createdBy: { column: 'created_by' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const recipients = defineTable({
  table: 'messaging_campaign_recipients',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    campaignId: { column: 'campaign_id' },
    number: { column: 'msisdn' },
    name: { column: 'name' },
    fields: { column: 'row_fields', type: 'json', fallback: {} },
    params: { column: 'params', type: 'json', fallback: [] },
    status: { column: 'status' },
    messageId: { column: 'message_id' },
    error: { column: 'error' },
    sentAt: { column: 'sent_at', type: 'datetime' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const journeys = defineTable({
  table: 'messaging_journeys',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    name: { column: 'name' },
    trigger: { column: 'trigger_def', type: 'json', fallback: {} },
    steps: { column: 'steps', type: 'json', fallback: [] },
    consentNote: { column: 'consent_note' },
    status: { column: 'status' },
    approvalHash: { column: 'approval_hash' },
    approvedBy: { column: 'approved_by' },
    approvedAt: { column: 'approved_at', type: 'datetime' },
    activatedAt: { column: 'activated_at', type: 'datetime' },
    pausedReason: { column: 'paused_reason' },
    createdBy: { column: 'created_by' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const enrolments = defineTable({
  table: 'messaging_enrolments',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    journeyId: { column: 'journey_id' },
    number: { column: 'msisdn' },
    name: { column: 'name' },
    fields: { column: 'row_fields', type: 'json', fallback: {} },
    stepIndex: { column: 'step_index', type: 'number', fallback: 0 },
    nextAt: { column: 'next_at', type: 'datetime' },
    status: { column: 'status' },
    stopReason: { column: 'stop_reason' },
    history: { column: 'history', type: 'json', fallback: [] },
    lastSentAt: { column: 'last_sent_at', type: 'datetime' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const findings = defineTable({
  table: 'messaging_findings',
  fields: {
    id: { column: 'id' },
    siteId: { column: 'site_id' },
    kind: { column: 'kind' },
    subject: { column: 'subject' },
    words: { column: 'words' },
    evidence: { column: 'evidence', type: 'json', fallback: {} },
    proposal: { column: 'proposal', type: 'json', fallback: null },
    status: { column: 'status' },
    decidedBy: { column: 'decided_by' },
    decidedAt: { column: 'decided_at', type: 'datetime' },
    createdAt: { column: 'created_at', type: 'datetime' },
    updatedAt: { column: 'updated_at', type: 'datetime' },
  },
});

const TABLES = { settings, messages, contacts, replies, templates, campaigns, recipients, journeys, enrolments, findings };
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
  templates: proxy('templates'),
  campaigns: proxy('campaigns'),
  recipients: proxy('recipients'),
  journeys: proxy('journeys'),
  enrolments: proxy('enrolments'),
  findings: proxy('findings'),
};
