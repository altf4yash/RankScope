import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { parseContentPreferences } from '../src/services/marketing/brand/profile.js';
import { editability, nextFreeDay, proposeChanges } from '../src/services/marketing/learning/adjust.js';
import {
  bestTimes,
  buildModel,
  expectedShare,
  findings,
  hookOf,
  judge,
  median,
  postOutcomes,
  predict,
  scoreboard,
  slotOf,
} from '../src/services/marketing/learning/forecast.js';
import { getLearning, runLearning } from '../src/services/marketing/learning/index.js';
import { evidencePlan } from '../src/services/marketing/planning/planner.js';
import { cadenceOf, cadenceSlots, scheduleIdeas } from '../src/services/marketing/planning/schedule.js';
import { addDays } from '../src/services/marketing/research/seasonal.js';
import { rankOpportunities } from '../src/services/marketing/research/opportunities.js';
import { todayIn } from '../src/services/marketing/research/index.js';
import { contentStore } from '../src/store/contentStore.js';
import { learningStore } from '../src/store/learningStore.js';
import { metricsStore } from '../src/store/metricsStore.js';
import { planningStore } from '../src/store/planningStore.js';

/** M12: the learning loop — predictions, verdicts, lessons, and what it changes. */

const TARGETS = { viewsPerPost: 1000, likesPerPost: 50, watchMinutesPerVideo: 60 };
const NOW = new Date('2026-10-19T12:00:00Z');
const daysAgo = (days) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

/** An outcome as `postOutcomes` makes it. */
const outcome = (platform, format, views, { time = '19:00', source = 'search', age = 10, likes = Math.round(views / 20) } = {}) => ({
  id: randomUUID(),
  platform,
  format,
  publishedAt: daysAgo(age),
  ageDays: age,
  views,
  engagement: likes,
  watchMinutes: null,
  traits: { format: `${platform}/${format}`, source, slot: `${platform}@${time}`, hook: 'question', length: 'short' },
});

/** Six Instagram posts: reels at 19:00 do three times what carousels at 09:00 do. */
const history = () => [
  outcome('instagram', 'reel', 3000, { time: '19:00', source: 'trend' }),
  outcome('instagram', 'reel', 3300, { time: '19:00', source: 'trend' }),
  outcome('instagram', 'reel', 2700, { time: '19:00', source: 'trend' }),
  outcome('instagram', 'carousel', 1000, { time: '09:00', source: 'search' }),
  outcome('instagram', 'carousel', 900, { time: '09:00', source: 'search' }),
  outcome('instagram', 'carousel', 1100, { time: '09:00', source: 'search' }),
];

describe('forecast arithmetic', () => {
  test('helpers', () => {
    assert.equal(median([3, 1, 2]), 2);
    assert.equal(median([4, 1, 3, 2]), 2.5);
    assert.equal(median([]), null);
    assert.equal(slotOf('9:30'), '09:00');
    assert.equal(slotOf(null), null);
    assert.equal(hookOf('Is your dog covered?\nMore text'), 'question');
    assert.equal(hookOf('3 things to check before you buy.'), 'number');
    assert.equal(hookOf('How claims actually work'), 'how-to');
    assert.equal(hookOf('We cover every breed.'), 'statement');
  });

  test('outcomes use the newest numbers per piece and skip pieces with none', () => {
    const pieces = [
      { id: 'a', platform: 'instagram', format: 'reel', publishedAt: daysAgo(5), scheduledTime: '19:00', ideaId: 'i1', text: 'Why cover matters.' },
      { id: 'b', platform: 'instagram', format: 'post', publishedAt: daysAgo(5), scheduledTime: '10:00', ideaId: null, text: 'x' },
    ];
    const postMetrics = [
      { contentId: 'a', views: 100, likes: 1, measuredAt: daysAgo(4) },
      { contentId: 'a', views: 900, likes: 30, comments: 5, shares: 5, measuredAt: daysAgo(1) },
    ];
    const ideas = [{ id: 'i1', opportunity: { source: 'trend' } }];
    const [row, ...rest] = postOutcomes({ pieces, postMetrics, ideas, now: NOW });
    assert.equal(rest.length, 0);
    assert.equal(row.views, 900);
    assert.equal(row.engagement, 40);
    assert.equal(row.traits.source, 'trend');
    assert.equal(row.traits.slot, 'instagram@19:00');
    assert.equal(row.traits.hook, 'how-to');
  });

  test('a platform with too few measured posts is predicted from the targets, with no multipliers', () => {
    const model = buildModel(history().slice(0, 2), TARGETS);
    const { predicted, basis } = predict({ platform: 'instagram', format: 'reel', source: 'trend', time: '19:00' }, model);
    assert.equal(basis.kind, 'targets');
    assert.equal(predicted.views, 1000);
    assert.equal(predicted.engagement, 50);
    assert.equal(predicted.watchMinutes, 60, 'a reel is a video: watch minutes are predicted too');
    assert.equal(basis.lifts.length, 0);
  });

  test('history sets the typical post and multipliers, pulled towards typical while the sample is small', () => {
    const model = buildModel(history(), TARGETS);
    assert.equal(model.typical.instagram.sample, 6);
    // Median of 900, 1000, 1100, 2700, 3000, 3300
    assert.equal(model.typical.instagram.views, 1900);
    const reel = model.lifts['format:instagram/reel'];
    assert.ok(reel.raw > 1.4, `reels measured well above typical (${reel.raw})`);
    assert.ok(reel.lift < reel.raw, 'three posts are shrunk towards 1');

    const good = predict({ platform: 'instagram', format: 'reel', source: 'trend', time: '19:00' }, model);
    const weak = predict({ platform: 'instagram', format: 'carousel', source: 'search', time: '09:00' }, model);
    assert.equal(good.basis.kind, 'history');
    assert.ok(good.predicted.views > model.typical.instagram.views);
    assert.ok(weak.predicted.views < model.typical.instagram.views);
    assert.ok(good.basis.factor <= 3 && weak.basis.factor >= 0.3, 'the combined factor is bounded');
  });

  test('a post is judged for its age: day 2 is held to 70% of its week, day 7 to all of it', () => {
    const predicted = { views: 1000, engagement: 50 };
    assert.deepEqual(judge(predicted, { views: 50, engagement: 1 }, 1), { verdict: 'pending', ratio: null });
    assert.equal(expectedShare(2), 0.7);
    assert.equal(judge(predicted, { views: 700, engagement: 35 }, 2).verdict, 'on_track');
    assert.equal(judge(predicted, { views: 1400, engagement: 70 }, 2).verdict, 'ahead');
    assert.equal(judge(predicted, { views: 300, engagement: 10 }, 2).verdict, 'behind');
    assert.equal(judge(predicted, { views: 700, engagement: 35 }, 7).verdict, 'behind', 'by day 7 the whole week is due');
    assert.equal(judge(predicted, null, 8).verdict, 'unmeasured', 'no numbers is not a bad post');
    assert.equal(judge(predicted, null, 3).verdict, 'pending');
  });

  test('findings say what worked in words, and best times need a clear winner', () => {
    const model = buildModel(history(), TARGETS);
    const lines = findings(model);
    assert.ok(lines.some((line) => line.text.startsWith('Instagram reels:') && line.direction === 'up'));
    assert.ok(lines.some((line) => line.text.startsWith('posts from Google searches:') && line.direction === 'down'));
    assert.equal(bestTimes(model).instagram.time, '19:00');
  });

  test('the scoreboard holds day-2 posts to the share of their week', () => {
    const board = scoreboard([
      { verdict: 'behind', predicted: { views: 1000, engagement: 50 }, early: { views: 100, engagement: 5 } },
      { verdict: 'ahead', predicted: { views: 1000, engagement: 50 }, final: { views: 2000, engagement: 90 } },
      { verdict: 'pending', predicted: { views: 1000 } },
    ]);
    assert.equal(board.judged, 2);
    assert.equal(board.pending, 1);
    assert.equal(board.predictedViews, 700 + 1000);
    assert.equal(board.actualViews, 2100);
  });
});

describe('posting rhythm per channel', () => {
  test('the brand profile accepts posts a week per channel and drops zeros', () => {
    const prefs = parseContentPreferences({ postsPerPlatform: { instagram: 7, blog: 1, facebook: 0 } });
    assert.deepEqual(prefs.postsPerPlatform, { instagram: 7, blog: 1 });
    assert.throws(() => parseContentPreferences({ postsPerPlatform: { myspace: 2 } }), /unknown platform/);
    assert.throws(() => parseContentPreferences({ postsPerPlatform: { instagram: 40 } }), /0 to 21/);
  });

  test('cadenceOf: per channel wins over the single total', () => {
    assert.deepEqual(cadenceOf({ postsPerPlatform: { instagram: 7, blog: 1 } }), { cadence: { instagram: 7, blog: 1 }, perWeek: 8, platforms: ['instagram', 'blog'] });
    assert.deepEqual(cadenceOf({ platforms: ['linkedin'], postsPerWeek: 4 }), { cadence: null, perWeek: 4, platforms: ['linkedin'] });
    assert.equal(cadenceOf({}).perWeek, 3);
  });

  test('daily Instagram gets a post every day, and two thrice-weekly channels share no day', () => {
    const daily = cadenceSlots({ start: '2026-10-26', weeks: 1, cadence: { instagram: 7 } });
    assert.equal(new Set(daily.map((slot) => slot.date)).size, 7);
    const two = cadenceSlots({ start: '2026-10-26', weeks: 1, cadence: { facebook: 3, linkedin: 3 } });
    const days = (platform) => two.filter((slot) => slot.platform === platform).map((slot) => slot.date);
    assert.equal(days('facebook').filter((date) => days('linkedin').includes(date)).length, 0);
  });

  test('an idea for a full channel moves to one with room, with a format that channel takes; learned times are used', () => {
    const ideas = [
      { platform: 'blog', format: 'article' },
      { platform: 'blog', format: 'article' },
      { platform: 'instagram', format: 'reel' },
    ];
    const { items, unscheduled, empty } = scheduleIdeas(ideas, { start: '2026-10-26', weeks: 1, cadence: { blog: 1, instagram: 2 }, times: { instagram: '20:00' } });
    assert.equal(unscheduled.length, 0);
    assert.equal(empty, 0);
    const moved = items.find((item) => item.moved);
    assert.equal(moved.platform, 'instagram');
    assert.notEqual(moved.format, 'article');
    assert.ok(items.filter((item) => item.platform === 'instagram').every((item) => item.time === '20:00'));
    assert.equal(items.find((item) => item.platform === 'blog').time, '10:00');
  });

  test('the evidence planner fills each channel to its count', () => {
    const opportunities = Array.from({ length: 8 }, (_v, index) => ({ id: `o${index}`, source: index % 2 ? 'trend' : 'search', sources: [], title: `topic ${index}`, score: 80 - index, reasons: ['x'] }));
    const plan = evidencePlan({ opportunities, platforms: ['instagram', 'blog'], formats: [], period: { start: '2026-10-26', end: '2026-11-01' }, count: 8, perPlatform: { instagram: 7, blog: 1 } });
    const count = (platform) => plan.ideas.filter((idea) => idea.platform === platform).length;
    assert.equal(count('instagram'), 7);
    assert.equal(count('blog'), 1);
  });
});

describe('research ranks evidence by what our posts from it got', () => {
  test('a source that keeps missing sinks, and says why', () => {
    const signals = { search: { available: true, topNonBrandQueries: [{ query: 'dog cover cost', impressions: 500, clicks: 10, position: 8 }], strikingDistance: [] } };
    const plain = rankOpportunities(signals).opportunities[0];
    const learned = rankOpportunities(signals, { sourceLifts: { search: { lift: 0.6, raw: 0.4, sample: 5 } } }).opportunities[0];
    assert.ok(learned.score < plain.score);
    assert.ok(learned.reasons.some((reason) => /40% of our typical/.test(reason)));
  });
});

describe('what the loop may change', () => {
  const model = buildModel(history(), TARGETS);
  const today = '2026-10-19';
  const item = (overrides = {}) => ({
    id: randomUUID(),
    planId: 'p1',
    planStatus: 'accepted',
    scheduledDate: '2026-10-22',
    scheduledTime: '09:00',
    platform: 'instagram',
    format: 'carousel',
    status: 'planned',
    title: 'Vet bills explained',
    content: null,
    idea: { id: 'i', source: 'search', origin: 'ai', score: 60, opportunityId: 'o-old' },
    ...overrides,
  });
  const formatsFor = () => ['post', 'carousel', 'reel', 'story'];

  test('editability: past days, archived plans and pieces that have gone out are never touched', () => {
    assert.deepEqual(editability(item(), today), { retime: true, rework: true });
    assert.deepEqual(editability(item({ scheduledDate: today }), today), { retime: false, rework: false });
    assert.deepEqual(editability(item({ planStatus: 'archived' }), today), { retime: false, rework: false });
    assert.deepEqual(editability(item({ content: { status: 'pending_approval' } }), today), { retime: true, rework: false });
    assert.deepEqual(editability(item({ content: { status: 'scheduled' } }), today), { retime: false, rework: false });
    assert.deepEqual(editability(item({ content: { status: 'failed' } }), today), { retime: true, rework: true });
  });

  test('a weak post gets a stronger topic, a better format and the audience’s hour, each with a reason', () => {
    const opportunities = [{ id: 'o-new', source: 'trend', title: 'Diwali travel with pets', score: 70, reasons: ['rising in searches'] }];
    const changes = proposeChanges({ items: [item()], model, today, formatsFor, opportunities });
    const types = changes.map((change) => change.type);
    assert.deepEqual(types, ['topic', 'format', 'time']);
    assert.equal(changes[0].to.opportunity.id, 'o-new');
    assert.match(changes[0].why, /Google searches/);
    assert.equal(changes[1].to.format, 'reel');
    assert.equal(changes[2].to.time, '19:00');
    assert.ok(changes.every((change) => change.why.length > 20));
  });

  test('a person’s own idea keeps its topic, and a written piece keeps its format', () => {
    const opportunities = [{ id: 'o-new', source: 'trend', title: 'Diwali travel with pets', score: 70, reasons: ['x'] }];
    const manual = proposeChanges({ items: [item({ idea: { id: 'i', source: 'search', origin: 'manual', score: 60 } })], model, today, formatsFor, opportunities });
    assert.ok(!manual.some((change) => change.type === 'topic'));
    const written = proposeChanges({ items: [item({ content: { id: 'c', status: 'pending_approval' } })], model, today, formatsFor, opportunities });
    assert.deepEqual(written.map((change) => change.type), ['time'], 'only its time moves: time is not in the approval hash');
  });

  test('a post behind its prediction gets one second take on the next free day, in the best format', () => {
    const plans = [{ id: 'p1', status: 'accepted', periodStart: '2026-10-19', periodEnd: '2026-10-25' }];
    const behind = [{ forecastId: 'f1', title: 'Pet cover myths', platform: 'instagram', format: 'carousel', ratio: 0.3, ageDays: 2, score: 72 }];
    const busy = [item({ scheduledDate: '2026-10-20', scheduledTime: '19:00', format: 'reel', idea: null })];
    const [recovery] = proposeChanges({ items: busy, model, today, formatsFor, behind, plans, platforms: ['instagram'] }).filter((change) => change.type === 'recovery');
    assert.equal(recovery.to.date, '2026-10-21', 'the 20th already has an Instagram post');
    assert.equal(recovery.to.format, 'reel');
    assert.match(recovery.why, /30% of its prediction/);

    const weakTopic = proposeChanges({ items: [], model, today, formatsFor, behind: [{ ...behind[0], score: 30 }], plans });
    assert.equal(weakTopic.length, 0, 'a topic the research rated low is not worth a second take');
  });

  test('nextFreeDay stays inside open plans', () => {
    assert.equal(nextFreeDay({ plans: [{ id: 'p', status: 'archived', periodStart: '2026-10-19', periodEnd: '2026-10-25' }], booked: new Set(), platform: 'x', today }), null);
  });
});

describe('the loop, end to end (memory store, no model)', () => {
  const provider = config.ai.provider;
  before(() => {
    // A test must never spend: an unknown provider keeps every AI step off
    config.ai.provider = 'none-in-tests';
  });
  after(() => {
    config.ai.provider = provider;
  });

  const site = { id: randomUUID(), domain: 'example.com', name: 'Acme', categories: [] };
  const actor = { type: 'agent', name: 'learning-agent' };

  test('judges posts, learns, re-plans the post ahead, and adds a second take', async () => {
    const now = new Date();
    const today = todayIn('Asia/Kolkata', now);
    const ago = (days) => new Date(now.getTime() - days * 86_400_000).toISOString();

    // Today's research, so the loop reuses it rather than buying any
    await planningStore.researchRuns.insert({
      siteId: site.id,
      status: 'done',
      includeTrends: true,
      opportunityCount: 1,
      opportunities: [{ id: 'o-trend', source: 'trend', sources: ['trend'], title: 'Monsoon paw care', score: 75, reasons: ['rising'], timing: null }],
      finishedAt: now.toISOString(),
    });

    const plan = await planningStore.plans.insert({ siteId: site.id, periodStart: addDays(today, -10), periodEnd: addDays(today, 6), status: 'accepted', warnings: [], source: 'ai' });
    // Seven measured posts: reels at 19:00 beat carousels at 09:00 three to one
    const measured = [
      ['reel', '19:00', 3000], ['reel', '19:00', 3300], ['reel', '19:00', 2700], ['reel', '19:00', 3100],
      ['carousel', '09:00', 1000], ['carousel', '09:00', 900], ['carousel', '09:00', 1100],
    ];
    for (const [format, time, views] of measured) {
      const piece = await contentStore.items.insert({ siteId: site.id, platform: 'instagram', format, title: `${format} ${views}`, text: 'Why it matters?', status: 'published', scheduledTime: time, publishedAt: ago(10) });
      await metricsStore.postMetrics.insert({ siteId: site.id, contentId: piece.id, platform: 'instagram', views, likes: views / 20, comments: 0, shares: 0, measuredAt: ago(1) });
    }

    // A post out two and a half days, far behind its prediction, on a well-rated topic
    const idea = await planningStore.ideas.insert({ siteId: site.id, planId: plan.id, title: 'Pet cover myths', platform: 'instagram', format: 'carousel', status: 'done', source: 'ai', opportunity: { id: 'o-myth', source: 'gap', score: 70, title: 'pet cover myths' } });
    const outItem = await planningStore.items.insert({ siteId: site.id, planId: plan.id, ideaId: idea.id, scheduledDate: addDays(today, -3), scheduledTime: '09:00', platform: 'instagram', format: 'carousel', title: 'Pet cover myths', status: 'planned' });
    const outPiece = await contentStore.items.insert({ siteId: site.id, planItemId: outItem.id, ideaId: idea.id, platform: 'instagram', format: 'carousel', title: 'Pet cover myths', text: 'Myths.', status: 'published', scheduledTime: '09:00', publishedAt: ago(2.5) });
    await metricsStore.postMetrics.insert({ siteId: site.id, contentId: outPiece.id, platform: 'instagram', views: 100, likes: 2, measuredAt: ago(0.1) });
    await learningStore.forecasts.insert({ siteId: site.id, planId: plan.id, planItemId: outItem.id, platform: 'instagram', format: 'carousel', scheduledDate: outItem.scheduledDate, predicted: { views: 1500, engagement: 75 }, verdict: 'pending' });

    // A post ahead, nothing written yet: a carousel at 09:00
    const nextIdea = await planningStore.ideas.insert({ siteId: site.id, planId: plan.id, title: 'Vet bills explained', platform: 'instagram', format: 'carousel', status: 'planned', source: 'ai', opportunity: { id: 'o-vet', source: 'search', score: 60, title: 'vet bills' } });
    const ahead = await planningStore.items.insert({ siteId: site.id, planId: plan.id, ideaId: nextIdea.id, scheduledDate: addDays(today, 4), scheduledTime: '09:00', platform: 'instagram', format: 'carousel', title: 'Vet bills explained', status: 'planned' });

    const run = await runLearning(site, { actor, includeTrends: true, now });

    assert.equal(run.status, 'done');
    assert.match(run.summary, /used today’s research/);
    const [check] = run.checks;
    assert.equal(check.verdict, 'behind');
    assert.equal(check.stage, 'early');

    const moved = await planningStore.items.get(site.id, ahead.id);
    assert.equal(moved.format, 'reel', 'the weak format was swapped for the one that works');
    assert.equal(moved.scheduledTime, '19:00', 'and moved to the hour the audience responds to');

    const recovery = run.changes.find((change) => change.type === 'recovery');
    assert.ok(recovery, 'a second take was added');
    const added = await planningStore.items.get(site.id, recovery.itemId);
    assert.equal(added.platform, 'instagram');
    assert.ok(added.scheduledDate > today);
    const original = (await learningStore.forecasts.find({ siteId: site.id, planItemId: outItem.id }))[0];
    assert.equal(original.acted.type, 'recovery', 'a post gets one second take, not one a day');
    assert.ok(original.frozenAt, 'a published post’s prediction is frozen');

    // Every post ahead has a prediction now, the new one included
    const forecastIds = new Set((await learningStore.forecasts.find({ siteId: site.id })).map((row) => row.planItemId));
    assert.ok(forecastIds.has(ahead.id) && forecastIds.has(added.id));

    const again = await runLearning(site, { actor, includeTrends: true, now });
    assert.ok(!again.changes.some((change) => change.type === 'recovery'), 'the same post is not recovered twice');

    const view = await getLearning(site, { now });
    assert.equal(view.scoreboard.behind, 1);
    assert.ok(view.target.posts >= 2);
    assert.ok(view.findings.length > 0);
    assert.equal(view.bestTimes.instagram.time, '19:00');
    assert.equal(view.runs.length, 2);
  });
});
