import { deleteRun, getRun, listRuns, runAction, runProgress, runTool, toolkitFor } from '../services/marketing/tools/index.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';

/** `/api/sites/:id/marketing/tools*`: the marketing toolkit (Growth Planner; Postroom's modules in phase 7). */

async function findSite(id) {
  const site = await siteStore.get(id);
  if (!site) throw new HttpError(404, 'Site not found');
  return site;
}

export const marketingToolsController = {
  /** GET /tools/runs/:runId/progress — a growth plan against today's followers. */
  async progress(req, res) {
    const site = await findSite(req.params.id);
    res.json(await runProgress(site, req.params.runId));
  },

  /** GET /tools — every tool with its fields, for the screen to render. */
  async tools(req, res) {
    const site = await findSite(req.params.id);
    // Every tool pre-filled from what the app holds, the ones worth running now, and the brand's personas
    res.json(await toolkitFor(site));
  },

  /** POST /tools/:toolId/run `{ ...the tool's fields }` — one AI call; answers with the stored run. */
  async run(req, res) {
    const site = await findSite(req.params.id);
    res.status(201).json({ run: await runTool(site, req.params.toolId, req.body ?? {}, req.actor) });
  },

  /** GET /tools/runs?toolId= — past runs, newest first. */
  async runs(req, res) {
    const site = await findSite(req.params.id);
    res.json({ runs: await listRuns(site, { toolId: req.query.toolId ? String(req.query.toolId) : null }) });
  },

  async getRun(req, res) {
    const site = await findSite(req.params.id);
    res.json({ run: await getRun(site, req.params.runId) });
  },

  async deleteRun(req, res) {
    const site = await findSite(req.params.id);
    await deleteRun(site, req.params.runId, req.actor);
    res.status(204).end();
  },

  /** POST /tools/runs/:runId/actions/:actionId — e.g. use a growth plan as the follower target. */
  async action(req, res) {
    const site = await findSite(req.params.id);
    res.json(await runAction(site, req.params.runId, req.params.actionId, req.actor, { force: req.body?.force === true }));
  },
};
