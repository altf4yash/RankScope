import { addDays } from '../research/seasonal.js';

/**
 * Turning a list of ideas into a calendar. Pure.
 *
 * Deliberately not the model's job. Which day a post goes out is arithmetic over a few rules —
 * spread the week, do not stack one platform twice in a day, run up to a dated moment rather than
 * after it — and arithmetic is cheaper, repeatable and explainable. The model decides *what*; this
 * decides *when*.
 *
 * Posting times are sensible defaults per platform, labelled as defaults in the UI, until the learning
 * loop (M12, `learning/forecast.js` `bestTimes`) has measured the hour this business's audience responds to.
 */

/** Which formats each platform can carry. */
export const PLATFORM_FORMATS = {
  facebook: ['post', 'carousel', 'reel', 'story', 'video'],
  instagram: ['post', 'carousel', 'reel', 'story'],
  linkedin: ['post', 'carousel', 'article', 'video'],
  youtube: ['video', 'short'],
  x: ['post', 'video'],
  google_business: ['post'],
  blog: ['article'],
  website: ['page', 'article'],
};

const DEFAULT_FORMAT = {
  facebook: 'post',
  instagram: 'carousel',
  linkedin: 'post',
  youtube: 'short',
  x: 'post',
  google_business: 'post',
  blog: 'article',
  website: 'page',
};

/** Local time in the business's time zone. General engagement norms, until the learning loop measures real ones. */
export const DEFAULT_TIME = {
  facebook: '13:00',
  instagram: '19:00',
  linkedin: '09:30',
  youtube: '18:00',
  x: '12:00',
  google_business: '11:00',
  blog: '10:00',
  website: '10:00',
};

/** What a business that has not chosen channels or a cadence gets. */
export const DEFAULT_PLATFORMS = ['linkedin', 'instagram', 'blog'];
export const DEFAULT_POSTS_PER_WEEK = 3;
export const MAX_WEEKS = 4;

/** A format this platform can carry: the one asked for, else one the brand prefers, else the default. */
export function formatFor(platform, format, preferred = []) {
  const allowed = PLATFORM_FORMATS[platform] ?? ['post'];
  if (allowed.includes(format)) return format;
  return preferred.find((entry) => allowed.includes(entry)) ?? DEFAULT_FORMAT[platform] ?? allowed[0];
}

const weekdayOf = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();

/** The Monday on or before a date: plans run Monday to Sunday. */
export const mondayOf = (iso) => addDays(iso, -((weekdayOf(iso) + 6) % 7));

/**
 * Publishing days for a cadence, spread across Monday–Saturday (Sunday only once a week is full).
 * 3 a week → Mon, Wed, Fri. 5 → Mon–Fri. 9 → every day, some twice.
 */
export function dayOffsets(postsPerWeek) {
  const n = Math.max(1, Math.min(21, postsPerWeek));
  if (n <= 6) return Array.from({ length: n }, (_v, i) => Math.floor((i * 6) / n));
  return Array.from({ length: n }, (_v, i) => i % 7).sort((a, b) => a - b);
}

/** Every slot date in the period, in order. */
export function slotDates({ start, weeks, postsPerWeek }) {
  const offsets = dayOffsets(postsPerWeek);
  const dates = [];
  for (let week = 0; week < weeks; week += 1) {
    for (const offset of offsets) dates.push(addDays(start, week * 7 + offset));
  }
  return dates;
}

/**
 * The brand's rhythm: posts a week per channel when it set them (`postsPerPlatform`), else the one total
 * spread over its channels. `perWeek` is the total either way.
 *
 * @returns {{ cadence: Record<string, number>|null, perWeek: number, platforms: string[] }}
 */
export function cadenceOf(prefs = {}, fallbackPlatforms = DEFAULT_PLATFORMS) {
  const cadence = Object.fromEntries(Object.entries(prefs.postsPerPlatform ?? {}).filter(([, count]) => count > 0));
  if (Object.keys(cadence).length) {
    return { cadence, perWeek: Object.values(cadence).reduce((sum, count) => sum + count, 0), platforms: Object.keys(cadence) };
  }
  const platforms = prefs.platforms?.length ? prefs.platforms : fallbackPlatforms;
  return { cadence: null, perWeek: prefs.postsPerWeek || DEFAULT_POSTS_PER_WEEK, platforms };
}

/**
 * Every slot in the period, each belonging to one channel. Channels are staggered (the second starts a
 * day later than the first, and so on) so three posts a week on two channels land on six days, not three.
 */
export function cadenceSlots({ start, weeks, cadence }) {
  const slots = [];
  Object.entries(cadence).forEach(([platform, count], index) => {
    const offsets = count >= 7 ? dayOffsets(count) : dayOffsets(count).map((offset) => (offset + index) % 7);
    for (let week = 0; week < weeks; week += 1) {
      for (const offset of offsets) slots.push({ date: addDays(start, week * 7 + offset), platform });
    }
  });
  return slots.sort((a, b) => a.date.localeCompare(b.date));
}

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };

/**
 * Places ideas on slots.
 *
 * Order: high priority first, then the order given. An idea tied to a date (a festival, an awareness
 * day) takes the latest free slot on or before that date — content about a moment belongs in its
 * run-up, not the week after. Everything else takes the earliest free slot, avoiding a second post
 * on the same platform that day when another slot is free.
 *
 * With a per-channel `cadence`, every slot belongs to a channel and an idea takes one of its own
 * channel's slots. An idea whose channel is full moves to a channel with room (its format re-chosen for
 * it), so the brand's rhythm wins over the planner's choice of channel; the item says it `moved`.
 *
 * Times are the learned best hour for the channel when the learning loop has one (`times`), else the default.
 *
 * @param {{ platform, format, priority?, preferredDate? }[]} ideas
 * @param {{ start: string, weeks: number, postsPerWeek?: number, cadence?: object|null, times?: object, formats?: string[] }} period
 * @returns {{ items: { ideaIndex, date, time, platform, format, moved? }[], unscheduled: number[], empty: number }}
 */
export function scheduleIdeas(ideas, { start, weeks, postsPerWeek, cadence = null, times = {}, formats = [] }) {
  const slots = cadence
    ? cadenceSlots({ start, weeks, cadence }).map((slot) => ({ ...slot, taken: null }))
    : slotDates({ start, weeks, postsPerWeek }).map((date) => ({ date, platform: null, taken: null }));
  const end = addDays(start, weeks * 7 - 1);
  const order = ideas
    .map((idea, index) => ({ idea, index }))
    .sort((a, b) => (PRIORITY_RANK[a.idea.priority] ?? 1) - (PRIORITY_RANK[b.idea.priority] ?? 1) || a.index - b.index);

  const items = [];
  const unscheduled = [];
  const deferred = [];
  const platformsOn = (date) => slots.filter((slot) => slot.date === date && slot.taken).map((slot) => slot.taken);
  const timeFor = (platform) => times[platform] ?? DEFAULT_TIME[platform] ?? '10:00';

  const place = (idea, index, free, moved = false) => {
    let chosen = null;
    const dated = idea.preferredDate && idea.preferredDate >= start && idea.preferredDate <= end ? idea.preferredDate : null;
    if (dated) {
      const before = free.filter((slot) => slot.date <= dated);
      chosen = before.at(-1) ?? free[0];
    } else {
      chosen = free.find((slot) => !platformsOn(slot.date).includes(slot.platform ?? idea.platform)) ?? free[0];
    }
    const platform = chosen.platform ?? idea.platform;
    chosen.taken = platform;
    items.push({
      ideaIndex: index,
      date: chosen.date,
      time: timeFor(platform),
      platform,
      format: platform === idea.platform ? idea.format : formatFor(platform, idea.format, formats),
      ...(moved ? { moved: true } : {}),
    });
  };

  for (const { idea, index } of order) {
    const free = slots.filter((slot) => !slot.taken && (!cadence || slot.platform === idea.platform));
    if (!free.length) {
      if (cadence) deferred.push({ idea, index });
      else unscheduled.push(index);
      continue;
    }
    place(idea, index, free);
  }
  // Channels that are full hand their extra ideas to channels with room
  for (const { idea, index } of deferred) {
    const free = slots.filter((slot) => !slot.taken);
    if (!free.length) unscheduled.push(index);
    else place(idea, index, free, true);
  }

  return {
    items: items.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time)),
    unscheduled,
    empty: slots.filter((slot) => !slot.taken).length,
  };
}

/** How many ideas each channel should get, for the planner's prompt. */
export function slotsPerPlatform({ start, weeks, cadence }) {
  const counts = {};
  for (const slot of cadenceSlots({ start, weeks, cadence })) counts[slot.platform] = (counts[slot.platform] ?? 0) + 1;
  return counts;
}

export { addDays };
