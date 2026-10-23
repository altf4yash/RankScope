import { buildCampaign } from '../services/marketing/campaigns/index.js';
import { videoJob } from '../services/marketing/video/index.js';
import {
  contentFormats,
  contentSpend,
  editContent,
  getContent,
  getVersion,
  contentStatusCounts,
  listContent,
  regenerate,
  removeContent,
  repurpose,
  writeCampaign,
  importPiece,
  writeOne,
  writePlan,
} from '../services/marketing/content/index.js';
import { STATUSES } from '../services/marketing/approval/rules.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';

/**
 * `/api/sites/:id/marketing` content and campaigns (phase 3).
 *
 * Writing is queued: the POSTs answer at once with rows in `generating`, and the screen polls the
 * list. Approval and publishing are in `marketingPublishingController.js` (phase 4).
 */

async function findSite(id) {
  const site = await siteStore.get(id);
  if (!site) throw new HttpError(404, 'Site not found');
  return site;
}

const CONTENT_STATUSES = STATUSES;

export const marketingContentController = {
  /** GET /content/formats — every platform/format the engine writes, with its limits and fields. */
  formats(_req, res) {
    res.json({ formats: contentFormats() });
  },

  /** GET /content?status=&platform=&campaignId=&planId= */
  async list(req, res) {
    const site = await findSite(req.params.id);
    const status = req.query.status ? String(req.query.status) : null;
    if (status && !CONTENT_STATUSES.includes(status)) throw new HttpError(400, `"status" must be one of ${CONTENT_STATUSES.join(', ')}`);
    const content = await listContent(site, {
      status,
      platform: req.query.platform ? String(req.query.platform) : null,
      campaignId: req.query.campaignId ? String(req.query.campaignId) : null,
      planId: req.query.planId ? String(req.query.planId) : null,
    });
    res.json({
      // A video being made shows its progress on the piece's row, the piece open or not
      content: content.map((row) => {
        const video = videoJob(row.id);
        if (video && ['queued', 'running'].includes(video.status)) return { ...row, video: { status: video.status, step: video.step, progress: video.progress } };
        // The media agent drawing a picture or slides shows on the row too (found 2026-10-22: only the open piece said
        // "Being made"); 45 minutes, as the screen and the media task treat an older "working" as interrupted
        const agent = row.mediaAgent;
        const working = agent?.status === 'working' && Date.now() - Date.parse(agent.at ?? 0) < 45 * 60_000;
        return working ? { ...row, making: { kind: agent.kind ?? 'card' } } : row;
      }),
      spent: await contentSpend(site),
      // How many pieces are in each status, whatever the filter: the screen shows a rare status's tab
      // (writing, writing failed, publishing failed) only while something is in it
      statusCounts: await contentStatusCounts(site),
    });
  },

  /** POST /content `{ platform, format?, title, angle?, campaignId?, personaId?, offeringId?, scheduledDate? }` */
  async create(req, res) {
    const site = await findSite(req.params.id);
    res.status(202).json({ content: await writeOne(site, req.body ?? {}, req.actor) });
  },

  /** POST /content/import `{ platform, text, title?, source? }` — a tool's ready-to-paste post, as a piece for approval */
  async importPiece(req, res) {
    const site = await findSite(req.params.id);
    res.status(201).json({ content: await importPiece(site, req.body ?? {}, req.actor) });
  },

  /** POST /content/repurpose `{ contentId | publicationId, targets: [{ platform, format }] }` */
  async repurpose(req, res) {
    const site = await findSite(req.params.id);
    res.status(202).json(await repurpose(site, req.body ?? {}, req.actor));
  },

  async get(req, res) {
    const site = await findSite(req.params.id);
    res.json(await getContent(site, req.params.contentId));
  },

  /** PATCH /content/:contentId `{ title?, body }` — a person's edit, saved as a new version and re-reviewed. */
  async edit(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await editContent(site, req.params.contentId, req.body ?? {}, req.actor) });
  },

  /** POST /content/:contentId/regenerate `{ instruction? }` */
  async regenerate(req, res) {
    const site = await findSite(req.params.id);
    res.status(202).json({ content: await regenerate(site, req.params.contentId, req.body ?? {}, req.actor) });
  },

  async remove(req, res) {
    const site = await findSite(req.params.id);
    await removeContent(site, req.params.contentId, req.actor);
    res.status(204).end();
  },

  async version(req, res) {
    const site = await findSite(req.params.id);
    res.json({ version: await getVersion(site, req.params.contentId, req.params.versionId) });
  },

  /** POST /plans/:planId/write `{ itemId? }` — write an accepted plan's posts (or one of them). */
  async writePlan(req, res) {
    const site = await findSite(req.params.id);
    res.status(202).json(await writePlan(site, req.params.planId, req.actor, { itemId: req.body?.itemId ?? null }));
  },

  /** POST /campaigns/build `{ objective, goals?, startDate, endDate, channels?, offeringId?, personaId?, name? }` */
  async buildCampaign(req, res) {
    const site = await findSite(req.params.id);
    res.status(201).json(await buildCampaign(site, req.body ?? {}, req.actor));
  },

  /** POST /campaigns/:campaignId/write — write every piece of a campaign's content plan. */
  async writeCampaign(req, res) {
    const site = await findSite(req.params.id);
    res.status(202).json(await writeCampaign(site, req.params.campaignId, req.actor));
  },
};
