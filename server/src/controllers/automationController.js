import { buildPlan, runDueTasks } from '../services/automation/index.js';
import { TASKS } from '../services/automation/schedule.js';
import { automationStore, parseAutomationInput } from '../store/automationStore.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';

/**
 * `/api/sites/:id/automation` — what the agent does on its own, and what it may spend doing it.
 *
 * The GET returns the runner's own plan rather than the stored settings alone, so the screen shows
 * when each task will next run and what is stopping the ones that will not.
 */

async function findSite(id) {
  const site = await siteStore.get(id);
  if (!site) throw new HttpError(404, 'Site not found');
  return site;
}

export const automationController = {
  /** GET — the plan, the catalogue with its recommended defaults, and this month's spend. */
  async report(req, res) {
    const site = await findSite(req.params.id);
    res.json({
      ...(await buildPlan(site)),
      // Sent so the UI never hard-codes a task list or a recommendation
      catalogue: TASKS.map(({ id, label, description, recommended, advised, why, costPerRun, requires }) => ({
        id,
        label,
        description,
        recommended,
        advised: advised ?? recommended,
        why,
        costPerRun,
        requires,
      })),
    });
  },

  /** PUT `{ schedules?, monthlyBudgetUsd?, paused? }` — every field optional. */
  async update(req, res) {
    const site = await findSite(req.params.id);
    const patch = parseAutomationInput(req.body ?? {});
    if (!Object.keys(patch).length) throw new HttpError(400, 'Nothing to update');

    // Merged rather than replaced, so changing one task's frequency does not reset the others
    if (patch.schedules) {
      const current = await automationStore.get(site.id);
      patch.schedules = { ...current.schedules, ...patch.schedules };
    }
    await automationStore.set(site.id, patch);
    res.json(await buildPlan(site));
  },

  /**
   * POST `/run` — run everything due for this site now, without waiting for the next tick.
   *
   * Only what is *due*: a button that ignored the schedule would also ignore the budget, and this is
   * the one screen where that must not be possible.
   */
  async runNow(req, res) {
    const site = await findSite(req.params.id);
    const ran = await runDueTasks(site, req.app.get('io'));
    res.json({ ran, ...(await buildPlan(site)) });
  },
};
