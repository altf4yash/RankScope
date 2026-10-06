import { dismissAlert, listAlerts, runAlerts } from '../services/alerts/index.js';
import { articleMarkdown, publishSettings, savePublishSettings, testPublishSettings } from '../services/publish/adapters.js';
import { buildAgentReport } from '../services/report/index.js';
import { draftStore } from '../store/draftStore.js';
import { publicationStore } from '../store/publicationStore.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';

/**
 * Phase 11b, under `/api/sites/:id`: how the site receives what it publishes (`/publishing`), the
 * alerts the daily task raises (`/alerts`), and the agent report (`/report`).
 */

async function findSite(id) {
  const site = await siteStore.get(id);
  if (!site) throw new HttpError(404, 'Site not found');
  return site;
}

export const siteOpsController = {
  /** GET /publishing — the site's publish method and the methods on offer (never the secret). */
  async publishing(req, res) {
    res.json(await publishSettings(await findSite(req.params.id)));
  },

  /** PUT /publishing `{ type, settings, secret? }` (admins) */
  async savePublishing(req, res) {
    res.json(await savePublishSettings(await findSite(req.params.id), req.body ?? {}, req.actor));
  },

  /** POST /publishing/test (admins) — proves the method works without publishing anything. */
  async testPublishing(req, res) {
    res.json(await testPublishSettings(await findSite(req.params.id), req.actor));
  },

  /**
   * GET /pipeline/published/:publicationId/download?format=json|md — the article as a file, for the
   * "by hand" method (and anyone who wants a copy).
   */
  async download(req, res) {
    const site = await findSite(req.params.id);
    const publication = await publicationStore.get(site.id, req.params.publicationId);
    if (!publication) throw new HttpError(404, 'Publication not found');
    const markdown = req.query.format === 'md';
    const draft = markdown && publication.draftId ? await draftStore.get(site.id, publication.draftId) : null;
    const body = markdown ? articleMarkdown(publication.article, draft?.markdown) : `${JSON.stringify(publication.article, null, 2)}\n`;
    res.setHeader('Content-Type', markdown ? 'text/markdown; charset=utf-8' : 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${publication.slug}.${markdown ? 'md' : 'json'}"`);
    res.send(body);
  },

  /** GET /alerts?status=open|dismissed|all */
  async alerts(req, res) {
    const status = ['open', 'dismissed', 'all'].includes(req.query.status) ? req.query.status : 'open';
    res.json({ alerts: await listAlerts(await findSite(req.params.id), { status }) });
  },

  /** POST /alerts/run — look now instead of waiting for the daily task (free). */
  async runAlerts(req, res) {
    const result = await runAlerts(await findSite(req.params.id));
    res.json({ raised: result.raised.length, checked: result.checked });
  },

  async dismissAlert(req, res) {
    res.json({ alert: await dismissAlert(await findSite(req.params.id), req.params.alertId, req.actor) });
  },

  /** GET /report?days=7|30 */
  async report(req, res) {
    res.json(await buildAgentReport(await findSite(req.params.id), { days: Number(req.query.days) === 30 ? 30 : 7 }));
  },
};
