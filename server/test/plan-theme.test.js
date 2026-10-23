import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { parseContentPreferences } from '../src/services/marketing/brand/profile.js';
import { briefFrom } from '../src/services/marketing/content/index.js';
import { promptFor } from '../src/services/marketing/content/engine.js';
import { specFor } from '../src/services/marketing/content/platforms.js';
import { blendPicks } from '../src/services/marketing/planning/blend.js';
import { parsePlanPatch, parsePlanRequest, themeOf } from '../src/services/marketing/planning/inputs.js';
import { cleanPlan } from '../src/services/marketing/planning/planner.js';

/** The demo of 2026-10-22: a theme for the plan (or one piece) drives every post, and a reference category carried in a set share. */

describe('a theme or direction set by a person', () => {
  test('it is one line of up to 300 characters, kept with the plan request', () => {
    assert.equal(parsePlanRequest({ weeks: 1, theme: '  Forest  +  Pet ' }, '2026-10-22').theme, 'Forest + Pet');
    assert.equal(parsePlanRequest({ weeks: 1 }, '2026-10-22').theme, null);
    assert.equal(themeOf(''), null);
    assert.throws(() => themeOf('x'.repeat(301)), /300 characters/);
    assert.throws(() => themeOf(5), /must be text/);
  });

  test('it travels in the brief to the writer, with the reference category the post also carries', () => {
    const brief = briefFrom({ title: 'Third-party vs comprehensive', theme: 'Forest + Pet', blend: 'Pet' });
    assert.deepEqual([brief.theme, brief.blend], ['Forest + Pet', 'Pet']);
    assert.equal(briefFrom({ title: 'x', extra: { theme: 'Diwali' } }).theme, 'Diwali', 'a piece written on its own takes its own theme');
    const prompt = promptFor(brief, specFor('instagram', 'post'));
    assert.match(prompt, /Theme set by the person \(carry it through the copy's examples and every image or scene idea\): Forest \+ Pet/);
    assert.match(prompt, /Also carry Pet \(the brand's reference category\) naturally in this piece/);
    assert.doesNotMatch(promptFor(briefFrom({ title: 'x' }), specFor('instagram', 'post')), /Theme set by the person|reference category/);
  });
});

describe('a theme when nobody typed one: the agent chooses it (the user, 2026-10-23: automatic plans need one too)', () => {
  test('the planner’s own theme is kept only when the person gave none; editing it makes it the person’s', () => {
    const ctx = { count: 0, period: { start: '2026-11-02', end: '2026-11-08' }, platforms: ['instagram'], opportunities: [], personas: [], offerings: [] };
    assert.equal(cleanPlan({ summary: 'A week', theme: '  Diwali at home with your pets "glow" ', campaigns: [], ideas: [] }, ctx).theme, 'Diwali at home with your pets glow');
    assert.equal(cleanPlan({ summary: 'A week', theme: 'Something else', campaigns: [], ideas: [] }, { ...ctx, theme: 'Forest + Pet' }).theme, null, 'the person’s theme stands');
    assert.deepEqual(parsePlanPatch({ theme: 'Monsoon road trips' }), { theme: 'Monsoon road trips', themeBy: 'person' });
    assert.deepEqual(parsePlanPatch({ theme: '' }), { theme: null, themeBy: null });
  });
});

describe('the reference category, in a set share of the other posts (code picks which)', () => {
  const items = Array.from({ length: 10 }, (_, index) => ({
    id: `i${index + 1}`,
    title: index === 2 ? 'Pet insurance basics' : `Motor cover tip ${index + 1}`,
    scheduledDate: `2026-11-${String(index + 1).padStart(2, '0')}`,
    status: index === 9 ? 'cancelled' : 'planned',
    ideaId: index === 4 ? 'idea-dog' : null,
  }));
  const ideas = [{ id: 'idea-dog', title: 'Car trips', angle: 'Travelling with your dog in the car' }];

  test('posts already about the category are not counted; the share is spread through the plan by date', () => {
    const picks = blendPicks(items, ideas, { category: 'Pet', share: 30 });
    // Others: i1, i2, i4, i6, i7, i8, i9 (i3 is about pets, i5's idea is about a dog, i10 is cancelled)
    assert.deepEqual([...picks], ['i2', 'i8'], '30% of the 7 others is 2, spread out');
    assert.equal(blendPicks(items, ideas, { category: 'Pet', share: 100 }).size, 7);
    assert.equal(blendPicks(items, ideas, { category: 'Pet', share: 0 }).size, 0);
    assert.equal(blendPicks(items, ideas, { category: null, share: 50 }).size, 0);
    assert.deepEqual([...blendPicks([...items].reverse(), ideas, { category: 'Pet', share: 30 })], ['i2', 'i8'], 'the same posts whatever order they come in, so batches agree');
  });

  test('any business: the category is matched from its own label, not a pet list', () => {
    const lending = [
      { id: 'a', title: 'API uptime report', scheduledDate: '2026-11-01', status: 'planned' },
      { id: 'b', title: 'Onboarding in five minutes', scheduledDate: '2026-11-02', status: 'planned' },
      { id: 'c', title: 'Credit checks explained', scheduledDate: '2026-11-03', status: 'planned' },
    ];
    assert.deepEqual([...blendPicks(lending, [], { category: 'Onboarding', share: 50 })], ['c'], 'the onboarding post is not counted; one of the other two carries it');
  });

  test('the Brand screen keeps the category and the share', () => {
    const prefs = parseContentPreferences({ referenceCategory: ' Pet ', referenceShare: '30' });
    assert.deepEqual([prefs.referenceCategory, prefs.referenceShare], ['Pet', 30]);
    assert.throws(() => parseContentPreferences({ referenceShare: 120 }), /from 0 to 100/);
  });
});
