import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ideasFromRun } from '../src/services/marketing/tools/ideas.js';

/** M10: the creative tools' answers become ideas in the plan, in a format each platform takes. */

describe('ideas from a tool run', () => {
  test('nine grid tiles become nine Instagram ideas, each in a format Instagram takes', () => {
    const ideas = ideasFromRun({ toolId: 'grid', input: {}, output: { tiles: [{ slot: 1, format: 'Reel', headline: 'Vet bills, explained', visual: 'Dog at the vet', captionHook: 'What does cover pay?' }, { slot: 2, format: 'Quote', headline: 'Cover that fits', visual: '' }] } });
    assert.deepEqual(ideas.map((idea) => [idea.platform, idea.format]), [['instagram', 'reel'], ['instagram', 'post']]);
    assert.equal(ideas[0].angle, 'Dog at the vet · What does cover pay?');
  });

  test('a Story stays a Story, a Viral Kit Reel a Reel, and hooks keep their platform', () => {
    assert.equal(ideasFromRun({ toolId: 'stories', input: { platform: 'facebook', topic: 'x' }, output: { title: 'Claim day', platform: 'facebook', frames: [{ n: 1, text: 'Hi' }] } })[0].format, 'story');
    assert.equal(ideasFromRun({ toolId: 'viral', input: { topic: 'Monsoon care', format: 'Reel' }, output: { summary: 'Hook first' } })[0].format, 'reel');
    const hooks = ideasFromRun({ toolId: 'hooks', input: { source: 'blog' }, output: { sections: [{ copy: [{ platform: 'LinkedIn', text: 'Most claims fail on paperwork.' }] }] } });
    assert.deepEqual([hooks[0].platform, hooks[0].format], ['linkedin', 'post']);
  });

  test('a tool without a plan shape adds nothing', () => {
    assert.deepEqual(ideasFromRun({ toolId: 'humanise', output: {} }), []);
  });
});
