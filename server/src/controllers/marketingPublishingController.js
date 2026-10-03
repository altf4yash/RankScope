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
  updateChannel,
} from '../services/marketing/publishing/connections.js';
import { markPublished, publishingQueue, publishNow, retry, schedulePiece, unschedule } from '../services/marketing/publishing/index.js';
import { contentStore } from '../store/contentStore.js';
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

  /** POST /content/:contentId/schedule `{ channelId?, date?, time? }` */
  async schedule(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await schedulePiece(site, req.params.contentId, req.body ?? {}, req.actor) });
  },

  /** POST /content/:contentId/publish `{ channelId }` */
  async publishNow(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await publishNow(site, req.params.contentId, req.body ?? {}, req.actor) });
  },

  async unschedule(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await unschedule(site, req.params.contentId, req.actor) });
  },

  async retry(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await retry(site, req.params.contentId, req.actor) });
  },

  /** POST /content/:contentId/posted `{ url? }` */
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
