/**
 * What the agent does on its own, how often, and what it is allowed to spend doing it.
 *
 * Until now every schedule was a global environment variable — one switch for every site, set at
 * deploy time, invisible from the app. That is wrong for a product that runs several sites: the site
 * we are actively working on wants a weekly crawl and a weekly sweep, and a parked one wants neither.
 *
 * Two of these tasks cost real money per run. The cap is therefore part of the schedule rather than
 * an afterthought: a schedule that can spend without a ceiling is a schedule nobody should turn on.
 *
 * Pure: frequencies, due-dates and budget arithmetic. The runner lives in `index.js`.
 */

export const FREQUENCIES = ['off', 'continuous', 'daily', 'weekly', 'monthly'];

/** What a task may be set to unless it declares its own `frequencies`. */
export const DEFAULT_FREQUENCIES = ['off', 'daily', 'weekly', 'monthly'];

/**
 * `continuous` is every tick of the runner (15 minutes). Slightly under a tick, or a run that finished
 * a few seconds after the tick started would only be due again on the tick after next. Only a task that
 * lists it in `frequencies` can use it: a crawl every fifteen minutes is never what anyone means.
 */
const HOURS = { continuous: 10 / 60, daily: 24, weekly: 24 * 7, monthly: 24 * 30 };

/** The frequencies one task can be set to. */
export const frequenciesFor = (task) => task?.frequencies ?? DEFAULT_FREQUENCIES;

/**
 * The task catalogue, with the default every site gets until someone changes it.
 *
 * The defaults are not a guess at what is nice — they follow what the data actually does. Search
 * Console publishes daily, so syncing more often than daily returns the same rows. A site's own
 * content changes when we publish, so a weekly crawl catches it. Competitors change slowly and a
 * crawl of six of them is 150 page fetches, so monthly. Sweeps cost money, so they start off.
 *
 * A task marked `startsOn` spends but starts on, because it is what the agent is for; a person can still turn it
 * off. The learning loop is the only one (the user's decision, 2026-10-19).
 *
 * Every other task that spends defaults to **off**. That default is not advice: `advised` is the frequency we
 * recommend to a site that wants the result and accepts the cost (the screen's "recommended" and its
 * "Use recommended" button). A task without `advised` advises its default.
 *
 * Drafting is off for a second reason too. It is the one task that produces something a person
 * must review, and an agent quietly filling a review queue nobody asked for is how this stops being
 * trusted. Turning it on is a decision, not a default.
 */
export const TASKS = [
  {
    id: 'gsc',
    label: 'Search Console sync',
    description: 'Pull the latest clicks, impressions and positions.',
    recommended: 'daily',
    why: 'Search Console publishes once a day, so syncing more often returns the same rows.',
    costPerRun: 0,
    requires: 'gsc',
  },
  {
    id: 'crawl',
    label: 'Re-crawl this site',
    description: 'Refresh the SEO/AEO/GEO scores and the gap baseline.',
    recommended: 'weekly',
    why: 'Gap lists and scores are measured against the last crawl, so a stale crawl makes every other screen stale.',
    costPerRun: 0,
    requires: null,
  },
  {
    id: 'pagespeed',
    label: 'PageSpeed retest',
    description: 'Re-run Lighthouse on the pages with the most impressions.',
    recommended: 'weekly',
    why: 'Core Web Vitals move when the site is deployed, not on their own.',
    costPerRun: 0,
    requires: 'pagespeed',
  },
  {
    id: 'competitors',
    label: 'Re-crawl competitors',
    description: 'Refresh competitor profiles, which the gap queue is built from.',
    recommended: 'monthly',
    why: 'Competitor sites change slowly, and one pass over six of them is around 150 page fetches.',
    costPerRun: 0,
    requires: null,
  },
  {
    id: 'visibility',
    label: 'AI visibility sweep',
    description: 'Ask the answer engine every tracked question and record who it cites.',
    // Off until someone picks a frequency: this setting is the only thing standing between adding a
    // site and a recurring charge, now that the environment no longer gates it by default
    recommended: 'off',
    advised: 'weekly',
    // The real figure per question, so the estimate below is arithmetic rather than a guess
    costPerQuestion: 0.0055,
    why: 'Off by default: it costs about $0.0055 per question. The only measure of whether any of this is working, so weekly when on.',
    costPerRun: 0.12,
    requires: 'ai',
  },
  {
    id: 'livecheck',
    label: 'Check published articles',
    description: 'Confirm each published article is on the website, and each withdrawn one has gone.',
    recommended: 'daily',
    why: 'Publishing hands an article to the website; a failed build or a stale cache only shows up by looking at the real page.',
    costPerRun: 0,
    requires: null,
  },
  {
    id: 'alerts',
    label: 'Raise alerts',
    description: 'Look for ranking drops, a fall in clicks, lost AI citations and new competitors.',
    recommended: 'daily',
    why: 'It only compares data the other tasks already collected (Search Console, the last two visibility sweeps), so it costs nothing. Each finding is raised once.',
    costPerRun: 0,
    requires: null,
  },
  {
    id: 'socialmetrics',
    label: 'Collect social results',
    description: 'Ask n8n for followers, and each recent post’s views, likes, comments and shares, on Facebook, Instagram and YouTube.',
    recommended: 'daily',
    why: 'Free: n8n reads the numbers with the sign-ins it already has. Performance and the agent report show them; posts are followed for 30 days.',
    costPerRun: 0,
    requires: null,
  },
  {
    id: 'marketingplan',
    label: 'Plan next week’s marketing',
    description: 'Research, then draft a content plan for next week, for a person to review and accept.',
    recommended: 'off',
    advised: 'weekly',
    why: 'Off by default: it spends on trend research and planning, and every plan needs a person to accept it. Weekly when on.',
    costPerRun: 0.05,
    requires: null,
  },
  {
    id: 'marketinglearn',
    label: 'Improve marketing every day',
    description:
      'Research the market (live trends, searches, competitors), judge every post against its prediction, learn what works for this audience, and change the posts nobody has approved yet: better hours, formats and topics, and a second take on a post that is behind. What it changes in an accepted plan is written for approval.',
    // On by default although it spends (the user's decision, 2026-10-19: improving every day is what the agent is
    // for), and a person may turn it off to save the cost. It skips a site with no channels on the Brand screen
    startsOn: true,
    recommended: 'daily',
    frequencies: ['off', 'daily', 'weekly'],
    // About $0.03 of trend research a day (reused by the weekly plan), a little planning when a topic is
    // replaced, and about $0.01 per piece it writes (at most 10 a run)
    why: 'On by default, because improving every day is what the agent is for. It spends about $1–2 a month on research plus $0.01 a piece it writes; turn it off to save that. Nothing is approved or published by it: every piece waits for a person.',
    costPerRun: 0.06,
    requires: null,
  },
  {
    id: 'inbox',
    label: 'Answer the inbox',
    description: 'Draft replies to new comments and messages, and score new leads (segment, intent, next message). Replies wait for a person to approve them; nothing is posted on its own.',
    recommended: 'off',
    advised: 'daily',
    why: 'Off by default: drafting is one AI call per ten comments and one per lead (about $0.01 each). Comments arrive with the daily results collection.',
    costPerRun: 0.03,
    requires: 'ai',
  },
  {
    id: 'toolkit',
    label: 'Run the marketing tools',
    description: 'Run the tools the agent recommends (reply drafts for new comments, scoring new leads, reach checks on drafts, missing personas…) with inputs filled from the app’s own data. Directory and backlink finds go straight to the link tracker; nothing is posted or sent.',
    recommended: 'off',
    advised: 'daily',
    why: 'Off by default: each tool run is one AI call (about $0.01). At most 3 tools per run, and never the same input twice.',
    costPerRun: 0.03,
    requires: 'ai',
  },
  {
    id: 'publishing',
    label: 'Publish approved posts',
    description: 'Check that scheduled posts went out, record where, and retry ones that failed for a passing reason.',
    // Costs nothing and only acts on posts a person approved and scheduled, so it is on by default:
    // without it a post handed to the publishing service is never confirmed and a failure never retried
    recommended: 'continuous',
    frequencies: ['off', 'continuous', 'daily'],
    why: 'Publishing times are held by the publishing service, so this only confirms and retries. Pausing it does not stop a post already handed over; unschedule the post for that.',
    costPerRun: 0,
    requires: null,
  },
  {
    id: 'media',
    label: 'Finish pictures and videos',
    description: 'Make the slides, picture or video for any piece waiting for approval that does not have them yet: one the media agent could not finish (a restart, a passing failure), tried up to 3 times.',
    // Free (the same free paths the media agent uses after writing), and without it a piece whose video was
    // lost to a restart reaches the approver with nothing to approve
    recommended: 'continuous',
    frequencies: ['off', 'continuous', 'daily'],
    why: 'Free, and a piece should reach approval ready to publish. At most 2 pieces per check; a video takes a minute or more. Brand → Brand kit → Automatic media turns the agent off.',
    costPerRun: 0,
    requires: null,
  },
  {
    id: 'designlearn',
    label: 'Learn from the designs',
    description:
      'Study this brand’s AI-designed posts: which a person approved, rejected or swapped for another drawing, and how the published ones did against a typical post. The best become the art director’s examples, the rest become things to avoid.',
    recommended: 'weekly',
    frequencies: ['off', 'daily', 'weekly'],
    why: 'Free: it only reads what the app already keeps (no AI call). Weekly, because a post’s results settle over its first week. A change in style is shown in the agent report.',
    costPerRun: 0,
    requires: null,
  },
  {
    id: 'designtrends',
    label: 'Read design trends',
    description:
      'Search the web for how social posts in this business’s industry and country are designed now (layouts, typography, colour, photography, formats). Only notes backed by a page the search read are kept, as ideas for the art director.',
    recommended: 'off',
    advised: 'weekly',
    frequencies: ['off', 'weekly', 'monthly'],
    why: 'Off by default: one search-grounded call (Perplexity) of about a cent a run. Weekly when on; each run is in the agent report with its sources.',
    costPerRun: 0.01,
    requires: null,
  },
  {
    id: 'calling',
    label: 'AI calling',
    description: 'Call each new enquiry with the AI voice agent (Muktam, or Tata Smartflo with our own agent), retry missed calls within calling hours, and send the WhatsApp and SMS follow-up.',
    // The master switch for AI calls, not only the retries: an enquiry n8n forwards is called at once only
    // while this is on. Every call costs money and reaches a real person, so it starts off
    recommended: 'off',
    advised: 'continuous',
    frequencies: ['off', 'continuous'],
    why: 'Off by default: every call costs Smartflo minutes plus the voice AI (about ₹2.5–10 a minute) and rings a real person. On, retries are checked every 15 minutes, at most 5 calls per check, only within the calling hours on the Calling page.',
    costPerRun: 0,
    requires: 'calling',
  },
  {
    id: 'campaigns',
    label: 'Send messaging campaigns',
    description: 'Send the next batch of every approved WhatsApp or SMS campaign (Messaging → Campaigns), and the due steps of active journeys, within sending hours and the daily limit.',
    // Nothing goes out that a person did not approve; this switch decides whether approved ones are sent at all
    recommended: 'off',
    advised: 'continuous',
    frequencies: ['off', 'continuous'],
    why: 'Off by default: every message costs what MSG91 charges (about ₹0.12 a WhatsApp utility message, ₹0.88 marketing) and reaches a real person. On, it sends at most 60 a check (every 15 minutes), only 10:00–21:00 and only campaigns and journeys a person approved.',
    costPerRun: 0,
    requires: null,
  },
  {
    id: 'messaginglearn',
    label: 'Learn from messaging results',
    description: 'Compare how templates, hours and channels do (delivered, read, replied) and suggest changes on Messaging → Learning for a person to accept.',
    recommended: 'daily',
    why: 'Free: code reads the messages already sent; nothing changes until a person accepts a suggestion.',
    costPerRun: 0,
    requires: null,
  },
  {
    id: 'callingreview',
    label: 'Review AI calls',
    description: "Read the day's answered calls, find where the agent went wrong, and suggest fixes (a better brief to accept, a rule for Muktam's prompt) on AI calling → Suggestions.",
    // Spends on AI, so off until someone turns it on; "Review now" on the Suggestions tab works either way
    recommended: 'off',
    advised: 'daily',
    frequencies: ['off', 'daily'],
    why: 'Off by default: it reads the day\'s new answered calls, up to 40, 8 to an AI call (about $0.02 each, so at most about $0.10 a day). Nothing changes until a person accepts a suggestion. A day with no new answered calls costs nothing.',
    costPerRun: 0.05,
    requires: null,
  },
  {
    id: 'linkcheck',
    label: 'Check tracked links',
    description: 'Open each live or submitted link in the link tracker and confirm it still points at the site.',
    recommended: 'weekly',
    why: 'Directory listings and coverage disappear without notice. At most 20 pages per run, stalest first, and it costs nothing.',
    costPerRun: 0,
    requires: null,
  },
  {
    id: 'backlinks',
    label: 'Collect and check backlinks',
    description: 'Ask Bing Webmaster Tools for the pages linking to the site, score new linking sites (Open PageRank), and open the pages that most need a check.',
    recommended: 'weekly',
    why: 'Links come and go without notice; a lost link from a strong site is caught the same week. Free: at most 25 pages opened and 100 sites scored per run.',
    costPerRun: 0,
    requires: null,
  },
  {
    id: 'mentions',
    label: 'Find news mentions',
    description: 'Search the news (GDELT) for the brand and open each new article: one that links becomes a backlink, one that only names the brand goes to the link tracker as an unlinked mention.',
    recommended: 'weekly',
    why: 'A writer who already named you is the easiest link to win. Free: at most 10 articles opened per run.',
    costPerRun: 0,
    requires: null,
  },
  {
    id: 'drafts',
    label: 'Write a draft',
    description: 'Take the top gap off the queue and write it, for a person to review.',
    recommended: 'off',
    advised: 'weekly',
    why: 'Off by default on purpose: this one spends money and creates work for a reviewer. Turn it on deliberately.',
    costPerRun: 0.15,
    requires: 'ai',
  },
];

export const taskById = (id) => TASKS.find((task) => task.id === id) ?? null;

/** What we advise for a task: its `advised` frequency, else its default. */
export const advisedFor = (task) => task?.advised ?? task?.recommended ?? null;

/** Every task at its default setting — what a site gets before anyone opens Settings. */
export const recommendedSchedules = () =>
  Object.fromEntries(TASKS.map((task) => [task.id, task.recommended]));

/** A stored (possibly partial, possibly stale) schedule map filled in with the recommendations. */
export function resolveSchedules(stored = {}) {
  const resolved = recommendedSchedules();
  for (const [id, frequency] of Object.entries(stored ?? {})) {
    if (taskById(id) && frequenciesFor(taskById(id)).includes(frequency)) resolved[id] = frequency;
  }
  return resolved;
}

/** When a task set to this frequency, last run then, becomes due. `null` when it never does. */
export function nextRunAt(frequency, lastRunAt) {
  if (!HOURS[frequency]) return null;
  // Never run: due now rather than one interval from now, or a fresh site sits idle for a week
  if (!lastRunAt) return new Date(0).toISOString();
  return new Date(new Date(lastRunAt).getTime() + HOURS[frequency] * 3600_000).toISOString();
}

export function isDue(frequency, lastRunAt, now = new Date()) {
  const next = nextRunAt(frequency, lastRunAt);
  return next != null && new Date(next).getTime() <= now.getTime();
}

/** First moment of the current calendar month, which is the window a budget is measured over. */
export const monthStart = (now = new Date()) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();

/**
 * May a paid task run?
 *
 * Refuses when the run could take the month past its cap rather than when the cap is already
 * breached: overshooting a budget you set and then reporting it afterwards is not a budget.
 *
 * @param {object} params `{ budgetUsd, spentUsd, costPerRun }`
 * @returns {{ allowed: boolean, reason?: string, remaining: number|null }}
 */
export function withinBudget({ budgetUsd = null, spentUsd = 0, costPerRun = 0 }) {
  if (budgetUsd == null) return { allowed: true, remaining: null };
  const remaining = Math.max(0, Number((budgetUsd - spentUsd).toFixed(4)));
  if (costPerRun === 0) return { allowed: true, remaining };
  if (spentUsd + costPerRun > budgetUsd) {
    return {
      allowed: false,
      remaining,
      reason: `would exceed the $${budgetUsd.toFixed(2)} monthly cap ($${spentUsd.toFixed(2)} spent, this run is about $${costPerRun.toFixed(2)})`,
    };
  }
  return { allowed: true, remaining };
}

/**
 * Everything the runner and the Settings screen need about one site's automation, in one shape.
 *
 * Both callers get the same answer to "what would run, when, and why not" — the screen is a view of
 * the runner's own decision rather than a second implementation that can disagree with it.
 *
 * @param {object} params `{ automation, lastRunAt, spentUsd, available, now }`
 *   `available` is `{ gsc, pagespeed, ai }`: whether each integration is configured at all
 */
export function planFor({ automation = {}, lastRunAt = {}, spentUsd = 0, available = {}, now = new Date() } = {}) {
  const schedules = resolveSchedules(automation.schedules);
  const budgetUsd = automation.monthlyBudgetUsd ?? null;
  const paused = Boolean(automation.paused);

  const tasks = TASKS.map((task) => {
    const frequency = schedules[task.id];
    const last = lastRunAt[task.id] ?? null;
    const budget = withinBudget({ budgetUsd, spentUsd, costPerRun: task.costPerRun });

    let blocked = null;
    if (paused) blocked = 'automation is paused';
    else if (task.requires && available[task.requires] === false) blocked = `${task.requires} is not configured`;
    else if (!budget.allowed) blocked = budget.reason;

    return {
      ...task,
      frequency,
      lastRunAt: last,
      nextRunAt: nextRunAt(frequency, last),
      due: frequency !== 'off' && !blocked && isDue(frequency, last, now),
      blocked,
    };
  });

  return {
    paused,
    budgetUsd,
    spentUsd: Number(spentUsd.toFixed(4)),
    remainingUsd: budgetUsd == null ? null : Math.max(0, Number((budgetUsd - spentUsd).toFixed(4))),
    monthFrom: monthStart(now),
    schedules,
    tasks,
    // What this schedule will cost in a month if nothing changes, so the cap can be set on evidence
    estimatedMonthlyUsd: estimateMonthly(tasks),
  };
}

/**
 * What a set of tasks costs per month at their current frequencies.
 *
 * A blocked task contributes nothing: counting a sweep the deployment has switched off would put a
 * number next to the spend cap that this site can never reach.
 */
export const estimateMonthly = (tasks) =>
  Number(
    tasks
      .reduce(
        (total, task) =>
          total + (task.blocked ? 0 : task.costPerRun * (HOURS[task.frequency] ? (24 * 30) / HOURS[task.frequency] : 0)),
        0,
      )
      .toFixed(2),
  );
