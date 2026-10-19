import { addDays } from '../research/seasonal.js';
import { bestFormat, bestTimes, describeTrait, liftOf, MIN_SAMPLE, platformName } from './forecast.js';

/**
 * What the loop changes in the posts still ahead. Pure: it proposes, `index.js` applies.
 *
 * Four kinds of change, each with its reason in words:
 *   - `time`     a platform has a measured best hour, and a post is set for another one
 *   - `format`   a post's format does clearly worse than another the platform takes
 *   - `topic`    a post's evidence source keeps missing, and the research has a stronger, unused opportunity
 *   - `recovery` a post is behind its prediction at the 2-day check: a second take, in the platform's best
 *                format, on the next free day
 *
 * What it may touch is the hard part, and it is decided here and nowhere else:
 *   - never a post whose day has come, or one in an archived plan
 *   - never a piece that is scheduled, publishing or published (it has left the building)
 *   - format and topic only while nothing usable has been written for the post (no piece, or a failed one):
 *     a piece already in the approval queue was written for the old brief, and replacing a person's queue
 *     under them is how an agent stops being trusted. Its time can still move: time is not in the
 *     approval hash, so moving it clears nothing.
 */

/** At most this many changes per run: the plan should drift towards what works, not lurch. */
export const MAX_CHANGES = 6;
/** Second takes per run, and per plan week. */
export const MAX_RECOVERIES = 2;
/** A source does this badly (share of typical) before its posts are swapped for better evidence. */
const WEAK_SOURCE = 0.7;
/** A format does this badly before it is swapped. */
const WEAK_FORMAT = 0.8;
/** A behind post's topic must have had at least this research score to be worth a second take. */
const RECOVERY_MIN_SCORE = 50;

const LOCKED = new Set(['scheduled', 'publishing', 'published']);
const norm = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const pct = (value) => `${Math.round(value * 100)}%`;

/** Can this post still be moved, and still be rewritten? */
export function editability(item, today) {
  const ahead = item.status === 'planned' && item.scheduledDate > today && ['draft', 'accepted'].includes(item.planStatus);
  const content = item.content ?? null;
  return {
    retime: ahead && !(content && LOCKED.has(content.status)),
    rework: ahead && (!content || content.status === 'failed'),
  };
}

/**
 * @param {object} input
 * @param {object[]} input.items        upcoming plan items: `{ id, planId, planStatus, scheduledDate, scheduledTime, platform, format,
 *                                      status, title, content: { status, approvalStatus } | null,
 *                                      idea: { id, source (the evidence: search, trend…), origin (ai | evidence | manual | learning), score, opportunityId } | null }`
 * @param {object} input.model          from `buildModel`
 * @param {string} input.today          YYYY-MM-DD where the business is
 * @param {(platform: string) => string[]} input.formatsFor  formats the brand can post on a platform
 * @param {object[]} [input.opportunities] the newest research, still ahead
 * @param {string[]} [input.taken]      titles already planned or written
 * @param {object[]} [input.behind]     posts behind at the early check: `{ forecastId, title, platform, format, ratio, ageDays, score, source, opportunity }`
 * @param {object[]} [input.plans]      plans still open: `{ id, status, periodStart, periodEnd }`
 * @param {string[]} [input.platforms]  the brand's channels
 * @returns {object[]} changes
 */
export function proposeChanges({ items = [], model, today, formatsFor = () => [], opportunities = [], taken = [], behind = [], plans = [], platforms = [] }) {
  const changes = [];
  const full = () => changes.length >= MAX_CHANGES;
  const times = bestTimes(model);
  const used = new Set([...taken.map(norm), ...items.map((item) => norm(item.title))]);
  const usedOpportunities = new Set(items.map((item) => item.idea?.opportunityId).filter(Boolean));
  const sourceLift = (source) => (source ? liftOf(model, 'source', source) : null);

  // Stronger evidence first, so the best replacement goes to the weakest post
  const candidates = opportunities
    .filter((opportunity) => !used.has(norm(opportunity.title)) && !usedOpportunities.has(opportunity.id))
    .map((opportunity) => {
      const lift = sourceLift(opportunity.source);
      return { opportunity, lift, effective: opportunity.score * (lift?.lift ?? 1) };
    })
    .filter(({ lift }) => !lift || lift.raw >= 1)
    .sort((a, b) => b.effective - a.effective);

  const upcoming = [...items].sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));

  for (const item of upcoming) {
    if (full()) break;
    const can = editability(item, today);
    if (!can.retime) continue;
    let reworked = false;

    // 1. Topic: the evidence behind it keeps missing. Never a topic a person chose (added by hand)
    const source = item.idea?.source ?? null;
    const weak = sourceLift(source);
    if (can.rework && item.idea?.origin !== 'manual' && weak && weak.raw <= WEAK_SOURCE && candidates.length) {
      const current = (item.idea?.score ?? 50) * weak.lift;
      const better = candidates.findIndex((candidate) => candidate.effective > current);
      if (better >= 0) {
        const [{ opportunity, lift }] = candidates.splice(better, 1);
        changes.push({
          type: 'topic',
          itemId: item.id,
          planId: item.planId,
          from: { title: item.title, source },
          to: { opportunity },
          why:
            `${describeTrait('source', source)} have done ${pct(weak.raw)} of your typical result (${weak.sample} posts). ` +
            `Replaced with "${opportunity.title}"${lift ? `, from a source doing ${lift.raw}× typical` : ''}: ${opportunity.reasons?.[0] ?? 'stronger research evidence'}.`,
        });
        reworked = true;
      }
    }

    // 2. Format: this one does clearly worse than another the platform takes
    if (!full() && can.rework) {
      const own = liftOf(model, 'format', `${item.platform}/${item.format}`);
      const allowed = formatsFor(item.platform).filter((format) => format !== item.format);
      const better = bestFormat(model, item.platform, allowed);
      if (own && own.raw <= WEAK_FORMAT && better) {
        changes.push({
          type: 'format',
          itemId: item.id,
          planId: item.planId,
          from: { format: item.format },
          to: { format: better.format },
          why:
            `${describeTrait('format', `${item.platform}/${item.format}`)} have done ${pct(own.raw)} of your typical ${platformName(item.platform)} result ` +
            `(${own.sample} posts); ${describeTrait('format', `${item.platform}/${better.format}`)} have done ${better.entry.raw}× (${better.entry.sample} posts).`,
          rewrite: reworked,
        });
        reworked = true;
      }
    }

    // 3. Time: the platform's audience is measurably there at another hour
    const best = times[item.platform];
    if (!full() && best && String(item.scheduledTime ?? '').slice(0, 5) !== best.time) {
      changes.push({
        type: 'time',
        itemId: item.id,
        planId: item.planId,
        from: { time: item.scheduledTime ?? null },
        to: { time: best.time },
        why: `${platformName(item.platform)} posts at ${best.time} have done ${best.lift}× your typical result (${best.sample} posts).`,
      });
    }
  }

  // 4. Second takes: a post behind at its early check, on a topic the research rated
  let recoveries = 0;
  const booked = new Set(items.map((item) => `${item.scheduledDate}|${item.platform}`));
  for (const post of [...behind].sort((a, b) => (a.ratio ?? 1) - (b.ratio ?? 1))) {
    if (full() || recoveries >= MAX_RECOVERIES) break;
    if ((post.score ?? 0) < RECOVERY_MIN_SCORE) continue;
    if (platforms.length && !platforms.includes(post.platform)) continue;
    const slot = nextFreeDay({ plans, booked, platform: post.platform, today, items });
    if (!slot) continue;

    const allowed = formatsFor(post.platform);
    const format = bestFormat(model, post.platform, allowed)?.format ?? allowed.find((entry) => entry !== post.format) ?? post.format;
    booked.add(`${slot.date}|${post.platform}`);
    recoveries += 1;
    changes.push({
      type: 'recovery',
      forecastId: post.forecastId,
      planId: slot.planId,
      to: {
        title: `Another take: ${post.title}`.slice(0, 300),
        platform: post.platform,
        format,
        date: slot.date,
        time: bestTimes(model)[post.platform]?.time ?? null,
        opportunity: post.opportunity ?? null,
        angle:
          `The first post on this reached ${pct(post.ratio ?? 0)} of what it should have by day ${Math.floor(post.ageDays ?? 2)}. ` +
          'Come at the same subject from a different side: a new opening line, a sharper single point, and the format this audience responds to.',
      },
      why:
        `"${post.title}" is at ${pct(post.ratio ?? 0)} of its prediction after ${Math.floor(post.ageDays ?? 2)} days, and its topic still has strong evidence ` +
        `(score ${post.score}). A second take as ${platformName(post.platform)} ${format} on ${slot.date}.`,
    });
  }

  return changes;
}

/** The first day after today, inside an open plan, with no post on this platform yet. */
export function nextFreeDay({ plans, booked, platform, today, items = [] }) {
  const open = plans.filter((plan) => ['draft', 'accepted'].includes(plan.status)).sort((a, b) => a.periodStart.localeCompare(b.periodStart));
  for (const plan of open) {
    const start = plan.periodStart > today ? plan.periodStart : addDays(today, 1);
    for (let date = start; date <= plan.periodEnd; date = addDays(date, 1)) {
      if (booked.has(`${date}|${platform}`)) continue;
      // Never more than two posts in a day across channels: a second take must not crowd the plan
      if (items.filter((item) => item.scheduledDate === date).length >= 2) continue;
      return { date, planId: plan.id };
    }
  }
  return null;
}

export { MIN_SAMPLE };
