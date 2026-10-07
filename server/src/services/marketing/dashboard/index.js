import { collectionStatus } from './collect.js';
import { contentStore } from '../../../store/contentStore.js';
import { marketingStore } from '../../../store/marketingStore.js';
import { metricsStore } from '../../../store/metricsStore.js';
import { HttpError } from '../../../utils/errors.js';
import { parseMetrics } from '../../../integrations/n8n/shape.js';
import { recordEvent } from '../../audit/index.js';
import { recordMetrics } from '../inbound/index.js';
import { buildDashboard, cleanTargets, DEFAULT_TARGETS } from './metrics.js';

/**
 * The marketing dashboard (Postroom's, per site): followers, views, likes and watch time against
 * targets, monetisation readiness, this week's output, and every published post against its target.
 *
 * Numbers arrive from n8n's metrics hook, or are typed in here. Both go through the same validation
 * (`parseMetrics`) and the same upsert (`recordMetrics`), so a typed number and a pushed one are
 * stored identically; only `source` says which.
 */

const actorName = (actor) => actor?.username ?? actor?.name ?? null;

async function targetsFor(site) {
  const row = (await metricsStore.targets.find({ siteId: site.id }))[0];
  return { row, targets: { ...DEFAULT_TARGETS, ...(row?.targets ?? {}) } };
}

export async function getDashboard(site, { now = new Date() } = {}) {
  const collection = await collectionStatus(site);
  const [metrics, postMetrics, published, scheduled, leads, profile, { targets }] = await Promise.all([
    metricsStore.metrics.find({ siteId: site.id }),
    metricsStore.postMetrics.find({ siteId: site.id }),
    contentStore.items.find({ siteId: site.id, status: 'published' }, { fields: ['id', 'title', 'platform', 'format', 'publishedAt', 'publishedUrl', 'externalId'] }),
    contentStore.items.find({ siteId: site.id, status: ['scheduled', 'publishing'] }, { fields: ['id'] }),
    metricsStore.inbound.find({ siteId: site.id, kind: 'lead' }),
    marketingStore.getProfile(site.id),
    targetsFor(site),
  ]);
  const dashboard = buildDashboard({
    metrics,
    postMetrics,
    published,
    targets,
    regulator: profile?.compliance?.regulator || null,
    leads: leads.length,
    scheduled: scheduled.length,
    now,
  });
  // Whether results can be collected from n8n, and how the last collection went
  return { ...dashboard, collection };
}

export async function saveTargets(site, body = {}, actor) {
  const { row, targets: current } = await targetsFor(site);
  const { targets, error } = cleanTargets(body, current);
  if (error) throw new HttpError(400, error);
  if (row) await metricsStore.targets.update(site.id, row.id, { targets, updatedBy: actorName(actor) });
  else await metricsStore.targets.insert({ siteId: site.id, targets, updatedBy: actorName(actor) });
  recordEvent({ actor, siteId: site.id, action: 'marketing.targets.update', entityType: 'site', entityId: site.id, summary: 'Updated the marketing targets', details: { targets } });
  return targets;
}

/**
 * Numbers typed in from each platform's insights. `{ date?, platforms: { instagram: { followers, views… } } }`
 * for the account, or `{ posts: [{ contentId, platform, views, likes… }] }` for published pieces.
 */
export async function saveNumbers(site, body = {}, actor) {
  const date = body.date ?? new Date().toISOString().slice(0, 10);
  const accounts = Object.entries(body.platforms ?? {}).map(([platform, numbers]) => ({ ...numbers, platform, date }));
  const parsed = parseMetrics({ accounts, posts: Array.isArray(body.posts) ? body.posts : [] });
  if (!parsed.accounts.length && !parsed.posts.length) throw new HttpError(400, parsed.problems.join('; ') || 'Nothing to save.');
  const recorded = await recordMetrics(site, parsed, 'manual');
  recordEvent({
    actor,
    siteId: site.id,
    action: 'marketing.metrics.update',
    entityType: 'site',
    entityId: site.id,
    summary: `Entered numbers for ${parsed.accounts.map((row) => row.platform).join(', ') || `${parsed.posts.length} post(s)`}`,
  });
  return { ...recorded, problems: parsed.problems };
}
