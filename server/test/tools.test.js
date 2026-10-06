import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { PROVIDERS } from '../src/services/ai/providers.js';
import { getDashboard, saveNumbers } from '../src/services/marketing/dashboard/index.js';
import { validateInput } from '../src/services/marketing/tools/fields.js';
import { finishGrowth, growthTool, NEVER_DO } from '../src/services/marketing/tools/growth.js';
import { getRun, listRuns, listTools, runAction, runTool } from '../src/services/marketing/tools/index.js';

/** Marketing M6 part 3: the toolkit and the Growth Planner. */

describe('tool inputs', () => {
  test('fields are validated against the spec, with defaults', () => {
    const fields = growthTool.fields;
    assert.match(validateInput(fields, { platforms: [] }).error, /Platforms/);
    assert.match(validateInput(fields, { platforms: ['myspace'] }).error, /not a platform/);
    assert.match(validateInput(fields, { platforms: ['instagram'], budget: 'A billion' }).error, /must be one of/);
    const { values } = validateInput(fields, { platforms: ['instagram', 'instagram', 'linkedin'] });
    assert.deepEqual(values.platforms, ['instagram', 'linkedin']);
    assert.equal(values.time, '1 hour');
    assert.equal(values.notes, null);
  });

  test('the screen gets fields and actions, never prompts or schemas', () => {
    const tool = listTools().find((entry) => entry.id === 'growth');
    assert.equal(tool.id, 'growth');
    assert.equal('prompt' in tool || 'schema' in tool, false);
    assert.equal(tool.fields[0].kind, 'platforms');
  });
});

describe('Growth Planner finishing (code owns the facts)', () => {
  const values = { platforms: ['instagram', 'linkedin'], time: '1 hour', budget: 'Up to ₹10,000', goal: 'Leads and enquiries' };
  const context = { performance: { platforms: [{ platform: 'instagram', followers: 1200 }, { platform: 'linkedin', followers: 300 }] } };

  test('"now" comes from Performance, ranges are ordered, and a wild 90-day jump is flagged', () => {
    const out = finishGrowth(
      {
        realityCheck: [
          { platform: 'Instagram', range30Low: 300, range30High: 150, range90Low: 900, range90High: 1500, lever: 'Reels' },
          { platform: 'linkedin', range30Low: 20, range30High: 60, range90Low: 80, range90High: 2000, lever: 'Founder posts' },
        ],
        doNot: [{ practice: 'Buying followers', risk: 'x' }],
      },
      values,
      context,
    );
    assert.deepEqual(out.realityCheck.map((row) => [row.platform, row.now, row.range30, row.ambitious]), [
      ['instagram', 1200, [150, 300], false],
      ['linkedin', 300, [20, 60], true],
    ]);
    assert.deepEqual(out.projection, { now: 1500, low: 1500 + 900 + 80, high: 1500 + 1500 + 2000 });
  });

  test('the never-do list is always complete', () => {
    const out = finishGrowth({ realityCheck: [], doNot: [] }, values, context);
    assert.equal(out.doNot.length, NEVER_DO.length);
    const kept = finishGrowth({ realityCheck: [], doNot: [{ practice: 'Engagement pods', risk: 'y' }] }, values, context);
    assert.equal(kept.doNot.filter((row) => /pods/i.test(row.practice)).length, 1, 'no duplicate when the model already had it');
  });
});

describe('running a tool (fake AI provider, no spend)', () => {
  const site = { id: randomUUID(), domain: 'example.com', name: 'Acme' };
  const person = { type: 'user', id: 'u1', username: 'dev2' };
  const saved = config.ai.provider;
  let fail = false;

  before(() => {
    PROVIDERS['fake-tools'] = {
      grounded: false,
      async generate() {
        if (fail) throw Object.assign(new Error('boom'), { retryable: false });
        return {
          text: JSON.stringify({
            summary: 'Reels and partner pages will move the numbers.',
            realityCheck: [{ platform: 'instagram', range30Low: 100, range30High: 250, range90Low: 400, range90High: 900, lever: 'Reels' }],
            drivers: ['Consistency'],
            dailyRoutine: [{ minutes: 20, task: 'Reply to comments' }],
            weeklyMix: [{ platform: 'Instagram', posts: 4, formats: 'Reels, carousels', leadCapture: true }],
            collaborations: [],
            paidPlan: [],
            leadCapture: [{ platform: 'instagram', setup: 'Link in bio to the quote form' }],
            doNot: [],
            scorecard: [{ metric: 'Enquiries', week4Target: '10' }],
          }),
          usage: { cost: { total_cost: 0.004 } },
        };
      },
    };
    config.ai['fake-tools'] = { apiKey: 'test', model: 'fake' };
    config.ai.provider = 'fake-tools';
  });
  after(() => {
    config.ai.provider = saved;
    delete config.ai['fake-tools'];
    delete PROVIDERS['fake-tools'];
  });

  test('a run is stored with its cost; its projection can become the follower target', async () => {
    await saveNumbers(site, { platforms: { instagram: { followers: 2000 } } }, person);
    const run = await runTool(site, 'growth', { platforms: ['instagram'] }, person);
    assert.equal(run.status, 'done');
    assert.equal(run.costUsd, 0.004);
    assert.equal(run.output.realityCheck[0].now, 2000, 'today\'s number is the Performance one');
    assert.equal(run.output.weeklyMix[0].platform, 'instagram');
    assert.equal(run.output.doNot.length, NEVER_DO.length);

    const result = await runAction(site, run.id, 'setFollowerTarget', person);
    assert.equal(result.targets.followers, 2900);
    assert.equal((await getDashboard(site)).targets.followers, 2900);
    assert.equal((await getRun(site, run.id)).output.projection.high, 2900);
  });

  test('a failed run is kept in the history with its reason', async () => {
    fail = true;
    await assert.rejects(runTool(site, 'growth', { platforms: ['linkedin'] }, person), /Growth Planner could not run/);
    fail = false;
    const runs = await listRuns(site, { toolId: 'growth' });
    assert.equal(runs[0].status, 'failed');
    assert.equal('output' in runs[0], false, 'lists leave the output out');
  });

  test('unknown tools and bad input are refused before any spend', async () => {
    await assert.rejects(runTool(site, 'nope', {}, person), /No tool/);
    await assert.rejects(runTool(site, 'growth', { platforms: [] }, person), /required/);
  });
});
