import { config } from '../../../config/index.js';
import { contentStore, CONTENT_LIST_FIELDS } from '../../../store/contentStore.js';
import { draftStore } from '../../../store/draftStore.js';
import { marketingStore } from '../../../store/marketingStore.js';
import { planningStore } from '../../../store/planningStore.js';
import { publicationStore } from '../../../store/publicationStore.js';
import { siteStore } from '../../../store/siteStore.js';
import { HttpError } from '../../../utils/errors.js';
import { logger } from '../../../utils/logger.js';
import { isAiConfigured, isGrounded } from '../../ai/aiClient.js';
import { describeProviderError } from '../../ai/providers.js';
import { recordEvent } from '../../audit/index.js';
import { generateContent, toMarkdown } from '../../content/index.js';
import { applyFills } from '../../pipeline/placeholders.js';
import { scoreDraft, storedScores } from '../../pipeline/scoreDraft.js';
import { brandDigest, buildBrandContext } from '../brand/context.js';
import { emptyProfile, marketOf, PLATFORMS, timezoneOf } from '../brand/profile.js';
import { DEFAULT_TIME, PLATFORM_FORMATS } from '../planning/schedule.js';
import { revisionNotesFor, reviewContent } from '../quality/index.js';
import { ensureDisclaimers, titleOf, writePiece } from './engine.js';
import { listSpecs, specFor } from './platforms.js';

/**
 * The content engine as a service: what gets written, from what, and what happens to it after.
 *
 * Writing is slow (10–30s a piece) and a plan can hold twenty pieces, so requests only create the
 * rows — status `generating` — and a single background worker writes them one at a time. The screen
 * polls. A row stuck in `generating` after a restart is marked `failed` ("interrupted") the next time
 * anyone reads it, so nothing waits forever.
 *
 * Nothing here approves or publishes. A piece that passes the AI review waits as `pending_approval`;
 * one that does not stays a `draft` with the findings, after one automatic rewrite.
 */

/** A `generating` row this process is not working on, older than this, was orphaned by a restart. */
const STALE_GENERATING_MS = 2 * 60_000;
const MAX_REPURPOSE_TARGETS = 5;
const MAX_AD_HOC_TITLE = 300;

const actorName = (actor) => actor?.username ?? actor?.name ?? null;
const now = () => new Date().toISOString();

// ---------------------------------------------------------------------------------------------------
// Brand context, cached per site for a few minutes: a batch of twenty pieces should not rebuild the
// gap report twenty times

const BRAND_TTL_MS = 5 * 60_000;
const brandCache = new Map();

async function brandFor(site) {
  const hit = brandCache.get(site.id);
  if (hit && Date.now() - hit.at < BRAND_TTL_MS) return hit.value;

  const [profileRow, offerings, personas, facts, context] = await Promise.all([
    marketingStore.getProfile(site.id),
    marketingStore.listOfferings(site.id),
    marketingStore.listPersonas(site.id),
    marketingStore.listFacts(site.id),
    buildBrandContext(site),
  ]);
  const profile = profileRow ?? emptyProfile(site.id);
  const value = {
    profile,
    offerings,
    personas,
    digest: brandDigest(context),
    finishing: {
      disclaimers: profile.compliance?.disclaimers ?? [],
      // Only verified facts fill a token: an unchecked value must not reach a post
      facts: Object.fromEntries(facts.filter((fact) => fact.verifiedAt).map((fact) => [fact.key, fact.value])),
      hashtags: profile.contentPreferences?.hashtags ?? [],
    },
  };
  brandCache.set(site.id, { at: Date.now(), value });
  return value;
}

/** Call after the brand changes, so the next piece is written to the new version. */
export const forgetBrand = (siteId) => brandCache.delete(siteId);

// ---------------------------------------------------------------------------------------------------
// Briefs

/**
 * What one piece is written from. Pure.
 * @param {object} parts `{ title, item, idea, campaign, persona, offering, profile, extra }`
 */
export function briefFrom({ title, item = null, idea = null, campaign = null, persona = null, offering = null, profile = {}, extra = {} }) {
  const prefs = profile.contentPreferences ?? {};
  return {
    title: title ?? item?.title ?? idea?.title ?? 'Untitled',
    angle: idea?.angle ?? extra.angle ?? null,
    rationale: idea?.rationale ?? null,
    evidence: idea?.opportunity?.reasons ?? [],
    opportunity: idea?.opportunity ? { source: idea.opportunity.source, title: idea.opportunity.title } : null,
    notes: item?.notes ?? null,
    campaign: campaign && {
      id: campaign.id,
      name: campaign.name,
      objective: campaign.objective,
      keyMessage: campaign.brief?.keyMessage ?? null,
      hooks: campaign.brief?.hooks ?? [],
    },
    persona: persona && { name: persona.name, description: persona.description, pains: persona.pains ?? [], goals: persona.goals ?? [] },
    offering: offering && { name: offering.name, benefits: offering.benefits ?? [] },
    cta: idea?.cta ?? campaign?.brief?.cta ?? prefs.ctas?.[0] ?? null,
    hashtags: prefs.hashtags ?? [],
    source: extra.source ?? null,
    instruction: extra.instruction ?? null,
  };
}

/** Keywords for an article: the search it answers, when the evidence is a search. */
const keywordsFor = (brief) => (['search', 'striking', 'visibility'].includes(brief.opportunity?.source) ? [brief.opportunity.title] : []);

/** The brief, condensed into the long-form generator's "notes" field. */
function articleNotes(brief, profile) {
  const voice = profile.voice ?? {};
  return [
    brief.angle && `Angle: ${brief.angle}`,
    brief.rationale && `Why: ${brief.rationale}`,
    brief.campaign?.keyMessage && `Carry the campaign message: ${brief.campaign.keyMessage}`,
    brief.offering && `Offering: ${brief.offering.name}`,
    brief.cta && `End with this call to action: ${brief.cta}`,
    voice.bannedTerms?.length && `Never use: ${voice.bannedTerms.join(', ')}`,
    profile.compliance?.bannedClaims?.length && `Never claim: ${profile.compliance.bannedClaims.join('; ')}`,
    brief.instruction && `Reviewer instruction: ${brief.instruction}`,
  ]
    .filter(Boolean)
    .join(' ')
    .slice(0, 2000);
}

// ---------------------------------------------------------------------------------------------------
// The worker

const queue = [];
const active = new Set();
let working = false;

function enqueue(job) {
  queue.push(job);
  active.add(job.contentId);
  if (!working) drain();
}

async function drain() {
  working = true;
  while (queue.length) {
    const job = queue.shift();
    try {
      await runJob(job);
    } catch (err) {
      logger.error(`Content: job ${job.contentId} crashed: ${err.message}`);
    } finally {
      active.delete(job.contentId);
    }
  }
  working = false;
}

/** The article spec the review reads a long-form draft through: the markdown is the copy. */
const articleReviewSpec = (markdown) => ({ platform: 'blog', label: 'Blog article', limits: {}, checkText: () => markdown, textOf: () => markdown });

async function writeArticle(site, row, brand) {
  const brief = row.brief;
  const keywords = keywordsFor(brief);
  const generated = await generateContent({
    format: 'blog',
    topic: brief.title,
    keywords,
    audience: brief.persona?.description ?? site.audience ?? null,
    tone: brand.profile.voice?.tone ?? 'professional',
    length: 'medium',
    notes: articleNotes(brief, brand.profile),
    pageType: null,
    author: site.name,
    jobId: null,
    pageId: null,
  });

  let content = applyFills(generated.content, brand.finishing.facts).content;
  // Disclaimers close the article, verbatim, like every other piece
  const closing = { ...articleReviewSpec(''), disclaimerField: 'conclusion', textOf: (body) => JSON.stringify(body) };
  content = ensureDisclaimers(content, closing, brand.finishing.disclaimers);
  const markdown = toMarkdown('blog', content);
  const scores = scoreDraft(content, { targetKeyword: keywords[0] ?? null, author: site.name });

  const draft = await draftStore.create({
    siteId: site.id,
    kind: 'marketing',
    format: 'blog',
    title: content.title ?? brief.title,
    // Unique per piece, so the gap picker never mistakes it for one of its own topics
    topic: `marketing:${row.id}`,
    brief: { ...brief, source: null, marketingContentId: row.id },
    content,
    markdown,
    scores: storedScores(scores),
    priority: null,
    provider: generated.provider,
    model: generated.model,
    costUsd: generated.costUsd,
  });

  const quality = reviewContent({ spec: articleReviewSpec(markdown), body: content, profile: brand.profile, grounded: isGrounded() });
  return {
    draftId: draft.id,
    body: { title: content.title, slug: content.slug, metaDescription: content.metaDescription },
    text: markdown,
    title: content.title ?? brief.title,
    media: [],
    hashtags: [],
    quality: { ...quality, scores: { seo: scores.seo.score, aeo: scores.aeo.score, geo: scores.geo.score, overall: scores.overall, voice: scores.voice.score } },
    // An article's approval is the content pipeline's review queue, which already exists
    status: 'pending_approval',
    approvalStatus: 'pending',
    provider: generated.provider,
    model: generated.model,
    costUsd: generated.costUsd,
    reason: 'generated',
  };
}

async function writeSocial(site, row, spec, brand) {
  const grounded = isGrounded();
  let attempt = await writePiece({ spec, brief: row.brief, digest: brand.digest, brand: brand.finishing });
  let quality = reviewContent({ spec, body: attempt.body, profile: brand.profile, grounded });
  const costs = [attempt.costUsd];
  let reason = 'generated';

  // One rewrite, instructed with the review's own findings, kept only if it does better
  const notes = revisionNotesFor(quality);
  if (!quality.passed && notes.length) {
    const second = await writePiece({ spec, brief: row.brief, digest: brand.digest, brand: brand.finishing, revision: { previous: attempt.body, notes } });
    const secondQuality = reviewContent({ spec, body: second.body, profile: brand.profile, grounded });
    costs.push(second.costUsd);
    if ((secondQuality.passed && !quality.passed) || secondQuality.score > quality.score) {
      attempt = second;
      quality = secondQuality;
      reason = 'revised';
    }
  }

  const paid = costs.filter((cost) => cost != null);
  return {
    body: attempt.body,
    text: spec.textOf(attempt.body),
    title: titleOf(attempt.body, row.brief),
    media: attempt.body.media ?? [],
    hashtags: attempt.body.hashtags ?? [],
    quality,
    status: quality.passed ? 'pending_approval' : 'draft',
    approvalStatus: quality.passed ? 'pending' : 'not_requested',
    provider: attempt.provider,
    model: attempt.model,
    costUsd: paid.length ? Number(paid.reduce((sum, cost) => sum + cost, 0).toFixed(5)) : null,
    reason,
  };
}

async function runJob({ siteId, contentId, actor, previousStatus = null }) {
  const site = await siteStore.get(siteId);
  const row = site && (await contentStore.items.get(siteId, contentId));
  if (!row) return;
  const spec = specFor(row.platform, row.format);

  try {
    const brand = await brandFor(site);
    const result = spec.route === 'draft' ? await writeArticle(site, row, brand) : await writeSocial(site, row, spec, brand);
    const version = (row.version ?? 0) + 1;
    const { reason, ...fields } = result;

    await contentStore.items.update(siteId, contentId, {
      ...fields,
      costUsd: Number(((row.costUsd ?? 0) + (result.costUsd ?? 0)).toFixed(5)) || null,
      profileVersion: brand.profile.version ?? null,
      version,
      error: null,
    });
    await contentStore.versions.insert({
      siteId,
      contentId,
      version,
      body: result.body,
      text: result.text,
      quality: result.quality,
      reason: row.version ? (reason === 'revised' ? 'revised' : 'regenerated') : reason,
      createdBy: actorName(actor),
    });
    if (row.planItemId) await planningStore.items.update(siteId, row.planItemId, { contentId });
    if (row.ideaId) await planningStore.ideas.update(siteId, row.ideaId, { status: 'done' });

    recordEvent({
      actor,
      agent: 'content-agent',
      siteId,
      action: row.version ? 'marketing.content.regenerate' : 'marketing.content.generate',
      entityType: 'marketing_content',
      entityId: contentId,
      platform: row.platform,
      summary: `Wrote "${result.title}" for ${spec.label} — ${result.quality.passed ? 'passed' : 'did not pass'} the AI review`,
      details: { quality: result.quality.score, issues: result.quality.issues.length, costUsd: result.costUsd, version },
    });
    logger.info(`Content: ${site.domain} ${spec.label} "${result.title}" — quality ${result.quality.score}${result.costUsd ? `, $${result.costUsd.toFixed(4)}` : ''}`);
  } catch (err) {
    const { message } = describeProviderError(err);
    await contentStore.items.update(siteId, contentId, {
      // A regeneration that fails leaves the previous version in place, so it reverts to its old state
      status: row.version ? previousStatus ?? 'draft' : 'failed',
      error: err instanceof HttpError ? err.message : message,
    });
    recordEvent({
      actor,
      agent: 'content-agent',
      siteId,
      action: 'marketing.content.generate',
      entityType: 'marketing_content',
      entityId: contentId,
      platform: row.platform,
      summary: `Could not write "${row.title}"`,
      error: err,
    });
    logger.warn(`Content: ${contentId} failed: ${err.message}`);
  }
}

// ---------------------------------------------------------------------------------------------------
// Creating work

function requireAi() {
  if (!isAiConfigured()) throw new HttpError(503, 'Writing content needs an AI provider. Set an API key for AI_PROVIDER in server/.env.');
}

function requireSpec(platform, format) {
  const spec = specFor(platform, format);
  if (!spec) {
    throw new HttpError(400, `Cannot write ${format} for ${platform}. Supported: ${listSpecs().map((s) => `${s.platform}/${s.format}`).join(', ')}`);
  }
  return spec;
}

async function people(site) {
  const [profileRow, offerings, personas, campaigns] = await Promise.all([
    marketingStore.getProfile(site.id),
    marketingStore.listOfferings(site.id),
    marketingStore.listPersonas(site.id),
    planningStore.campaigns.find({ siteId: site.id }),
  ]);
  const profile = profileRow ?? emptyProfile(site.id);
  return {
    profile,
    timezone: timezoneOf(profile, marketOf(profile, config.visibility.country)),
    byId: (list, id) => (id ? list.find((entry) => entry.id === id) ?? null : null),
    offerings,
    personas,
    campaigns,
  };
}

/** Creates `generating` rows and queues them. Returns the rows, so the screen can show them at once. */
async function queueRows(site, entries, actor) {
  const rows = await contentStore.items.insertMany(
    entries.map((entry) => ({
      siteId: site.id,
      status: 'generating',
      approvalStatus: 'not_requested',
      version: 0,
      createdBy: actorName(actor),
      ...entry,
    })),
  );
  for (const row of rows) enqueue({ siteId: site.id, contentId: row.id, actor });
  return rows;
}

/**
 * Writes every scheduled post of an accepted plan that has no content yet.
 *
 * Accepted only: a plan is a proposal until a person accepts it, and writing a week of content for a
 * proposal nobody agreed to spends money on work that may be thrown away.
 */
export async function writePlan(site, planId, actor, { itemId = null } = {}) {
  requireAi();
  const plan = await planningStore.plans.get(site.id, planId);
  if (!plan) throw new HttpError(404, 'Plan not found');
  if (plan.status !== 'accepted') throw new HttpError(409, 'Accept the plan first. Content is written from accepted plans only.');

  const ctx = await people(site);
  const [items, ideas, existing] = await Promise.all([
    planningStore.items.find({ siteId: site.id, planId }),
    planningStore.ideas.find({ siteId: site.id, planId }),
    contentStore.items.find({ siteId: site.id }, { fields: ['id', 'ideaId', 'planItemId', 'status'] }),
  ]);
  const todo = items.filter((item) => item.status === 'planned' && !item.contentId && (!itemId || item.id === itemId));
  if (itemId && !todo.length) throw new HttpError(409, 'That post already has content, or was cancelled.');

  const entries = [];
  let linked = 0;
  for (const item of todo) {
    // A campaign piece written before this week was planned: link it rather than write it twice
    const already = existing.find((content) => content.ideaId && content.ideaId === item.ideaId && content.status !== 'failed');
    if (already) {
      await planningStore.items.update(site.id, item.id, { contentId: already.id });
      linked += 1;
      continue;
    }
    requireSpec(item.platform, item.format);
    const idea = ideas.find((entry) => entry.id === item.ideaId) ?? null;
    const campaign = ctx.byId(ctx.campaigns, idea?.campaignId);
    entries.push({
      planId,
      planItemId: item.id,
      ideaId: idea?.id ?? null,
      campaignId: campaign?.id ?? null,
      platform: item.platform,
      format: item.format,
      title: item.title,
      topic: idea?.opportunity?.title ?? null,
      scheduledDate: item.scheduledDate,
      scheduledTime: item.scheduledTime,
      timezone: item.timezone,
      brief: briefFrom({
        item,
        idea,
        campaign,
        persona: ctx.byId(ctx.personas, idea?.personaId ?? campaign?.personaId),
        offering: ctx.byId(ctx.offerings, idea?.offeringId ?? campaign?.offeringId),
        profile: ctx.profile,
      }),
    });
  }

  const rows = await queueRows(site, entries, actor);
  recordEvent({
    actor,
    agent: 'content-agent',
    siteId: site.id,
    action: 'marketing.content.queue',
    entityType: 'marketing_plan',
    entityId: planId,
    summary: `Queued ${rows.length} piece(s) from the plan for ${plan.periodStart} – ${plan.periodEnd}${linked ? `; linked ${linked} already written` : ''}`,
  });
  return { queued: rows, linked };
}

/** Writes the content plan of a campaign: every idea it owns that has no content yet. */
export async function writeCampaign(site, campaignId, actor) {
  requireAi();
  const ctx = await people(site);
  const campaign = ctx.byId(ctx.campaigns, campaignId);
  if (!campaign) throw new HttpError(404, 'Campaign not found');
  // A campaign the weekly planner proposed belongs to its plan: same rule, accepted plans only
  if (campaign.planId) {
    const plan = await planningStore.plans.get(site.id, campaign.planId);
    if (plan && plan.status !== 'accepted') {
      throw new HttpError(409, 'This campaign came from a plan that has not been accepted. Accept the plan first.');
    }
  }

  const [ideas, existing] = await Promise.all([
    planningStore.ideas.find({ siteId: site.id, campaignId }),
    contentStore.items.find({ siteId: site.id, campaignId }, { fields: ['id', 'ideaId', 'status'] }),
  ]);
  const written = new Set(existing.filter((row) => row.status !== 'failed').map((row) => row.ideaId));
  const todo = ideas.filter((idea) => idea.status !== 'rejected' && !written.has(idea.id));
  if (!todo.length) throw new HttpError(409, 'Every idea in this campaign already has content.');

  const rows = await queueRows(
    site,
    todo.map((idea) => {
      requireSpec(idea.platform, idea.format);
      return {
        ideaId: idea.id,
        planId: idea.planId,
        campaignId,
        platform: idea.platform,
        format: idea.format,
        title: idea.title,
        topic: idea.opportunity?.title ?? null,
        scheduledDate: idea.plannedDate,
        scheduledTime: DEFAULT_TIME[idea.platform] ?? null,
        timezone: ctx.timezone,
        brief: briefFrom({
          idea,
          campaign,
          persona: ctx.byId(ctx.personas, idea.personaId ?? campaign.personaId),
          offering: ctx.byId(ctx.offerings, idea.offeringId ?? campaign.offeringId),
          profile: ctx.profile,
        }),
      };
    }),
    actor,
  );
  recordEvent({ actor, agent: 'content-agent', siteId: site.id, action: 'marketing.content.queue', entityType: 'marketing_campaign', entityId: campaignId, summary: `Queued ${rows.length} piece(s) for the campaign "${campaign.name}"` });
  return { queued: rows };
}

const str = (value, field, max, { required = false } = {}) => {
  const text = value == null ? '' : String(value).trim();
  if (required && !text) throw new HttpError(400, `"${field}" is required`);
  if (text.length > max) throw new HttpError(400, `"${field}" must be at most ${max} characters`);
  return text || null;
};

/** One piece, asked for directly: "a LinkedIn post about X". */
export async function writeOne(site, body = {}, actor) {
  requireAi();
  const platform = str(body.platform, 'platform', 30, { required: true });
  if (!PLATFORMS.includes(platform)) throw new HttpError(400, `"platform" must be one of ${PLATFORMS.join(', ')}`);
  const format = str(body.format, 'format', 30) ?? PLATFORM_FORMATS[platform]?.[0];
  requireSpec(platform, format);
  const title = str(body.title, 'title', MAX_AD_HOC_TITLE, { required: true });
  const angle = str(body.angle, 'angle', 1000);
  const scheduledDate = body.scheduledDate ? str(body.scheduledDate, 'scheduledDate', 10) : null;
  if (scheduledDate && !/^\d{4}-\d{2}-\d{2}$/.test(scheduledDate)) throw new HttpError(400, '"scheduledDate" must be a date like 2026-10-05');

  const ctx = await people(site);
  const campaign = ctx.byId(ctx.campaigns, body.campaignId);
  if (body.campaignId && !campaign) throw new HttpError(404, 'Campaign not found');

  const [row] = await queueRows(
    site,
    [
      {
        campaignId: campaign?.id ?? null,
        platform,
        format,
        title,
        topic: title,
        scheduledDate,
        scheduledTime: scheduledDate ? DEFAULT_TIME[platform] ?? null : null,
        timezone: ctx.timezone,
        brief: briefFrom({
          title,
          campaign,
          persona: ctx.byId(ctx.personas, body.personaId ?? campaign?.personaId),
          offering: ctx.byId(ctx.offerings, body.offeringId ?? campaign?.offeringId),
          profile: ctx.profile,
          extra: { angle },
        }),
      },
    ],
    actor,
  );
  return row;
}

/**
 * Turns one piece (or a published article) into pieces for other platforms. The source's facts and
 * claims carry over verbatim; the engine is told to add none of its own.
 *
 * @param {object} body `{ contentId? | publicationId?, targets: [{ platform, format }] }`
 */
export async function repurpose(site, body = {}, actor) {
  requireAi();
  const targets = Array.isArray(body.targets) ? body.targets : [];
  if (!targets.length || targets.length > MAX_REPURPOSE_TARGETS) {
    throw new HttpError(400, `Choose 1–${MAX_REPURPOSE_TARGETS} targets as [{ platform, format }]`);
  }
  targets.forEach((target) => requireSpec(target.platform, target.format));

  let source;
  let parent = null;
  let publication = null;
  if (body.contentId) {
    parent = await contentStore.items.get(site.id, body.contentId);
    if (!parent || !parent.text) throw new HttpError(404, 'Content not found, or not written yet');
    source = { title: parent.title, text: parent.text, campaignId: parent.campaignId };
  } else if (body.publicationId) {
    publication = await publicationStore.get(site.id, body.publicationId);
    if (!publication) throw new HttpError(404, 'Publication not found');
    const article = publication.article ?? {};
    const text = [article.title, ...(article.summary ?? []), ...(article.body ?? []).map((block) => block.text ?? (block.items ?? []).join('\n'))]
      .filter(Boolean)
      .join('\n\n');
    source = { title: article.title ?? publication.slug, text, campaignId: null };
  } else {
    throw new HttpError(400, 'Send "contentId" or "publicationId" to repurpose');
  }

  const ctx = await people(site);
  const campaign = ctx.byId(ctx.campaigns, source.campaignId);
  const rows = await queueRows(
    site,
    targets.map((target) => ({
      parentId: parent?.id ?? null,
      sourcePublicationId: publication?.id ?? null,
      campaignId: campaign?.id ?? null,
      platform: target.platform,
      format: target.format,
      title: source.title,
      topic: source.title,
      timezone: ctx.timezone,
      brief: briefFrom({ title: source.title, campaign, profile: ctx.profile, extra: { source: source.text } }),
    })),
    actor,
  );
  recordEvent({
    actor,
    agent: 'content-agent',
    siteId: site.id,
    action: 'marketing.content.repurpose',
    entityType: parent ? 'marketing_content' : 'publication',
    entityId: parent?.id ?? publication.id,
    summary: `Repurposing "${source.title}" for ${targets.map((t) => specFor(t.platform, t.format).label).join(', ')}`,
  });
  return { queued: rows };
}

// ---------------------------------------------------------------------------------------------------
// Changing work

async function findContent(site, id) {
  const row = await contentStore.items.get(site.id, id);
  if (!row) throw new HttpError(404, 'Content not found');
  return row;
}

/** Rewrites a piece, optionally with an instruction ("shorter", "lead with the price question"). */
export async function regenerate(site, id, body = {}, actor) {
  requireAi();
  const row = await findContent(site, id);
  if (row.status === 'generating') throw new HttpError(409, 'This piece is already being written.');
  const instruction = str(body.instruction, 'instruction', 500);
  const brief = { ...row.brief, instruction };
  const updated = await contentStore.items.update(site.id, id, { status: 'generating', brief, error: null });
  // Carried on the job: if the rewrite fails, the piece goes back to the state it was in
  enqueue({ siteId: site.id, contentId: id, actor, previousStatus: row.status });
  return updated;
}

/**
 * Coerces an edited body to the spec's schema. Pure. Unknown keys are dropped; strings are trimmed
 * and capped; list and object fields keep only the properties the schema declares.
 */
export function coerceBody(schema, value) {
  if (schema.type === 'string') return String(value ?? '').slice(0, 20000);
  if (schema.type === 'number') return Number.isFinite(Number(value)) ? Number(value) : 0;
  if (schema.type === 'array') return (Array.isArray(value) ? value : []).slice(0, 50).map((entry) => coerceBody(schema.items, entry));
  if (schema.type === 'object') {
    const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    return Object.fromEntries(Object.entries(schema.properties).map(([key, child]) => [key, coerceBody(child, source[key])]));
  }
  return value;
}

/** A person's edit: a new version, re-reviewed. Nothing is re-added silently — a removed disclaimer fails the review. */
export async function editContent(site, id, body = {}, actor) {
  const row = await findContent(site, id);
  if (row.status === 'generating') throw new HttpError(409, 'Wait for this piece to finish writing before editing it.');
  const spec = specFor(row.platform, row.format);
  if (spec.route === 'draft') throw new HttpError(409, 'Articles are edited in the content pipeline, where they are scored and published.');
  if (!body.body || typeof body.body !== 'object') throw new HttpError(400, '"body" is required');

  const next = coerceBody(spec.schema, { ...row.body, ...body.body });
  const profile = (await marketingStore.getProfile(site.id)) ?? emptyProfile(site.id);
  const quality = reviewContent({ spec, body: next, profile, grounded: isGrounded() });
  const version = (row.version ?? 0) + 1;
  const title = str(body.title, 'title', 300) ?? titleOf(next, row.brief ?? { title: row.title });

  const updated = await contentStore.items.update(site.id, id, {
    body: next,
    text: spec.textOf(next),
    title,
    media: next.media ?? [],
    hashtags: next.hashtags ?? [],
    quality,
    status: quality.passed ? 'pending_approval' : 'draft',
    approvalStatus: quality.passed ? 'pending' : 'not_requested',
    version,
  });
  await contentStore.versions.insert({ siteId: site.id, contentId: id, version, body: next, text: updated.text, quality, reason: 'edited', createdBy: actorName(actor) });
  recordEvent({
    actor,
    siteId: site.id,
    action: 'marketing.content.edit',
    entityType: 'marketing_content',
    entityId: id,
    platform: row.platform,
    summary: `Edited "${title}" (version ${version}) — ${quality.passed ? 'passes' : 'does not pass'} the AI review`,
  });
  return updated;
}

export async function removeContent(site, id, actor) {
  const row = await findContent(site, id);
  if (row.planItemId) await planningStore.items.update(site.id, row.planItemId, { contentId: null }).catch(() => null);
  await contentStore.versions.removeWhere({ siteId: site.id, contentId: id });
  await contentStore.items.remove(site.id, id);
  recordEvent({ actor, siteId: site.id, action: 'marketing.content.delete', entityType: 'marketing_content', entityId: id, platform: row.platform, summary: `Deleted "${row.title}"` });
}

// ---------------------------------------------------------------------------------------------------
// Reading

/** A row left `generating` by a restart is failed, not waited on forever. */
async function settle(site, row) {
  if (row.status !== 'generating' || active.has(row.id)) return row;
  // Young rows are left alone: one may be between its insert and its place in the queue
  if (Date.now() - new Date(row.updatedAt).getTime() < STALE_GENERATING_MS) return row;
  const failed = { status: row.version ? 'draft' : 'failed', error: 'Writing was interrupted (the server restarted). Regenerate it.' };
  await contentStore.items.update(site.id, row.id, failed);
  return { ...row, ...failed };
}

export async function listContent(site, { status = null, platform = null, campaignId = null, planId = null } = {}) {
  const filter = { siteId: site.id, ...(status ? { status } : {}), ...(platform ? { platform } : {}), ...(campaignId ? { campaignId } : {}), ...(planId ? { planId } : {}) };
  const rows = await contentStore.items.find(filter, { fields: CONTENT_LIST_FIELDS });
  const settled = await Promise.all(rows.map((row) => settle(site, row)));
  return settled.sort(
    (a, b) =>
      String(a.scheduledDate ?? '9999').localeCompare(String(b.scheduledDate ?? '9999')) ||
      String(b.createdAt).localeCompare(String(a.createdAt)),
  );
}

export async function getContent(site, id) {
  const row = await settle(site, await findContent(site, id));
  const spec = specFor(row.platform, row.format);
  const [versions, draft] = await Promise.all([
    contentStore.versions.find({ siteId: site.id, contentId: id }, { fields: ['id', 'version', 'reason', 'createdBy', 'createdAt'] }),
    row.draftId ? draftStore.get(site.id, row.draftId) : null,
  ]);
  return {
    content: row,
    spec: spec && { platform: spec.platform, format: spec.format, label: spec.label, route: spec.route, aspect: spec.aspect, limits: spec.limits, fields: spec.fields },
    versions: versions.sort((a, b) => b.version - a.version),
    // For an article, where it actually is: the content pipeline's own review status
    draft: draft && { id: draft.id, status: draft.status, title: draft.title },
  };
}

export async function getVersion(site, id, versionId) {
  await findContent(site, id);
  const version = await contentStore.versions.get(site.id, versionId);
  if (!version || version.contentId !== id) throw new HttpError(404, 'Version not found');
  return version;
}

export const contentFormats = () => listSpecs();

export { enqueue as _enqueueForTests };
