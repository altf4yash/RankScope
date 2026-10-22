import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { runDesignTrends, verifyDesignNotes } from '../src/services/marketing/media/designTrends.js';
import { freshNotes, runDesignLearning } from '../src/services/marketing/media/lessons.js';
import { retrievedHosts } from '../src/services/marketing/research/trends.js';
import { auditStore } from '../src/store/auditStore.js';
import { contentStore } from '../src/store/contentStore.js';
import { learningStore } from '../src/store/learningStore.js';

/** Design trends (designTrends.js): one grounded search a week, kept only with a source the engine read. Stubbed: nothing is spent. */

const hosts = retrievedHosts([{ url: 'https://www.socialmediatoday.com/news/x' }, 'https://later.com/blog/y']);

describe('design trend notes (pure)', () => {
  test('a note is kept only with a source the search read, nothing frightening, and no quoted words', () => {
    const { notes, dropped } = verifyDesignNotes(
      {
        notes: [
          { note: 'Big, flat two-colour headlines over bright, airy lifestyle photos', why: 'Seen across finance brands', sources: [{ title: 'SMT', url: 'https://socialmediatoday.com/news/x' }] },
          { note: 'Carousels that open with a question, like "Are you covered?"', why: 'Higher saves', sources: [{ title: 'Later', url: 'https://later.com/blog/y' }] },
          { note: 'Moody smoke and haze behind the product', why: 'Cinematic', sources: [{ title: 'Later', url: 'https://later.com/blog/y' }] },
          { note: 'Hand-drawn doodles around a cut-out subject', why: 'Playful', sources: [{ title: 'Made up', url: 'https://example.com/never-read' }] },
          { note: 'Retro grain', why: 'Nostalgia', sources: [] },
        ],
      },
      hosts,
    );
    assert.deepEqual(notes.map((entry) => entry.note), ['Big, flat two-colour headlines over bright, airy lifestyle photos', 'Carousels that open with a question, like Are you covered?'], 'quotation marks go: whatever is quoted gets lettered');
    assert.deepEqual(dropped.map((entry) => entry.reason), ['it names something frightening', 'its sources were not among the pages the engine read', 'it cited no source']);
    assert.deepEqual(verifyDesignNotes(null, hosts), { notes: [], dropped: [] });
  });

  test('notes older than 45 days are not shown to the art director', () => {
    const now = new Date('2026-10-22T00:00:00Z');
    assert.deepEqual(freshNotes({ notes: [{ note: 'Bold type' }], at: '2026-10-15T00:00:00Z' }, { now }), ['Bold type']);
    assert.deepEqual(freshNotes({ notes: [{ note: 'Bold type' }], at: '2026-08-01T00:00:00Z' }, { now }), []);
    assert.deepEqual(freshNotes(null), []);
  });
});

describe('the weekly design trends task (stubbed search)', () => {
  const realFetch = globalThis.fetch;
  const realKey = config.ai.perplexity.apiKey;
  let asked = null;
  before(() => {
    config.ai.perplexity.apiKey = 'test-key';
    globalThis.fetch = async (url, init) => {
      if (!String(url).includes('api.perplexity.ai')) throw new Error(`unexpected fetch ${url}`);
      asked = JSON.parse(init.body);
      const content = JSON.stringify({
        notes: [
          { note: 'Warm, bright home photos with the pet close to the camera', why: 'Pet brands moved to candid close-ups', sources: [{ title: 'SMT', url: 'https://www.socialmediatoday.com/news/x' }] },
          { note: 'Neon gradients', why: 'Everywhere', sources: [{ title: 'Nowhere', url: 'https://example.com/z' }] },
        ],
      });
      return Response.json({ choices: [{ message: { content } }], search_results: [{ url: 'https://www.socialmediatoday.com/news/x' }], usage: {} });
    };
  });
  after(() => {
    globalThis.fetch = realFetch;
    config.ai.perplexity.apiKey = realKey;
  });

  test('it keeps the cited notes with the design lessons, logs the run for the agent report, and the weekly lessons keep them', async () => {
    const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme', industry: 'Pet insurance', categories: ['pet'] };
    const result = await runDesignTrends(site, { now: new Date('2026-10-22T00:00:00Z') });
    assert.equal(result.text, '1 design trend note(s) kept, 1 dropped (no source the search read, or unsafe)');
    assert.match(asked.messages[1].content, /Industry: Pet insurance/);
    const stored = (await learningStore.designLessons.find({ siteId: site.id }))[0];
    assert.deepEqual(stored.lessons.market.notes.map((entry) => entry.note), ['Warm, bright home photos with the pet close to the camera']);
    const event = (await auditStore.list({ siteId: site.id })).find((row) => row.action === 'marketing.design.trends');
    assert.match(event.summary, /^Read the market for design trends: 1 design trend note/);

    // The weekly lessons rewrite their own part and keep the market notes
    await contentStore.items.insert({ siteId: site.id, platform: 'instagram', format: 'post', title: 'A', text: 'x', status: 'pending_approval', media: [{ type: 'image', url: '/x.jpg', drawn: { template: 'designed', format: 'checklist', brief: 'B' } }], version: 1 });
    await runDesignLearning(site, { now: new Date('2026-10-23T00:00:00Z') });
    assert.equal((await learningStore.designLessons.find({ siteId: site.id }))[0].lessons.market.notes.length, 1);
  });

  test('without a Perplexity key it is skipped, not guessed', async () => {
    config.ai.perplexity.apiKey = '';
    assert.match((await runDesignTrends({ id: randomUUID(), domain: 'b.in', name: 'B' })).skip, /Perplexity API key/);
    config.ai.perplexity.apiKey = 'test-key';
  });
});
