import { addDays } from '../research/seasonal.js';

/**
 * Turning a list of ideas into a calendar. Pure.
 *
 * Deliberately not the model's job. Which day a post goes out is arithmetic over a few rules —
 * spread the week, do not stack one platform twice in a day, run up to a dated moment rather than
 * after it — and arithmetic is cheaper, repeatable and explainable. The model decides *what*; this
 * decides *when*.
 *
 * Posting times are sensible defaults per platform, labelled as defaults in the UI. Phase M6 replaces
 * them with the times this business's own audience actually engages.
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

/** Local time in the business's time zone. General engagement norms, until M6 learns real ones. */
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

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };

/**
 * Places ideas on slots.
 *
 * Order: high priority first, then the order given. An idea tied to a date (a festival, an awareness
 * day) takes the latest free slot on or before that date — content about a moment belongs in its
 * run-up, not the week after. Everything else takes the earliest free slot, avoiding a second post
 * on the same platform that day when another slot is free.
 *
 * @param {{ platform, format, priority?, preferredDate? }[]} ideas
 * @param {{ start: string, weeks: number, postsPerWeek: number }} period
 * @returns {{ items: { ideaIndex, date, time, platform, format }[], unscheduled: number[] }}
 */
export function scheduleIdeas(ideas, { start, weeks, postsPerWeek }) {
  const slots = slotDates({ start, weeks, postsPerWeek }).map((date) => ({ date, taken: null }));
  const end = addDays(start, weeks * 7 - 1);
  const order = ideas
    .map((idea, index) => ({ idea, index }))
    .sort((a, b) => (PRIORITY_RANK[a.idea.priority] ?? 1) - (PRIORITY_RANK[b.idea.priority] ?? 1) || a.index - b.index);

  const items = [];
  const unscheduled = [];
  const platformsOn = (date) => slots.filter((slot) => slot.date === date && slot.taken).map((slot) => slot.taken);

  for (const { idea, index } of order) {
    const free = slots.filter((slot) => !slot.taken);
    if (!free.length) {
      unscheduled.push(index);
      continue;
    }

    let chosen = null;
    const dated = idea.preferredDate && idea.preferredDate >= start && idea.preferredDate <= end ? idea.preferredDate : null;
    if (dated) {
      const before = free.filter((slot) => slot.date <= dated);
      chosen = before.at(-1) ?? free[0];
    } else {
      chosen = free.find((slot) => !platformsOn(slot.date).includes(idea.platform)) ?? free[0];
    }

    chosen.taken = idea.platform;
    items.push({
      ideaIndex: index,
      date: chosen.date,
      time: DEFAULT_TIME[idea.platform] ?? '10:00',
      platform: idea.platform,
      format: idea.format,
    });
  }

  return { items: items.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time)), unscheduled };
}

export { addDays };
