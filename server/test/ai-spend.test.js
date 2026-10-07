import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { generateJson } from '../src/services/ai/aiClient.js';
import { PROVIDERS } from '../src/services/ai/providers.js';
import { aiSpent, costOf, recordAiSpend } from '../src/services/ai/spend.js';
import { contentSpend, optimizeForReach, removeContent } from '../src/services/marketing/content/index.js';
import { specFor } from '../src/services/marketing/content/platforms.js';
import { _resetAiSpend, aiSpendStore } from '../src/store/aiSpendStore.js';
import { contentStore } from '../src/store/contentStore.js';

/** The AI spend ledger: what was charged stays charged, whatever is deleted later. Fake provider, no spend. */

const ig = specFor('instagram', 'post');

describe('AI spend ledger', () => {
  const site = { id: randomUUID(), domain: 'example.com', name: 'Acme' };
  const person = { type: 'user', id: 'u1', username: 'dev2' };
  const saved = { provider: config.ai.provider, retries: config.ai.maxRetries };
  let answers;

  before(() => {
    PROVIDERS['fake-spend'] = {
      grounded: false,
      async generate() {
        const text = answers.shift();
        return { text: typeof text === 'string' ? text : JSON.stringify(text), usage: { cost: { total_cost: 0.01 } } };
      },
    };
    config.ai['fake-spend'] = { apiKey: 'test', model: 'fake' };
    config.ai.provider = 'fake-spend';
    config.ai.maxRetries = 1;
  });
  after(() => {
    config.ai.provider = saved.provider;
    config.ai.maxRetries = saved.retries;
    delete config.ai['fake-spend'];
    delete PROVIDERS['fake-spend'];
  });
  beforeEach(() => _resetAiSpend());

  test('the provider cost is read only when it is a real charge', () => {
    assert.equal(costOf({ cost: { total_cost: 0.0123 } }), 0.0123);
    assert.equal(costOf(null), null);
    assert.equal(costOf({ cost: { total_cost: 0 } }), null);
    assert.equal(costOf({ promptTokenCount: 10 }), null, 'providers that report no cost record nothing');
  });

  test('every charged call is recorded with its site and feature, an unusable answer included', async () => {
    answers = ['not json', { ok: true }];
    const { data } = await generateJson({ label: 'test:call', system: 's', prompt: 'p', schema: {}, spend: { siteId: site.id, feature: 'plan' } });
    assert.deepEqual(data, { ok: true });
    const rows = await aiSpendStore.find({ siteId: site.id });
    assert.equal(rows.length, 2, 'the retried attempt was paid for too');
    assert.ok(rows.every((row) => row.feature === 'plan' && row.label === 'test:call' && row.provider === 'fake-spend' && row.source === 'call'));
    assert.equal(await aiSpent(site.id), 0.02);
    assert.equal(await aiSpent(site.id, { feature: 'content' }), 0);
  });

  test('a call without a site is still kept, and a zero charge is not', async () => {
    await recordAiSpend({ feature: 'site-inspect' }, 0.004);
    await recordAiSpend({ siteId: site.id, feature: 'brand' }, 0);
    assert.equal((await aiSpendStore.find({ feature: 'site-inspect' })).length, 1);
    assert.equal(await aiSpent(site.id), 0);
  });

  test('spend since a date leaves out older calls', async () => {
    await aiSpendStore.insert({ siteId: site.id, feature: 'content', costUsd: 0.5, source: 'backfill', createdAt: '2026-09-15T10:00:00.000Z' });
    await recordAiSpend({ siteId: site.id, feature: 'content' }, 0.03);
    const now = new Date();
    const { totalUsd, monthUsd } = await contentSpend(site, now);
    assert.equal(totalUsd, 0.53);
    assert.equal(monthUsd, now < new Date('2026-10-01T00:00:00Z') ? 0.53 : 0.03);
  });

  test('deleting a piece does not take its cost off what writing has cost', async () => {
    const body = { caption: "In today's world, pets need care. Many owners never think about it until a vet bill arrives.", cta: '', hashtags: [], media: [], placeholders: [] };
    const row = await contentStore.items.insert({
      siteId: site.id, platform: 'instagram', format: 'post', title: 'Dog insurance', body, text: ig.textOf(body), media: [], hashtags: [],
      quality: { score: 90, passed: true, issues: [] }, status: 'pending_approval', approvalStatus: 'pending', version: 1,
    });
    answers = [{ keywords: ['dog insurance'], fixes: ['Hook'], body: { caption: 'Dog insurance: the vet bill you did not plan for?', cta: 'Save this', hashtags: ['DogInsurance', 'PetCare', 'Pune'], media: [], placeholders: [] } }];
    await optimizeForReach(site, row.id, person);
    const [entry] = await aiSpendStore.find({ siteId: site.id });
    assert.equal(entry.entityId, row.id);
    assert.equal((await contentSpend(site)).totalUsd, 0.01);

    await removeContent(site, row.id, person);
    assert.equal(await contentStore.items.get(site.id, row.id), null);
    assert.equal((await contentSpend(site)).totalUsd, 0.01, 'still spent');
  });
});
