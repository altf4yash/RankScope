/**
 * The marketing dashboard's arithmetic, as pure functions: targets, the latest numbers per platform,
 * progress, posts against target, this week's output, and monetisation readiness.
 *
 * Account numbers are snapshots: `followers` is the count on that day, and views, likes, comments,
 * shares and watch minutes are the platform's own **28-day totals** as reported on that day (what
 * Instagram, Facebook and YouTube insights show). The latest snapshot per platform is "now".
 */

export const DASHBOARD_PLATFORMS = ['facebook', 'instagram', 'linkedin', 'x', 'youtube', 'google_business'];

/** What a site starts with until someone edits its targets. 100,000 followers is the agreed goal. */
export const DEFAULT_TARGETS = Object.freeze({
  followers: 100_000, // across every platform
  viewsPerPost: 1_000,
  likesPerPost: 50,
  watchMinutesPerVideo: 60,
});

const VIDEO_FORMATS = new Set(['reel', 'short', 'video']);
const DAY_MS = 86_400_000;

const whole = (value) => {
  if (value == null || value === '') return null;
  const number = Number(String(value).replace(/,/g, ''));
  return Number.isFinite(number) && number >= 0 ? Math.round(number) : NaN;
};

/** Validates edited targets. Pure. Returns `{ targets }` or `{ error }`. */
export function cleanTargets(input = {}, current = DEFAULT_TARGETS) {
  const next = { ...DEFAULT_TARGETS, ...current };
  for (const key of Object.keys(DEFAULT_TARGETS)) {
    if (input[key] === undefined) continue;
    const value = whole(input[key]);
    if (value == null || Number.isNaN(value) || value < 1) return { error: `"${key}" must be a whole number above zero.` };
    if (value > 1_000_000_000) return { error: `"${key}" is too large.` };
    next[key] = value;
  }
  return { targets: next };
}

/** Percent of a target, 0–100+ (not capped: beating a target is worth seeing). Pure. */
export const percentOf = (value, target) => (value == null || !target ? 0 : Math.round((100 * value) / target));

/**
 * The latest snapshot per platform, and the followers trend over the last `days` days. Pure.
 *
 * @param {object[]} rows marketing_metrics rows
 */
export function latestByPlatform(rows, { now = new Date(), days = 30 } = {}) {
  const from = new Date(now.getTime() - days * DAY_MS).toISOString().slice(0, 10);
  const byPlatform = new Map();
  for (const row of rows) {
    const list = byPlatform.get(row.platform) ?? [];
    list.push(row);
    byPlatform.set(row.platform, list);
  }
  return [...byPlatform.entries()]
    .map(([platform, list]) => {
      const sorted = [...list].sort((a, b) => String(a.metricDate).localeCompare(String(b.metricDate)));
      const latest = sorted.at(-1);
      const trend = sorted.filter((row) => row.metricDate >= from && row.followers != null).map((row) => ({ date: row.metricDate, followers: row.followers }));
      const first = trend[0]?.followers ?? null;
      return {
        platform,
        asOf: latest.metricDate,
        source: latest.source,
        followers: latest.followers ?? null,
        views: latest.views ?? null,
        likes: latest.likes ?? null,
        comments: latest.comments ?? null,
        shares: latest.shares ?? null,
        watchMinutes: latest.watchMinutes ?? null,
        extra: latest.extra ?? {},
        trend,
        followersChange: first != null && latest.followers != null && trend.length > 1 ? latest.followers - first : null,
      };
    })
    .sort((a, b) => DASHBOARD_PLATFORMS.indexOf(a.platform) - DASHBOARD_PLATFORMS.indexOf(b.platform));
}

const sum = (rows, key) => {
  const values = rows.map((row) => row[key]).filter((value) => value != null);
  return values.length ? values.reduce((total, value) => total + value, 0) : null;
};

/**
 * Monetisation thresholds, from each platform's published programme rules (YouTube Partner Programme
 * and its earlier tier; Instagram Gifts and Subscriptions). Rules change: the screen says so.
 * Pure. Returns one card per platform that has numbers.
 */
export function monetisation(platforms) {
  const cards = [];
  const find = (id) => platforms.find((row) => row.platform === id);

  const youtube = find('youtube');
  if (youtube) {
    const subs = youtube.followers ?? 0;
    const hours = youtube.extra?.watchHours12m ?? null;
    const shorts = youtube.extra?.shortsViews90d ?? null;
    const uploads = youtube.extra?.uploads90d ?? null;
    cards.push({
      platform: 'youtube',
      title: 'YouTube Partner Programme',
      note: 'Ad revenue needs 1,000 subscribers and either 4,000 public watch hours in 12 months or 10 million Shorts views in 90 days.',
      bars: [
        { label: 'Subscribers', value: subs, target: 1_000 },
        { label: 'Watch hours (12 months)', value: hours, target: 4_000 },
        { label: 'Shorts views (90 days)', value: shorts, target: 10_000_000 },
      ],
      earlier: {
        note: 'Earlier tier (memberships, Super Thanks, Shopping): 500 subscribers, 3 uploads in 90 days, and 3,000 watch hours or 3 million Shorts views.',
        bars: [
          { label: 'Subscribers', value: subs, target: 500 },
          { label: 'Uploads (90 days)', value: uploads, target: 3 },
          { label: 'Watch hours (12 months)', value: hours, target: 3_000 },
        ],
      },
      eligible: subs >= 1_000 && ((hours ?? 0) >= 4_000 || (shorts ?? 0) >= 10_000_000),
    });
  }

  const instagram = find('instagram');
  if (instagram) {
    const followers = instagram.followers ?? 0;
    cards.push({
      platform: 'instagram',
      title: 'Instagram',
      note: 'Instagram does not pay ad revenue for Reels views in India. Earnings come from Gifts, Subscriptions and brand partnerships.',
      bars: [
        { label: 'Gifts (500 followers)', value: followers, target: 500 },
        { label: 'Subscriptions (10,000 followers)', value: followers, target: 10_000 },
      ],
      eligible: followers >= 10_000,
    });
  }

  const facebook = find('facebook');
  if (facebook) {
    cards.push({
      platform: 'facebook',
      title: 'Facebook',
      note: 'Content monetisation is by invitation, with no published follower or view threshold. Check Professional dashboard → Monetisation.',
      bars: [{ label: 'Views (28 days)', value: facebook.views, target: null }],
      eligible: null,
    });
  }
  return cards;
}

/**
 * Every published piece with its latest numbers and whether it hit the per-post targets. Pure.
 * A video is judged on watch minutes as well; anything else on views and likes.
 */
export function postsAgainstTarget(published, postMetrics, targets) {
  const byContent = new Map(postMetrics.filter((row) => row.contentId).map((row) => [row.contentId, row]));
  return published
    .map((piece) => {
      const numbers = byContent.get(piece.id) ?? null;
      const video = VIDEO_FORMATS.has(piece.format);
      const checks = [
        { key: 'views', label: 'Views', value: numbers?.views ?? null, target: targets.viewsPerPost },
        { key: 'likes', label: 'Likes', value: numbers?.likes ?? null, target: targets.likesPerPost },
        ...(video ? [{ key: 'watchMinutes', label: 'Watch minutes', value: numbers?.watchMinutes ?? null, target: targets.watchMinutesPerVideo }] : []),
      ];
      const measured = checks.some((check) => check.value != null);
      const hit = measured && checks.every((check) => (check.value ?? 0) >= check.target);
      return {
        id: piece.id,
        title: piece.title,
        platform: piece.platform,
        format: piece.format,
        publishedAt: piece.publishedAt,
        publishedUrl: piece.publishedUrl,
        numbers: numbers && { views: numbers.views, likes: numbers.likes, comments: numbers.comments, shares: numbers.shares, watchMinutes: numbers.watchMinutes, measuredAt: numbers.measuredAt, source: numbers.source },
        checks,
        measured,
        hit,
        best: measured ? Math.max(...checks.map((check) => percentOf(check.value, check.target))) : 0,
      };
    })
    .sort((a, b) => String(b.publishedAt ?? '').localeCompare(String(a.publishedAt ?? '')));
}

/** Pieces published in the last 7 days, per platform. Pure. */
export function weekSummary(published, now = new Date()) {
  const from = now.getTime() - 7 * DAY_MS;
  const recent = published.filter((piece) => piece.publishedAt && new Date(piece.publishedAt).getTime() >= from);
  const perPlatform = {};
  for (const piece of recent) perPlatform[piece.platform] = (perPlatform[piece.platform] ?? 0) + 1;
  return { posts: recent.length, perPlatform };
}

/**
 * The whole dashboard. Pure.
 *
 * @param {object} input `{ metrics, postMetrics, published, targets, regulator, leads, scheduled, now }`
 */
export function buildDashboard({ metrics = [], postMetrics = [], published = [], targets = DEFAULT_TARGETS, regulator = null, leads = 0, scheduled = 0, now = new Date() }) {
  const platforms = latestByPlatform(metrics, { now });
  const posts = postsAgainstTarget(published, postMetrics, targets);
  const followers = sum(platforms, 'followers');
  return {
    targets,
    kpis: {
      followers: { value: followers, target: targets.followers, percent: percentOf(followers, targets.followers) },
      views: { value: sum(platforms, 'views') },
      likes: { value: sum(platforms, 'likes') },
      watchMinutes: { value: sum(platforms, 'watchMinutes') },
      leads,
      scheduled,
      postsHit: posts.filter((post) => post.hit).length,
      postsMeasured: posts.filter((post) => post.measured).length,
    },
    platforms,
    monetisation: monetisation(platforms),
    // A regulated business may not be allowed to take platform income in its own name
    monetisationCaution: regulator
      ? `Before switching on ad revenue or paid brand deals, check with your compliance officer: ${regulator} rules may restrict what income this business can take, so it may need to sit with another entity.`
      : null,
    week: weekSummary(published, now),
    posts,
    lastUpdated: platforms.reduce((latest, row) => (row.asOf > latest ? row.asOf : latest), ''),
  };
}
