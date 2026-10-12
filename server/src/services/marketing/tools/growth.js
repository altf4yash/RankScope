/**
 * Growth Planner (Postroom's "GP"): realistic follower and lead targets for the next 90 days, and the
 * routine, content mix, collaborations, paid plan and lead capture that would get there.
 *
 * What code owns, not the model:
 *   - **Where the accounts are now.** The "now" column is overwritten with the Performance numbers;
 *     the model is never trusted to remember them.
 *   - **Honesty about the ranges.** They are labelled estimates, a low above its high is swapped, and a
 *     90-day high more than three times today's audience is flagged "ambitious" on the screen.
 *   - **The never-do list.** Bought followers, follow/unfollow, engagement pods, bots and rule-breaking
 *     giveaways are always on it, whether or not the model remembered them.
 *
 * Pure.
 */

const STR = { type: 'string' };
const NUM = { type: 'number' };
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties) });
const list = (items) => ({ type: 'array', items });

export const TIME_OPTIONS = ['30 minutes', '1 hour', '2 hours', 'A full-time person'];
export const BUDGET_OPTIONS = ['₹0 (organic only)', 'Up to ₹10,000', '₹10,000 to ₹50,000', '₹50,000 to ₹2,00,000', 'Above ₹2,00,000'];
export const GOAL_OPTIONS = ['Leads and enquiries', 'Followers and reach', 'Partner sign-ups (B2B)', 'Trust and authority'];

/** Always on the do-not list. */
export const NEVER_DO = [
  { practice: 'Buying followers or likes', risk: 'Fake accounts drag reach down and can get the account restricted.', match: /\b(buy|buying|bought|purchas\w*|paid)\b.*\b(followers?|likes?)\b/i },
  { practice: 'Follow/unfollow tactics', risk: 'Platforms flag it as spam; the followers it brings do not stay or buy.', match: /\bfollow\s*[-/]?\s*(and\s+)?unfollow\b/i },
  { practice: 'Engagement pods and comment swaps', risk: 'Platforms detect and discount them; the engagement is not from buyers.', match: /\b(pods?|comment swaps?|engagement groups?)\b/i },
  { practice: 'Bots for comments or DMs', risk: 'Against every platform\'s terms; one report can suspend the account.', match: /\bbots?\b|\bautomated (comments|dms|messages)\b/i },
  { practice: 'Giveaways that break your compliance rules', risk: 'A regulator treats an inducement as a breach, whatever the reach it brought.', match: /\b(giveaways?|contests?|freebies?)\b/i },
];

export const growthSchema = object({
  summary: STR,
  realityCheck: list(object({ platform: STR, range30Low: NUM, range30High: NUM, range90Low: NUM, range90High: NUM, lever: STR })),
  drivers: list(STR),
  dailyRoutine: list(object({ minutes: NUM, task: STR })),
  weeklyMix: list(object({ platform: STR, posts: NUM, formats: STR, leadCapture: { type: 'boolean' } })),
  collaborations: list(object({ type: STR, why: STR, outreachDm: STR })),
  paidPlan: list(object({ platform: STR, objective: STR, share: STR, note: STR })),
  leadCapture: list(object({ platform: STR, setup: STR })),
  doNot: list(object({ practice: STR, risk: STR })),
  scorecard: list(object({ metric: STR, week4Target: STR })),
});

const LABEL = { facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn', x: 'X', youtube: 'YouTube', google_business: 'Google Business Profile' };

export function growthPrompt(values, context) {
  const current = values.platforms
    .map((platform) => {
      const row = context.performance?.platforms?.find((entry) => entry.platform === platform);
      return `- ${LABEL[platform]}: ${row?.followers != null ? `${row.followers} followers` : 'followers not recorded'}${row?.views != null ? `, ${row.views} views in 28 days` : ''}`;
    })
    .join('\n');
  return [
    context.digest,
    '',
    '# Task: a 90-day growth plan',
    `Platforms:\n${current}`,
    `Published from the app in the last 30 days: ${context.recentPosts} post(s).`,
    `Time available each day: ${values.time}. Monthly ad budget: ${values.budget}. What matters most: ${values.goal}.`,
    values.notes ? `From the team: ${values.notes}` : null,
    '',
    'The owner may hope for extreme growth ("10x followers every month"). Do not promise it. Give realistic',
    'ranges for each platform (30 and 90 days, followers gained, not totals), as estimates that depend on content',
    'quality, consistency and spend. Do not cite statistics or studies.',
    '',
    'Return:',
    '- summary: 2–3 sentences on what will move the numbers for this business.',
    '- realityCheck: one row per platform above, with the main lever for it.',
    '- drivers: 2–4 lines on what honestly drives faster growth (paid reach, collaborations, one breakout format).',
    `- dailyRoutine: time-boxed tasks that fit ${values.time} a day: create, engage (which accounts, how many comments), reply, capture leads.`,
    '- weeklyMix: per platform, posts per week, formats, and whether a post captures leads.',
    '- collaborations: 5 kinds of partner accounts or creators for this business, why, and a short outreach DM each.',
    `- paidPlan: how to split ${values.budget} across platforms and objectives (lead forms, click-to-chat, boosting proven posts). If the budget is ₹0, organic substitutes.`,
    '- leadCapture: what to set up on each platform (link in bio, click-to-chat, lead forms, comment-keyword DMs).',
    '- doNot: practices to avoid for this business, with the risk of each.',
    '- scorecard: 6 weekly metrics with a week-4 target, leads and conversations above follower count.',
  ]
    .filter((line) => line != null)
    .join('\n');
}

const whole = (value) => (Number.isFinite(Number(value)) ? Math.max(0, Math.round(Number(value))) : 0);

/** Code's finishing pass over the model's plan. Pure. */
/**
 * How a plan is going (M10): each platform's real followers now against where the plan said it would be
 * by today, a straight line from the start to the low end of the 90-day range. Pure.
 * @returns {{ days: number, platforms: { platform, start, now, expected, target90, status }[] }}
 */
export function growthProgress(output, followersNow = {}, { createdAt, now = new Date() } = {}) {
  const days = Math.max(0, Math.floor((new Date(now).getTime() - new Date(createdAt).getTime()) / 86_400_000));
  const share = Math.min(1, days / 90);
  const platforms = (output?.realityCheck ?? []).map((row) => {
    const current = followersNow[row.platform] ?? null;
    if (row.now == null || current == null) return { platform: row.platform, start: row.now, now: current, expected: null, target90: row.range90, status: 'unknown' };
    const expected = Math.round(row.now + (row.range90[0] ?? 0) * share);
    const gained = current - row.now;
    const wanted = expected - row.now;
    // Within 15% of the line is on track; the first week is too early to call
    const status = days < 7 ? 'early' : gained >= wanted * 1.15 ? 'ahead' : gained >= wanted * 0.85 ? 'on track' : 'behind';
    return { platform: row.platform, start: row.now, now: current, expected, target90: row.range90, status };
  });
  return { days, platforms };
}

export function finishGrowth(data, values, context) {
  const known = new Map((context.performance?.platforms ?? []).map((row) => [row.platform, row.followers]));
  const byLabel = Object.fromEntries(Object.entries(LABEL).map(([id, label]) => [label.toLowerCase(), id]));
  const idOf = (platform) => {
    const text = String(platform ?? '').toLowerCase().trim();
    return LABEL[text] ? text : byLabel[text] ?? (text.startsWith('google') ? 'google_business' : text === 'twitter' ? 'x' : null);
  };

  const realityCheck = values.platforms.map((platform) => {
    const row = (data.realityCheck ?? []).find((entry) => idOf(entry.platform) === platform) ?? {};
    const [low30, high30] = [whole(row.range30Low), whole(row.range30High)].sort((a, b) => a - b);
    const [low90, high90] = [whole(row.range90Low), whole(row.range90High)].sort((a, b) => a - b);
    const now = known.get(platform) ?? null;
    return {
      platform,
      now,
      range30: [low30, high30],
      range90: [low90, high90],
      lever: String(row.lever ?? '').trim(),
      // Gaining more than three times today's audience in 90 days is possible, rarely: say so
      ambitious: high90 > 3 * Math.max(now ?? 0, 100),
    };
  });

  const doNot = [...(data.doNot ?? []).filter((row) => row?.practice)];
  // Each rule is added unless the model already listed the same practice (matched by its own pattern:
  // "followers" in one rule must not count as "follow/unfollow" in another)
  for (const { match, ...rule } of NEVER_DO) {
    if (!doNot.some((row) => match.test(String(row.practice)))) doNot.push(rule);
  }

  const totalNow = realityCheck.reduce((sum, row) => sum + (row.now ?? 0), 0);
  const gain = (index) => realityCheck.reduce((sum, row) => sum + row.range90[index], 0);
  return {
    summary: String(data.summary ?? '').trim(),
    realityCheck,
    drivers: (data.drivers ?? []).map(String).filter(Boolean).slice(0, 6),
    dailyRoutine: (data.dailyRoutine ?? []).map((row) => ({ minutes: whole(row.minutes), task: String(row.task ?? '') })).filter((row) => row.task),
    weeklyMix: (data.weeklyMix ?? []).map((row) => ({ platform: idOf(row.platform) ?? row.platform, posts: whole(row.posts), formats: String(row.formats ?? ''), leadCapture: Boolean(row.leadCapture) })),
    collaborations: (data.collaborations ?? []).slice(0, 8),
    paidPlan: data.paidPlan ?? [],
    leadCapture: (data.leadCapture ?? []).map((row) => ({ platform: idOf(row.platform) ?? row.platform, setup: String(row.setup ?? '') })),
    doNot,
    scorecard: (data.scorecard ?? []).slice(0, 8),
    // What the plan would put the follower total at in 90 days, for the Performance target
    projection: { now: totalNow, low: totalNow + gain(0), high: totalNow + gain(1) },
  };
}

export const growthTool = {
  id: 'growth',
  group: 'Plan & grow',
  name: 'Growth Planner',
  job: 'Realistic 90-day follower and lead targets from your current numbers, and the daily routine, weekly mix, collaborations, paid plan and lead capture to reach them.',
  note: 'Ranges are estimates. Nothing here promises growth, and the never-do list is always included.',
  context: ['performance'],
  fields: [
    { key: 'platforms', label: 'Platforms', kind: 'platforms', required: true, default: ['instagram', 'linkedin', 'facebook'] },
    { key: 'time', label: 'Time you can spend each day', kind: 'select', options: TIME_OPTIONS, default: '1 hour' },
    { key: 'budget', label: 'Monthly ad budget', kind: 'select', options: BUDGET_OPTIONS, default: 'Up to ₹10,000' },
    { key: 'goal', label: 'What matters most', kind: 'select', options: GOAL_OPTIONS, default: 'Leads and enquiries' },
    { key: 'notes', label: 'Anything else (optional)', kind: 'textarea', placeholder: 'A launch coming up, a partner you already have, a season that matters' },
  ],
  schema: growthSchema,
  prompt: growthPrompt,
  finish: finishGrowth,
  title: (values) => `Growth plan: ${values.platforms.map((platform) => LABEL[platform]).join(', ')} · ${values.goal}`,
  actions: [{ id: 'setFollowerTarget', label: 'Use as the follower target' }],
};
