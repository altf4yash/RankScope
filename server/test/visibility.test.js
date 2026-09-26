import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  analyzeAnswer,
  citedIndexes,
  domainOf,
  gainedQueries,
  lostQueries,
  shareOfVoice,
} from '../src/services/visibility/citations.js';
import { MemoryVisibilityStore } from '../src/store/visibilityStore.js';

const sources = [
  { url: 'https://www.forbes.com/advisor/in/insurance/best-pet-insurance/' },
  { url: 'https://insurance.tommyandfurry.com/pet/' },
  { url: 'https://www.policybazaar.com/pet-insurance/' },
  { url: 'https://get.pawcover.in/' },
  { url: 'https://www.pawcover.in/claims' },
];

test('domainOf groups subdomains under the registrable domain, including .co.in style suffixes', () => {
  assert.equal(domainOf('https://insurance.tommyandfurry.com/x'), 'tommyandfurry.com');
  assert.equal(domainOf('https://get.pawcover.in/'), 'pawcover.in');
  assert.equal(domainOf('https://www.sbi.co.in/web/personal'), 'sbi.co.in');
  assert.equal(domainOf('not a url'), null);
});

test('citedIndexes reads [n] markers in first-cited order, once each', () => {
  assert.deepEqual(citedIndexes('Best is X.[3][1] Also Y[3], see [12].'), [3, 1, 12]);
  assert.deepEqual(citedIndexes('no citations here'), []);
});

test('retrieved is not cited: the answer text decides whether we won the query', () => {
  const site = { domain: 'tommyandfurry.com', brandKeys: ['tommyandfurry'] };

  const readOnly = analyzeAnswer({ answer: 'Policybazaar lists plans.[3][1]', sources }, site);
  assert.equal(readOnly.retrieved, true);
  assert.equal(readOnly.retrievedRank, 2);
  assert.equal(readOnly.cited, false);
  assert.equal(readOnly.domains[0].domain, 'policybazaar.com');

  const cited = analyzeAnswer({ answer: 'Compare on Policybazaar[3] or Tommy and Furry.[2]', sources }, site);
  assert.equal(cited.cited, true);
  assert.equal(cited.citedRank, 2);
  assert.equal(cited.mentioned, true);
  assert.deepEqual(cited.ourUrls, ['https://insurance.tommyandfurry.com/pet/']);
});

test('two URLs from one competitor count as one domain, and out-of-range markers are ignored', () => {
  const result = analyzeAnswer({ answer: 'Pawcover[5] and [4]; bogus [99]', sources }, { domain: 'x.com' });
  const pawcover = result.domains.find((d) => d.domain === 'pawcover.in');
  assert.equal(pawcover.urls.length, 2);
  assert.equal(pawcover.retrievedRank, 4);
  assert.equal(pawcover.citedRank, 1);
  assert.equal(result.citedCount, 2);
});

test('share of voice counts queries cited per domain and always includes our row', () => {
  const check = (domains) => ({ status: 'ok', domains });
  const sov = shareOfVoice(
    [
      check([{ domain: 'policybazaar.com', citedRank: 1 }, { domain: 'tommyandfurry.com', citedRank: null }]),
      check([{ domain: 'policybazaar.com', citedRank: 2 }]),
      { status: 'error', domains: [] },
    ],
    { ourDomain: 'tommyandfurry.com', limit: 1 },
  );
  assert.equal(sov.queries, 2);
  assert.deepEqual(sov.rows[0], { rank: 1, domain: 'policybazaar.com', cited: 2, retrieved: 2, bestCitedRank: 1, share: 1, ours: false });
  const us = sov.rows.find((row) => row.ours);
  assert.equal(us.cited, 0);
  assert.equal(us.retrieved, 1);
});

test('lost and gained compare one sweep with the previous one', () => {
  const c = (queryId, cited) => ({ queryId, query: queryId, status: 'ok', cited });
  const previous = [c('a', true), c('b', false), c('c', true)];
  const latest = [c('a', false), c('b', true), c('c', true), c('new', true)];
  assert.deepEqual(lostQueries(latest, previous).map((x) => x.query), ['a']);
  // "new" was never asked before, so it is not a gain against the previous sweep
  assert.deepEqual(gainedQueries(latest, previous).map((x) => x.query), ['b']);
});

test('memory store de-duplicates questions case- and space-insensitively', async () => {
  const store = new MemoryVisibilityStore();
  const first = await store.addQueries('s1', [{ query: 'Best pet insurance  India', source: 'manual' }]);
  const again = await store.addQueries('s1', [{ query: 'best pet insurance india', source: 'ai' }, { query: 'claim process', source: 'ai' }]);
  assert.equal(first.length, 1);
  assert.deepEqual(again.map((q) => q.query), ['claim process']);
  assert.equal((await store.listQueries('s1')).length, 2);
  assert.equal(await store.removeQuery('s1', first[0].id), true);
  assert.equal(await store.removeQuery('s1', first[0].id), false);
});
