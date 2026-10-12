import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { mergeKeywords } from '../src/services/marketing/keywords/index.js';
import { finishKeywords } from '../src/services/marketing/tools/grow.js';

/** Keyword Mapper (M10): measured keywords from the app's own data; the model adds intent and placement. */

describe('measured keywords', () => {
  test('searches first by impressions, then gaps, then AI questions; brand searches and repeats left out; a focus filters', () => {
    const merged = mergeKeywords({
      queries: [
        { query: 'dog insurance quote', impressions: 30, position: 10.52, topPage: 'https://acme.in/dog' },
        { query: 'compare dog insurance', impressions: 95, position: 2.5, topPage: 'https://acme.in/compare' },
        { query: 'acme insurance', impressions: 99, brand: true },
      ],
      questions: [{ query: 'Is pet insurance worth it in India?', latest: { cited: false, topCited: ['policybazaar.com'] } }, { query: 'compare dog insurance' }],
      gaps: [{ title: 'cat insurance india', detail: { impressions: 12, competitors: ['x.in'] } }],
    });
    assert.deepEqual(merged.map((row) => row.keyword), ['compare dog insurance', 'dog insurance quote', 'cat insurance india', 'Is pet insurance worth it in India?']);
    assert.equal(merged[1].position, 10.5);
    assert.equal(merged[0].page, 'https://acme.in/compare');
    assert.deepEqual(mergeKeywords({ queries: [{ query: 'dog insurance quote' }, { query: 'car insurance' }] }, { focus: 'dog' }).map((row) => row.keyword), ['dog insurance quote']);
  });

  test('the model adds intent and placement only; hashtags are cleaned and sized to the platform', () => {
    const out = finishKeywords(
      { keywords: [{ keyword: 'Compare dog insurance', intent: 'Compare', useIn: 'Instagram bio' }, { keyword: 'invented keyword', intent: 'buy', useIn: 'x' }], hashtags: [{ platform: 'Instagram', tags: ['#dog insurance', 'petcare', '#petcare'] }, { platform: 'TikTok', tags: ['#x'] }], youtubeTitle: 'T' },
      { platforms: ['instagram'], topic: '' },
      { prepared: { keywords: [{ keyword: 'compare dog insurance', source: 'search', impressions: 95 }] } },
    );
    assert.equal(out.keywords.length, 1, 'never a keyword the model adds');
    assert.equal(out.keywords[0].intent, 'compare');
    assert.equal(out.keywords[0].impressions, 95);
    assert.deepEqual(out.hashtags.map((row) => row.platform), ['instagram'], 'only the platforms asked for');
    assert.deepEqual(out.hashtags[0].tags, ['#doginsurance', '#petcare']);
    assert.equal(out.youtubeTitle, null, 'no YouTube title when YouTube was not asked for');
  });
});
