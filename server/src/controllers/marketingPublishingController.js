import { approve, reject, withdraw } from '../services/marketing/approval/index.js';
import { check } from '../services/marketing/approval/rules.js';
import { attachMedia, optimizeForReach } from '../services/marketing/content/index.js';
import { getConnector } from '../integrations/index.js';
import { manualConnector } from '../integrations/manual/index.js';
import {
  channelsFor,
  chooseAccount,
  completeConnect,
  connectWithToken,
  disconnect,
  listConnections,
  requestBase,
  startConnect,
  syncChannels,
  updateAccounts,
  updateChannel,
} from '../services/marketing/publishing/connections.js';
import { markPublished, publishingQueue, publishNow, retry, schedulePiece, unschedule } from '../services/marketing/publishing/index.js';
import { contentStore } from '../store/contentStore.js';
import { callbackBase } from '../integrations/n8n/index.js';
import { starterWorkflow } from '../integrations/n8n/workflow.js';
import { accountsOf } from '../integrations/n8n/shape.js';
import { recentInbound } from '../services/marketing/inbound/index.js';
import { getDashboard, saveNumbers, saveTargets } from '../services/marketing/dashboard/index.js';
import { publishingStore } from '../store/publishingStore.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

/**
 * `/api/sites/:id/marketing` approval and publishing (phase 4), and the OAuth callback under
 * `/api/integrations/:connector/callback`.
 */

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

  /** POST /content/:contentId/reject `{ note }` */
  async reject(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await reject(site, req.params.contentId, req.body ?? {}, req.actor) });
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
            // Zapier cannot hold a post for later: this app publishes it when due (checked every 15 minutes)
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

  /** GET /publishing — approved, scheduled, failed and published pieces, soonest first. */
  async queue(req, res) {
    const site = await findSite(req.params.id);
    res.json({ items: await publishingQueue(site) });
  },

  // ---- Connections ----------------------------------------------------------------------------------

  async connections(req, res) {
    const site = await findSite(req.params.id);
    res.json(await listConnections(site, requestBase(req)));
  },

  /** POST /connections/:connector/start `{ dataCentre? }` → `{ url }` to send the browser to */
  async startConnect(req, res) {
    const site = await findSite(req.params.id);
    res.json(await startConnect(site, req.params.connector, req.body ?? {}, req.actor, requestBase(req)));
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

  /** POST /connections/:connector/token `{ token }` — connect a token-authorised service (Zapier MCP) */
  async connectWithToken(req, res) {
    const site = await findSite(req.params.id);
    res.json({ connection: await connectWithToken(site, req.params.connector, req.body ?? {}, req.actor) });
  },

  /** POST /connections/:connectionId/account `{ optionId }` — which brand to post as */
  async chooseAccount(req, res) {
    const site = await findSite(req.params.id);
    res.json({ connection: await chooseAccount(site, req.params.connectionId, req.body ?? {}, req.actor) });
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

  /**
   * GET /api/integrations/:connector/callback — where the service sends the browser back. Always
   * answers with a redirect to Marketing → Publishing → Channels (with `?error=` on failure), never with JSON: a
   * person is looking at this response in their browser.
   */
  async callback(req, res) {
    const base = requestBase(req);
    try {
      const { siteId } = await completeConnect(req.params.connector, req.query ?? {}, base);
      res.redirect(`/marketing/${siteId}/publishing?tab=channels&connected=${encodeURIComponent(req.params.connector)}`);
    } catch (err) {
      logger.warn(`Connections: ${req.params.connector} callback failed: ${err.message}`);
      res.redirect(`/marketing/publishing?tab=channels&error=${encodeURIComponent(err.message.slice(0, 300))}`);
    }
  },
};
