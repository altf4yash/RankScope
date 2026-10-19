/**
 * The learning loop's arithmetic. Pure.
 *
 * What did each published post get, compared with what this audience usually gives a post on that
 * platform? Which formats, evidence sources and posting times do better or worse than usual? And so,
 * what should the next planned post be expected to get?
 *
 * Code makes every number here, never a model: a model asked "how many views will this get?" answers
 * with confidence and no basis. A prediction is the platform's own typical result (the median of its
 * measured posts, or the targets set on Performance until there are enough), times what the site's own
 * history says about the post's format, its evidence and its time slot. Each multiplier needs at least
 * `MIN_SAMPLE` posts and is pulled towards 1 while the sample is small, so three lucky posts cannot
 * redirect the whole plan.
 *
 * "Viral" is not a number this can promise. What it promises is that every post is judged against an
 * honest expectation, and the next week is planned from what actually happened.
 */

/** Posts needed before a multiplier, a typical value or a best time is trusted. */
export const MIN_SAMPLE = 3;
/** The first verdict, and the final one. A post's numbers settle within a week on every platform here. */
export const EARLY_DAYS = 2;
export const FINAL_DAYS = 7;
/** Roughly how much of its first week's views a social post has by day 2 (most reach comes in 48 hours). */
export const EARLY_SHARE = 0.7;
/** How far one multiplier, and all of them together, may move a prediction. */
const LIFT_RANGE = [0.4, 2.5];
const TOTAL_RANGE = [0.3, 3];
/** A sample of n counts as n / (n + SHRINK) of its own evidence; the rest stays at "typical". */
const SHRINK = 4;
/** Verdict bands, as a share of the expectation. */
export const AHEAD = 1.2;
export const ON_TRACK = 0.8;

export const VIDEO_FORMATS = new Set(['reel', 'short', 'video']);
const DAY_MS = 86_400_000;

const clamp = (value, [low, high]) => Math.min(high, Math.max(low, value));
const round2 = (value) => Math.round(value * 100) / 100;

export function median(values) {
  const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Likes, comments and shares together: what a person did, not only saw. */
export const engagementOf = (numbers) =>
  numbers ? (numbers.likes ?? 0) + (numbers.comments ?? 0) + (numbers.shares ?? 0) : null;

/** How a post opens, from its first line. Known only once it is written, so it informs the writer, not the forecast. */
export function hookOf(text) {
  const first = String(text ?? '').split(/\n|(?<=[.!?])\s/).map((line) => line.trim()).find(Boolean) ?? '';
  if (!first) return null;
  if (first.includes('?')) return 'question';
  if (/^(how|why|what|when)\b/i.test(first)) return 'how-to';
  if (/^\W*\d/.test(first) || /\b\d+(\.\d+)?\s?(%|x|per cent|percent)/i.test(first)) return 'number';
  return 'statement';
}

export function lengthOf(text) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean).length;
  if (!words) return null;
  return words < 40 ? 'short' : words < 120 ? 'medium' : 'long';
}

/** "19:30" → "19:00". The hour is the slot: half-hours apart are the same audience. */
export const slotOf = (time) => (/^\d{1,2}:\d{2}/.test(String(time ?? '')) ? `${String(time).split(':')[0].padStart(2, '0')}:00` : null);

/** The hour a post went out, in the business's time zone. */
export function hourIn(iso, timezone) {
  if (!iso) return null;
  try {
    const hour = new Intl.DateTimeFormat('en-GB', { timeZone: timezone || 'UTC', hour: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
    return `${hour.padStart(2, '0')}:00`;
  } catch {
    return null;
  }
}

/**
 * Every published piece with numbers, and the traits the loop learns from.
 *
 * @param {object} input
 * @param {object[]} input.pieces      published content rows (`id, platform, format, publishedAt, scheduledTime, ideaId, text, title`)
 * @param {object[]} input.postMetrics marketing_post_metrics rows (the newest per piece is used)
 * @param {object[]} [input.ideas]     plan ideas, for the evidence behind each piece
 * @returns {object[]} `{ id, title, platform, format, publishedAt, ageDays, views, engagement, watchMinutes, traits }`
 */
export function postOutcomes({ pieces = [], postMetrics = [], ideas = [], timezone = 'UTC', now = new Date() }) {
  const latest = new Map();
  for (const row of postMetrics) {
    if (!row.contentId) continue;
    const seen = latest.get(row.contentId);
    if (!seen || String(row.measuredAt ?? row.updatedAt ?? '') > String(seen.measuredAt ?? seen.updatedAt ?? '')) latest.set(row.contentId, row);
  }
  const ideaById = new Map(ideas.map((idea) => [idea.id, idea]));

  return pieces
    .filter((piece) => piece.publishedAt && latest.has(piece.id))
    .map((piece) => {
      const numbers = latest.get(piece.id);
      const idea = piece.ideaId ? ideaById.get(piece.ideaId) : null;
      return {
        id: piece.id,
        title: piece.title ?? null,
        platform: piece.platform,
        format: piece.format,
        publishedAt: piece.publishedAt,
        ageDays: Math.max(0, (now.getTime() - new Date(piece.publishedAt).getTime()) / DAY_MS),
        views: numbers.views ?? null,
        engagement: engagementOf(numbers),
        watchMinutes: numbers.watchMinutes ?? null,
        traits: {
          format: `${piece.platform}/${piece.format}`,
          source: idea?.opportunity?.source ?? (piece.ideaId ? 'manual' : 'one-off'),
          slot: `${piece.platform}@${slotOf(piece.scheduledTime) ?? hourIn(piece.publishedAt, timezone) ?? '?'}`,
          hook: hookOf(piece.text),
          length: lengthOf(piece.text),
        },
      };
    });
}

/** Mature posts only: a two-hour-old post's numbers say nothing about its week. */
const mature = (outcomes) => outcomes.filter((outcome) => outcome.ageDays >= EARLY_DAYS && outcome.views != null);

/** The platform's typical post, from its own measured posts. */
function typicalFor(outcomes, platform) {
  const own = outcomes.filter((outcome) => outcome.platform === platform);
  if (own.length < MIN_SAMPLE) return null;
  return {
    sample: own.length,
    views: median(own.map((outcome) => outcome.views)),
    engagement: median(own.map((outcome) => outcome.engagement)),
    watchMinutes: median(own.map((outcome) => outcome.watchMinutes).filter((value) => value != null)),
  };
}

/** One post against its platform's typical post: views and engagement weigh the same. */
function ratioOf(outcome, typical) {
  const parts = [];
  if (typical.views > 0 && outcome.views != null) parts.push(outcome.views / typical.views);
  if (typical.engagement > 0 && outcome.engagement != null) parts.push(outcome.engagement / typical.engagement);
  return parts.length ? parts.reduce((sum, part) => sum + part, 0) / parts.length : null;
}

const DIMENSIONS = ['format', 'source', 'slot', 'hook', 'length'];
/** Only what is known before a post is written goes into its prediction. */
const FORECAST_DIMENSIONS = ['format', 'source', 'slot'];

/**
 * What the site's history says: each platform's typical post, and a multiplier per trait value.
 *
 * @param {object[]} outcomes from `postOutcomes`
 * @param {object} targets the Performance targets (`viewsPerPost`, `likesPerPost`, `watchMinutesPerVideo`)
 */
export function buildModel(outcomes, targets = {}) {
  const usable = mature(outcomes);
  const platforms = [...new Set(usable.map((outcome) => outcome.platform))];
  const typical = Object.fromEntries(platforms.map((platform) => [platform, typicalFor(usable, platform)]).filter(([, value]) => value));

  const groups = new Map();
  for (const outcome of usable) {
    const base = typical[outcome.platform];
    if (!base) continue;
    const ratio = ratioOf(outcome, base);
    if (ratio == null) continue;
    for (const dimension of DIMENSIONS) {
      const value = outcome.traits[dimension];
      if (!value) continue;
      const key = `${dimension}:${value}`;
      if (!groups.has(key)) groups.set(key, { dimension, value, ratios: [] });
      groups.get(key).ratios.push(ratio);
    }
  }

  const lifts = {};
  for (const [key, group] of groups) {
    const sample = group.ratios.length;
    if (sample < MIN_SAMPLE) continue;
    const raw = median(group.ratios);
    lifts[key] = {
      dimension: group.dimension,
      value: group.value,
      sample,
      raw: round2(raw),
      lift: round2(clamp(1 + (raw - 1) * (sample / (sample + SHRINK)), LIFT_RANGE)),
    };
  }

  return { typical, lifts, sample: usable.length, targets };
}

/** The lift for one trait value, or null while the site has too few posts with it. */
export const liftOf = (model, dimension, value) => model.lifts[`${dimension}:${value}`] ?? null;

/**
 * What a planned post should get.
 *
 * @param {{ platform, format, source?, time? }} item
 * @returns {{ predicted: { views, engagement, watchMinutes }, basis }}
 */
export function predict(item, model) {
  const typical = model.typical[item.platform];
  const video = VIDEO_FORMATS.has(item.format);
  const targets = model.targets ?? {};
  const base = typical
    ? { kind: 'history', sample: typical.sample, views: typical.views, engagement: typical.engagement, watchMinutes: typical.watchMinutes }
    : { kind: 'targets', sample: 0, views: targets.viewsPerPost ?? null, engagement: targets.likesPerPost ?? null, watchMinutes: targets.watchMinutesPerVideo ?? null };

  const traits = {
    format: `${item.platform}/${item.format}`,
    source: item.source ?? null,
    slot: slotOf(item.time) ? `${item.platform}@${slotOf(item.time)}` : null,
  };
  // Multipliers are relative to the platform's own typical post, so they only apply on top of history
  const lifts = typical
    ? FORECAST_DIMENSIONS.map((dimension) => traits[dimension] && liftOf(model, dimension, traits[dimension])).filter(Boolean)
    : [];
  const factor = clamp(lifts.reduce((product, entry) => product * entry.lift, 1), TOTAL_RANGE);
  const scale = (value) => (value == null ? null : Math.max(0, Math.round(value * factor)));

  return {
    predicted: {
      views: scale(base.views),
      engagement: scale(base.engagement),
      watchMinutes: video ? scale(base.watchMinutes) : null,
    },
    basis: {
      kind: base.kind,
      sample: base.sample,
      baseline: { views: base.views, engagement: base.engagement },
      factor: round2(factor),
      lifts: lifts.map(({ dimension, value, lift, sample }) => ({ dimension, value, lift, sample })),
    },
  };
}

/** The share of its week a post of this age should already have. */
export const expectedShare = (ageDays) =>
  ageDays >= FINAL_DAYS ? 1 : ageDays <= EARLY_DAYS ? EARLY_SHARE : EARLY_SHARE + ((1 - EARLY_SHARE) * (ageDays - EARLY_DAYS)) / (FINAL_DAYS - EARLY_DAYS);

/**
 * A post's numbers against its prediction, allowing for its age.
 *
 * @returns {{ verdict: 'pending'|'ahead'|'on_track'|'behind'|'unmeasured', ratio: number|null }}
 */
export function judge(predicted, actual, ageDays) {
  if (ageDays < EARLY_DAYS) return { verdict: 'pending', ratio: null };
  if (!actual || (actual.views == null && actual.engagement == null)) {
    // A week with no numbers is not a bad post: results were never collected for it
    return { verdict: ageDays >= FINAL_DAYS ? 'unmeasured' : 'pending', ratio: null };
  }
  const share = expectedShare(ageDays);
  const parts = [];
  for (const key of ['views', 'engagement']) {
    const expected = predicted?.[key];
    if (expected > 0 && actual[key] != null) parts.push(actual[key] / (expected * share));
  }
  if (!parts.length) return { verdict: 'unmeasured', ratio: null };
  const ratio = round2(parts.reduce((sum, part) => sum + part, 0) / parts.length);
  return { verdict: ratio >= AHEAD ? 'ahead' : ratio >= ON_TRACK ? 'on_track' : 'behind', ratio };
}

const PLATFORM_NAMES = {
  facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn', youtube: 'YouTube', x: 'X', google_business: 'Google Business', blog: 'Blog', website: 'Website',
};
export const platformName = (platform) => PLATFORM_NAMES[platform] ?? platform;

const SOURCE_NAMES = {
  search: 'Google searches', striking: 'searches we nearly rank for', visibility: 'AI-answer questions', gap: 'competitor gaps',
  performance: 'repurposed articles', season: 'seasonal dates', trend: 'live trends', manual: 'ideas added by hand', 'one-off': 'one-off posts', learning: 'second takes',
};
const HOOK_NAMES = { question: 'a question', 'how-to': 'a how/why line', number: 'a number', statement: 'a plain statement' };

/** A trait value in words: "Instagram reels", "posts from live trends", "Instagram at 19:00". */
export function describeTrait(dimension, value) {
  if (dimension === 'format') {
    const [platform, format] = value.split('/');
    return `${platformName(platform)} ${format}s`;
  }
  if (dimension === 'slot') {
    const [platform, hour] = value.split('@');
    return `${platformName(platform)} posts at ${hour}`;
  }
  if (dimension === 'source') return `posts from ${SOURCE_NAMES[value] ?? value}`;
  if (dimension === 'hook') return `posts that open with ${HOOK_NAMES[value] ?? value}`;
  if (dimension === 'length') return `${value} posts`;
  return value;
}

/**
 * What worked and what did not, in words, strongest first. Only multipliers with a real sample and a
 * real difference (20% either way): "about the same" is not a lesson.
 */
export function findings(model, { limit = 12 } = {}) {
  return Object.values(model.lifts)
    .filter((entry) => Math.abs(entry.raw - 1) >= 0.2)
    .sort((a, b) => Math.abs(Math.log(b.raw)) - Math.abs(Math.log(a.raw)))
    .slice(0, limit)
    .map((entry) => ({
      dimension: entry.dimension,
      value: entry.value,
      lift: entry.lift,
      raw: entry.raw,
      sample: entry.sample,
      direction: entry.raw > 1 ? 'up' : 'down',
      text: `${describeTrait(entry.dimension, entry.value)}: ${entry.raw > 1 ? `${entry.raw}× your typical result` : `${Math.round(entry.raw * 100)}% of your typical result`} (${entry.sample} posts)`,
    }));
}

/** The best measured hour per platform, when it clearly beats the rest (15% or more). */
export function bestTimes(model) {
  const best = {};
  for (const entry of Object.values(model.lifts)) {
    if (entry.dimension !== 'slot' || entry.lift < 1.15) continue;
    const [platform, hour] = entry.value.split('@');
    if (!best[platform] || entry.lift > best[platform].lift) best[platform] = { time: hour, lift: entry.lift, sample: entry.sample };
  }
  return best;
}

/** How each evidence source did, for the research ranking. */
export function sourceLifts(model) {
  return Object.fromEntries(
    Object.values(model.lifts).filter((entry) => entry.dimension === 'source').map((entry) => [entry.value, entry]),
  );
}

/** The best format on a platform among those allowed, when one clearly beats typical. */
export function bestFormat(model, platform, allowed = []) {
  return allowed
    .map((format) => ({ format, entry: liftOf(model, 'format', `${platform}/${format}`) }))
    .filter(({ entry }) => entry && entry.lift >= 1.15)
    .sort((a, b) => b.entry.lift - a.entry.lift)[0] ?? null;
}

/**
 * The week's goal: what the agent predicted for the posts already out, against what they got.
 * Pure over forecast rows (`predicted`, `final`/`early`, `verdict`).
 */
export function scoreboard(forecasts) {
  const judged = forecasts.filter((row) => ['ahead', 'on_track', 'behind'].includes(row.verdict));
  const total = (rows, pick) => rows.reduce((sum, row) => sum + (pick(row) ?? 0), 0);
  const actualOf = (row) => row.final ?? row.early ?? null;
  // A post judged at day 2 is held to the share of its week it should have by then, as `judge` does
  const expectedOf = (row, key) => (row.predicted?.[key] == null ? null : Math.round(row.predicted[key] * (row.final ? 1 : EARLY_SHARE)));
  return {
    judged: judged.length,
    ahead: judged.filter((row) => row.verdict === 'ahead').length,
    onTrack: judged.filter((row) => row.verdict === 'on_track').length,
    behind: judged.filter((row) => row.verdict === 'behind').length,
    pending: forecasts.filter((row) => row.verdict === 'pending').length,
    predictedViews: total(judged, (row) => expectedOf(row, 'views')),
    actualViews: total(judged, (row) => actualOf(row)?.views),
    predictedEngagement: total(judged, (row) => expectedOf(row, 'engagement')),
    actualEngagement: total(judged, (row) => actualOf(row)?.engagement),
  };
}
