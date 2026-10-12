import { timingSafeEqual } from 'node:crypto';
import { contentStore } from '../../../store/contentStore.js';
import { metricsStore } from '../../../store/metricsStore.js';
import { publishingStore } from '../../../store/publishingStore.js';
import { HttpError } from '../../../utils/errors.js';
import { parseMetrics, parseResult } from '../../../integrations/n8n/shape.js';
import { agentActor, recordEvent, redact } from '../../audit/index.js';
import { open } from '../../vault/index.js';
import { leadFromInbound } from '../leads/index.js';
import { applyPublishResult } from '../publishing/index.js';
import { ingestHookComment } from '../inbox/index.js';

/**
 * What automation tools send into the app: n8n reporting a publish result, pushing metrics, or handing
 * over a lead or a comment.
 *
 * Every call is authenticated by the site's own n8n secret (the same one the app sends out), compared
 * in constant time, and every call is kept in `marketing_inbound` whatever happens to it. Leads and
 * comments are stored now and read by the leads pipeline in phase 7.
 */

export const INBOUND_KINDS = ['result', 'metrics', 'lead', 'comment', 'event'];
const HOOK_ACTOR = agentActor('n8n');

const sameSecret = (given, expected) => {
  const a = Buffer.from(String(given ?? ''));
  const b = Buffer.from(String(expected ?? ''));
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
};

/**
 * The site's connected n8n connection, if `secret` is its secret. The same answer for "no such site",
 * "not connected" and "wrong secret", so the endpoint tells a caller nothing it should not know.
 */
export async function authenticate(siteId, secret) {
  const denied = new HttpError(401, 'Not authorised.');
  const connection = (await publishingStore.connections.find({ siteId, connector: 'n8n' }))[0];
  if (!connection || connection.status !== 'connected' || !connection.credentials) throw denied;
  let stored;
  try {
    stored = open(connection.credentials, connection.id).secret;
  } catch {
    throw denied;
  }
  if (!sameSecret(secret, stored)) throw denied;
  return connection;
}

const now = () => new Date().toISOString();

/** Upserts one account-level day, and the per-post numbers, from an n8n metrics push. */
export async function recordMetrics(site, { accounts, posts }, source) {
  const at = now();
  for (const row of accounts) {
    const existing = (await metricsStore.metrics.find({ siteId: site.id, platform: row.platform, metricDate: row.metricDate }))[0];
    // A field n8n did not send keeps its last value rather than being blanked
    const fields = Object.fromEntries(Object.entries(row).filter(([, value]) => value != null));
    if (row.extra) fields.extra = { ...(existing?.extra ?? {}), ...row.extra };
    if (existing) await metricsStore.metrics.update(site.id, existing.id, { ...fields, source });
    else await metricsStore.metrics.insert({ siteId: site.id, ...row, source });
  }

  let matched = 0;
  for (const row of posts) {
    // A post published from the app is found by its id or link, so its numbers sit beside it
    let contentId = row.contentId;
    if (!contentId && (row.externalId || row.url)) {
      // Any destination of a piece can be measured, so the match is against every delivery
      const delivered = await publishingStore.deliveries.find({ siteId: site.id, status: 'published' });
      contentId = delivered.find((delivery) => (row.externalId && delivery.externalId === row.externalId) || (row.url && delivery.publishedUrl === row.url))?.contentId ?? null;
      if (!contentId) {
        const published = await contentStore.items.find({ siteId: site.id, platform: row.platform, status: 'published' }, { fields: ['id', 'externalId', 'publishedUrl'] });
        contentId = published.find((piece) => (row.externalId && piece.externalId === row.externalId) || (row.url && piece.publishedUrl === row.url))?.id ?? null;
      }
    }
    if (contentId) matched += 1;
    const all = await metricsStore.postMetrics.find({ siteId: site.id, platform: row.platform });
    const existing = all.find((entry) => (row.externalId && entry.externalId === row.externalId) || (row.url && entry.url === row.url) || (contentId && entry.contentId === contentId));
    const fields = Object.fromEntries(Object.entries({ ...row, contentId }).filter(([, value]) => value != null));
    if (existing) await metricsStore.postMetrics.update(site.id, existing.id, { ...fields, source, measuredAt: at });
    else await metricsStore.postMetrics.insert({ siteId: site.id, ...row, contentId, source, measuredAt: at });
  }
  return { accounts: accounts.length, posts: posts.length, matched };
}

/**
 * Handles one inbound call of a given kind. Returns what happened, for the caller's response and for
 * the inbound log.
 */
export async function receive(site, connection, kind, payload = {}) {
  if (!INBOUND_KINDS.includes(kind)) throw new HttpError(404, `Unknown hook "${kind}". Use one of ${INBOUND_KINDS.join(', ')}.`);
  const log = (status, error = null) =>
    metricsStore.inbound.insert({ siteId: site.id, connectionId: connection.id, source: 'n8n', kind, payload: redact(payload), status, error });

  if (kind === 'result') {
    const parsed = parseResult(payload);
    if (parsed.error) {
      await log('rejected', parsed.error);
      throw new HttpError(400, parsed.error);
    }
    const outcome = await applyPublishResult(site, parsed);
    await log(outcome.applied ? 'processed' : 'stored', outcome.applied ? null : outcome.reason);
    return { ok: true, ...outcome };
  }

  if (kind === 'metrics') {
    const parsed = parseMetrics(payload);
    if (!parsed.accounts.length && !parsed.posts.length) {
      await log('rejected', parsed.problems.join('; '));
      throw new HttpError(400, parsed.problems.join('; '));
    }
    const recorded = await recordMetrics(site, parsed, 'n8n');
    await log('processed', parsed.problems.length ? parsed.problems.join('; ') : null);
    recordEvent({ actor: HOOK_ACTOR, siteId: site.id, action: 'marketing.metrics.receive', entityType: 'site', entityId: site.id, summary: `n8n sent metrics: ${recorded.accounts} account day(s), ${recorded.posts} post(s), ${recorded.matched} matched to published pieces` });
    return { ok: true, ...recorded, problems: parsed.problems };
  }

  // A lead goes into the pipeline (the same person writing again is one lead with two messages)
  if (kind === 'lead') {
    const lead = await leadFromInbound(site, payload, HOOK_ACTOR);
    await log('processed');
    recordEvent({ actor: HOOK_ACTOR, siteId: site.id, action: 'marketing.inbound.lead', entityType: 'marketing_lead', entityId: lead.id, summary: `n8n sent a lead: "${lead.name}"` });
    return { ok: true, leadId: lead.id };
  }

  // A comment also goes to the Inbox, where a reply is drafted and approved
  if (kind === 'comment') {
    const added = await ingestHookComment(site, payload);
    await log(added ? 'processed' : 'stored');
    recordEvent({ actor: HOOK_ACTOR, siteId: site.id, action: 'marketing.inbound.comment', entityType: 'site', entityId: site.id, summary: added ? 'n8n sent a comment (in the Inbox)' : 'n8n sent a comment (already in the Inbox, or without text)' });
    return { ok: true, inbox: added };
  }

  // Anything else: kept as received
  await log('stored');
  recordEvent({ actor: HOOK_ACTOR, siteId: site.id, action: `marketing.inbound.${kind}`, entityType: 'site', entityId: site.id, summary: `n8n sent a ${kind}` });
  return { ok: true, stored: true };
}

/** Recent inbound calls for a site, newest first, for the Channels screen. */
export async function recentInbound(site, limit = 20) {
  const rows = await metricsStore.inbound.find({ siteId: site.id });
  return rows
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(0, limit)
    .map(({ payload, ...row }) => row);
}
