import assert from 'node:assert/strict';
import { test } from 'node:test';
import { overallScore } from '../src/services/analysis/runAnalysis.js';
import { overallOf as storeOverallOf } from '../src/store/mysqlJobStore.js';
import { MemorySiteStore, normalizeDomain, parseSiteInput } from '../src/store/siteStore.js';

/**
 * Store-layer tests. The MySQL paths need a live database, so what is asserted here is everything
 * that must hold regardless of backend: domain normalization, validation, and the score derivation
 * the promoted columns depend on.
 */

test('normalizeDomain collapses the ways one site gets typed', () => {
  const expected = 'tommyandfurry.com';
  for (const input of [
    'tommyandfurry.com',
    'www.tommyandfurry.com',
    'https://www.tommyandfurry.com',
    'https://www.tommyandfurry.com/',
    'http://tommyandfurry.com/about?utm_source=x',
    '  HTTPS://WWW.TommyAndFurry.COM/  ',
  ]) {
    assert.equal(normalizeDomain(input), expected, `failed for ${input}`);
  }
});

test('normalizeDomain rejects nonsense', () => {
  assert.throws(() => normalizeDomain(''), /required/);
  assert.throws(() => normalizeDomain(null), /required/);
  assert.throws(() => normalizeDomain('not a domain'), /not a valid domain/);
});

test('parseSiteInput fills defaults and keeps the agent context', () => {
  const site = parseSiteInput({
    domain: 'https://www.tommyandfurry.com/',
    name: '  Tommy & Furry  ',
    industry: 'Insurance',
    audience: 'Pet owners in India',
    categories: ['Motor', ' Life ', 'Health', 'Pet'],
    competitors: ['https://competitor.example'],
  });

  assert.equal(site.domain, 'tommyandfurry.com');
  assert.equal(site.name, 'Tommy & Furry');
  assert.equal(site.industry, 'Insurance');
  assert.deepEqual(site.categories, ['Motor', 'Life', 'Health', 'Pet']);
  assert.deepEqual(site.competitors, ['https://competitor.example']);
});

test('parseSiteInput falls back to the domain when no name is given, and validates arrays', () => {
  assert.equal(parseSiteInput({ domain: 'docboyz.in' }).name, 'docboyz.in');
  assert.throws(() => parseSiteInput({ domain: 'x.com', categories: 'Motor' }), /must be an array/);
  assert.throws(() => parseSiteInput({}), /required/);
});

test('parseSiteInput in partial mode touches only what was sent', () => {
  const patch = parseSiteInput({ industry: 'RegTech' }, { partial: true });
  assert.deepEqual(patch, { industry: 'RegTech' });
  // Explicit null clears a field rather than being ignored
  assert.deepEqual(parseSiteInput({ audience: null }, { partial: true }), { audience: null });
});

test('the in-memory site store round-trips and rejects duplicate domains', async () => {
  const store = new MemorySiteStore();
  const created = await store.create(parseSiteInput({ domain: 'regtechapi.in', name: 'RegTech API' }));

  assert.ok(created.id);
  assert.deepEqual(created.categories, []);
  assert.deepEqual(created.competitors, []);
  assert.equal((await store.get(created.id)).name, 'RegTech API');
  assert.equal((await store.findByDomain('regtechapi.in')).id, created.id);

  await assert.rejects(() => store.create(parseSiteInput({ domain: 'https://www.regtechapi.in' })), /already exists/);

  const updated = await store.update(created.id, { industry: 'RegTech' });
  assert.equal(updated.industry, 'RegTech');
  assert.notEqual(updated.updatedAt, created.createdAt);

  assert.equal(await store.remove(created.id), true);
  assert.equal(await store.get(created.id), null);
});

test('sites list alphabetically so the portfolio has a stable order', async () => {
  const store = new MemorySiteStore();
  for (const domain of ['tommyandfurry.com', 'docboyz.in', 'regtechapi.in']) {
    await store.create(parseSiteInput({ domain }));
  }
  assert.deepEqual((await store.list()).map((site) => site.domain), [
    'docboyz.in',
    'regtechapi.in',
    'tommyandfurry.com',
  ]);
});

test('the promoted overall_score column matches what runAnalysis computes', () => {
  // These must not drift: the column is what the trend chart reads, and runAnalysis is what the UI shows
  const analysis = { seo: { score: 93 }, aeo: { score: 25 }, geo: { score: 45 } };
  assert.equal(storeOverallOf(analysis), overallScore(analysis).score);
  assert.equal(storeOverallOf(analysis), 54);

  // A pillar that failed is excluded rather than counted as zero
  const partial = { seo: { score: 90 }, aeo: { error: 'boom' }, geo: { score: 50 } };
  assert.equal(storeOverallOf(partial), overallScore(partial).score);
  assert.equal(storeOverallOf(partial), 70);

  assert.equal(storeOverallOf(null), null);
  assert.equal(storeOverallOf({}), null);
});
