import assert from 'node:assert/strict';
import { test } from 'node:test';
import { overallScore } from '../src/services/analysis/runAnalysis.js';
import { orderPageRows, ownerOf, overallOf as storeOverallOf } from '../src/store/mysqlJobStore.js';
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

test('parseSiteInput validates pages per crawl and treats blank as the whole site', () => {
  const parse = (crawlDefaults) => parseSiteInput({ crawlDefaults }, { partial: true }).crawlDefaults;
  assert.deepEqual(parse({ startUrl: null, maxPages: '120' }), { startUrl: null, maxPages: 120 });
  assert.deepEqual(parse({ startUrl: null, maxPages: '' }), { startUrl: null }, 'blank drops the cap');
  assert.equal(parse(null), null);
  assert.throws(() => parse({ maxPages: 0 }), /whole number from 1/);
  assert.throws(() => parse({ maxPages: 12.5 }), /whole number from 1/);
  assert.throws(() => parse({ maxPages: 100000 }), /whole number from 1/);
  assert.throws(() => parse('all'), /must be an object/);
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

test('crawl pages sort numerically, so page 10 does not come before page 2', () => {
  // MySQL used to do this in an ORDER BY over the full page payload, which blew the sort buffer on a
  // content-heavy crawl (bajajgeneralinsurance.com, 25 pages) and made the crawl impossible to open.
  const rows = [{ page_id: '10' }, { page_id: '2' }, { page_id: '1' }, { page_id: '25' }];
  assert.deepEqual(orderPageRows(rows).map((row) => row.page_id), ['1', '2', '10', '25']);

  // Non-numeric ids keep a stable place rather than scrambling the numeric ones
  const mixed = [{ page_id: 'b' }, { page_id: '2' }, { page_id: 'a' }, { page_id: '1' }];
  assert.deepEqual(orderPageRows(mixed).map((row) => row.page_id), ['1', '2', 'a', 'b']);

  // Pure, so a caller's array is never reordered underneath it
  const input = [{ page_id: '3' }, { page_id: '1' }];
  orderPageRows(input);
  assert.deepEqual(input.map((row) => row.page_id), ['3', '1']);
});

test('a crawl knows whether it was for our site, a competitor, or a one-off URL', () => {
  // Competitor crawls are site_id-less rows, identical on the surface to an ad-hoc crawl. Unlabelled,
  // a 25-page crawl of a rival sat in the list showing its scores as if they were ours.
  assert.deepEqual(ownerOf({ site_id: 's1', site_name: 'Tommy & Furry', site_domain: 'tommyandfurry.com' }), {
    kind: 'site',
    name: 'Tommy & Furry',
    domain: 'tommyandfurry.com',
  });

  assert.deepEqual(ownerOf({ site_id: null, competitor_domain: 'acko.com', competitor_name: null }), {
    kind: 'competitor',
    name: 'acko.com',
    domain: 'acko.com',
  });

  // A crawl of a stranger's URL is neither, and must not be labelled as a competitor
  assert.equal(ownerOf({ site_id: null }).kind, 'adhoc');
});
