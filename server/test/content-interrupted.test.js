import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, mock, test } from 'node:test';
import { listContent } from '../src/services/marketing/content/index.js';
import { contentStore } from '../src/store/contentStore.js';

/** A piece left `generating` by a restart. No AI is called: the rows are written directly. */

describe('writing interrupted by a restart', () => {
  const site = { id: randomUUID(), domain: 'example.com', name: 'Acme' };
  const piece = (fields) =>
    contentStore.items.insert({
      siteId: site.id, platform: 'linkedin', format: 'post', title: randomUUID(), body: {}, text: '', media: [], hashtags: [],
      quality: { score: 100, passed: true, issues: [] }, status: 'generating', approvalStatus: 'pending', ...fields,
    });
  const later = async () => {
    // Past the grace a row gets between its insert and its place in the queue
    mock.timers.enable({ apis: ['Date'], now: Date.now() + 10 * 60_000 });
    try {
      return Object.fromEntries((await listContent(site)).map((row) => [row.title, row]));
    } finally {
      mock.timers.reset();
    }
  };

  test('an interrupted rewrite goes back to the state it was in; a first write fails', async () => {
    const rewrite = await piece({ version: 1, brief: { previousStatus: 'pending_approval' } });
    const older = await piece({ version: 2, brief: {} });
    const first = await piece({ version: 0, brief: {} });
    const rows = await later();

    assert.equal(rows[rewrite.title].status, 'pending_approval', 'not "Needs changes": the passed version is unchanged');
    assert.match(rows[rewrite.title].error, /previous version is unchanged/);
    assert.equal(rows[older.title].status, 'draft', 'a rewrite started before the status was kept falls back to a draft');
    assert.equal(rows[first.title].status, 'failed');
    assert.match(rows[first.title].error, /Writing was interrupted/);
  });
});
