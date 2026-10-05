import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { finishPiece } from '../src/services/marketing/content/engine.js';
import { specFor } from '../src/services/marketing/content/platforms.js';
import { reviewContent } from '../src/services/marketing/quality/index.js';
import { citationMarkers, companyNames, stripCitationMarkers } from '../src/services/marketing/quality/names.js';

/** Footnote markers and other companies named in social copy (found on the first scheduled test post). */

// The wording of the real test post, 2026-10-05
const POST = "Bank of India's dog-health policy wording says treatment during the waiting period is generally not covered.[1] HDFC ERGO's policy wording excludes claims arising from pre-existing disease.[3]";

describe('footnote markers', () => {
  test('found and stripped, without touching Markdown links or ordinary brackets', () => {
    assert.deepEqual(citationMarkers(POST), ['[1]', '[3]']);
    assert.deepEqual(citationMarkers('See [1, 2] and [4-6].'), ['[1, 2]', '[4-6]']);
    assert.equal(stripCitationMarkers('Not covered.[1] Next.'), 'Not covered. Next.');
    assert.equal(stripCitationMarkers('Read [the guide](https://x.com) [2]'), 'Read [the guide](https://x.com)');
    assert.equal(stripCitationMarkers('Plans [for dogs] differ'), 'Plans [for dogs] differ');
    assert.deepEqual(stripCitationMarkers({ caption: 'A.[1]', list: ['B [2]'], n: 3 }), { caption: 'A.', list: ['B'], n: 3 });
  });

  test('the engine strips them from everything it writes', () => {
    const spec = specFor('facebook', 'post');
    const body = finishPiece({ text: 'Waiting periods apply.[1]', cta: 'Ask us [2]', hashtags: [], media: [], placeholders: [] }, spec);
    assert.equal(body.text, 'Waiting periods apply.');
    assert.equal(body.cta, 'Ask us');
  });
});

describe('other companies named', () => {
  test('organisations are found; the brand itself and names it already uses are not', () => {
    assert.deepEqual(companyNames(POST, '{"name":"TommyAndFurry"}'), ['Bank of India', 'HDFC ERGO']);
    assert.deepEqual(companyNames('Compare ICICI Lombard and Tata AIG General plans.', ''), ['ICICI Lombard', 'Tata AIG General']);
    assert.deepEqual(companyNames('Ask TommyAndFurry Insurance Brokers today.', 'TommyAndFurry'), [], 'the brand, with its suffix');
    assert.deepEqual(companyNames(POST, 'Partners: Bank of India, HDFC ERGO'), [], 'names the brand already lists');
    assert.deepEqual(companyNames(POST, 'We sell in India'), ['Bank of India', 'HDFC ERGO'], '"India" alone does not excuse "Bank of India"');
    assert.deepEqual(companyNames('Your plan may cover surgery. Check the policy wording.', ''), [], 'ordinary sentences are not companies');
  });

  test('the review warns (not fails) about both, so a person decides', () => {
    const spec = specFor('facebook', 'post');
    const quality = reviewContent({ spec, body: { text: POST, cta: 'Compare plans', hashtags: ['DogInsurance'], media: [], placeholders: [] }, profile: { name: 'TommyAndFurry' } });
    const byId = Object.fromEntries(quality.issues.map((issue) => [issue.id, issue]));
    assert.equal(byId['citation-markers'].severity, 'warn');
    assert.equal(byId['names-companies'].severity, 'warn');
    assert.match(byId['names-companies'].message, /Bank of India, HDFC ERGO/);
    const allowed = reviewContent({ spec, body: { text: POST, cta: 'Compare plans', hashtags: ['DogInsurance'], media: [], placeholders: [] }, profile: { compliance: { reviewNotes: 'We may name Bank of India and HDFC ERGO.' } } });
    assert.equal(allowed.issues.some((issue) => issue.id === 'names-companies'), false, 'listing them in the review notes silences it');
  });
});
