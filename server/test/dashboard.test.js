import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, test } from 'node:test';
import { getDashboard, saveNumbers, saveTargets } from '../src/services/marketing/dashboard/index.js';
import { buildDashboard, cleanTargets, DEFAULT_TARGETS, latestByPlatform, monetisation, percentOf, postsAgainstTarget, weekSummary } from '../src/services/marketing/dashboard/metrics.js';
import { contentStore } from '../src/store/contentStore.js';

/** Marketing M6 part 2: the dashboard. */

const day = (offset, now = new Date('2026-10-05T12:00:00Z')) => new Date(now.getTime() + offset * 86_400_000).toISOString().slice(0, 10);

describe('dashboard arithmetic', () => {
  test('targets: whole numbers above zero, defaults filled in', () => {
    assert.deepEqual(cleanTargets({ followers: '1,20,000' }).targets, { ...DEFAULT_TARGETS, followers: 120000 });
    assert.match(cleanTargets({ likesPerPost: 0 }).error, /above zero/);
    assert.match(cleanTargets({ viewsPerPost: 'lots' }).error, /whole number/);
    assert.equal(percentOf(250, 1000), 25);
    assert.equal(percentOf(null, 1000), 0);
  });

  test('the latest snapshot per platform, with a followers trend', () => {
    const rows = [
      { platform: 'instagram', metricDate: day(-20), followers: 1000, views: 4000, source: 'n8n' },
      { platform: 'instagram', metricDate: day(-1), followers: 1240, views: 5300, source: 'n8n' },
      { platform: 'instagram', metricDate: day(-90), followers: 600, source: 'manual' },
      { platform: 'youtube', metricDate: day(-2), followers: 300, extra: { watchHours12m: 900 }, source: 'manual' },
    ];
    const platforms = latestByPlatform(rows, { now: new Date('2026-10-05T12:00:00Z') });
    assert.deepEqual(platforms.map((row) => row.platform), ['instagram', 'youtube']);
    assert.equal(platforms[0].followers, 1240);
    assert.equal(platforms[0].trend.length, 2, 'the 90-day-old row is outside the 30-day trend');
    assert.equal(platforms[0].followersChange, 240);
    assert.equal(platforms[1].extra.watchHours12m, 900);
  });

  test('monetisation cards follow the published thresholds', () => {
    const cards = monetisation([
      { platform: 'youtube', followers: 1200, extra: { watchHours12m: 4100 } },
      { platform: 'instagram', followers: 800 },
    ]);
    assert.equal(cards[0].eligible, true);
    assert.equal(cards[0].bars[0].target, 1000);
    assert.equal(cards[1].eligible, false);
    assert.equal(cards[1].bars[0].value, 800);
  });

  test('posts against target: videos are also judged on watch minutes', () => {
    const targets = { ...DEFAULT_TARGETS, viewsPerPost: 100, likesPerPost: 10, watchMinutesPerVideo: 30 };
    const rows = postsAgainstTarget(
      [
        { id: 'a', title: 'Post', platform: 'linkedin', format: 'post', publishedAt: day(-3) },
        { id: 'b', title: 'Reel', platform: 'instagram', format: 'reel', publishedAt: day(-1) },
        { id: 'c', title: 'Unmeasured', platform: 'facebook', format: 'post', publishedAt: day(-2) },
      ],
      [
        { contentId: 'a', views: 150, likes: 12 },
        { contentId: 'b', views: 500, likes: 40, watchMinutes: 10 },
      ],
      targets,
    );
    assert.deepEqual(rows.map((row) => [row.id, row.hit, row.measured]), [
      ['b', false, true],
      ['c', false, false],
      ['a', true, true],
    ]);
    assert.equal(rows[0].checks.length, 3);
  });

  test('this week counts what went out in the last 7 days, per platform', () => {
    const now = new Date('2026-10-05T12:00:00Z');
    const week = weekSummary([{ platform: 'linkedin', publishedAt: day(-2) }, { platform: 'linkedin', publishedAt: day(-6) }, { platform: 'instagram', publishedAt: day(-10) }], now);
    assert.deepEqual(week, { posts: 2, perPlatform: { linkedin: 2 } });
  });

  test('the whole dashboard, and the regulator caution', () => {
    const dashboard = buildDashboard({
      metrics: [{ platform: 'instagram', metricDate: day(-1), followers: 50_000, views: 9000 }, { platform: 'linkedin', metricDate: day(-1), followers: 10_000 }],
      regulator: 'IRDAI',
      now: new Date('2026-10-05T12:00:00Z'),
    });
    assert.equal(dashboard.kpis.followers.value, 60_000);
    assert.equal(dashboard.kpis.followers.percent, 60);
    assert.match(dashboard.monetisationCaution, /IRDAI/);
    assert.equal(buildDashboard({}).monetisationCaution, null);
  });
});

describe('dashboard service (memory stores)', () => {
  const site = { id: randomUUID(), domain: 'example.com' };
  const person = { type: 'user', id: 'u1', username: 'dev2' };

  test('typed-in numbers and targets show up, and a published piece gets its numbers', async () => {
    const piece = await contentStore.items.insert({
      siteId: site.id, platform: 'instagram', format: 'reel', title: 'Reel', body: {}, text: '', media: [], hashtags: [],
      status: 'published', approvalStatus: 'approved', version: 1, publishedAt: new Date().toISOString(), externalId: '1789',
    });
    await saveTargets(site, { followers: 20000, viewsPerPost: 200 }, person);
    await saveNumbers(site, { platforms: { instagram: { followers: 5000, views: 12000 }, youtube: { followers: 400, watchHours12m: 1500 } } }, person);
    await saveNumbers(site, { posts: [{ platform: 'instagram', contentId: piece.id, views: 300, likes: 60, watchMinutes: 90 }] }, person);
    await assert.rejects(saveTargets(site, { followers: -5 }, person), /above zero/);
    await assert.rejects(saveNumbers(site, {}, person), /Nothing to record/);

    const dashboard = await getDashboard(site);
    assert.equal(dashboard.targets.followers, 20000);
    assert.equal(dashboard.kpis.followers.value, 5400);
    assert.equal(dashboard.platforms.find((row) => row.platform === 'youtube').extra.watchHours12m, 1500);
    assert.equal(dashboard.posts[0].hit, true);
    assert.equal(dashboard.week.posts, 1);
  });
});
