import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { adSuggestions, adTypeFor, AD_TOOLS } from '../src/services/marketing/dashboard/ads.js';
import { pieceKeywords } from '../src/services/marketing/content/keywords.js';

/** Performance → Paid ads and the AI review's keyword density: both decided by code, no model, nothing spent. */

const now = new Date('2026-10-26T06:00:00Z');
const typical = { instagram: { sample: 4, views: 1000, engagement: 50 } };
const outcome = (id, views, engagement, extra = {}) => ({ id, title: `Post ${id}`, platform: 'instagram', format: 'reel', ageDays: 5, views, engagement, ...extra });

describe('paid ads (pure)', () => {
  test('a post already beating its typical post is the one to boost, with an ad type that suits its format', () => {
    const suggestions = adSuggestions({ outcomes: [outcome('a', 2400, 120), outcome('b', 1100, 52), outcome('c', 600, 20), outcome('d', 3000, 200, { ageDays: 1 })], typical, now });
    assert.deepEqual(suggestions.map((item) => item.id), ['boost-a'], 'only a mature post at 120%+ of typical');
    assert.equal(suggestions[0].type, 'Reels ad');
    assert.match(suggestions[0].why, /240% of your typical Instagram post \(2,400 views, 120 engagements; typical 1,000 and 50\)/);
    assert.equal(suggestions[0].tool, 'meta');
    assert.deepEqual(adSuggestions({ outcomes: [outcome('a', 9000, 900)], typical: {}, now }), [], 'no typical post yet (under 3 measured): nothing to compare');
  });

  test('an occasion post in the next three weeks is promoted before the day; a plain one is not', () => {
    const upcoming = [
      { id: 'p1', title: 'A calm Diwali for your pets', platform: 'facebook', format: 'carousel', scheduledDate: '2026-10-30' },
      { id: 'p2', title: 'How to compare plans', platform: 'facebook', format: 'post', scheduledDate: '2026-10-28' },
      { id: 'p3', title: 'Holi safety', platform: 'instagram', format: 'post', scheduledDate: '2027-03-10' },
      { id: 'p4', title: 'Festive drive', platform: 'linkedin', format: 'post', scheduledDate: '2026-11-01', brief: { theme: 'Diwali travel' } },
    ];
    const suggestions = adSuggestions({ upcoming, now });
    assert.deepEqual(suggestions.map((item) => item.contentId), ['p1', 'p4'], 'the theme counts too; months away does not');
    assert.deepEqual([suggestions[0].type, suggestions[0].objective], ['Carousel ad', 'Reach, in your city or state']);
    assert.equal(suggestions[1].tool, 'linkedin');
  });

  test('search ads on non-brand queries on page 2, each with the page it should land on', () => {
    const striking = [
      { query: 'car insurance quotes', impressions: 67, position: 10.74, topPage: 'https://example.com/motor', brand: false },
      { query: 'acme insurance', impressions: 40, position: 9, topPage: 'https://example.com/', brand: true },
    ];
    const [search] = adSuggestions({ striking, now });
    assert.equal(search.kind, 'search');
    assert.deepEqual(search.queries, [{ query: 'car insurance quotes', impressions: 67, position: 10.7, page: 'https://example.com/motor' }]);
    assert.match(search.why, /1 query, 67 impressions/);
  });

  test('ad types per platform and format; every tool has a link and a how-it-works page', () => {
    assert.equal(adTypeFor('youtube', 'short').type, 'YouTube Shorts ad (video campaign)');
    assert.equal(adTypeFor('linkedin', 'document').type, 'Document ad');
    assert.equal(adTypeFor('instagram', 'story').type, 'Stories ad');
    for (const tool of Object.values(AD_TOOLS)) assert.match(`${tool.url} ${tool.learn}`, /^https:\/\/\S+ https:\/\/\S+$/);
  });
});

describe('keyword density (pure)', () => {
  test('the focus keyword, the most used words and phrases, hashtags left out, and stuffing flagged', () => {
    const text = 'Pet insurance helps with vet bills. Pet insurance covers accidents. Compare pet insurance plans and pet insurance waiting periods before you buy pet insurance. #PetInsurance #India';
    const report = pieceKeywords(text, { focus: 'pet insurance' });
    assert.equal(report.wordCount, 24, 'hashtags are not copy');
    assert.deepEqual(report.focus, { term: 'pet insurance', count: 5, density: 20.83, inOpening: true });
    assert.equal(report.phrases[0].term, 'pet insurance');
    assert.deepEqual(report.notes, ['"pet insurance" is 20.83% of the words: it may read as stuffed. Vary the wording.'], 'its own words are not flagged again');
  });

  test('a focus keyword missing, or only late in the copy, says so', () => {
    assert.match(pieceKeywords('A calm evening at home with the family.', { focus: 'pet insurance' }).notes[0], /is not in the copy/);
    const late = `${'Word '.repeat(30)}and then pet insurance at last.`;
    assert.match(pieceKeywords(late, { focus: 'pet insurance' }).notes[0], /not in the first 20 words/);
    assert.equal(pieceKeywords('', {}).wordCount, 0);
  });
});
