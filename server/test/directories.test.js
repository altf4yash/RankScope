import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { DIRECTORIES, FIELDS } from '../src/services/marketing/directories/catalog.js';
import { candidatesFrom } from '../src/services/marketing/directories/discover.js';
import { brandFacts, buildDirectoryOutput, fitText, listingFields, matchDirectories, trimTo } from '../src/services/marketing/directories/plan.js';
import { lengthsFor } from '../src/services/marketing/tools/search.js';

/** The Directory Kit: a checked catalog, matched to the business, each listing's own fields filled. */

const insurer = { name: 'Acme Insurance', domain: 'acme.in', market: 'IN', industry: 'Insurance', categories: ['pet', 'motor'], summary: 'An IRDAI-licensed insurance broker.', offerings: [], facts: [] };
const api = { name: 'RegAPI', domain: 'regapi.in', market: 'IN', industry: 'Fintech', categories: ['KYC API'], summary: 'Verification APIs for developers.', offerings: [], facts: [] };

describe('the directory catalog', () => {
  test('every entry is complete and unique', () => {
    const ids = new Set();
    const domains = new Set();
    for (const entry of DIRECTORIES) {
      assert.ok(!ids.has(entry.id), `duplicate id ${entry.id}`);
      assert.ok(!domains.has(entry.domain), `duplicate domain ${entry.domain} (the tracker matches by domain)`);
      ids.add(entry.id);
      domains.add(entry.domain);
      assert.match(entry.submitUrl, /^https:\/\//, entry.id);
      assert.ok([1, 2, 3].includes(entry.tier), entry.id);
      assert.ok(['Free', 'Freemium', 'Paid'].includes(entry.cost), entry.id);
      assert.ok(entry.regions.length && entry.industries.length && entry.verify, entry.id);
      for (const key of entry.fields) assert.ok(FIELDS[key], `${entry.id}: unknown field ${key}`);
    }
    assert.ok(DIRECTORIES.length >= 60);
  });
});

describe('matching directories to the business', () => {
  test('an Indian insurer gets maps, social, Indian and insurance directories, not software or US ones', () => {
    const ids = matchDirectories(insurer).map((entry) => entry.id);
    for (const id of ['google-business', 'bing-places', 'justdial', 'irdai-register', 'facebook-page']) assert.ok(ids.includes(id), id);
    for (const id of ['yelp', 'g2', 'product-hunt', 'practo', 'zomato']) assert.ok(!ids.includes(id), id);
    assert.equal(ids[0], 'irdai-register', 'an essential that is specific to the industry and the country comes first');
    // Found live: "Insurance agency" matched the agency directories, and a "Health" category matched a doctors' one
    const live = matchDirectories({ ...insurer, industry: 'Insurance agency', categories: ['Motor', 'Health', 'Life', 'Pet', 'Business'] }).map((entry) => entry.id);
    for (const id of ['clutch', 'goodfirms', 'practo', 'lybrate']) assert.ok(!live.includes(id), id);
  });

  test('an API business gets the developer directories', () => {
    const ids = matchDirectories(api).map((entry) => entry.id);
    for (const id of ['postman-api-network', 'rapidapi', 'g2', 'startup-india']) assert.ok(ids.includes(id), id);
    assert.ok(!ids.includes('irdai-register'));
  });

  test('whole words only: "apparel" is not an app', () => {
    const ids = matchDirectories({ ...insurer, industry: 'Apparel', categories: [], summary: 'Clothing store' }).map((entry) => entry.id);
    assert.ok(!ids.includes('g2'));
  });
});

describe('filling a listing', () => {
  test('facts come from Brand → Facts only; a missing one is marked, never guessed', () => {
    const facts = brandFacts({ ...insurer, facts: [{ key: 'phone', label: 'Phone', value: '+91 98765 43210' }, { key: 'irdai-licence', label: 'IRDAI licence', value: 'CB 123/45' }] });
    assert.equal(facts.phone, '+91 98765 43210');
    assert.equal(facts.address, null);
    assert.equal(facts.registration, 'IRDAI licence: CB 123/45');
    assert.equal(facts.serviceArea, 'India');
    const fields = listingFields(DIRECTORIES.find((entry) => entry.id === 'justdial'), facts, {});
    assert.equal(fields.find((field) => field.key === 'address').missing, true);
    assert.equal(fields.find((field) => field.key === 'photos').missing, false, 'photos are always the person’s to add, not a missing fact');
  });

  test('each directory gets text that fits its own limit and rules', () => {
    const texts = [
      { limit: 100, text: 'Compare pet insurance from many insurers.' },
      { limit: 750, text: `${'Acme compares insurance from several insurers for families. '.repeat(10)}Visit www.acme.in or call +91 98765 43210.` },
    ];
    const google = fitText(texts, 750, ['noUrls', 'noPhone']);
    assert.ok(google.length <= 750);
    assert.doesNotMatch(google, /www\.|98765/);
    assert.equal(fitText(texts, 101), 'Compare pet insurance from many insurers.');
    assert.ok(fitText([{ text: 'x '.repeat(200) }], 50).length <= 50, 'cut to fit when nothing is short enough');
    assert.equal(trimTo('First sentence here. Second one is long.', 25), 'First sentence here.');
  });

  test('the writer is asked for each distinct length once, close ones merged', () => {
    assert.deepEqual(lengthsFor([{ limits: { description: 150 } }, { limits: { description: 160 } }, { limits: { description: 750 } }, { limits: {} }], 'description', 500), [150, 750]);
    assert.deepEqual(lengthsFor([{ limits: {} }], 'tagline', 80), [80]);
  });

  test('the whole result names what blocks the most listings first', () => {
    const out = buildDirectoryOutput({ brand: insurer, written: { descriptions: [{ limit: 750, text: 'Acme compares insurance.' }] } });
    assert.equal(out.version, 2);
    assert.ok(out.missingFacts.some((entry) => entry.key === 'phone'));
    assert.ok(out.missingFacts.every((entry, i, all) => i === 0 || all[i - 1].count >= entry.count));
    assert.ok(out.directories.every((row) => row.submitUrl && row.fields.length));
  });

  test('found by search: kept with the common fields, never a duplicate of the catalog', () => {
    const out = buildDirectoryOutput({ brand: insurer, discovered: [{ name: 'Pune Business Directory', url: 'https://punebiz.example/add', domain: 'punebiz.example', kind: 'local', cost: 'Free', why: 'Pune listings' }, { name: 'Justdial', url: 'https://justdial.com', domain: 'justdial.com' }] });
    const found = out.directories.filter((row) => row.source === 'search');
    assert.deepEqual(found.map((row) => row.domain), ['punebiz.example']);
    assert.equal(out.counts.fromSearch, 1);
  });
});

describe('discovery candidates', () => {
  test('spam, our own site, known directories and non-URLs are dropped', () => {
    const rows = [
      { name: 'Pune Directory', url: 'https://punedir.example/add', why: 'local' },
      { name: 'Submit to 500 directories', url: 'https://spam.example', why: 'bulk submission service' },
      { name: 'Ours', url: 'https://www.acme.in/listing', why: '' },
      { name: 'Justdial', url: 'https://www.justdial.com/Free-Listing', why: '' },
      { name: 'Nothing', url: 'not a url', why: '' },
      { name: 'Pune Directory again', url: 'https://punedir.example/other', why: '' },
    ];
    const out = candidatesFrom(rows, { known: new Set(['justdial.com']), own: 'acme.in' });
    assert.deepEqual(out.map((row) => row.domain), ['punedir.example']);
  });
});
