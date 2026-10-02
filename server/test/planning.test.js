import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { rankOpportunities } from '../src/services/marketing/research/opportunities.js';
import { ruleDate, tagsFor, upcomingMoments, vocabularyOf } from '../src/services/marketing/research/seasonal.js';
import { retrievedHosts, verifyTrends } from '../src/services/marketing/research/trends.js';
import { todayIn } from '../src/services/marketing/research/index.js';
import { cleanPlan, evidencePlan } from '../src/services/marketing/planning/planner.js';
import { dayOffsets, formatFor, mondayOf, scheduleIdeas, slotDates } from '../src/services/marketing/planning/schedule.js';
import { parseItemInput, parsePlanRequest } from '../src/services/marketing/planning/inputs.js';
import {
  createIdea,
  deletePlan,
  generatePlan,
  getPlan,
  removeItem,
  stillAhead,
  updateItem,
  updatePlan,
} from '../src/services/marketing/planning/index.js';
import { defineTable } from '../src/store/tableStore.js';
import { planningStore } from '../src/store/planningStore.js';

/** Marketing agent, phase 2: research and planning. */

describe('table store', () => {
  const table = defineTable({
    table: 't',
    fields: {
      id: { column: 'id' },
      siteId: { column: 'site_id' },
      day: { column: 'day', type: 'date' },
      at: { column: 'at', type: 'datetime' },
      data: { column: 'data', type: 'json', fallback: [] },
      on: { column: 'on_flag', type: 'bool' },
      createdAt: { column: 'created_at', type: 'datetime' },
    },
  });

  test('round-trips every type the way MySQL would, with no time-zone drift', async () => {
    const store = table.memory();
    const row = await store.insert({ siteId: 's', day: '2026-10-05T10:00:00Z', at: '2026-10-02T06:00:00.000Z', data: { a: 1 }, on: 1 });
    assert.ok(row.id && row.createdAt);
    assert.equal(row.day, '2026-10-05');
    assert.equal(row.at, '2026-10-02T06:00:00.000Z');
    assert.deepEqual(row.data, { a: 1 });
    assert.equal(row.on, true);
  });

  test('filters by equality, lists, null and a range, and is scoped by site', async () => {
    const store = table.memory();
    for (const day of ['2026-10-01', '2026-10-05', '2026-10-09']) await store.insert({ siteId: 's', day });
    await store.insert({ siteId: 'other', day: '2026-10-05' });
    assert.equal((await store.find({ siteId: 's' }, { range: { field: 'day', from: '2026-10-02', to: '2026-10-08' } })).length, 1);
    const [row] = await store.find({ siteId: 'other' });
    assert.equal(await store.get('s', row.id), null, 'another site cannot read it');
    assert.equal(await store.update('s', row.id, { day: '2026-01-01' }), null, 'or change it');
    assert.equal(await store.removeWhere({ siteId: 's' }), 3);
  });

  test('a spec without id and siteId is refused', () => {
    assert.throws(() => defineTable({ table: 'x', fields: { id: { column: 'id' } } }), /siteId/);
  });
});

describe('seasonal calendar', () => {
  test('resolves rule-based dates', () => {
    assert.equal(ruleDate(2026, { month: 5, weekday: 0, nth: 2 }), '2026-05-10'); // Mother's Day
    assert.equal(ruleDate(2026, { month: 11, weekday: 4, nth: 4, offsetDays: 1 }), '2026-11-27'); // Black Friday
  });

  test('matches moments to the business by its own vocabulary, not by industry code', () => {
    const pet = tagsFor(vocabularyOf({ industry: 'Insurance broker', categories: ['Pet', 'Motor'] }));
    const regtech = tagsFor(vocabularyOf({ industry: 'Developer API', categories: ['KYC', 'Verification'] }));
    assert.ok(pet.includes('pet') && pet.includes('insurance') && pet.includes('motor'));
    assert.ok(regtech.includes('compliance') && !regtech.includes('pet'));

    const petMoments = upcomingMoments({ from: '2026-08-01', days: 40, tags: pet, market: 'IN' });
    const regMoments = upcomingMoments({ from: '2026-08-01', days: 40, tags: regtech, market: 'IN' });
    assert.ok(petMoments.some((m) => m.name === 'International Dog Day' && m.relevance === 'direct'));
    assert.ok(!regMoments.some((m) => m.name === 'International Dog Day'));
    // A general moment is offered to everyone, marked as such
    assert.ok(regMoments.some((m) => m.name === 'Independence Day' && m.relevance === 'general'));
  });

  test('India-only moments stay out of other markets, and a season wrapping the year end is found in January', () => {
    assert.ok(!upcomingMoments({ from: '2026-08-01', days: 30, tags: [], market: 'US' }).some((m) => m.name === 'Independence Day'));
    const january = upcomingMoments({ from: '2027-01-02', days: 10, tags: ['travel'], market: 'GB' });
    assert.ok(january.some((m) => m.name === 'Year-end holidays' && m.date === '2027-01-02'));
  });
});

describe('opportunity ranking', () => {
  const signals = {
    search: {
      available: true,
      topNonBrandQueries: [
        { query: 'compare dog insurance', impressions: 200, clicks: 3, position: 11 },
        { query: 'car insurance renewal', impressions: 50, clicks: 1, position: 25 },
      ],
      strikingDistance: [{ query: 'compare dog insurance', estimatedGain: 12 }],
    },
    visibility: { available: true, lost: ['is pet insurance worth it'], nearMisses: [] },
    gaps: { available: true, top: [{ kind: 'page', title: 'Add a Pricing page', priority: 80, reasons: ['4 competitors have one'] }] },
    moments: [{ id: 'dog-day-2026', name: 'International Dog Day', kind: 'day', date: '2026-08-26', daysAway: 10, relevance: 'direct', matched: ['pet'] }],
    trends: { available: true, items: [{ topic: 'Compare dog insurance', whyNow: 'New IRDAI rules', momentum: 'rising', sources: [] }], events: [] },
    performance: { published: [{ title: 'Pet insurance guide', slug: 'guide', status: 'live', impressions: 40 }] },
  };

  test('ranks every source into one list, each with reasons', () => {
    const { opportunities } = rankOpportunities(signals);
    const sources = new Set(opportunities.flatMap((o) => o.sources));
    for (const source of ['striking', 'search', 'visibility', 'gap', 'season', 'trend', 'performance']) assert.ok(sources.has(source), source);
    assert.ok(opportunities.every((o) => o.reasons.length && o.id && o.score >= 0 && o.score <= 100));
    assert.deepEqual(opportunities.map((o) => o.score), [...opportunities.map((o) => o.score)].sort((a, b) => b - a));
  });

  test('one subject from two sources merges into one stronger opportunity', () => {
    const { opportunities } = rankOpportunities(signals);
    const merged = opportunities.filter((o) => o.title.toLowerCase() === 'compare dog insurance');
    assert.equal(merged.length, 1);
    assert.deepEqual(merged[0].sources.sort(), ['striking', 'trend']);
  });

  test('the focus category tilts, avoided topics are excluded and listed, prioritised ones rise', () => {
    const stanceOf = (text) => (/dog|pet/i.test(text) ? 'on' : /car/i.test(text) ? 'off' : 'neutral');
    const base = rankOpportunities(signals);
    const tilted = rankOpportunities(signals, { stanceOf, avoid: ['pricing page'], prioritize: ['is pet insurance worth it'] });
    const score = (list, title) => list.opportunities.find((o) => o.title === title)?.score;
    assert.ok(score(tilted, 'car insurance renewal') < score(base, 'car insurance renewal'));
    assert.ok(!tilted.opportunities.some((o) => o.title === 'Add a Pricing page'));
    assert.deepEqual(tilted.excluded.map((e) => e.title), ['Add a Pricing page']);
    assert.ok(score(tilted, 'is pet insurance worth it') > score(base, 'is pet insurance worth it'));
    // A reason the source already gave is not repeated
    const gapSignals = { gaps: { available: true, top: [{ kind: 'topic', title: 'dog cover', priority: 50, reasons: ['in your focus category (Pet)'] }] } };
    const [gap] = rankOpportunities(gapSignals, { stanceOf: () => 'on' }).opportunities;
    assert.equal(gap.reasons.filter((reason) => /focus category/i.test(reason)).length, 1);
  });
});

describe('trend verification', () => {
  const hosts = retrievedHosts([{ url: 'https://www.irdai.gov.in/news/1' }, 'https://economictimes.com/a']);
  const window = { from: '2026-10-02', days: 56, categories: ['Pet'] };

  test('keeps a trend only when it cites a page the engine actually retrieved', () => {
    const { items, dropped } = verifyTrends(
      {
        trends: [
          { topic: 'New claim rules', whyNow: 'x', momentum: 'Rising', category: 'pet', questions: ['q'], sources: [{ title: 'IRDAI', url: 'https://irdai.gov.in/news/1' }] },
          { topic: 'Invented trend', whyNow: 'y', momentum: 'rising', category: '', questions: [], sources: [{ title: 'Made up', url: 'https://nowhere.example/x' }] },
          { topic: 'No source', whyNow: 'z', momentum: 'steady', category: '', questions: [], sources: [] },
        ],
        events: [],
      },
      hosts,
      window,
    );
    assert.deepEqual(items.map((item) => item.topic), ['New claim rules']);
    assert.equal(items[0].momentum, 'rising');
    assert.equal(items[0].category, 'Pet');
    assert.deepEqual(dropped.map((d) => d.reason), ['its sources were not among the pages the engine read', 'it cited no source']);
  });

  test('keeps a dated event only inside the window asked about', () => {
    const source = { title: 'ET', url: 'https://economictimes.com/a' };
    const { events } = verifyTrends(
      {
        trends: [],
        events: [
          { name: 'Diwali', date: '2026-11-08', why: 'festive buying', source },
          { name: 'Last year', date: '2025-11-01', why: 'old', source },
          { name: 'Bad date', date: 'soon', why: '?', source },
        ],
      },
      hosts,
      window,
    );
    assert.deepEqual(events.map((event) => event.name), ['Diwali']);
    assert.equal(events[0].daysAway, 37);
  });
});

describe('scheduling', () => {
  test('spreads a cadence across the week', () => {
    assert.deepEqual(dayOffsets(3), [0, 2, 4]);
    assert.deepEqual(dayOffsets(5), [0, 1, 2, 3, 4]);
    assert.equal(slotDates({ start: '2026-10-05', weeks: 2, postsPerWeek: 3 }).length, 6);
    assert.equal(mondayOf('2026-10-08'), '2026-10-05');
    assert.equal(mondayOf('2026-10-05'), '2026-10-05');
  });

  test('keeps a format the platform can carry', () => {
    assert.equal(formatFor('youtube', 'carousel'), 'short');
    assert.equal(formatFor('instagram', 'reel'), 'reel');
    assert.equal(formatFor('linkedin', null, ['carousel']), 'carousel');
  });

  test('places a dated idea in the run-up, high priority first, and returns what did not fit', () => {
    const ideas = [
      { platform: 'linkedin', format: 'post', priority: 'low' },
      { platform: 'instagram', format: 'reel', priority: 'medium', preferredDate: '2026-10-09' },
      { platform: 'blog', format: 'article', priority: 'high' },
      { platform: 'linkedin', format: 'post', priority: 'low' },
    ];
    const { items, unscheduled } = scheduleIdeas(ideas, { start: '2026-10-05', weeks: 1, postsPerWeek: 3 });
    assert.equal(items.length, 3);
    assert.deepEqual(unscheduled, [3]);
    assert.equal(items.find((item) => item.ideaIndex === 1).date, '2026-10-09', 'the Friday slot, on the day');
    assert.equal(items.find((item) => item.ideaIndex === 2).date, '2026-10-05', 'high priority takes the first slot');
    assert.equal(items.find((item) => item.ideaIndex === 1).time, '19:00');
  });
});

describe('planner output checks', () => {
  const opportunities = [
    { id: 'o1', source: 'search', sources: ['search'], title: 'compare dog insurance', score: 70, reasons: ['200 impressions'], timing: null },
    { id: 'o2', source: 'season', sources: ['season'], title: 'International Dog Day', score: 60, reasons: ['26 Aug'], timing: { date: '2026-10-08' } },
  ];
  const ctx = {
    opportunities,
    platforms: ['instagram', 'blog'],
    formats: ['reel'],
    personas: [{ id: 'p1', name: 'New pet parent' }],
    offerings: [{ id: 'f1', name: 'Dog cover' }],
    period: { start: '2026-10-05', end: '2026-10-11' },
    count: 3,
    taken: ['Already written'],
  };

  test('drops ideas with no evidence or that repeat earlier work, and corrects platforms and formats', () => {
    const out = cleanPlan(
      {
        summary: 'A week on dogs.',
        campaigns: [
          { name: 'Dog month', objective: 'Leads', offering: 'dog cover', persona: 'new pet parent', rationale: 'x' },
          { name: 'Unused', objective: '', offering: '', persona: '', rationale: '' },
        ],
        ideas: [
          { title: 'Dog cover compared', angle: 'a', platform: 'tiktok', format: 'dance', opportunityId: 'o1', campaign: 'dog month', persona: 'New pet parent', offering: 'Dog cover', cta: '', rationale: '', priority: 'urgent', preferredDate: '' },
          { title: 'Made up', angle: '', platform: 'blog', format: 'article', opportunityId: 'nope', campaign: '', persona: '', offering: '', cta: '', rationale: '', priority: 'high', preferredDate: '' },
          { title: 'Already written', angle: '', platform: 'blog', format: 'article', opportunityId: 'o1', campaign: '', persona: '', offering: '', cta: '', rationale: '', priority: 'high', preferredDate: '' },
          { title: 'Dog Day tips', angle: '', platform: 'instagram', format: 'reel', opportunityId: 'o2', campaign: '', persona: '', offering: '', cta: '', rationale: '', priority: 'medium', preferredDate: '' },
        ],
      },
      ctx,
    );
    assert.deepEqual(out.ideas.map((idea) => idea.title), ['Dog cover compared', 'Dog Day tips']);
    assert.equal(out.dropped.length, 2);
    const [first, second] = out.ideas;
    assert.ok(ctx.platforms.includes(first.platform));
    assert.equal(first.personaId, 'p1');
    assert.equal(first.offeringId, 'f1');
    assert.equal(first.priority, 'high', 'an invalid priority falls back to the evidence score');
    assert.equal(first.opportunity.id, 'o1');
    assert.equal(second.preferredDate, '2026-10-08', 'a dated opportunity carries its date');
    assert.deepEqual(out.campaigns.map((c) => c.name), ['Dog month'], 'a campaign no idea joined is dropped');
    assert.equal(first.campaignIndex, 0);
  });

  test('without a model, the evidence still makes a plan', () => {
    const out = evidencePlan(ctx);
    assert.equal(out.ideas.length, 2);
    assert.equal(out.ideas[0].platform, 'blog', 'a search opportunity suits long form');
    assert.equal(out.ideas[1].platform, 'instagram');
    assert.ok(out.ideas.every((idea) => idea.angle && idea.rationale && idea.opportunity));
  });
});

describe('moments already past', () => {
  test('a moment over before the plan starts never reaches the planner; a season counts to its last day', () => {
    const opportunities = [
      { id: 'a', title: 'World Animal Day', timing: { date: '2026-10-04', endDate: null } },
      { id: 'b', title: 'Festive season', timing: { date: '2026-10-02', endDate: '2026-11-20' } },
      { id: 'c', title: 'compare dog insurance', timing: null },
      { id: 'd', title: 'World Mental Health Day', timing: { date: '2026-10-10', endDate: null } },
    ];
    assert.deepEqual(stillAhead(opportunities, '2026-10-05').map((o) => o.id), ['b', 'c', 'd']);
  });
});

describe('plan requests', () => {
  test('a plan starts on a Monday, by default the next one, never in the past', () => {
    assert.equal(parsePlanRequest({}, '2026-10-07').start, '2026-10-12');
    assert.equal(parsePlanRequest({}, '2026-10-05').start, '2026-10-05');
    assert.equal(parsePlanRequest({ weekStart: '2026-10-21', weeks: 2 }, '2026-10-07').start, '2026-10-19');
    assert.throws(() => parsePlanRequest({ weekStart: '2026-09-01' }, '2026-10-07'), /already passed/);
    assert.throws(() => parsePlanRequest({ weeks: 9 }, '2026-10-07'), /weeks/);
  });

  test('an item keeps a format its platform can carry', () => {
    assert.deepEqual(
      parseItemInput({ title: 'x', scheduledDate: '2026-10-05', scheduledTime: '19:00', platform: 'youtube' }),
      { title: 'x', scheduledDate: '2026-10-05', scheduledTime: '19:00', platform: 'youtube', format: 'video', notes: null, status: 'planned' },
    );
    assert.throws(() => parseItemInput({ title: 'x', scheduledDate: '2026-10-05', platform: 'youtube', format: 'carousel' }), /format/);
    assert.throws(() => parseItemInput({ title: 'x', scheduledDate: '2026-10-05', scheduledTime: '7pm', platform: 'x' }), /24-hour/);
  });
});

describe('planning service (no model, fixed research)', () => {
  const provider = config.ai.provider;
  before(() => {
    // No network in tests: an unknown provider makes the planner use the evidence path
    config.ai.provider = 'none-in-tests';
  });
  after(() => {
    config.ai.provider = provider;
  });

  const actor = { type: 'user', id: 'u1', username: 'dev2' };
  const site = { id: randomUUID(), domain: 'example.com', name: 'Acme', categories: ['Pet'] };

  async function seedResearch() {
    return planningStore.researchRuns.insert({
      siteId: site.id,
      status: 'done',
      includeTrends: false,
      opportunityCount: 4,
      opportunities: ['dog cover cost', 'cat cover cost', 'pet claim steps', 'vet bills'].map((title, index) => ({
        id: `o${index}`,
        source: 'search',
        sources: ['search'],
        title,
        score: 80 - index * 10,
        reasons: ['evidence'],
        timing: null,
      })),
      finishedAt: new Date().toISOString(),
    });
  }

  test('generates a draft plan, schedules backlog ideas first, and keeps work when things are removed', async () => {
    const run = await seedResearch();
    const manual = await createIdea(site, { title: 'Founder story', platform: 'linkedin' }, actor);
    const weekStart = mondayOf(todayIn('Asia/Kolkata'));
    const { plan, items, ideas } = await generatePlan(site, { weekStart, researchRunId: run.id }, actor);

    assert.equal(plan.status, 'draft');
    assert.equal(plan.source, 'evidence');
    assert.equal(items.length, 3, 'three posts a week by default');
    assert.ok(ideas.some((idea) => idea.id === manual.id && idea.status === 'planned'), 'the backlog idea was scheduled');
    assert.ok(items.every((item) => item.timezone === 'Asia/Kolkata' && /^\d\d:\d\d$/.test(item.scheduledTime)));

    // A second plan for the same week is refused unless it replaces the draft
    await assert.rejects(generatePlan(site, { weekStart, researchRunId: run.id }, actor), /already covers/);

    // Removing an item sends its idea back to the backlog
    const victim = items.find((item) => item.ideaId === manual.id);
    await removeItem(site, plan.id, victim.id, actor);
    const after = await getPlan(site, plan.id);
    assert.equal(after.items.length, 2);

    // Moving an item and renaming it keeps the idea in step
    const moved = await updateItem(site, plan.id, after.items[0].id, { scheduledDate: weekStart, title: 'Renamed' }, actor);
    assert.equal(moved.title, 'Renamed');
    assert.ok((await getPlan(site, plan.id)).ideas.some((idea) => idea.title === 'Renamed'));

    // Accepted plans cannot be deleted or overwritten
    await updatePlan(site, plan.id, { status: 'accepted' }, actor);
    await assert.rejects(deletePlan(site, plan.id, actor), /Reopen/);
    await assert.rejects(generatePlan(site, { weekStart, researchRunId: run.id, replace: true }, actor), /accepted plan/);

    // Reopened, it can be replaced; the old one is archived, not lost
    await updatePlan(site, plan.id, { status: 'draft' }, actor);
    const replacement = await generatePlan(site, { weekStart, researchRunId: run.id, replace: true }, actor);
    assert.notEqual(replacement.plan.id, plan.id);
    assert.equal((await planningStore.plans.get(site.id, plan.id)).status, 'archived');
  });
});
