import { describeProviderError } from '../services/ai/providers.js';
import { getResearch, listResearch, runResearch, todayIn } from '../services/marketing/research/index.js';
import { isTrendResearchConfigured } from '../services/marketing/research/trends.js';
import {
  addItem,
  calendar,
  createCampaign,
  createIdea,
  deletePlan,
  generatePlan,
  getPlan,
  listCampaigns,
  listIdeas,
  listPlans,
  removeCampaign,
  removeIdea,
  removeItem,
  updateCampaign,
  updateIdea,
  updateItem,
  updatePlan,
} from '../services/marketing/planning/index.js';
import { date, IDEA_STATUSES } from '../services/marketing/planning/inputs.js';
import { addDays, DEFAULT_TIME, MAX_WEEKS, PLATFORM_FORMATS } from '../services/marketing/planning/schedule.js';
import { getLearning, runLearningNow } from '../services/marketing/learning/index.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';

/**
 * `/api/sites/:id/marketing` research and planning: the research agent's runs, plans and their
 * calendar, ideas and campaigns. Nothing here writes content or publishes; a plan is a proposal a
 * person edits and accepts.
 */

async function findSite(id) {
  const site = await siteStore.get(id);
  if (!site) throw new HttpError(404, 'Site not found');
  return site;
}

/** A provider failure is ours to describe, not a status to pass through (see `describeProviderError`). */
async function withProviderErrors(work) {
  try {
    return await work();
  } catch (err) {
    if (err instanceof HttpError) throw err;
    const { status, message } = describeProviderError(err);
    throw new HttpError(status >= 500 ? 502 : status, message);
  }
}

export const planningController = {
  /** GET /learning — the agent's targets, predictions against results, lessons and what each run changed. */
  async learning(req, res) {
    const site = await findSite(req.params.id);
    res.json(await getLearning(site));
  },

  /** POST /learning/run — run the learning loop now (research, check, learn, adjust, write for approval). */
  async runLearning(req, res) {
    const site = await findSite(req.params.id);
    const run = await withProviderErrors(() => runLearningNow(site, req.actor));
    res.status(201).json({ run, learning: await getLearning(site) });
  },

  /** GET /research — recent runs (summaries), plus whether trend research is available at all. */
  async research(req, res) {
    const site = await findSite(req.params.id);
    res.json({ runs: await listResearch(site), trendsConfigured: isTrendResearchConfigured() });
  },

  /** POST /research `{ includeTrends? }` — run the research agent now. Trends are the only paid step. */
  async runResearch(req, res) {
    const site = await findSite(req.params.id);
    const includeTrends = req.body?.includeTrends !== false;
    res.status(201).json({ run: await withProviderErrors(() => runResearch(site, { includeTrends, actor: req.actor })) });
  },

  async getResearch(req, res) {
    const site = await findSite(req.params.id);
    res.json({ run: await getResearch(site, req.params.runId) });
  },

  /** GET /plans — every plan, newest period first, plus the scheduling defaults the screen shows. */
  async plans(req, res) {
    const site = await findSite(req.params.id);
    res.json({ plans: await listPlans(site), options: { maxWeeks: MAX_WEEKS, platformFormats: PLATFORM_FORMATS, defaultTimes: DEFAULT_TIME } });
  },

  /** POST /plans `{ weekStart?, weeks?, researchRunId?, replace? }` */
  async generatePlan(req, res) {
    const site = await findSite(req.params.id);
    res.status(201).json(await withProviderErrors(() => generatePlan(site, req.body ?? {}, req.actor)));
  },

  async getPlan(req, res) {
    const site = await findSite(req.params.id);
    res.json(await getPlan(site, req.params.planId));
  },

  /** PATCH /plans/:planId `{ status?, summary? }` — accept, reopen, archive. */
  async updatePlan(req, res) {
    const site = await findSite(req.params.id);
    res.json({ plan: await updatePlan(site, req.params.planId, req.body ?? {}, req.actor) });
  },

  async deletePlan(req, res) {
    const site = await findSite(req.params.id);
    await deletePlan(site, req.params.planId, req.actor);
    res.status(204).end();
  },

  async addItem(req, res) {
    const site = await findSite(req.params.id);
    res.status(201).json({ item: await addItem(site, req.params.planId, req.body ?? {}, req.actor) });
  },

  async updateItem(req, res) {
    const site = await findSite(req.params.id);
    res.json({ item: await updateItem(site, req.params.planId, req.params.itemId, req.body ?? {}, req.actor) });
  },

  async removeItem(req, res) {
    const site = await findSite(req.params.id);
    await removeItem(site, req.params.planId, req.params.itemId, req.actor);
    res.status(204).end();
  },

  /** GET /calendar?from=&to= — what is scheduled, across plans that are not archived. Defaults to six weeks. */
  async calendar(req, res) {
    const site = await findSite(req.params.id);
    const from = date(req.query.from, 'from') ?? todayIn('UTC');
    const to = date(req.query.to, 'to') ?? addDays(from, 41);
    if (to < from) throw new HttpError(400, '"to" must be on or after "from"');
    res.json({ from, to, items: await calendar(site, { from, to }) });
  },

  /** GET /ideas?status= */
  async ideas(req, res) {
    const site = await findSite(req.params.id);
    const status = req.query.status ? String(req.query.status) : null;
    if (status && !IDEA_STATUSES.includes(status)) throw new HttpError(400, `"status" must be one of ${IDEA_STATUSES.join(', ')}`);
    res.json({ ideas: await listIdeas(site, { status }) });
  },

  async createIdea(req, res) {
    const site = await findSite(req.params.id);
    res.status(201).json({ idea: await createIdea(site, req.body ?? {}, req.actor) });
  },

  async updateIdea(req, res) {
    const site = await findSite(req.params.id);
    res.json({ idea: await updateIdea(site, req.params.ideaId, req.body ?? {}, req.actor) });
  },

  async removeIdea(req, res) {
    const site = await findSite(req.params.id);
    await removeIdea(site, req.params.ideaId, req.actor);
    res.status(204).end();
  },

  async campaigns(req, res) {
    const site = await findSite(req.params.id);
    res.json({ campaigns: await listCampaigns(site) });
  },

  async createCampaign(req, res) {
    const site = await findSite(req.params.id);
    res.status(201).json({ campaign: await createCampaign(site, req.body ?? {}, req.actor) });
  },

  async updateCampaign(req, res) {
    const site = await findSite(req.params.id);
    res.json({ campaign: await updateCampaign(site, req.params.campaignId, req.body ?? {}, req.actor) });
  },

  async removeCampaign(req, res) {
    const site = await findSite(req.params.id);
    await removeCampaign(site, req.params.campaignId, req.actor);
    res.status(204).end();
  },
};
