import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FREQUENCIES,
  TASKS,
  advisedFor,
  frequenciesFor,
  taskById,
  isDue,
  monthStart,
  nextRunAt,
  planFor,
  recommendedSchedules,
  resolveSchedules,
  withinBudget,
} from '../src/services/automation/schedule.js';
import { MemoryAutomationStore, parseAutomationInput } from '../src/store/automationStore.js';

const NOW = new Date('2026-09-30T12:00:00Z');
const hoursAgo = (hours) => new Date(NOW.getTime() - hours * 3600_000).toISOString();
const ALL = { gsc: true, pagespeed: true, ai: true };

describe('automation — the catalogue', () => {
  it('gives every task a unique id, a recommendation and a reason for it', () => {
    const ids = TASKS.map((task) => task.id);
    assert.equal(new Set(ids).size, ids.length, 'ids are unique');
    for (const task of TASKS) {
      assert.ok(FREQUENCIES.includes(task.recommended), `${task.id} recommends a real frequency`);
      assert.ok(task.why?.length > 20, `${task.id} says why`);
      assert.equal(typeof task.costPerRun, 'number');
    }
  });

  it('defaults the two tasks that spend money to something a person chose', () => {
    const recommended = recommendedSchedules();
    // Drafting creates work for a reviewer as well as spending, so it must never start on its own
    assert.equal(recommended.drafts, 'off');
    assert.equal(recommended.visibility, 'off');
  });

  it('starts every paid task off, but advises a real schedule for it', () => {
    for (const task of TASKS) {
      const advised = advisedFor(task);
      assert.ok(frequenciesFor(task).includes(advised), `${task.id} advises a frequency it can be set to`);
      // A default of off is not advice: a task that spends says what it should run at for results
      // Except one that is what the agent is for (the learning loop), which starts on and can be turned off
      if (task.costPerRun > 0 && !task.startsOn) {
        assert.equal(task.recommended, 'off', `${task.id} starts off`);
        assert.notEqual(advised, 'off', `${task.id} is advised on`);
      }
    }
    assert.equal(advisedFor(taskById('visibility')), 'weekly');
    assert.equal(advisedFor(taskById('gsc')), 'daily', 'a free task advises its default');
  });

  it('starts the learning loop daily, and lets a person turn it off', () => {
    assert.equal(resolveSchedules({}).marketinglearn, 'daily');
    assert.equal(resolveSchedules({ marketinglearn: 'off' }).marketinglearn, 'off');
    assert.equal(parseAutomationInput({ schedules: { marketinglearn: 'off' } }).schedules.marketinglearn, 'off');
    const paused = planFor({ automation: { paused: true }, available: ALL, now: NOW }).tasks.find((task) => task.id === 'marketinglearn');
    assert.equal(paused.due, false, 'Pause all still stops it');
  });

  it('fills the gaps in a partial or stale stored schedule', () => {
    const resolved = resolveSchedules({ gsc: 'weekly', nonsense: 'daily', crawl: 'hourly' });
    assert.equal(resolved.gsc, 'weekly', 'a real setting is kept');
    assert.equal(resolved.crawl, 'weekly', 'an invalid frequency falls back to the recommendation');
    assert.equal(resolved.drafts, 'off', 'a missing task takes its default');
    assert.ok(!('nonsense' in resolved), 'a task that no longer exists is dropped');
  });
});

describe('automation — when a task is due', () => {
  it('treats a task that has never run as due now, not one interval from now', () => {
    // Otherwise a newly added site sits idle for a week before anything happens
    assert.equal(isDue('weekly', null, NOW), true);
  });

  it('waits out the interval after a run', () => {
    assert.equal(isDue('daily', hoursAgo(23), NOW), false);
    assert.equal(isDue('daily', hoursAgo(25), NOW), true);
    assert.equal(isDue('weekly', hoursAgo(24 * 6), NOW), false);
    assert.equal(isDue('weekly', hoursAgo(24 * 8), NOW), true);
  });

  it('never runs an "off" task, however long it has been', () => {
    assert.equal(isDue('off', null, NOW), false);
    assert.equal(isDue('off', hoursAgo(24 * 400), NOW), false);
    assert.equal(nextRunAt('off', null), null);
  });
});

describe('automation — the budget', () => {
  it('refuses a run that would take the month past the cap, rather than after it has', () => {
    assert.equal(withinBudget({ budgetUsd: 10, spentUsd: 9.95, costPerRun: 0.15 }).allowed, false);
    assert.equal(withinBudget({ budgetUsd: 10, spentUsd: 9.5, costPerRun: 0.15 }).allowed, true);
  });

  it('says how much is left and why it refused', () => {
    const verdict = withinBudget({ budgetUsd: 10, spentUsd: 9.95, costPerRun: 0.15 });
    assert.equal(verdict.remaining, 0.05);
    assert.match(verdict.reason, /\$10\.00 monthly cap/);
  });

  it('never blocks a free task, and never blocks anything without a cap', () => {
    assert.equal(withinBudget({ budgetUsd: 10, spentUsd: 500, costPerRun: 0 }).allowed, true);
    assert.equal(withinBudget({ budgetUsd: null, spentUsd: 500, costPerRun: 99 }).allowed, true);
    assert.equal(withinBudget({ budgetUsd: null, spentUsd: 0, costPerRun: 1 }).remaining, null);
  });

  it('measures the month from the first of the month', () => {
    assert.equal(monthStart(NOW), '2026-09-01T00:00:00.000Z');
  });
});

describe('automation — the plan', () => {
  it('is the same answer the runner acts on: due, blocked, and when next', () => {
    const plan = planFor({ automation: {}, lastRunAt: {}, spentUsd: 0, available: ALL, now: NOW });
    const byId = Object.fromEntries(plan.tasks.map((task) => [task.id, task]));

    assert.equal(byId.gsc.due, true, 'never run, so due');
    assert.equal(byId.drafts.due, false, 'off by default');
    assert.equal(byId.drafts.nextRunAt, null);
    assert.equal(plan.tasks.every((task) => task.blocked === null), true);
  });

  it('blocks a task whose integration is missing, and says which', () => {
    const plan = planFor({ available: { gsc: false, pagespeed: true, ai: true }, now: NOW });
    const gsc = plan.tasks.find((task) => task.id === 'gsc');
    assert.equal(gsc.due, false);
    assert.match(gsc.blocked, /gsc is not configured/);
    // A free task that needs nothing is unaffected
    assert.equal(plan.tasks.find((task) => task.id === 'crawl').due, true);
  });

  it('blocks only the paid tasks when the cap is reached', () => {
    const plan = planFor({
      automation: { monthlyBudgetUsd: 5, schedules: { visibility: 'weekly', drafts: 'daily' } },
      spentUsd: 4.98,
      available: ALL,
      now: NOW,
    });
    const byId = Object.fromEntries(plan.tasks.map((task) => [task.id, task]));

    assert.match(byId.visibility.blocked, /monthly cap/);
    assert.match(byId.drafts.blocked, /monthly cap/);
    assert.equal(byId.crawl.blocked, null, 'free work continues');
    assert.equal(byId.gsc.due, true);
    assert.equal(plan.remainingUsd, 0.02);
  });

  it('pausing blocks everything without losing the settings', () => {
    const plan = planFor({ automation: { paused: true, schedules: { crawl: 'daily' } }, available: ALL, now: NOW });
    assert.equal(plan.tasks.every((task) => task.blocked === 'automation is paused'), true);
    assert.equal(plan.tasks.every((task) => task.due === false), true);
    assert.equal(plan.schedules.crawl, 'daily', 'the schedule survives the pause');
  });

  it('estimates what the current schedule costs in a month, so a cap can be set on evidence', () => {
    // Every task that spends starts off but the learning loop: a site nobody has configured costs only that
    const startsOn = TASKS.filter((task) => task.startsOn).reduce((total, task) => total + task.costPerRun * 30, 0);
    assert.ok(Math.abs(planFor({ available: ALL, now: NOW }).estimatedMonthlyUsd - startsOn) < 0.01);
    assert.equal(planFor({ automation: { schedules: { marketinglearn: 'off' } }, available: ALL, now: NOW }).estimatedMonthlyUsd, 0);

    const weekly = planFor({ automation: { schedules: { visibility: 'weekly' } }, available: ALL, now: NOW }).estimatedMonthlyUsd;
    assert.ok(weekly > 0, 'weekly sweeps cost something');

    const withDrafts = planFor({ automation: { schedules: { visibility: 'weekly', drafts: 'weekly' } }, available: ALL, now: NOW });
    assert.ok(withDrafts.estimatedMonthlyUsd > weekly, 'turning drafting on costs more');
  });
});

describe('automation — settings input', () => {
  it('rejects an unknown task or frequency', () => {
    assert.throws(() => parseAutomationInput({ schedules: { nope: 'daily' } }), /Unknown task/);
    assert.throws(() => parseAutomationInput({ schedules: { gsc: 'hourly' } }), /must be one of/);
    assert.throws(() => parseAutomationInput({ schedules: ['gsc'] }), /must be an object/);
  });

  it('rejects a nonsense budget and accepts clearing it', () => {
    assert.throws(() => parseAutomationInput({ monthlyBudgetUsd: -1 }), /positive number/);
    assert.throws(() => parseAutomationInput({ monthlyBudgetUsd: 99999 }), /at most 10000/);
    assert.equal(parseAutomationInput({ monthlyBudgetUsd: null }).monthlyBudgetUsd, null);
    assert.equal(parseAutomationInput({ monthlyBudgetUsd: '12.5' }).monthlyBudgetUsd, 12.5);
  });

  it('leaves out what was not sent, so one change does not reset the rest', () => {
    assert.deepEqual(parseAutomationInput({ paused: true }), { paused: true });
    assert.deepEqual(parseAutomationInput({}), {});
  });

  it('records a run per task without touching the others', async () => {
    const store = new MemoryAutomationStore();
    await store.set('s1', { schedules: { crawl: 'daily' } });
    await store.markRun('s1', 'gsc', NOW.toISOString());
    await store.markRun('s1', 'crawl', NOW.toISOString());

    const row = await store.get('s1');
    assert.deepEqual(Object.keys(row.lastRunAt).sort(), ['crawl', 'gsc']);
    assert.equal(row.schedules.crawl, 'daily', 'marking a run keeps the schedule');
  });

  it('returns defaults for a site that has never been configured', async () => {
    const row = await new MemoryAutomationStore().get('never-seen');
    assert.deepEqual(row.schedules, {});
    assert.equal(row.monthlyBudgetUsd, null);
    assert.equal(row.paused, false);
    // Which resolves to the recommendations, so a fresh site behaves the way the catalogue says
    assert.deepEqual(resolveSchedules(row.schedules), recommendedSchedules());
  });
});
