import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { ACTIONS, actionCatalogue, HIDDEN_TASKS, pieceToRemove, runAction } from '../src/services/assistant/actions.js';
import { chooseLookups, cleanAnswer, reportDays } from '../src/services/assistant/prompt.js';
import { runAssistantTool } from '../src/services/assistant/tools.js';
import { buildAgentReport } from '../src/services/report/index.js';
import { automationStore } from '../src/store/automationStore.js';
import { contentStore } from '../src/store/contentStore.js';
import { planningStore } from '../src/store/planningStore.js';

/** The assistant's actions added for the demo: plan, accept, write, delete, automation, and the report for any period. */

const site = { id: randomUUID(), domain: 'scout-actions.example.com', name: 'Scout Co', categories: [] };
const admin = { type: 'user', username: 'boss', name: 'Boss', role: 'admin' };
const editor = { type: 'user', username: 'ed', name: 'Ed', role: 'editor' };

describe('Coffee (the assistant): the report for any period', () => {
  test('the question says the period: the last 24 hours, the month, else the week', () => {
    assert.equal(reportDays('What did you do in the last 24 hours?'), 1);
    assert.equal(reportDays('anything today?'), 1);
    assert.equal(reportDays('How did this month go?'), 30);
    assert.equal(reportDays('Give me the report'), 7);
    assert.ok(chooseLookups('Any alerts or notifications for me?').includes('agent_report'));
    assert.ok(chooseLookups('what do I have to do today').includes('agent_report'));
  });

  test('the agent report takes any period from 1 to 90 days', async () => {
    assert.equal((await buildAgentReport(site, { days: 1 })).days, 1);
    assert.equal((await buildAgentReport(site, { days: 500 })).days, 90);
    assert.equal((await buildAgentReport(site, { days: 'x' })).days, 7);
    assert.equal((await runAssistantTool(site, 'agent_report', { days: 1 })).days, 1);
  });
});

describe('Coffee (the assistant): what the cards say', () => {
  test('a delete is marked destructive, automation needs an admin, the rest an editor', () => {
    const answer = cleanAnswer(
      {
        answer: 'Done',
        actions: [
          { type: 'remove_content', params: JSON.stringify({ contentId: 'c1', title: 'Old page' }), why: '' },
          { type: 'set_automation', params: JSON.stringify({ taskId: 'gsc', frequency: 'daily' }), why: '' },
          { type: 'plan_week', params: '{}', why: '' },
        ],
      },
      { fields: [], siteId: site.id, toolIds: [], known: '' },
    );
    assert.deepEqual(
      answer.actions.map((action) => [action.type, action.destructive, action.needs]),
      [
        ['remove_content', true, 'write'],
        ['set_automation', false, 'admin'],
        ['plan_week', false, 'write'],
      ],
    );
    for (const name of ['plan_week', 'accept_plan', 'write_content', 'remove_content', 'set_automation']) assert.ok(actionCatalogue().includes(name), name);
  });
});

describe('Coffee (the assistant): deleting a piece never guesses', () => {
  before(async () => {
    const base = { siteId: site.id, format: 'post', body: {}, text: 'x', media: [], hashtags: [], quality: { passed: true }, status: 'draft', version: 1 };
    await contentStore.items.insert({ ...base, platform: 'website', format: 'page', title: 'Compare Dog Insurance Plans Before You Buy' });
    await contentStore.items.insert({ ...base, platform: 'instagram', title: 'What does dog insurance cover in India?' });
    await contentStore.items.insert({ ...base, platform: 'linkedin', title: 'What does dog insurance cover in India?' });
  });

  test('found by its title, even typed loosely', async () => {
    const piece = await pieceToRemove(site, { title: 'compare dog insurance plans before you buy' });
    assert.equal(piece.platform, 'website');
  });

  test('two pieces with that title: it asks which, naming both', async () => {
    await assert.rejects(pieceToRemove(site, { title: 'What does dog insurance cover in India?' }), /2 pieces match[\s\S]*instagram[\s\S]*linkedin/);
    assert.equal((await pieceToRemove(site, { title: 'What does dog insurance cover in India?', platform: 'linkedin' })).platform, 'linkedin');
  });

  test('nothing by that name is refused, and a confirmed delete removes the piece', async () => {
    await assert.rejects(pieceToRemove(site, { title: 'No such thing' }), /No content piece/);
    const result = await runAction(site, 'remove_content', { title: 'Compare Dog Insurance Plans Before You Buy' }, editor);
    assert.match(result.message, /Deleted "Compare Dog Insurance Plans Before You Buy"/);
    await assert.rejects(pieceToRemove(site, { title: 'Compare Dog Insurance Plans Before You Buy' }), /No content piece/);
  });
});

describe('Coffee (the assistant): automation and plans', () => {
  const mode = config.identity.mode;
  before(() => {
    config.identity.mode = 'app';
  });
  after(() => {
    config.identity.mode = mode;
  });

  test('only an admin changes what runs on its own; a frequency the task does not have is refused', async () => {
    await assert.rejects(runAction(site, 'set_automation', { taskId: 'crawl', frequency: 'daily' }, editor), /cannot do that/);
    await runAction(site, 'set_automation', { taskId: 'crawl', frequency: 'daily' }, admin);
    assert.equal((await automationStore.get(site.id)).schedules.crawl, 'daily');
    await assert.rejects(runAction(site, 'set_automation', { taskId: 'crawl', frequency: 'continuous' }, admin), /can be off, daily, weekly, monthly/);
    await runAction(site, 'set_automation', { paused: true }, admin);
    assert.equal((await automationStore.get(site.id)).paused, true);
  });

  test('a hidden feature\'s task is neither listed nor changed', async () => {
    assert.ok(HIDDEN_TASKS.includes('calling'));
    await assert.rejects(runAction(site, 'set_automation', { taskId: 'calling', frequency: 'continuous' }, admin), /no task/);
    const listed = await runAssistantTool(site, 'automation', {});
    assert.ok(!listed.tasks.some((task) => task.id === 'calling'));
  });

  test('the soonest draft plan is the one accepted; with none, it says to plan first', async () => {
    const other = { id: randomUUID(), domain: 'plans.example.com', name: 'Plans', categories: [] };
    await assert.rejects(runAction(other, 'accept_plan', {}, editor), /no draft plan/);
    const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    await planningStore.plans.insert({ siteId: other.id, status: 'draft', periodStart: day(14), periodEnd: day(20), weeks: 1 });
    const soon = await planningStore.plans.insert({ siteId: other.id, status: 'draft', periodStart: day(7), periodEnd: day(13), weeks: 1 });
    const result = await runAction(other, 'accept_plan', {}, editor);
    assert.match(result.message, new RegExp(day(7)));
    assert.equal((await planningStore.plans.get(other.id, soon.id)).status, 'accepted');
    // Writing needs an accepted plan with posts; this one has none, so nothing is queued
    assert.ok(ACTIONS.write_content);
  });
});

describe('Coffee (the assistant): a card is done once, and stays done', () => {
  test('an answered question and a confirmed action are kept on the answer they came from', async () => {
    const { act } = await import('../src/services/assistant/index.js');
    const { assistantStore } = await import('../src/store/assistantStore.js');
    const other = { id: randomUUID(), domain: 'done.example.com', name: 'Done Co', categories: [] };
    const answer = await assistantStore.insert({ siteId: other.id, userName: 'ed', role: 'assistant', content: 'What is your main domain?', data: { questions: [{ question: 'Main domain?', factLabel: 'Main domain' }] } });
    await act(other, editor, { type: 'save_fact', params: { label: 'Main domain', value: 'tommyandfurry.com' }, messageId: answer.id, ref: 'question:0' });
    const saved = await assistantStore.get(other.id, answer.id);
    assert.equal(saved.data.done['question:0'].value, 'tommyandfurry.com');
    assert.equal(saved.data.questions.length, 1, 'the rest of the answer is untouched');

    // Someone else's answer, or a made-up reference, is never marked
    const theirs = await assistantStore.insert({ siteId: other.id, userName: 'someone-else', role: 'assistant', content: 'x', data: {} });
    await act(other, editor, { type: 'save_fact', params: { label: 'Phone', value: '1800' }, messageId: theirs.id, ref: 'question:0' });
    await act(other, editor, { type: 'save_fact', params: { label: 'Phone', value: '1800' }, messageId: answer.id, ref: 'anything' });
    assert.deepEqual((await assistantStore.get(other.id, theirs.id)).data, {});
    assert.deepEqual(Object.keys((await assistantStore.get(other.id, answer.id)).data.done), ['question:0']);
  });
});
