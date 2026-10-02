import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addDays,
  brandKeysFor,
  ctrAt,
  isBrandQuery,
  matchProperty,
  pageKey,
  periodFor,
  registrableLabel,
  strikingDistance,
  sumTotals,
  summarizePages,
  summarizeQueries,
} from '../src/services/gsc/metrics.js';
import { MemoryGscStore } from '../src/store/gscStore.js';

const row = (query, page, clicks, impressions, position) => ({ query, page, clicks, impressions, position });

test('position is weighted by impressions and CTR recomputed from sums', () => {
  const totals = sumTotals([row('a', '/', 10, 1000, 4), row('a', '/x', 0, 1, 40)]);
  assert.equal(totals.clicks, 10);
  assert.equal(totals.impressions, 1001);
  // A plain average would say 22; one stray impression at #40 must not drag 1,000 at #4
  assert.equal(totals.position, 4);
  assert.equal(totals.ctr, 0.01);
  assert.deepEqual(sumTotals([]), { clicks: 0, impressions: 0, ctr: null, position: null });
});

test('periodFor anchors on the latest day with data and builds the previous window', () => {
  const period = periodFor('2026-09-23', 28);
  assert.equal(period.to, '2026-09-23');
  assert.equal(period.from, '2026-08-27');
  assert.deepEqual(period.previous, { from: '2026-07-30', to: '2026-08-26' });
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

test('brand detection survives the ways people type a brand', () => {
  const keys = brandKeysFor({ domain: 'tommyandfurry.com', name: 'Tommy & Furry' });
  for (const query of ['tommy and furry', 'tommyandfurry insurance', 'Tommy & Furry pune', 'tommy furry']) {
    assert.equal(isBrandQuery(query, keys), true, query);
  }
  for (const query of ['pet insurance india', 'dog insurance cost', 'havmore insurance brokers']) {
    assert.equal(isBrandQuery(query, keys), false, query);
  }
  assert.equal(isBrandQuery('regtech api docs', brandKeysFor({ domain: 'regtechapi.in', name: 'RegTech API' })), true);
});

test('brand detection reads the registrable name, not a subdomain', () => {
  // The site moved to new.tommyandfurry.com and its name gained "Insurance": "tommy and furry" must still be brand
  const keys = brandKeysFor({ domain: 'new.tommyandfurry.com', name: 'TommyAndFurry Insurance' });
  for (const query of ['tommy and furry', 'tommyandfurry', 'tommy and furry pune']) {
    assert.equal(isBrandQuery(query, keys), true, query);
  }
  // A subdomain word like "insurance" must never become a brand key, or every query would be brand
  assert.equal(isBrandQuery('pet insurance india', brandKeysFor({ domain: 'insurance.tommyandfurry.com', name: 'T&F' })), false);
  assert.equal(registrableLabel('www.acme.co.in'), 'acme');
  assert.equal(registrableLabel('shop.acme.com.au'), 'acme');
  assert.equal(registrableLabel('docboyz.in'), 'docboyz');
});

test('brand terms from the marketing profile count as brand searches', () => {
  const keys = brandKeysFor({ domain: 'tommyandfurry.com', name: 'Tommy & Furry', brandTerms: ['Tommy Insurance'] });
  assert.equal(isBrandQuery('tommy insurance', keys), true);
  assert.equal(isBrandQuery('pet insurance', keys), false);
});

test('summarizeQueries takes totals from query rows and only the page names from query×page rows', () => {
  const queries = summarizeQueries(
    [
      { query: 'pet insurance', clicks: 2, impressions: 90, position: 3 },
      { query: 'tommy and furry', clicks: 5, impressions: 10, position: 1 },
    ],
    {
      // Google showed two of our URLs for "pet insurance": /pet at #3, the home page at #40
      pairs: [
        row('pet insurance', 'https://a.com/pet', 2, 80, 3),
        row('pet insurance', 'https://a.com/', 0, 80, 40),
        row('tommy and furry', 'https://a.com/', 5, 10, 1),
      ],
      brandKeys: ['tommyandfurry'],
    },
  );
  assert.equal(queries[0].query, 'pet insurance');
  // Summing the pairs would claim 160 impressions at #21.5 and put a top-3 query in striking distance
  assert.equal(queries[0].impressions, 90);
  assert.equal(queries[0].position, 3);
  assert.equal(queries[0].topPage, 'https://a.com/pet');
  assert.equal(queries[0].pageCount, 2);
  assert.equal(queries[0].brand, false);
  assert.equal(queries[1].brand, true);
  assert.equal(strikingDistance(queries).length, 0);

  const pages = summarizePages([row('q1', '/a', 1, 10, 3), row('q2', '/a', 0, 5, 9), row('q1', '/b', 0, 2, 50)]);
  assert.deepEqual(pages.map((page) => [page.page, page.queryCount]), [['/a', 2], ['/b', 1]]);
});

test('striking distance keeps page-two queries with real impressions, ranked by estimated gain', () => {
  const found = strikingDistance([
    { query: 'top', position: 2, impressions: 500, clicks: 90 },
    { query: 'close-big', position: 11, impressions: 400, clicks: 4 },
    { query: 'close-small', position: 9, impressions: 50, clicks: 1 },
    { query: 'too-few', position: 12, impressions: 2, clicks: 0 },
    { query: 'deep', position: 35, impressions: 900, clicks: 0 },
  ]);
  assert.deepEqual(found.map((q) => q.query), ['close-big', 'close-small']);
  // 400 impressions at #3's 10% CTR is 40 clicks, minus the 4 it already gets
  assert.equal(found[0].estimatedGain, 36);
  assert.ok(ctrAt(1) > ctrAt(3) && ctrAt(3) > ctrAt(15) && ctrAt(15) > ctrAt(40));
});

test('matchProperty prefers a Domain property, which covers subdomains', () => {
  const properties = [
    { siteUrl: 'https://insurance.tommyandfurry.com/', permissionLevel: 'siteFullUser' },
    { siteUrl: 'sc-domain:tommyandfurry.com', permissionLevel: 'siteRestrictedUser' },
    { siteUrl: 'sc-domain:regtechapi.in', permissionLevel: 'siteOwner' },
  ];
  assert.equal(matchProperty('tommyandfurry.com', properties).siteUrl, 'sc-domain:tommyandfurry.com');
  assert.equal(matchProperty('insurance.tommyandfurry.com', properties).siteUrl, 'sc-domain:tommyandfurry.com');
  assert.equal(matchProperty('www.regtechapi.in', properties).siteUrl, 'sc-domain:regtechapi.in');
  assert.equal(matchProperty('docboyz.in', properties), null);
  // A lookalike domain must not match on a suffix without a dot boundary
  assert.equal(matchProperty('nottommyandfurry.com', properties), null);
  assert.equal(
    matchProperty('insurance.tommyandfurry.com', [properties[0]]).siteUrl,
    'https://insurance.tommyandfurry.com/',
  );
});

test('pageKey joins crawler URLs to GSC URLs despite slash, www and protocol differences', () => {
  const key = pageKey('https://insurance.tommyandfurry.com/tommyandfurry/');
  assert.equal(pageKey('http://www.insurance.tommyandfurry.com/tommyandfurry'), key);
  assert.equal(pageKey('https://INSURANCE.tommyandfurry.com/tommyandfurry/#faq'), key);
  assert.equal(pageKey('https://a.com/'), pageKey('https://a.com'));
  assert.notEqual(pageKey('https://a.com/?id=1'), pageKey('https://a.com/?id=2'));
});

test('memory store replaces a re-pulled range, dropping rows that disappeared', async () => {
  const store = new MemoryGscStore();
  const day = (d, query, clicks) => ({ day: d, query, page: 'https://a.com/', clicks, impressions: 10, position: 5 });

  const noPage = ({ page, ...rest }) => rest;
  const first = [day('2026-09-01', 'a', 1), day('2026-09-02', 'b', 1), day('2026-09-03', 'gone', 1)];
  await store.replaceRange('s1', '2026-09-01', '2026-09-03', {
    daily: ['2026-09-01', '2026-09-02', '2026-09-03'].map((d) => ({ day: d, clicks: 1, impressions: 10, position: 5 })),
    queries: first.map(noPage),
    rows: first,
  });
  // The trailing re-pull no longer returns "gone" and revises "b"
  await store.replaceRange('s1', '2026-09-02', '2026-09-03', {
    daily: [{ day: '2026-09-02', clicks: 3, impressions: 10, position: 5 }],
    queries: [noPage(day('2026-09-02', 'b', 3))],
    rows: [day('2026-09-02', 'b', 3)],
  });

  const pairs = await store.pairs('s1', '2026-09-01', '2026-09-03');
  assert.deepEqual(pairs.map((p) => [p.query, p.clicks]).sort(), [['a', 1], ['b', 3]]);
  const totals = await store.queryTotals('s1', '2026-09-01', '2026-09-03');
  assert.deepEqual(totals.map((q) => [q.query, q.clicks, q.page]).sort(), [['a', 1, undefined], ['b', 3, undefined]]);
  assert.deepEqual(await store.coverage('s1'), { from: '2026-09-01', to: '2026-09-02' });
  assert.equal((await store.pagePairs('s1', pageKey('http://www.a.com'), '2026-09-01', '2026-09-03')).length, 2);
  assert.deepEqual((await store.queryDaily('s1', 'b', '2026-09-01', '2026-09-03')).map((d) => d.clicks), [3]);
  assert.equal((await store.getState('s1')).status, 'never');
});
