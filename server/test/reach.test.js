import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { PROVIDERS } from '../src/services/ai/providers.js';
import { approve } from '../src/services/marketing/approval/index.js';
import { optimizeForReach } from '../src/services/marketing/content/index.js';
import { specFor } from '../src/services/marketing/content/platforms.js';
import { decideReach, figuresIn, firstLine, hasKeyword, namesIn, newFigures, newNames, reachScore } from '../src/services/marketing/quality/reach.js';
import { contentStore } from '../src/store/contentStore.js';

/** Marketing M5 part 2: the final check (reach), scored by code. */

const ig = specFor('instagram', 'post');

describe('reach signals', () => {
  test('a strong post scores higher than a weak one, and says why', () => {
    const weak = { caption: "In today's world, every pet parent wonders about many things regarding the health and wellbeing of their beloved companions at home", cta: '', hashtags: [], media: [] };
    const strong = { caption: 'Dog insurance in Pune: 3 questions before you buy\n\n- Waiting period?\n- Exclusions?\n- Claim time?', cta: 'Save this for later', hashtags: ['DogInsurance', 'Pune', 'PetCare'], media: [] };
    const low = reachScore({ spec: ig, body: weak, keyword: 'dog insurance' });
    const high = reachScore({ spec: ig, body: strong, keyword: 'dog insurance' });
    assert.ok(high.score > low.score);
    assert.equal(high.score, 100);
    const hook = low.signals.find((signal) => signal.id === 'hook');
    assert.equal(hook.passed, false);
    assert.match(hook.detail, /stock phrase/);
  });

  test('without a keyword the keyword signal is left out, not failed', () => {
    const { signals } = reachScore({ spec: ig, body: { caption: 'Hi', cta: 'Ask', hashtags: ['a', 'b', 'c'], media: [] } });
    assert.equal(signals.some((signal) => signal.id === 'keyword'), false);
  });

  test('video pieces are judged on their spoken hook', () => {
    const reel = specFor('instagram', 'reel');
    assert.equal(firstLine(reel, { hook: 'Your vet bill just doubled', caption: 'x' }), 'Your vet bill just doubled');
    const { signals } = reachScore({ spec: reel, body: { hook: 'One two three four five six seven eight nine ten eleven twelve thirteen', scenes: [], caption: 'c', cta: 'Follow', hashtags: ['a', 'b', 'c'], media: [] } });
    assert.equal(signals.find((signal) => signal.id === 'hook').passed, false);
  });

  test('keywords match regardless of plurals and order', () => {
    assert.ok(hasKeyword('Insurance for dogs in Pune', 'dog insurance'));
    assert.ok(!hasKeyword('Cat food guide', 'dog insurance'));
  });

  test('figures: a rewrite may drop one, never add one', () => {
    assert.deepEqual([...figuresIn('Cover up to ₹50,000 for 12 months, 80% paid, 3 tips')].sort(), ['12', '80%', '₹50000'].sort());
    assert.deepEqual(newFigures('Save 20% today', 'Save 20% today and get 30% more'), ['30%']);
    assert.deepEqual(newFigures('Waiting period of 30 days', 'Waiting period'), []);
  });

  test('names and sources: a rewrite may not bring in an insurer, a person or an attribution', () => {
    const before = 'Before you buy dog insurance, compare more than the premium.';
    const after = 'Compare plans. Exclusions vary, according to Generali Central and Digit policy documents.';
    assert.deepEqual(newNames(before, after).sort(), ['according to', 'central', 'digit', 'generali'].sort());
    assert.deepEqual(newNames(before, 'Ask Tommy & Furry which plan fits.', 'Brand: Tommy & Furry'), [], 'the brand itself is allowed');
    assert.equal(namesIn('Save this. Check the waiting period.').size, 0, 'sentence starts are not names');
  });

  test('the decision: keep only a measurable, compliant gain with no invented figures', () => {
    const passing = { passed: true, issues: [] };
    assert.equal(decideReach({ before: { score: 50 }, after: { score: 80 }, qualityBefore: passing, qualityAfter: passing }).keep, true);
    assert.equal(decideReach({ before: { score: 80 }, after: { score: 80 }, qualityBefore: passing, qualityAfter: passing }).keep, false);
    assert.match(decideReach({ before: { score: 50 }, after: { score: 90 }, qualityBefore: passing, qualityAfter: { passed: false, issues: [{ severity: 'fail' }] } }).reason, /compliance/);
    assert.match(decideReach({ before: { score: 50 }, after: { score: 90 }, qualityBefore: passing, qualityAfter: passing, invented: ['₹999'] }).reason, /added figures/);
  });
});

describe('optimizeForReach (fake AI provider, no spend)', () => {
  const site = { id: randomUUID(), domain: 'example.com', name: 'Acme' };
  const person = { type: 'user', id: 'u1', username: 'dev2' };
  const saved = { provider: config.ai.provider, fake: config.ai['fake-reach'] };
  let answer;

  before(() => {
    PROVIDERS['fake-reach'] = {
      grounded: false,
      async generate() {
        return { text: JSON.stringify(answer), usage: { cost: { total_cost: 0.002 } } };
      },
    };
    config.ai['fake-reach'] = { apiKey: 'test', model: 'fake' };
    config.ai.provider = 'fake-reach';
  });
  after(() => {
    config.ai.provider = saved.provider;
    delete config.ai['fake-reach'];
    delete PROVIDERS['fake-reach'];
  });

  async function piece(body, status = 'pending_approval') {
    return contentStore.items.insert({
      siteId: site.id, platform: 'instagram', format: 'post', title: 'Dog insurance', body, text: ig.textOf(body), media: body.media, hashtags: body.hashtags,
      quality: { score: 90, passed: true, issues: [] }, status, approvalStatus: 'pending', version: 1,
    });
  }

  test('a better version is kept as a new version, and an approval is voided', async () => {
    const original = { caption: "In today's world, pets need care. Many owners never think about it until a vet bill arrives at the worst time.", cta: '', hashtags: [], media: [{ type: 'image', description: 'A dog', aspectRatio: '4:5', altText: 'Dog' }], placeholders: [] };
    const row = await piece(original);
    await approve(site, row.id, {}, person);
    answer = {
      keywords: ['dog insurance', 'pet insurance India'],
      fixes: ['Put the keyword in the hook', 'Added a call to action'],
      body: { caption: 'Dog insurance: the vet bill you did not plan for?\n\nCheck cover before you need it.', cta: 'Save this for later', hashtags: ['DogInsurance', 'PetCare', 'Pune'], media: [], placeholders: [] },
    };
    const { content, reach } = await optimizeForReach(site, row.id, person);
    assert.equal(reach.kept, true);
    assert.ok(reach.after > reach.before);
    assert.equal(content.version, 2);
    assert.equal(content.status, 'pending_approval', 'back for approval');
    assert.equal(content.approvedHash, null);
    assert.equal(content.media[0].description, 'A dog', 'the piece keeps its own media');
    assert.deepEqual(content.quality.reach.keywords, ['dog insurance', 'pet insurance India']);
    assert.equal(content.costUsd, 0.002);
    const versions = await contentStore.versions.find({ siteId: site.id, contentId: row.id });
    assert.equal(versions.at(-1).reason, 'optimised');
  });

  test('a rewrite that invents a figure is not used, and the approval stands', async () => {
    const original = { caption: 'Dog insurance: check the waiting period first', cta: 'Ask us', hashtags: ['DogInsurance', 'PetCare', 'Pune'], media: [], placeholders: [] };
    const row = await piece(original);
    await approve(site, row.id, {}, person);
    answer = { keywords: ['dog insurance'], fixes: ['Added a figure'], body: { caption: 'Dog insurance: 90% of claims paid in 7 days', cta: 'Save this', hashtags: ['DogInsurance', 'PetCare', 'Pune'], media: [], placeholders: [] } };
    const { content, reach } = await optimizeForReach(site, row.id, person);
    assert.equal(reach.kept, false);
    assert.match(reach.reason, /added figures/);
    assert.equal(content.status, 'approved');
    assert.equal(content.body.caption, original.caption);
  });

  test('a rewrite that names insurers is not used', async () => {
    const row = await piece({ caption: 'Dog insurance: compare more than the premium', cta: 'Ask us', hashtags: ['DogInsurance', 'PetCare', 'Pune'], media: [], placeholders: [] });
    answer = { keywords: ['dog insurance'], fixes: ['Added sources'], body: { caption: 'Dog insurance: compare cover, as Generali and Digit policies differ. Save this', cta: 'Save this checklist', hashtags: ['DogInsurance', 'PetCare', 'Pune'], media: [], placeholders: [] } };
    const { reach } = await optimizeForReach(site, row.id, person);
    assert.equal(reach.kept, false);
    assert.match(reach.reason, /names or sources/);
  });

  test('a scheduled piece cannot be optimised', async () => {
    const row = await piece({ caption: 'x', cta: '', hashtags: [], media: [], placeholders: [] }, 'scheduled');
    await assert.rejects(optimizeForReach(site, row.id, person), /Unschedule it first/);
  });
});
