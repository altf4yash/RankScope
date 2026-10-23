import { generateJson } from '../../ai/aiClient.js';
import { PLATFORM_FORMATS, formatFor } from './schedule.js';

/**
 * The Marketing Planning Agent: from ranked opportunities to content ideas and campaigns.
 *
 * The model chooses what to post and why; it does not choose the dates (see `schedule.js`) and it
 * cannot invent its own evidence — every idea must name the opportunity it answers, and one that
 * names none is dropped. Its answer is then checked like any other untrusted input: platforms and
 * formats outside what the brand uses are corrected, personas and offerings are matched to real ones.
 *
 * With no AI provider, or when the call fails, `evidencePlan` builds a plain plan from the top
 * opportunities, so planning never stops working; the plan says which way it was made.
 */

const MAX_CAMPAIGNS = 3;
const OPPORTUNITIES_IN_PROMPT = 25;

const clean = (value, max = 300) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const norm = (value) => clean(value).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const PRIORITIES = ['high', 'medium', 'low'];

const priorityFromScore = (score) => (score >= 65 ? 'high' : score >= 45 ? 'medium' : 'low');

const SYSTEM = [
  'You are the planning agent for a marketing team. You turn researched opportunities into a content plan.',
  '',
  'Rules:',
  '- Write exactly the number of ideas asked for. Each idea answers ONE opportunity, named by its id.',
  '- Favour high-scoring opportunities, but mix sources and platforms: a week of one topic on one channel is a bad plan.',
  '- Use only the platforms listed, and a format that platform supports.',
  '- `title` is a working title. `angle` says in one or two sentences what the post shows or argues — specific',
  '  enough that a writer could start from it.',
  '- Follow the brand voice, compliance rules and banned terms in the brand briefing. Never plan a topic it says to avoid.',
  '- Never invent statistics, prices, customer stories or claims. If an angle needs a figure, say what kind of figure.',
  '- `preferredDate` only for an idea tied to a dated moment (YYYY-MM-DD, on or before the moment); otherwise empty.',
  '- `persona` and `offering` must be names from the lists given, or empty.',
  `- Up to ${MAX_CAMPAIGNS} campaigns, each grouping at least two ideas around one objective. None is fine.`,
  '- `summary`: two or three sentences a marketing lead would read to approve the week.',
  '- `theme`: when the plan has no theme set by the person, choose one short creative theme (3 to 8 words) that ties',
  '  the plan together, from the evidence: an occasion or festival inside the period, the season, or a strong trend.',
  '  It guides every post\'s examples and pictures, so make it visual. Leave it empty when a theme is given.',
].join('\n');

const SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    theme: { type: 'string', description: 'A short creative theme for the plan when none was given, else empty' },
    campaigns: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          objective: { type: 'string' },
          offering: { type: 'string' },
          persona: { type: 'string' },
          rationale: { type: 'string' },
        },
        required: ['name', 'objective', 'offering', 'persona', 'rationale'],
      },
    },
    ideas: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          angle: { type: 'string' },
          platform: { type: 'string' },
          format: { type: 'string' },
          opportunityId: { type: 'string' },
          campaign: { type: 'string', description: 'A campaign name from this answer, or empty' },
          persona: { type: 'string' },
          offering: { type: 'string' },
          cta: { type: 'string' },
          rationale: { type: 'string', description: 'Why this idea, in one sentence that cites the evidence' },
          priority: { type: 'string', description: 'high, medium or low' },
          preferredDate: { type: 'string' },
        },
        required: ['title', 'angle', 'platform', 'format', 'opportunityId', 'campaign', 'persona', 'offering', 'cta', 'rationale', 'priority', 'preferredDate'],
      },
    },
  },
  required: ['summary', 'campaigns', 'ideas'],
};

function promptFor({ digest, opportunities, period, count, platforms, formats, personas, offerings, taken, perPlatform = null, learnings = [], theme = null, blend = null }) {
  const lines = [
    digest,
    '',
    '# Plan to write',
    `Period: ${period.start} to ${period.end}`,
    `Ideas to write: ${count}`,
    `Platforms (use only these): ${platforms.map((p) => `${p} [${(PLATFORM_FORMATS[p] ?? []).join('/')}]`).join(', ')}`,
  ];
  if (perPlatform) {
    lines.push(`Ideas per platform (write exactly these): ${Object.entries(perPlatform).map(([platform, n]) => `${platform} ${n}`).join(', ')}`);
    lines.push('A platform posting most days needs variety: different opportunities, formats and openings across its week, never one topic twice.');
  }
  if (formats.length) lines.push(`Preferred formats: ${formats.join(', ')}`);
  // A person's direction for this plan (the user, 2026-10-22: a theme like "Forest + Pet" should drive every post)
  if (theme) lines.push(`Theme for this plan, set by the person (every idea carries it where it sensibly can, still built on the evidence below): ${theme}`);
  if (blend) lines.push(`About ${blend.share}% of the ideas on other categories should also carry ${blend.category} (the brand's reference category) in their angle; code marks which ones.`);
  if (learnings.length) {
    lines.push('', '# Measured on this audience (our own posts; lean towards what works, away from what does not)');
    for (const line of learnings) lines.push(`- ${line}`);
  }
  lines.push(`Personas: ${personas.map((p) => p.name).join(', ') || '(none defined)'}`);
  lines.push(`Offerings: ${offerings.map((o) => o.name).join(', ') || '(none defined)'}`);
  if (taken.length) lines.push(`Already planned or written recently (do not repeat): ${taken.slice(0, 30).join(' | ')}`);
  lines.push('', '# Opportunities (id · source · score · timing · title — evidence)');
  for (const opportunity of opportunities.slice(0, OPPORTUNITIES_IN_PROMPT)) {
    lines.push(
      `[${opportunity.id}] ${opportunity.sources.join('+')} · ${opportunity.score}` +
        `${opportunity.timing?.date ? ` · ${opportunity.timing.date}` : ''} · ${opportunity.title} — ${opportunity.reasons.slice(0, 3).join('; ')}`,
    );
  }
  return lines.join('\n');
}

/**
 * The model's plan, checked against what actually exists. Pure.
 *
 * @param {object} data the model's JSON
 * @param {object} ctx  `{ opportunities, platforms, formats, personas, offerings, period, count, taken }`
 * @returns {{ summary, campaigns, ideas, dropped: string[] }}
 */
export function cleanPlan(data, ctx) {
  const byId = new Map(ctx.opportunities.map((opportunity) => [opportunity.id, opportunity]));
  const byName = (list, name) => list.find((entry) => norm(entry.name) === norm(name)) ?? null;
  const taken = new Set((ctx.taken ?? []).map(norm));
  const dropped = [];
  const inPeriod = (date) => /^\d{4}-\d{2}-\d{2}$/.test(String(date)) && date >= ctx.period.start && date <= ctx.period.end;

  const campaigns = (Array.isArray(data?.campaigns) ? data.campaigns : [])
    .map((campaign) => ({
      name: clean(campaign?.name, 200),
      objective: clean(campaign?.objective, 500) || null,
      description: clean(campaign?.rationale, 1000) || null,
      offeringId: byName(ctx.offerings, campaign?.offering)?.id ?? null,
      personaId: byName(ctx.personas, campaign?.persona)?.id ?? null,
      startDate: ctx.period.start,
      endDate: ctx.period.end,
    }))
    .filter((campaign) => campaign.name)
    .slice(0, MAX_CAMPAIGNS);

  const ideas = [];
  const seen = new Set();
  (Array.isArray(data?.ideas) ? data.ideas : []).forEach((idea, index) => {
    const title = clean(idea?.title, 300);
    const opportunity = byId.get(clean(idea?.opportunityId, 40));
    if (!title) return dropped.push(`idea ${index + 1} had no title`);
    if (!opportunity) return dropped.push(`"${title}" named no opportunity from the research, so it has no evidence`);
    if (taken.has(norm(title)) || seen.has(norm(title))) return dropped.push(`"${title}" repeats something already planned`);
    seen.add(norm(title));

    const requested = clean(idea?.platform, 30).toLowerCase();
    const platform = ctx.platforms.includes(requested) ? requested : ctx.platforms[ideas.length % ctx.platforms.length];
    const campaignIndex = campaigns.findIndex((campaign) => norm(campaign.name) === norm(idea?.campaign));

    ideas.push({
      title,
      angle: clean(idea?.angle, 1000) || null,
      platform,
      format: formatFor(platform, clean(idea?.format, 30).toLowerCase(), ctx.formats),
      campaignIndex: campaignIndex >= 0 ? campaignIndex : null,
      personaId: byName(ctx.personas, idea?.persona)?.id ?? null,
      offeringId: byName(ctx.offerings, idea?.offering)?.id ?? null,
      cta: clean(idea?.cta, 300) || null,
      rationale: clean(idea?.rationale, 1000) || opportunity.reasons.join('; '),
      priority: PRIORITIES.includes(String(idea?.priority).toLowerCase()) ? String(idea.priority).toLowerCase() : priorityFromScore(opportunity.score),
      preferredDate: inPeriod(idea?.preferredDate) ? idea.preferredDate : inPeriod(opportunity.timing?.date) ? opportunity.timing.date : null,
      opportunity: snapshot(opportunity),
    });
  });

  // A campaign the ideas never joined is a heading with nothing under it
  const used = new Set(ideas.map((idea) => idea.campaignIndex).filter((index) => index != null));
  const kept = campaigns.map((campaign, index) => ({ campaign, index })).filter(({ index }) => used.has(index));
  const remap = new Map(kept.map(({ index }, position) => [index, position]));

  return {
    summary: clean(data?.summary, 2000) || null,
    // The agent's own theme, only when the person gave none (a short line; quotes go: they would be lettered)
    theme: ctx.theme ? null : clean(String(data?.theme ?? '').replace(/["“”]/g, ''), 80) || null,
    campaigns: kept.map(({ campaign }) => campaign),
    ideas: ideas.slice(0, ctx.count).map((idea) => ({ ...idea, campaignIndex: idea.campaignIndex == null ? null : remap.get(idea.campaignIndex) ?? null })),
    dropped,
  };
}

/** What an idea keeps of the opportunity behind it: enough to show the evidence, nothing more. */
const snapshot = (opportunity) => ({
  id: opportunity.id,
  source: opportunity.source,
  sources: opportunity.sources,
  title: opportunity.title,
  score: opportunity.score,
  reasons: opportunity.reasons,
  timing: opportunity.timing ?? null,
});

const ANGLE = {
  search: (title) => `Answer the search “${title}” directly in the first lines, then point to where we cover it in full.`,
  striking: (title) => `We nearly rank for “${title}”: answer it better than the pages above us, and link to our page on it.`,
  visibility: (title) => `Answer “${title}” clearly and specifically enough for an answer engine to quote.`,
  gap: (title) => `Competitors already cover this and we do not: ${title}.`,
  season: (title) => `Tie the brand to ${title} with a practical tip, posted in the run-up.`,
  trend: (title) => `What ${title} means for our customers, and what they should do about it.`,
  performance: () => 'Turn the published article into a short post that links back to it.',
};

/** Long-form sources suit a blog or a page when the brand uses one; moments and trends suit social. */
const LONG_FORM = new Set(['search', 'striking', 'visibility', 'gap']);

/**
 * A plan from the evidence alone: the top opportunities, one per slot, platforms rotated. Pure.
 * Used without an AI provider and when the planner call fails.
 */
export function evidencePlan(ctx) {
  const taken = new Set((ctx.taken ?? []).map(norm));
  const longForm = ctx.platforms.filter((platform) => platform === 'blog' || platform === 'website');
  const social = ctx.platforms.filter((platform) => !longForm.includes(platform));
  let rotation = 0;
  // With a per-channel rhythm, each idea goes to the channel (of the kind it suits) with the most room left
  const room = ctx.perPlatform ? { ...ctx.perPlatform } : null;
  const pick = (pool) => {
    if (!room) return pool[rotation++ % pool.length];
    const open = (list) => list.filter((platform) => (room[platform] ?? 0) > 0).sort((a, b) => room[b] - room[a]);
    const platform = open(pool)[0] ?? open(ctx.platforms)[0] ?? pool[0];
    if (room[platform]) room[platform] -= 1;
    return platform;
  };

  const ideas = ctx.opportunities
    .filter((opportunity) => !taken.has(norm(opportunity.title)))
    .slice(0, ctx.count)
    .map((opportunity) => {
      const pool = LONG_FORM.has(opportunity.source) && longForm.length ? longForm : social.length ? social : ctx.platforms;
      const platform = pick(pool);
      const title = opportunity.source === 'performance' ? opportunity.title : opportunity.title.charAt(0).toUpperCase() + opportunity.title.slice(1);
      return {
        title,
        angle: (ANGLE[opportunity.source] ?? ANGLE.search)(opportunity.title),
        platform,
        format: formatFor(platform, null, ctx.formats),
        campaignIndex: null,
        personaId: null,
        offeringId: null,
        cta: ctx.ctas?.[0] ?? null,
        rationale: opportunity.reasons.join('; '),
        priority: priorityFromScore(opportunity.score),
        preferredDate:
          opportunity.timing?.date && opportunity.timing.date >= ctx.period.start && opportunity.timing.date <= ctx.period.end
            ? opportunity.timing.date
            : null,
        opportunity: snapshot(opportunity),
      };
    });

  return {
    summary: `Built from the research evidence alone: the ${ideas.length} highest-ranked opportunities, one per slot. ` +
      'Edit the angles before writing — an AI planner would have written them for this brand.',
    campaigns: [],
    ideas,
    dropped: [],
  };
}

/**
 * Asks the model for a plan and checks it.
 * @returns {Promise<{ summary, campaigns, ideas, dropped, provider, model, costUsd }>}
 */
export async function planWithAi(ctx) {
  const { data, usage, provider, model } = await generateJson({
    label: 'marketing:plan',
    system: SYSTEM,
    schema: SCHEMA,
    prompt: promptFor(ctx),
    spend: ctx.spend ?? null,
  });
  return { ...cleanPlan(data, ctx), provider, model, costUsd: usage?.cost?.total_cost ?? null };
}
