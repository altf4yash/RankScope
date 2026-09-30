import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { applyFills, findTokens, placeholderFields, unfilledTokens } from '../src/services/pipeline/placeholders.js';

/**
 * The facts a generator refuses to invent. These are the ones that would ship as literal
 * "[[licence-number]]" on a live insurance page if anything here let them through.
 */

const draftContent = () => ({
  title: 'Pet insurance pricing',
  intro: 'Cover starts from [[starting-premium]] a year for a healthy adult dog.',
  sections: [
    {
      heading: 'What it costs',
      directAnswer: 'Premiums scale with age and breed.',
      body: 'We are registered with IRDAI under [[licence-number]]. Call [[support-phone]] to check.',
      subheadings: [{ heading: 'Discounts', body: 'Multi-pet policies save money.' }],
    },
  ],
  faq: [{ question: 'Who do I call?', answer: 'Reach us on [[support-phone]].' }],
  placeholders: [
    { id: 'starting-premium', label: 'Starting annual premium', hint: 'From the current rate card' },
    { id: 'licence-number', label: 'IRDAI registration number' },
  ],
});

describe('finding placeholders', () => {
  test('finds every token wherever it sits in the content', () => {
    // Nested in sections, arrays and FAQ answers alike
    assert.deepEqual(findTokens(draftContent()), ['starting-premium', 'licence-number', 'support-phone']);
  });

  test('a repeated token is one fact, not two', () => {
    const tokens = findTokens({ a: '[[phone]] and [[phone]]' });
    assert.deepEqual(tokens, ['phone']);
  });

  test('ordinary brackets are not tokens', () => {
    assert.deepEqual(findTokens({ a: 'see [the docs](/x) and [1] and [[ spaced ]]' }), []);
  });
});

describe('the fill-in form', () => {
  test('every token becomes a field, using its declaration when there is one', () => {
    const fields = placeholderFields(draftContent());
    const premium = fields.find((f) => f.id === 'starting-premium');
    assert.equal(premium.label, 'Starting annual premium');
    assert.equal(premium.hint, 'From the current rate card');
    assert.equal(premium.inCopy, true);
    assert.equal(premium.declared, true);
    assert.match(premium.context, /Cover starts from \[\[starting-premium\]\]/);
  });

  test('a token the model never declared still gets a field, labelled from its id', () => {
    // Otherwise it ships as literal "[[support-phone]]" on the page
    const phone = placeholderFields(draftContent()).find((f) => f.id === 'support-phone');
    assert.ok(phone, 'an undeclared token must not be dropped');
    assert.equal(phone.label, 'Support phone');
    assert.equal(phone.declared, false);
    assert.equal(phone.inCopy, true);
  });

  test('a declaration with no token in the copy is shown as having no location', () => {
    const content = { intro: 'No tokens here.', placeholders: [{ id: 'cin', label: 'Company CIN' }] };
    const [field] = placeholderFields(content);
    assert.equal(field.id, 'cin');
    assert.equal(field.inCopy, false);
    assert.equal(field.context, null);
  });

  test('legacy string placeholders still produce a field', () => {
    const fields = placeholderFields({ intro: 'x', placeholders: ['Add the broker licence number'] });
    assert.equal(fields.length, 1);
    assert.equal(fields[0].label, 'Add the broker licence number');
  });
});

describe('applying the reviewer answers', () => {
  test('substitutes everywhere the token appears, including inside the FAQ', () => {
    const { content, applied } = applyFills(draftContent(), {
      'starting-premium': '₹3,200',
      'licence-number': 'IRDAI/DB/1135',
      'support-phone': '020-451-37318',
    });

    assert.match(content.intro, /Cover starts from ₹3,200 a year/);
    assert.match(content.sections[0].body, /registered with IRDAI under IRDAI\/DB\/1135/);
    assert.match(content.faq[0].answer, /Reach us on 020-451-37318/);
    assert.deepEqual(applied.sort(), ['licence-number', 'starting-premium', 'support-phone']);
    assert.deepEqual(unfilledTokens(content), [], 'nothing left to ship as a raw token');
  });

  test('an empty answer leaves its token alone, so a half-filled form cannot slip past the gate', () => {
    const { content, remaining } = applyFills(draftContent(), { 'starting-premium': '   ', 'licence-number': 'X/1' });
    assert.match(content.intro, /\[\[starting-premium\]\]/, 'blank must not erase the marker');
    assert.ok(remaining.includes('starting-premium'));
    assert.ok(remaining.includes('support-phone'));
    assert.ok(!remaining.includes('licence-number'));
  });

  test('matching ignores case, and the content shape survives untouched', () => {
    const { content } = applyFills(draftContent(), { 'STARTING-PREMIUM': '₹3,200' });
    assert.match(content.intro, /₹3,200/);
    assert.equal(content.sections[0].subheadings[0].heading, 'Discounts');
    assert.equal(content.faq[0].question, 'Who do I call?');
    assert.ok(Array.isArray(content.sections));
  });

  test('a filled fact drops off the outstanding list', () => {
    const { content } = applyFills(draftContent(), { 'licence-number': 'IRDAI/DB/1135' });
    const ids = content.placeholders.map((entry) => entry.id);
    assert.ok(!ids.includes('licence-number'), 'done facts should not keep asking');
    assert.ok(ids.includes('starting-premium'));
  });
});
