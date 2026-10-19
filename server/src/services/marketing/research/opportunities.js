import { createHash } from 'node:crypto';

/**
 * Research signals → one ranked list of opportunities. Pure.
 *
 * Every source the platform has — what people search, what we nearly rank for, what answer engines
 * stopped citing us for, what competitors cover, what is trending, what is coming up in the calendar,
 * what we already published — becomes the same shape: a title, a score, the evidence, and the
 * reasons in words. The planner then chooses from this list, and every idea it writes points back at
 * one entry, so "why are we posting this?" always has an answer a person can check.
 *
 * Scores are comparable across sources on purpose (0–100, roughly "how strong is the evidence and how
 * soon does it matter"), but they are a ranking aid, not a forecast.
 */

const MAX_OPPORTUNITIES = 40;

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
const keyOf = (title) => clean(title).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const idOf = (source, title) => createHash('sha1').update(`${source}\n${keyOf(title)}`).digest('hex').slice(0, 12);
const clamp = (value) => Math.max(0, Math.min(100, Math.round(value)));

/** 0–1 from impressions: 1 at ~1,000. The same log shape as the gap queue, scaled for social-sized demand. */
const demandOf = (impressions) => Math.min(1, Math.log10((impressions ?? 0) + 1) / 3);

const MOMENTUM_SCORE = { rising: 65, seasonal: 55, steady: 45 };

/** How much an upcoming date matters now: the run-up (1–3 weeks out) is when content earns its keep. */
function proximityBonus(daysAway) {
  if (daysAway == null) return 0;
  if (daysAway <= 6) return 8;
  if (daysAway <= 21) return 15;
  return 5;
}

function fromSearch(search) {
  if (!search?.available) return [];
  const striking = new Map((search.strikingDistance ?? []).map((query) => [query.query, query]));
  return (search.topNonBrandQueries ?? []).map((query) => {
    const near = striking.get(query.query);
    const reasons = [`${query.impressions} Google impressions in 28 days`, `average position #${query.position ?? '—'}`];
    if (near) reasons.push(`on page two: about ${near.estimatedGain} more clicks a month at position 3`);
    return {
      source: near ? 'striking' : 'search',
      title: query.query,
      score: 30 + 40 * demandOf(query.impressions) + (near ? 15 : 0),
      reasons,
      evidence: { impressions: query.impressions, clicks: query.clicks, position: query.position, estimatedGain: near?.estimatedGain ?? null },
    };
  });
}

function fromVisibility(visibility) {
  if (!visibility?.available) return [];
  return [
    ...(visibility.lost ?? []).map((question) => ({
      source: 'visibility',
      title: question,
      score: 70,
      reasons: ['the answer engine cited us for this last time and has stopped'],
      evidence: { kind: 'lost' },
    })),
    ...(visibility.nearMisses ?? []).map((question) => ({
      source: 'visibility',
      title: question,
      score: 60,
      reasons: ['the answer engine reads our page for this but quotes a competitor'],
      evidence: { kind: 'near-miss' },
    })),
  ];
}

function fromGaps(gaps) {
  if (!gaps?.available) return [];
  return (gaps.top ?? []).map((gap) => ({
    source: 'gap',
    title: gap.title,
    score: gap.priority ?? 40,
    reasons: gap.reasons?.length ? gap.reasons : ['competitors cover this and we do not'],
    evidence: { kind: gap.kind, competitors: gap.competitors ?? null },
  }));
}

function fromPerformance(performance) {
  return (performance?.published ?? [])
    .filter((article) => article.status === 'live')
    .map((article) => {
      const reasons = article.impressions
        ? [`already published and seen ${article.impressions} times in Google`, 'repurposing reuses researched, approved copy']
        : ['already published and approved', 'repurposing reuses researched, approved copy'];
      return {
        source: 'performance',
        title: `Repurpose “${article.title}”`,
        score: 35 + 30 * demandOf(article.impressions),
        reasons,
        evidence: { slug: article.slug, url: article.url, impressions: article.impressions ?? 0, clicks: article.clicks ?? 0 },
      };
    });
}

function fromMoments(moments) {
  return (moments ?? []).map((moment) => ({
    source: 'season',
    title: moment.name,
    score: moment.relevance === 'direct' ? (moment.kind === 'season' ? 45 : 50) + proximityBonus(moment.daysAway) : 25,
    reasons: [
      moment.kind === 'season' ? `season runs until ${moment.endDate}` : `${moment.date} (${moment.daysAway} days away)`,
      moment.relevance === 'direct' ? `matches this business: ${moment.matched.join(', ')}` : 'a general moment almost any brand can join',
      ...(moment.note ? [moment.note] : []),
    ],
    timing: { date: moment.date, endDate: moment.endDate ?? null },
    evidence: { kind: moment.kind, relevance: moment.relevance },
  }));
}

function fromTrends(trends) {
  if (!trends?.available) return [];
  return [
    ...(trends.items ?? []).map((trend) => ({
      source: 'trend',
      title: trend.topic,
      score: MOMENTUM_SCORE[trend.momentum] ?? 45,
      reasons: [trend.whyNow, ...(trend.questions?.length ? [`people ask: ${trend.questions.slice(0, 2).join(' / ')}`] : [])].filter(Boolean),
      evidence: { momentum: trend.momentum, sources: trend.sources },
    })),
    ...(trends.events ?? []).map((event) => ({
      source: 'trend',
      title: event.name,
      score: 55 + proximityBonus(event.daysAway),
      reasons: [`${event.date} (${event.daysAway} days away)`, event.why].filter(Boolean),
      timing: { date: event.date, endDate: null },
      evidence: { kind: 'event', sources: event.source ? [event.source] : [] },
    })),
  ];
}

const mentions = (title, phrases) => {
  const text = ` ${keyOf(title)} `;
  return phrases.some((phrase) => {
    const key = keyOf(phrase);
    return key && text.includes(` ${key} `);
  });
};

/**
 * @param {object} signals `{ search, visibility, gaps, performance, moments, trends }`
 * @param {object} [options]
 * @param {(text: string) => 'on'|'off'|'neutral'} [options.stanceOf] the focus category tilt
 * @param {string[]} [options.prioritize] brand topics to push up
 * @param {string[]} [options.avoid]      brand topics never to plan
 * @param {object} [options.sourceLifts]  the learning loop's measured multiplier per source (`{ trend: { lift, raw, sample } }`)
 * @returns {{ opportunities: object[], excluded: object[] }}
 */
export function rankOpportunities(signals, { stanceOf = () => 'neutral', prioritize = [], avoid = [], sourceLifts = {} } = {}) {
  const raw = [
    ...fromSearch(signals.search),
    ...fromVisibility(signals.visibility),
    ...fromGaps(signals.gaps),
    ...fromPerformance(signals.performance),
    ...fromMoments(signals.moments),
    ...fromTrends(signals.trends),
  ].filter((entry) => clean(entry.title));

  const excluded = [];
  const merged = new Map();

  for (const entry of raw) {
    if (mentions(entry.title, avoid)) {
      excluded.push({ source: entry.source, title: entry.title, reason: 'matches a topic the brand avoids' });
      continue;
    }

    const reasons = [...entry.reasons];
    let score = entry.score;
    const focus = stanceOf(entry.title);
    if (focus === 'on') {
      score += 10;
      // The gap queue already says so on its own rows; saying it twice reads as two reasons
      if (!reasons.some((reason) => /focus category/i.test(reason))) reasons.push('in the focus category');
    } else if (focus === 'off') {
      score *= 0.7;
    }
    if (mentions(entry.title, prioritize)) {
      score += 10;
      reasons.push('a topic the brand prioritises');
    }
    // What our own posts from this kind of evidence actually got (the learning loop), when it clearly differs
    const measured = sourceLifts[entry.source];
    if (measured && Math.abs(measured.raw - 1) >= 0.2) {
      score *= measured.lift;
      reasons.push(
        measured.raw > 1
          ? `our posts from this kind of evidence got ${measured.raw}× our typical result`
          : `our posts from this kind of evidence got ${Math.round(measured.raw * 100)}% of our typical result`,
      );
    }

    const key = keyOf(entry.title);
    const existing = merged.get(key);
    if (existing) {
      // One subject from two sources is stronger evidence, not two pieces of work
      existing.sources = [...new Set([...existing.sources, entry.source])];
      existing.reasons = [...new Set([...existing.reasons, ...reasons])].slice(0, 5);
      existing.score = Math.max(existing.score, score) + 5;
      existing.timing ??= entry.timing ?? null;
      continue;
    }
    merged.set(key, {
      id: idOf(entry.source, entry.title),
      source: entry.source,
      sources: [entry.source],
      title: clean(entry.title),
      score,
      reasons: reasons.slice(0, 5),
      focus,
      timing: entry.timing ?? null,
      evidence: entry.evidence ?? null,
    });
  }

  const opportunities = [...merged.values()]
    .map((entry) => ({ ...entry, score: clamp(entry.score) }))
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, MAX_OPPORTUNITIES);

  return { opportunities, excluded };
}

export const OPPORTUNITY_SOURCES = ['search', 'striking', 'visibility', 'gap', 'performance', 'season', 'trend'];
