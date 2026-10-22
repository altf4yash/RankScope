import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, test } from 'node:test';
import { designLessons, designRecords, lessonSummary, runDesignLearning } from '../src/services/marketing/media/lessons.js';
import { auditStore } from '../src/store/auditStore.js';
import { contentStore } from '../src/store/contentStore.js';
import { learningStore } from '../src/store/learningStore.js';
import { metricsStore } from '../src/store/metricsStore.js';

/** The art director's memory and lessons (lessons.js): read from what the app keeps, written by code, no AI call. */

const designed = (fields = {}) => [{ type: 'image', url: '/x.jpg', drawn: { template: 'designed', format: 'lifestyle-photo', brief: 'A brief.', story: 'A story', ...fields } }];
const typical = { instagram: { views: 1000, engagement: 50 } };
const outcome = (id, views, engagement, ageDays = 8) => ({ id, platform: 'instagram', views, engagement, ageDays });

describe('design memory and lessons (pure)', () => {
  test("a record holds what was drawn, what the check said, what a person did and how it performed against a typical post", () => {
    const options = [
      { id: 'o1', at: '2026-10-20T10:00:00Z', slot: { kind: 'card', index: 0 }, usable: true, passed: true, story: 'The chosen one' },
      { id: 'o2', at: '2026-10-20T11:00:00Z', slot: { kind: 'card', index: 0 }, usable: false, passed: false, problems: ['missing or misspelt: deductibles'], story: 'A dog by a bill' },
      { id: 'o3', at: '2026-10-20T12:00:00Z', slot: { kind: 'card', index: 0 }, usable: true, passed: false, problems: ['it does not show what the post is about at a glance'], story: 'A cat on a sofa' },
    ];
    const [record] = designRecords([{ id: 'p1', title: 'Bills', platform: 'instagram', status: 'published', approvalStatus: 'approved', media: designed({ option: 'o1' }), designOptions: options }], { outcomes: [outcome('p1', 1500, 100)], typical });
    assert.equal(record.ratio, 1.75, 'views 150% and engagement 200% of the typical post');
    assert.deepEqual([record.drawings, record.refused, record.chosenByPerson], [3, 1, true]);
    assert.deepEqual(record.passedOver, ['A dog by a bill', 'A cat on a sofa'], 'the newer drawings a person passed over');
    assert.deepEqual(record.hardProblems, ['missing or misspelt: deductibles']);
    assert.equal(designRecords([{ id: 'p2', platform: 'instagram', media: designed() }], { outcomes: [outcome('p2', 900, 40, 1)], typical })[0].ratio, null, 'a day-old post says nothing yet');
    assert.deepEqual(designRecords([{ id: 'p3', media: [{ drawn: { template: 'poster' } }] }]), [], 'only AI designs are remembered');
  });

  test('the lessons: the best designs by real results (else approved ones), things to avoid, and the formats doing best', () => {
    const records = [
      { contentId: 'a', title: 'A', platform: 'instagram', format: 'checklist', brief: 'Brief A', story: 'Tips on a clipboard', ratio: 1.6, approval: 'approved', published: true, passedOver: [], hardProblems: [] },
      { contentId: 'b', title: 'B', platform: 'instagram', format: 'checklist', brief: 'Brief B', story: 'Another checklist', ratio: 1.2, approval: 'approved', published: true, passedOver: [], hardProblems: [] },
      { contentId: 'c', title: 'C', platform: 'instagram', format: 'lifestyle-photo', brief: 'Brief C', story: 'A dog asleep', ratio: 0.5, approval: 'approved', published: true, passedOver: ['A cat on a sofa'], hardProblems: [] },
      { contentId: 'd', title: 'D', platform: 'instagram', format: 'lifestyle-photo', brief: 'Brief D', story: 'A quiet room', ratio: 0.7, approval: 'approved', published: true, passedOver: [], hardProblems: ['missing or misspelt: proposal', 'garbled'] },
      { contentId: 'e', title: 'E', platform: 'instagram', format: 'question-hook', brief: 'Brief E', story: 'A puzzled pup', ratio: null, approval: 'approved', published: false, passedOver: [], hardProblems: ['words not asked for: progosal'] },
      { contentId: 'f', title: 'Rejected one', platform: 'instagram', format: 'split-contrast', brief: 'Brief F', story: 'Before and after', ratio: null, approval: 'rejected', reviewNote: 'Too dark and gloomy', published: false, passedOver: [], hardProblems: [] },
    ];
    const lessons = designLessons(records, { now: new Date('2026-10-22T00:00:00Z') });
    assert.deepEqual(lessons.best.map((entry) => [entry.contentId, entry.why]), [['a', '160% of a typical Instagram post'], ['b', '120% of a typical Instagram post'], ['e', 'approved by a person']], 'measured winners first, then an approved design fills the third place');
    assert.equal(lessons.avoid[0], 'A post whose design showed "Before and after" (split-contrast format) was rejected, with the note: "Too dark and gloomy"');
    assert.match(lessons.avoid.join(' | '), /"A dog asleep" \(lifestyle-photo format\) reached only 50% of a typical Instagram post/);
    assert.match(lessons.avoid.join(' | '), /A person chose another drawing over "A cat on a sofa"/);
    assert.match(lessons.avoid.join(' | '), /misspelt in several drawings/, 'three spelling defects across drawings become one lesson');
    assert.ok(lessons.avoid.length <= 5);
    assert.deepEqual(lessons.formats, [{ format: 'checklist', ratio: 1.4, count: 2 }, { format: 'lifestyle-photo', ratio: 0.6, count: 2 }]);
    assert.match(lessonSummary(lessons), /^6 designed post\(s\), 4 with results; learning from 3 design\(s\) \(2 by real results\); 5 thing\(s\) to avoid; best format so far: checklist \(140% of a typical post, 2 posts\)$/);
    assert.deepEqual(designLessons([]).best, []);
  });
});

describe('the weekly design learning (memory stores)', () => {
  test('it learns from the brand’s own designs, stores the lessons, and records a change of style for the agent report', async () => {
    const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme' };
    assert.deepEqual(await runDesignLearning(site), { skip: 'no AI-designed posts yet' });

    const published = [];
    for (const [index, views] of [1800, 1000, 600, 900].entries()) {
      const row = await contentStore.items.insert({ siteId: site.id, platform: 'instagram', format: 'post', title: `Post ${index}`, text: 'x', status: 'published', approvalStatus: 'approved', publishedAt: '2026-10-01T10:00:00.000Z', media: designed({ format: index === 0 ? 'checklist' : 'lifestyle-photo', brief: `Brief ${index}`, story: `Story ${index}` }), version: 1 });
      await metricsStore.postMetrics.insert({ siteId: site.id, contentId: row.id, platform: 'instagram', views, likes: views / 20, comments: 0, shares: 0, measuredAt: '2026-10-09T10:00:00.000Z' });
      published.push(row);
    }
    const now = new Date('2026-10-12T00:00:00Z');
    const first = await runDesignLearning(site, { now });
    assert.equal(first.changed, true);
    assert.equal(first.lessons.best[0].contentId, published[0].id, 'the post at 189% of the typical one leads');
    const stored = (await learningStore.designLessons.find({ siteId: site.id }))[0];
    assert.equal(stored.lessons.best[0].prompt, 'Brief 0');
    const event = (await auditStore.list({ siteId: site.id })).find((row) => row.action === 'marketing.design.lessons');
    assert.match(event.summary, /^Changed how posts are designed: 4 designed post\(s\), 4 with results/);
    assert.equal(event.actorType, 'agent');

    const again = await runDesignLearning(site, { now });
    assert.equal(again.changed, false, 'the same lessons are not reported twice');
    assert.equal((await auditStore.list({ siteId: site.id })).filter((row) => row.action === 'marketing.design.lessons').length, 1);
    assert.equal((await learningStore.designLessons.find({ siteId: site.id })).length, 1, 'one row per site');
  });
});
