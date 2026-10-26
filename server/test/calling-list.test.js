import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { callMatches, callingStatus, listCalls } from '../src/services/calling/index.js';
import { callingStore } from '../src/store/callingStore.js';
import { siteStore } from '../src/store/siteStore.js';

/** The Calls tab: thousands of uploaded leads, searched and read a page at a time. */

describe('searching calls', () => {
  const call = { name: 'Sagar Mishra', phone: '9876543210', category: 'pet', outcome: 'callback', enquiryRef: 'quotes:1471' };

  test('words match the name, category, outcome or panel reference; every word must match', () => {
    assert.equal(callMatches(call, 'sagar'), true);
    assert.equal(callMatches(call, 'Mishra pet'), true);
    assert.equal(callMatches(call, 'quotes:1471'), true);
    assert.equal(callMatches(call, 'sagar motor'), false);
    assert.equal(callMatches(call, ''), true);
  });

  test('digits match anywhere in the number, written with spaces or a +91 too', () => {
    assert.equal(callMatches(call, '3210'), true);
    assert.equal(callMatches(call, '98765 43210'), true);
    assert.equal(callMatches(call, '1111'), false);
    assert.equal(callMatches(call, '12'), false, 'fewer than 3 digits is read as text, which the name does not contain');
  });
});

describe('a page of calls', () => {
  let site;
  before(async () => {
    site = await siteStore.create({ domain: `calls-list-${Date.now()}.example.com`, name: 'Acme', categories: ['Pet insurance'], competitors: [] });
    const base = { siteId: site.id, source: 'upload', direction: 'outbound', category: 'pet', attempts: [], followups: [] };
    const rows = Array.from({ length: 60 }, (_, i) => ({
      ...base,
      name: i === 7 ? 'Veena Rao' : `Lead ${i}`,
      phone: `98765${String(i).padStart(5, '0')}`,
      status: i < 50 ? 'scheduled' : 'completed',
      flags: i === 55 ? [{ kind: 'figure' }] : [],
      createdAt: new Date(Date.UTC(2026, 9, 1, 0, i)).toISOString(),
    }));
    await callingStore.calls.insertMany(rows);
  });

  test('newest first, a page at a time, with counts per status for the chips', async () => {
    const first = await listCalls(site, { pageSize: 25 });
    assert.equal(first.total, 60);
    assert.equal(first.calls.length, 25);
    assert.equal(first.calls[0].name, 'Lead 59');
    assert.deepEqual(first.counts, { all: 60, scheduled: 50, completed: 10 });
    const last = await listCalls(site, { pageSize: 25, page: 3 });
    assert.equal(last.calls.length, 10);
    assert.equal(last.calls.at(-1).name, 'Lead 0');
    assert.ok(Array.isArray(last.calls[0].attempts), 'the page is read in full');
  });

  test('a status chip, a search, and a page past the end lands on the last page', async () => {
    const done = await listCalls(site, { status: 'completed' });
    assert.equal(done.total, 10);
    assert.ok(done.calls.every((call) => call.status === 'completed'));
    const found = await listCalls(site, { q: 'veena' });
    assert.deepEqual(found.calls.map((call) => call.name), ['Veena Rao']);
    assert.equal(found.counts.all, 1);
    const far = await listCalls(site, { page: 99, pageSize: 50 });
    assert.equal(far.page, 2);
    assert.equal((await listCalls(site, { pageSize: 7 })).pageSize, 50, 'only the offered page sizes');
  });

  test('"Calls to check" counts every flagged call, not only a loaded page', async () => {
    assert.equal((await callingStatus(site)).flagged, 1);
  });
});
