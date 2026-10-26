import { approve, reject, withdraw } from '../services/marketing/approval/index.js';
import { check } from '../services/marketing/approval/rules.js';
import { attachMedia, optimizeForReach, removeContent } from '../services/marketing/content/index.js';
import { storeUpload } from '../services/marketing/publishing/uploads.js';
import { jpegForUploads } from '../services/marketing/media/index.js';
import { getConnector } from '../integrations/index.js';
import { manualConnector } from '../integrations/manual/index.js';
import {
  channelsFor,
  connectWithToken,
  disconnect,
  listConnections,
  syncChannels,
  updateAccounts,
  updateChannel,
} from '../services/marketing/publishing/connections.js';
import { markPublished, markRemoved, publishingQueue, publishNow, republish, restoreRemoved, retry, schedulePiece, unschedule } from '../services/marketing/publishing/index.js';
import { contentStore } from '../store/contentStore.js';
import { callbackBase } from '../integrations/n8n/index.js';
import { starterWorkflow } from '../integrations/n8n/workflow.js';
import { accountsOf } from '../integrations/n8n/shape.js';
import { setupN8n } from '../integrations/n8n/setup.js';
import { recentInbound } from '../services/marketing/inbound/index.js';
import { getDashboard, saveNumbers, saveTargets } from '../services/marketing/dashboard/index.js';
import { collectResults, liveProfiles, refreshProfiles } from '../services/marketing/dashboard/collect.js';
import { paidAds } from '../services/marketing/dashboard/ads.js';
import { publishingStore } from '../store/publishingStore.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';

/** `/api/sites/:id/marketing` approval and publishing (phase 4). */

async function findSite(id) {
  const site = await siteStore.get(id);
  if (!site) throw new HttpError(404, 'Site not found');
  return site;
}

export const marketingPublishingController = {
  // ---- Approval -------------------------------------------------------------------------------------

  /** POST /content/:contentId/approve `{ expectedHash, note? }` */
  async approve(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await approve(site, req.params.contentId, req.body ?? {}, req.actor) });
  },

  /**
   * POST /content/:contentId/reject `{ note }`: a rejected piece is deleted (the user, 2026-10-26: rejected pieces
   * piled up in the list). The rejection and its reason stay in the audit trail, recorded before the delete.
   */
  async reject(req, res) {
    const site = await findSite(req.params.id);
    await reject(site, req.params.contentId, req.body ?? {}, req.actor);
    await removeContent(site, req.params.contentId, req.actor);
    res.json({ content: null, deleted: true });
  },

  /** POST /content/:contentId/withdraw `{ note? }` */
  async withdraw(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await withdraw(site, req.params.contentId, req.body ?? {}, req.actor) });
  },

  /** PUT /content/:contentId/media/:index `{ url }` — attach an image; `{ url: null }` detaches it. */
  async attachMedia(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await attachMedia(site, req.params.contentId, req.params.index, req.body ?? {}, req.actor) });
  },

  /**
   * POST /content/:contentId/media/:index/upload — the file itself as the body (its Content-Type, and the
   * name in X-File-Name), streamed to disk; then attached like a link.
   */
  async uploadMedia(req, res) {
    const site = await findSite(req.params.id);
    // A PNG, WebP or GIF is kept as JPEG: Instagram takes only JPEG
    const upload = () => storeUpload(req, { declaredType: req.get('content-type') ?? '', name: req.get('x-file-name'), toJpeg: jpegForUploads });
    res.json({ content: await attachMedia(site, req.params.contentId, req.params.index, {}, req.actor, upload) });
  },

  /** POST /content/:contentId/optimize — the final check: keywords, hashtags, hook; kept only if reach improves */
  async optimize(req, res) {
    const site = await findSite(req.params.id);
    res.json(await optimizeForReach(site, req.params.contentId, req.actor));
  },

  // ---- Publishing -----------------------------------------------------------------------------------

  /**
   * GET /content/:contentId/destinations — where this piece can go: each connected channel for its
   * platform with whether the connector can post it (and why not), plus posting by hand.
   */
  async destinations(req, res) {
    const site = await findSite(req.params.id);
    const row = await contentStore.items.get(site.id, req.params.contentId);
    if (!row) throw new HttpError(404, 'Content not found');
    const channels = await channelsFor(site, row.platform);
    res.json({
      canSchedule: check('schedule', row),
      destinations: [
        ...channels.map((channel) => {
          const connector = getConnector(channel.connector);
          const verdict = connector?.supports(row, channel) ?? { ok: false, reason: 'unknown connector' };
          return {
            channelId: channel.id,
            name: channel.name,
            network: channel.details?.label ?? channel.network,
            connector: connector?.label ?? channel.connector,
            publishNow: Boolean(connector?.capabilities.publishNow),
            // n8n cannot hold a post for later: this app publishes it when due (checked every 15 minutes)
            holdsTime: !connector?.capabilities.schedule,
            ok: verdict.ok,
            reason: verdict.ok ? null : verdict.reason,
          };
        }),
        { channelId: null, name: 'Post it by hand', network: null, connector: manualConnector.label, publishNow: false, ok: true, reason: null },
      ],
    });
  },

  /** POST /content/:contentId/schedule `{ channelIds: (id|null)[], date?, time? }` — null = by hand */
  async schedule(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await schedulePiece(site, req.params.contentId, req.body ?? {}, req.actor) });
  },

  /** POST /content/:contentId/publish `{ channelIds: id[] }` — one after another, now */
  async publishNow(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await publishNow(site, req.params.contentId, req.body ?? {}, req.actor) });
  },

  async unschedule(req, res) {
    const site = await findSite(req.params.id);
    // `{ deliveryId }` takes one destination off; none takes off every one that has not gone out
    res.json({ content: await unschedule(site, req.params.contentId, { deliveryId: req.body?.deliveryId ?? null }, req.actor) });
  },

  async retry(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await retry(site, req.params.contentId, { deliveryId: req.body?.deliveryId ?? null }, req.actor) });
  },

  /** POST /content/:contentId/posted `{ url?, deliveryId? }` */
  async markPublished(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await markPublished(site, req.params.contentId, req.body ?? {}, req.actor) });
  },

  /** POST /content/:contentId/removed `{ deliveryId? }` — the post is no longer on the platform */
  async markRemoved(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await markRemoved(site, req.params.contentId, { deliveryId: req.body?.deliveryId ?? null }, req.actor) });
  },

  /** POST /content/:contentId/restore `{ deliveryId? }` — a taken-down mark was wrong: it is still live */
  async restoreRemoved(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await restoreRemoved(site, req.params.contentId, { deliveryId: req.body?.deliveryId ?? null }, req.actor) });
  },

  /** POST /content/:contentId/republish `{ deliveryId? }` — post a taken-down destination again, now */
  async republish(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await republish(site, req.params.contentId, { deliveryId: req.body?.deliveryId ?? null }, req.actor) });
  },

  /** GET /publishing — approved, scheduled, failed and published pieces, soonest first. */
  async queue(req, res) {
    const site = await findSite(req.params.id);
    res.json({ items: await publishingQueue(site) });
  },

  // ---- Connections ----------------------------------------------------------------------------------

  async connections(req, res) {
    const site = await findSite(req.params.id);
    res.json(await listConnections(site));
  },

  /** POST /connections/n8n/setup `{ accounts, metaToken? }` — RankScope builds the workflow in n8n itself. */
  async n8nSetup(req, res) {
    const site = await findSite(req.params.id);
    res.json(await setupN8n(site, req.body ?? {}, req.actor));
  },

  /**
   * GET /connections/n8n/workflow?path=&platforms=a,b — the starter workflow to import into n8n, with
   * this site's webhook path, platforms and callback addresses filled in. Never contains the secret.
   */
  async n8nWorkflow(req, res) {
    const site = await findSite(req.params.id);
    const connection = (await publishingStore.connections.find({ siteId: site.id, connector: 'n8n' }))[0];
    // Before connecting, the form's chosen platforms; once connected, the accounts registered here
    const platforms = req.query.platforms ? String(req.query.platforms).split(',') : null;
    const accounts = platforms ? null : connection ? accountsOf(connection.settings) : null;
    const workflow = starterWorkflow({
      siteName: site.name ?? site.domain,
      siteId: site.id,
      webhookPath: String(req.query.path || connection?.settings?.webhookPath || '/webhook/rankscope-publish'),
      accounts: accounts?.length ? accounts : null,
      platforms: platforms?.length ? platforms : undefined,
      appUrl: callbackBase(),
    });
    const slug = String(site.domain ?? 'site').replace(/[^a-z0-9]+/gi, '-');
    res.setHeader('Content-Disposition', `attachment; filename="rankscope-n8n-${slug}.json"`);
    res.json(workflow);
  },

  /** GET /dashboard — numbers against targets, monetisation readiness, posts against target. */
  async dashboard(req, res) {
    const site = await findSite(req.params.id);
    res.json(await getDashboard(site));
  },

  /** GET /dashboard/ads — Paid ads: the ad tools for the brand's channels, and what to run (code, from its own numbers) */
  async ads(req, res) {
    const site = await findSite(req.params.id);
    res.json(await paidAds(site));
  },

  /** POST /dashboard/collect — ask n8n for the latest numbers now (the daily task does it on its own) */
  async collect(req, res) {
    const site = await findSite(req.params.id);
    res.json({ collected: await collectResults(site, req.actor), dashboard: await getDashboard(site) });
  },

  /** GET /profiles — the live social profiles n8n last read (Facebook Page, Instagram, YouTube). */
  async profiles(req, res) {
    const site = await findSite(req.params.id);
    res.json(await liveProfiles(site));
  },

  /** POST /profiles/refresh — reads them again now, to confirm a change a person just made. */
  async refreshProfiles(req, res) {
    const site = await findSite(req.params.id);
    res.json(await refreshProfiles(site, req.actor));
  },

  /** PUT /dashboard/targets `{ followers?, viewsPerPost?, likesPerPost?, watchMinutesPerVideo? }` */
  async saveTargets(req, res) {
    const site = await findSite(req.params.id);
    res.json({ targets: await saveTargets(site, req.body ?? {}, req.actor) });
  },

  /** POST /dashboard/numbers `{ date?, platforms: { instagram: { followers, views… } }, posts?: [...] }` — typed in */
  async saveNumbers(req, res) {
    const site = await findSite(req.params.id);
    res.json(await saveNumbers(site, req.body ?? {}, req.actor));
  },

  /** GET /connections/inbound — the last calls n8n made into the app for this site. */
  async inbound(req, res) {
    const site = await findSite(req.params.id);
    res.json({ inbound: await recentInbound(site) });
  },

  /** POST /connections/:connector/token `{ webhookPath, secret, accounts | platforms }` — connect n8n by hand */
  async connectWithToken(req, res) {
    const site = await findSite(req.params.id);
    res.json({ connection: await connectWithToken(site, req.params.connector, req.body ?? {}, req.actor) });
  },

  /** PUT /connections/:connectionId/accounts `{ accounts: [{ platform, name, targetId }] }` (n8n) */
  async updateAccounts(req, res) {
    const site = await findSite(req.params.id);
    res.json({ connection: await updateAccounts(site, req.params.connectionId, req.body ?? {}, req.actor) });
  },

  async syncChannels(req, res) {
    const site = await findSite(req.params.id);
    res.json({ connection: await syncChannels(site, req.params.connectionId, req.actor) });
  },

  async disconnect(req, res) {
    const site = await findSite(req.params.id);
    await disconnect(site, req.params.connectionId, req.actor);
    res.status(204).end();
  },

  /** PATCH /channels/:channelId `{ enabled }` */
  async updateChannel(req, res) {
    const site = await findSite(req.params.id);
    res.json({ channel: await updateChannel(site, req.params.channelId, req.body ?? {}, req.actor) });
  },

};
