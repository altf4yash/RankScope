import { recordEvent } from '../../audit/index.js';
import { requestMetrics } from '../../../integrations/n8n/index.js';
import { metricsRequest, parseMetrics, postsGone, readMetricsAnswer } from '../../../integrations/n8n/shape.js';
import { contentStore } from '../../../store/contentStore.js';
import { publishingStore } from '../../../store/publishingStore.js';
import { HttpError } from '../../../utils/errors.js';
import { recordMetrics } from '../inbound/index.js';
import { connectionContext } from '../publishing/connections.js';
import { markRemovedPosts } from '../publishing/index.js';
import { ingestComments } from '../inbox/index.js';

/**
 * Results back from the platforms (M8): RankScope asks the site's n8n workflow for the latest numbers
 * (followers, and each recent post's views, likes, comments and shares) and records what it answers,
 * exactly as if n8n had pushed them. The `socialmetrics` task does this daily; Performance has "Collect
 * now". Free: n8n reads the platforms with the sign-ins it already holds.
 *
 * Only a workflow RankScope built with the metrics branch is asked (`settings.n8n.features`): an older or
 * hand-made one would not understand the event, and would fall through to its publishing branches.
 */

export const METRICS_FEATURE = 'metrics';

/** Why this site cannot collect yet, in words; null when it can. */
export function collectBlocker(connection) {
  if (!connection || connection.status !== 'connected') return 'n8n is not connected';
  if (!connection.settings?.n8n?.features?.includes(METRICS_FEATURE)) return 'the n8n workflow cannot report results yet: rebuild it (Publishing → Rebuild the workflow in n8n)';
  return null;
}

async function n8nConnection(site) {
  return (await publishingStore.connections.find({ siteId: site.id, connector: 'n8n' }))[0] ?? null;
}

/**
 * Asks n8n for the numbers and records them. Returns `{ accounts, posts, matched, errors, collectedAt }`.
 * Throws HttpError(409) with the reason when the site cannot collect, so a person sees what to fix.
 */
export async function collectResults(site, actor) {
  const connection = await n8nConnection(site);
  const blocker = collectBlocker(connection);
  if (blocker) throw new HttpError(409, `Results cannot be collected: ${blocker}.`);

  const [channels, deliveries] = await Promise.all([
    publishingStore.channels.find({ siteId: site.id, connectionId: connection.id }),
    publishingStore.deliveries.find({ siteId: site.id, status: 'published' }),
  ]);
  const pieces = await contentStore.items.find({ siteId: site.id }, { fields: ['id', 'format'] });
  const formats = Object.fromEntries(pieces.map((piece) => [piece.id, piece.format]));
  const request = metricsRequest({ accounts: connection.settings.accounts ?? [], deliveries, channels, formats });
  if (!request.accounts.length && !request.posts.length) throw new HttpError(409, 'Results cannot be collected: no Facebook, Instagram or YouTube account has an ID yet (Publishing → Accounts).');

  const context = await connectionContext(site, connection);
  const answer = await requestMetrics(context, { site: { id: site.id, domain: site.domain ?? null }, ...request });
  const read = readMetricsAnswer(answer);
  const parsed = parseMetrics({ accounts: read.accounts.map((row) => ({ ...row })), posts: read.posts });
  const recorded = parsed.accounts.length || parsed.posts.length ? await recordMetrics(site, parsed, 'n8n') : { accounts: 0, posts: 0, matched: 0 };
  const collectedAt = new Date().toISOString();
  // New comments on our posts go to the Inbox (a rebuilt workflow returns them)
  const comments = read.comments?.length ? await ingestComments(site, read.comments, 'collect') : 0;
  // A post the platform says no longer exists is marked taken down, so it can be published again
  const removed = await markRemovedPosts(site, postsGone({ errors: read.errors, answered: read.answered, posts: request.posts }), deliveries);
  const summary = { ...recorded, comments, removed, errors: read.errors, asked: { accounts: request.accounts.length, posts: request.posts.length }, collectedAt };

  const n8n = { ...connection.settings.n8n, lastMetrics: summary };
  // Live profiles (bio, website…) from a workflow that reads them; an older workflow leaves the last ones alone
  if (read.profiles.length) n8n.profiles = { readAt: collectedAt, accounts: read.profiles };
  await publishingStore.connections.update(site.id, connection.id, { settings: { ...connection.settings, n8n } });
  recordEvent({
    actor,
    siteId: site.id,
    action: 'marketing.metrics.collect',
    entityType: 'site',
    entityId: site.id,
    platform: 'n8n',
    summary: `Collected results from n8n: ${recorded.accounts} account figure(s), ${recorded.posts} post(s)${removed ? `, ${removed} taken down on the platform` : ''}${read.errors.length ? `, ${read.errors.length} could not be read` : ''}`,
    details: { errors: read.errors.slice(0, 5) },
  });
  return summary;
}

export const PROFILES_FEATURE = 'profiles';

/**
 * The live social profiles n8n last read (Facebook Page, Instagram, YouTube), and why there are none
 * when there are none. Read by the Social Profile SEO tool to compare against what is live.
 */
export async function liveProfiles(site) {
  const connection = await n8nConnection(site);
  const blocker = collectBlocker(connection) ?? (connection.settings?.n8n?.features?.includes(PROFILES_FEATURE) ? null : 'the n8n workflow does not read profiles yet: rebuild it (Publishing → Rebuild the workflow in n8n)');
  const saved = connection?.settings?.n8n?.profiles ?? null;
  return { blocker, readAt: saved?.readAt ?? null, accounts: saved?.accounts ?? [] };
}

/** Reads the profiles again now (one metrics run through n8n), for "Check again" after a person edits a bio. */
export async function refreshProfiles(site, actor) {
  const { blocker } = await liveProfiles(site);
  if (blocker) throw new HttpError(409, `Profiles cannot be read: ${blocker}.`);
  await collectResults(site, actor);
  return liveProfiles(site);
}

/** When results were last collected, and whether they can be, for the Performance page. */
export async function collectionStatus(site) {
  const connection = await n8nConnection(site);
  return { blocker: collectBlocker(connection), last: connection?.settings?.n8n?.lastMetrics ?? null };
}
