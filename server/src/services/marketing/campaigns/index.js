import { config } from '../../../config/index.js';
import { marketingStore } from '../../../store/marketingStore.js';
import { planningStore } from '../../../store/planningStore.js';
import { HttpError } from '../../../utils/errors.js';
import { logger } from '../../../utils/logger.js';
import { generateJson, isAiConfigured } from '../../ai/aiClient.js';
import { describeProviderError } from '../../ai/providers.js';
import { recordEvent } from '../../audit/index.js';
import { brandDigest, buildBrandContext } from '../brand/context.js';
import { emptyProfile, marketOf, PLATFORMS, timezoneOf } from '../brand/profile.js';
import { date, parseGoals } from '../planning/inputs.js';
import { DEFAULT_PLATFORMS, DEFAULT_POSTS_PER_WEEK, PLATFORM_FORMATS, addDays, formatFor } from '../planning/schedule.js';
import { latestResearch, todayIn } from '../research/index.js';

/**
 * The campaign builder: an objective and measurable goals in; a campaign brief and a dated content
 * plan across its channels out.
 *
 * The plan's pieces become ideas in the backlog, each with its date. That is the whole integration:
 * the weekly planner schedules a dated backlog idea into its own week, and the content engine writes
 * it — either from the campaign directly, or when the week's plan is accepted. Nothing is written,
 * scheduled or published here.
 */

const MAX_DAYS = 92;
const MAX_PIECES = 20;
const MIN_PIECES = 3;
const STAGES = ['awareness', 'consideration', 'conversion'];

const clean = (value, max = 500) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanList = (value, { items = 6, max = 300 } = {}) =>
  (Array.isArray(value) ? value : []).map((entry) => clean(entry, max)).filter(Boolean).slice(0, items);
const daysBetween = (from, to) => Math.round((new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 86_400_000);

const SYSTEM = [
  'You are the campaign strategist on a marketing team. You turn an objective into a campaign: one key',
  'message, the proof behind it, the hooks that open each piece, and a content plan that moves the',
  'audience from awareness to consideration to conversion over the campaign dates.',
  '',
  'Rules:',
  '- The brand briefing is binding: voice, compliance rules, banned terms and claims, facts.',
  '- Proof points are things the business can actually show (from the briefing or its offerings). Never invent',
  '  statistics, testimonials, prices or awards; if proof is missing, say what proof would be needed.',
  '- Plan exactly the number of pieces asked for, only on the channels given, each with a format that channel supports.',
  '- Spread pieces across the dates; early pieces build awareness, late pieces convert. Dates are YYYY-MM-DD.',
  '- `opportunityId` is the id of a research opportunity the piece answers, when one fits; otherwise empty.',
  '- Say whether the campaign needs its own landing page (a single destination for its call to action).',
].join('\n');

const SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    summary: { type: 'string', description: 'Two or three sentences a marketing lead approves the campaign on' },
    keyMessage: { type: 'string', description: 'The one sentence every piece carries' },
    audienceInsight: { type: 'string', description: 'What the audience believes or worries about that this campaign answers' },
    proofPoints: { type: 'array', items: { type: 'string' } },
    hooks: { type: 'array', items: { type: 'string' } },
    cta: { type: 'string' },
    landingPage: {
      type: 'object',
      properties: { needed: { type: 'boolean' }, purpose: { type: 'string' } },
      required: ['needed', 'purpose'],
    },
    pieces: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          angle: { type: 'string' },
          platform: { type: 'string' },
          format: { type: 'string' },
          date: { type: 'string' },
          stage: { type: 'string', description: 'awareness, consideration or conversion' },
          opportunityId: { type: 'string' },
        },
        required: ['title', 'angle', 'platform', 'format', 'date', 'stage', 'opportunityId'],
      },
    },
  },
  required: ['name', 'summary', 'keyMessage', 'audienceInsight', 'proofPoints', 'hooks', 'cta', 'landingPage', 'pieces'],
};

/**
 * Validates a build request. Pure.
 * @param {object} body
 * @param {{ today: string, platforms: string[] }} ctx
 */
export function parseBuildRequest(body = {}, { today, platforms }) {
  const objective = clean(body.objective, 500);
  if (!objective) throw new HttpError(400, '"objective" is required: what should this campaign achieve?');
  const startDate = date(body.startDate, 'startDate', { required: true });
  const endDate = date(body.endDate, 'endDate', { required: true });
  if (endDate < startDate) throw new HttpError(400, '"endDate" must be on or after "startDate"');
  if (endDate < today) throw new HttpError(400, 'A campaign cannot end in the past');
  if (daysBetween(startDate, endDate) > MAX_DAYS) throw new HttpError(400, `A campaign can run for at most ${MAX_DAYS} days`);

  const channels = (Array.isArray(body.channels) && body.channels.length ? body.channels : platforms).map((channel) =>
    String(channel).trim().toLowerCase(),
  );
  const unknown = channels.filter((channel) => !PLATFORMS.includes(channel));
  if (unknown.length) throw new HttpError(400, `Unknown channel(s): ${unknown.join(', ')}`);

  return {
    name: clean(body.name, 200) || null,
    objective,
    goals: parseGoals(body.goals),
    startDate,
    endDate,
    channels: [...new Set(channels)],
    offeringId: clean(body.offeringId, 36) || null,
    personaId: clean(body.personaId, 36) || null,
  };
}

/** How many pieces a campaign of this length gets at the brand's cadence. Pure. */
export const piecesFor = ({ startDate, endDate }, postsPerWeek = DEFAULT_POSTS_PER_WEEK) =>
  Math.max(MIN_PIECES, Math.min(MAX_PIECES, Math.round(((daysBetween(startDate, endDate) + 1) / 7) * postsPerWeek)));

/**
 * The model's campaign, checked against what exists. Pure.
 *
 * Pieces off the campaign's channels are moved onto them, formats are made valid, dates are kept
 * inside the campaign (an invalid one is spread evenly instead), and a landing page the brief says it
 * needs is added to the plan if the model forgot it.
 */
export function cleanCampaign(data, request, { count, opportunities = [] }) {
  const byId = new Map(opportunities.map((opportunity) => [opportunity.id, opportunity]));
  const span = daysBetween(request.startDate, request.endDate);
  const inRange = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value)) && value >= request.startDate && value <= request.endDate;
  const name = clean(data?.name, 200) || request.name || clean(request.objective, 80);

  const raw = (Array.isArray(data?.pieces) ? data.pieces : []).filter((piece) => clean(piece?.title)).slice(0, count);
  const pieces = raw.map((piece, index) => {
    const requested = clean(piece.platform, 30).toLowerCase();
    const platform = request.channels.includes(requested) ? requested : request.channels[index % request.channels.length];
    const opportunity = byId.get(clean(piece.opportunityId, 40)) ?? null;
    return {
      title: clean(piece.title, 300),
      angle: clean(piece.angle, 1000) || null,
      platform,
      format: formatFor(platform, clean(piece.format, 30).toLowerCase()),
      date: inRange(piece.date) ? piece.date : addDays(request.startDate, Math.round((span * index) / Math.max(1, raw.length - 1))),
      stage: STAGES.includes(clean(piece.stage, 20).toLowerCase()) ? clean(piece.stage, 20).toLowerCase() : STAGES[Math.min(2, Math.floor((index * 3) / Math.max(1, raw.length)))],
      opportunity,
    };
  });

  const landingPage = {
    needed: Boolean(data?.landingPage?.needed),
    purpose: clean(data?.landingPage?.purpose, 800) || null,
  };
  if (landingPage.needed && !pieces.some((piece) => piece.platform === 'website' && piece.format === 'page')) {
    pieces.unshift({
      title: `Landing page: ${name}`,
      angle: landingPage.purpose,
      platform: 'website',
      format: 'page',
      date: request.startDate,
      stage: 'conversion',
      opportunity: null,
    });
  }

  return {
    name,
    brief: {
      summary: clean(data?.summary, 1000) || null,
      keyMessage: clean(data?.keyMessage, 400) || null,
      audienceInsight: clean(data?.audienceInsight, 600) || null,
      proofPoints: cleanList(data?.proofPoints),
      hooks: cleanList(data?.hooks, { items: 8, max: 200 }),
      cta: clean(data?.cta, 200) || null,
      landingPage,
    },
    pieces: pieces.sort((a, b) => a.date.localeCompare(b.date)),
  };
}

function promptFor({ digest, request, count, offering, persona, opportunities }) {
  const lines = [
    digest,
    '',
    '# Campaign to build',
    `Objective: ${request.objective}`,
    request.goals.length ? `Goals: ${request.goals.map((goal) => `${goal.metric}${goal.target ? ` — ${goal.target}` : ''}`).join('; ')}` : null,
    `Dates: ${request.startDate} to ${request.endDate}`,
    `Channels (use only these): ${request.channels.map((channel) => `${channel} [${(PLATFORM_FORMATS[channel] ?? []).join('/')}]`).join(', ')}`,
    `Pieces to plan: ${count}`,
    offering ? `Offering: ${offering.name}${offering.benefits?.length ? ` (benefits: ${offering.benefits.join('; ')})` : ''}` : null,
    persona ? `Audience: ${persona.name}${persona.description ? ` — ${persona.description}` : ''}` : null,
    request.name ? `Working name: ${request.name}` : null,
  ];
  if (opportunities.length) {
    lines.push('', '# Research opportunities (id · title — evidence)');
    for (const opportunity of opportunities.slice(0, 15)) lines.push(`[${opportunity.id}] ${opportunity.title} — ${opportunity.reasons.slice(0, 2).join('; ')}`);
  }
  return lines.filter((line) => line != null).join('\n');
}

const STAGE_PRIORITY = { awareness: 'medium', consideration: 'medium', conversion: 'high' };

/**
 * Builds a campaign with the model and stores it, with its pieces as dated backlog ideas.
 * @returns {Promise<{ campaign, ideas }>}
 */
export async function buildCampaign(site, body, actor) {
  if (!isAiConfigured()) throw new HttpError(503, 'Building a campaign needs an AI provider. You can still add one by hand.');

  const [profileRow, offerings, personas, research, context] = await Promise.all([
    marketingStore.getProfile(site.id),
    marketingStore.listOfferings(site.id),
    marketingStore.listPersonas(site.id),
    latestResearch(site),
    buildBrandContext(site),
  ]);
  const profile = profileRow ?? emptyProfile(site.id);
  const prefs = profile.contentPreferences ?? {};
  const today = todayIn(timezoneOf(profile, marketOf(profile, config.visibility.country)));
  const request = parseBuildRequest(body, { today, platforms: prefs.platforms?.length ? prefs.platforms : DEFAULT_PLATFORMS });

  const offering = offerings.find((entry) => entry.id === request.offeringId) ?? null;
  const persona = personas.find((entry) => entry.id === request.personaId) ?? null;
  if (request.offeringId && !offering) throw new HttpError(404, 'Offering not found');
  if (request.personaId && !persona) throw new HttpError(404, 'Persona not found');

  const count = piecesFor(request, prefs.postsPerWeek || DEFAULT_POSTS_PER_WEEK);
  const opportunities = research?.opportunities ?? [];

  let result;
  try {
    result = await generateJson({
      label: 'marketing:campaign',
      system: SYSTEM,
      schema: SCHEMA,
      prompt: promptFor({ digest: brandDigest(context), request, count, offering, persona, opportunities }),
      spend: { siteId: site.id, feature: 'campaign' },
    });
  } catch (err) {
    const { status, message } = describeProviderError(err);
    throw new HttpError(status >= 500 ? 502 : status, message);
  }
  const plan = cleanCampaign(result.data, request, { count, opportunities });
  if (!plan.pieces.length) throw new HttpError(502, 'The campaign builder returned no content plan. Try again.');

  const createdBy = actor?.username ?? actor?.name ?? null;
  const campaign = await planningStore.campaigns.insert({
    siteId: site.id,
    planId: null,
    name: plan.name,
    objective: request.objective,
    goals: request.goals,
    channels: request.channels,
    brief: { ...plan.brief, costUsd: result.usage?.cost?.total_cost ?? null, provider: result.provider, model: result.model },
    description: plan.brief.summary,
    offeringId: offering?.id ?? null,
    personaId: persona?.id ?? null,
    startDate: request.startDate,
    endDate: request.endDate,
    status: 'draft',
    source: 'ai',
    createdBy,
  });

  const ideas = await planningStore.ideas.insertMany(
    plan.pieces.map((piece) => ({
      siteId: site.id,
      planId: null,
      campaignId: campaign.id,
      researchRunId: piece.opportunity ? research?.id ?? null : null,
      title: piece.title,
      angle: piece.angle,
      platform: piece.platform,
      format: piece.format,
      plannedDate: piece.date,
      personaId: persona?.id ?? null,
      offeringId: offering?.id ?? null,
      cta: plan.brief.cta,
      rationale: `Campaign "${plan.name}", ${piece.stage} stage. ${plan.brief.keyMessage ?? ''}`.trim(),
      // The evidence: the research opportunity it answers, or the campaign's own objective and goals
      opportunity: piece.opportunity
        ? { id: piece.opportunity.id, source: piece.opportunity.source, sources: piece.opportunity.sources, title: piece.opportunity.title, score: piece.opportunity.score, reasons: piece.opportunity.reasons, timing: piece.opportunity.timing ?? null }
        : { id: null, source: 'campaign', sources: ['campaign'], title: plan.name, score: null, reasons: [request.objective, ...request.goals.map((goal) => `${goal.metric}${goal.target ? `: ${goal.target}` : ''}`)], timing: null },
      priority: STAGE_PRIORITY[piece.stage] ?? 'medium',
      status: 'backlog',
      source: 'ai',
      createdBy,
    })),
  );

  recordEvent({
    actor,
    agent: 'campaign-agent',
    siteId: site.id,
    action: 'marketing.campaign.build',
    entityType: 'marketing_campaign',
    entityId: campaign.id,
    summary: `Built the campaign "${campaign.name}": ${ideas.length} pieces, ${request.startDate} – ${request.endDate}`,
    details: { goals: request.goals, channels: request.channels, costUsd: campaign.brief.costUsd },
  });
  logger.info(`Campaigns: ${site.domain} "${campaign.name}" — ${ideas.length} pieces`);
  return { campaign, ideas };
}
