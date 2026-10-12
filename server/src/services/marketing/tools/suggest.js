import { brandKitStore } from '../../../store/brandKitStore.js';
import { contentStore } from '../../../store/contentStore.js';
import { inboxStore } from '../../../store/inboxStore.js';
import { metricsStore } from '../../../store/metricsStore.js';
import { planningStore } from '../../../store/planningStore.js';
import { buildBrandContext } from '../brand/context.js';
import { specFor } from '../content/platforms.js';
import { VIRAL_FORMATS } from './create.js';
import { ARRIVED_VIA } from './engage.js';
import { TOOL_PLATFORMS } from './fields.js';
import { PERSONA_SOURCES } from './plan.js';
import { VIRALITY_PLATFORMS } from './rewrite.js';

/**
 * The toolkit fills itself in. A tool's fields are pre-filled from what the app already holds (the brand,
 * the plan's ideas, drafts waiting for approval, posts that just went live, comments and leads n8n sent
 * in, Search Console queries, the brand kit), and the tools worth running now are ranked with the reason.
 *
 * `gatherSignals` loads; everything else here is pure, so the same answer drives the Tools screen and the
 * scheduler's `toolkit` task. A field the app cannot know (someone else's post to comment on, the news in
 * a press release) is left for a person and the tool is never recommended until it can be filled.
 */

const DAY_MS = 86_400_000;
const AUTO_RUNS_PER_TICK = 3;

const clip = (value, max) => {
  const text = String(value ?? '').trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};
const ageDays = (iso, now) => (iso ? (now - new Date(iso).getTime()) / DAY_MS : Infinity);
const onlyToolPlatforms = (list, allowed = TOOL_PLATFORMS) => (list ?? []).filter((platform) => allowed.includes(platform));
const sameText = (a, b) => clip(a, 400).toLowerCase() === clip(b, 400).toLowerCase();

/** The words a piece shows its audience: the posted caption, else its text. */
function pieceText(row) {
  const spec = specFor(row.platform, row.format);
  const caption = spec?.checkText ? spec.checkText(row.body ?? {}) : null;
  return String(caption || row.text || '').trim();
}

/**
 * Everything the suggestions read, for one site. Each source fails soft: a missing table or an
 * unreachable Search Console only means fewer suggestions.
 */
export async function gatherSignals(site, { now = Date.now() } = {}) {
  const soft = async (load, fallback) => {
    try {
      return await load();
    } catch {
      return fallback;
    }
  };
  const [context, pieces, inbound, leads, links, runs, ideas, kitRow, targetRow] = await Promise.all([
    soft(() => buildBrandContext(site), null),
    soft(() => contentStore.items.find({ siteId: site.id }), []),
    soft(() => inboxStore.find({ siteId: site.id, status: 'new' }), []),
    soft(() => metricsStore.leads.find({ siteId: site.id }), []),
    soft(() => metricsStore.links.find({ siteId: site.id }), []),
    soft(() => metricsStore.toolRuns.find({ siteId: site.id }), []),
    soft(() => planningStore.ideas.find({ siteId: site.id }), []),
    soft(async () => (await brandKitStore.find({ siteId: site.id }))[0] ?? null, null),
    soft(async () => (await metricsStore.targets.find({ siteId: site.id }))[0] ?? null, null),
  ]);
  const brand = context?.brand ?? {};
  const profile = brand.profile ?? {};
  const prefs = profile.contentPreferences ?? {};
  const byNewest = (a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''));
  const personaName = new Map((brand.personas ?? []).map((persona) => [persona.id, persona.name]));

  return {
    now,
    brand: {
      name: profile.brandName || site.name || site.domain,
      domain: site.domain,
      website: site.domain ? `https://${site.domain}` : null,
      summary: profile.summary ?? null,
      audience: site.audience ?? null,
      platforms: prefs.platforms ?? [],
      languages: profile.voice?.languages ?? [],
      topics: prefs.topicsToPrioritize ?? [],
      category: context?.focus?.category ?? (site.categories ?? [])[0] ?? null,
    },
    personas: (brand.personas ?? []).map((persona) => persona.name).filter(Boolean),
    offerings: (brand.offerings ?? []).filter((offering) => offering.active !== false),
    facts: (brand.facts ?? []).filter((fact) => fact.verifiedAt),
    queries: context?.search?.available ? context.search.topNonBrandQueries.map((row) => row.query) : [],
    gaps: context?.gaps?.available ? context.gaps.top.map((gap) => gap.title) : [],
    ideas: ideas
      .filter((idea) => !['rejected', 'archived', 'done', 'used'].includes(idea.status))
      .sort((a, b) => String(a.plannedDate ?? '9999').localeCompare(String(b.plannedDate ?? '9999')))
      .map((idea) => ({ ...idea, personaName: personaName.get(idea.personaId) ?? null })),
    pieces: pieces
      .filter((row) => row.status !== 'failed' && row.status !== 'generating')
      .sort(byNewest)
      .map((row) => ({ id: row.id, platform: row.platform, format: row.format, title: row.title, topic: row.topic, status: row.status, publishedAt: row.publishedAt, createdAt: row.createdAt, text: pieceText(row) }))
      .filter((row) => row.text),
    comments: inbound
      .sort((a, b) => String(b.receivedAt ?? b.createdAt ?? '').localeCompare(String(a.receivedAt ?? a.createdAt ?? '')))
      .map((row) => ({ id: row.id, text: row.message, platform: TOOL_PLATFORMS.includes(row.platform) ? row.platform : null, author: row.author, channel: row.channel === 'message' ? 'Direct message' : row.channel === 'review' ? 'Review' : row.channel === 'mention' ? 'Mention / tag' : 'Public comment', createdAt: row.receivedAt ?? row.createdAt })),
    leads: leads
      .filter((lead) => !lead.optedOut)
      .sort((a, b) => String(b.lastInboundAt ?? b.createdAt ?? '').localeCompare(String(a.lastInboundAt ?? a.createdAt ?? '')))
      .map((lead) => ({ id: lead.id, name: lead.name, contact: lead.contact, platform: lead.platform, stage: lead.stage, createdAt: lead.createdAt, lastMessage: [...(lead.activity ?? [])].reverse().find((entry) => entry.dir === 'in')?.text ?? null, lastInboundAt: lead.lastInboundAt })),
    links: {
      total: links.length,
      directories: links.filter((link) => /directory/i.test(link.type ?? '')).length,
    },
    followerTarget: targetRow?.targets?.followers ?? null,
    colors: Object.values(kitRow?.kit?.colors ?? {}).filter((color) => /^#[0-9a-f]{6}$/i.test(String(color))),
    runs: runs.map(({ id, toolId, status, input, createdAt }) => ({ id, toolId, status, input: input ?? {}, createdAt })),
  };
}

// ---------------------------------------------------------------------------------------------------
// Pre-filling

const FORMAT_TO_VIRAL = { reel: 'Reel', short: 'Reel', carousel: 'Carousel with music', story: 'Story with music', post: 'Static post with music' };
const LONG_FORMATS = ['article', 'page', 'video'];
const AWAITING = ['draft', 'pending_approval'];

/** The next idea in the plan, preferring one of the given formats. */
const nextIdea = (signals, formats = null) => (formats ? signals.ideas.find((idea) => formats.includes(idea.format)) : null) ?? signals.ideas[0] ?? null;
// The title, with the angle only when it is a short phrase: a long angle is a writing brief ("Write a
// structured guide… Cover…"), which reads as an instruction in a topic or theme field
const ideaTopic = (idea) => (idea.angle && idea.angle.length <= 120 ? `${idea.title}: ${idea.angle}` : idea.title);
const offeringLine = (offering) => [offering.name, offering.description].filter(Boolean).join(': ');
const factsBlock = (facts, pattern = null) =>
  facts
    .filter((fact) => !pattern || pattern.test(`${fact.key} ${fact.label}`))
    .map((fact) => `${fact.label}: ${fact.value}`)
    .join('\n');

/** The first topic the app can name for the brand, with where it came from. */
function brandTopic(signals) {
  const idea = signals.ideas[0];
  if (idea) return [ideaTopic(idea), 'the next idea in your plan'];
  if (signals.gaps[0]) return [signals.gaps[0], 'the top content gap against competitors'];
  if (signals.brand.topics[0]) return [signals.brand.topics[0], 'Brand → topics to prioritise'];
  if (signals.offerings[0]) return [offeringLine(signals.offerings[0]), 'your first offering'];
  if (signals.queries[0]) return [signals.queries[0], 'your top Search Console query'];
  return [null, null];
}

/** The newest piece awaiting approval, on one of the given platforms. */
const awaitingPiece = (signals, platforms = TOOL_PLATFORMS) => signals.pieces.find((piece) => AWAITING.includes(piece.status) && platforms.includes(piece.platform)) ?? null;

/** Was this text already given to this tool? */
const ranOn = (signals, toolId, key, text) => signals.runs.some((run) => run.toolId === toolId && run.status === 'done' && run.input?.[key] && sameText(run.input[key], text));
const lastRunDays = (signals, toolId) => Math.min(...signals.runs.filter((run) => run.toolId === toolId && run.status === 'done').map((run) => ageDays(run.createdAt, signals.now)));

const comment = (signals) => signals.comments.find((row) => !ranOn(signals, 'reply', 'message', row.text)) ?? null;
const leadToQualify = (signals) => signals.leads.find((lead) => lead.lastMessage && !ranOn(signals, 'qualify', 'message', lead.lastMessage)) ?? null;
const justPublished = (signals) => signals.pieces.find((piece) => piece.status === 'published' && ageDays(piece.publishedAt, signals.now) <= 2 && TOOL_PLATFORMS.includes(piece.platform)) ?? null;

/**
 * Per tool: `values` for the fields the app can fill, and `sources` saying where each came from.
 * Pure. Values are always valid for the field (an option from its list, a platform the tools know).
 */
const FILLERS = {
  viral: (signals) => {
    const idea = nextIdea(signals, ['reel', 'short', 'carousel', 'story']);
    const [topic, from] = idea ? [ideaTopic(idea), 'the next idea in your plan'] : brandTopic(signals);
    const format = FORMAT_TO_VIRAL[idea?.format];
    return {
      topic: [topic, from],
      format: VIRAL_FORMATS.includes(format) ? [format, 'the idea’s format'] : null,
      segment: [idea?.personaName ?? signals.personas[0], idea?.personaName ? 'the idea’s persona' : 'your first persona'],
    };
  },
  hooks: (signals) => {
    const long = signals.pieces.find((piece) => LONG_FORMATS.includes(piece.format) && piece.text.length > 600) ?? [...signals.pieces].sort((a, b) => b.text.length - a.text.length)[0];
    return {
      source: long && long.text.length > 300 ? [clip(long.text, 12000), `your ${long.format ?? 'piece'} “${clip(long.title || long.topic, 60)}”`] : null,
      platforms: onlyToolPlatforms(signals.brand.platforms).length ? [onlyToolPlatforms(signals.brand.platforms), 'Brand → channels'] : null,
    };
  },
  comment: (signals) => ({
    topic: signals.brand.topics[0] ? [signals.brand.topics[0], 'Brand → topics to prioritise'] : signals.queries[0] ? [signals.queries[0], 'your top Search Console query'] : [signals.brand.category, 'the site’s focus category'],
    platform: onlyToolPlatforms(signals.brand.platforms)[0] ? [onlyToolPlatforms(signals.brand.platforms)[0], 'Brand → channels'] : null,
  }),
  stories: (signals) => {
    const idea = nextIdea(signals, ['story']);
    const [topic, from] = idea ? [ideaTopic(idea), 'the next idea in your plan'] : brandTopic(signals);
    const where = onlyToolPlatforms(signals.brand.platforms, ['instagram', 'facebook'])[0];
    return {
      topic: [topic, from],
      platform: where ? [where, 'Brand → channels'] : null,
      segment: [idea?.personaName ?? signals.personas[0], idea?.personaName ? 'the idea’s persona' : 'your first persona'],
      link: [signals.brand.website, 'your website'],
    };
  },
  humanise: (signals) => {
    const piece = awaitingPiece(signals);
    return {
      text: piece ? [clip(piece.text, 6000), `the draft “${clip(piece.title || piece.topic, 60)}” waiting for approval`] : null,
      platform: piece ? [piece.platform, 'that draft’s platform'] : null,
      piece: piece ? [piece.id, 'that draft'] : null,
    };
  },
  reply: (signals) => {
    const row = comment(signals);
    return row
      ? {
          message: [clip(row.text, 4000), `a ${row.channel.toLowerCase()}${row.author ? ` from ${row.author}` : ''} n8n sent in`],
          platform: row.platform ? [row.platform, 'where it arrived'] : null,
          channel: ARRIVED_VIA.includes(row.channel) ? [row.channel, 'where it arrived'] : null,
          facts: signals.facts.length ? [factsBlock(signals.facts), 'Brand → verified facts'] : null,
        }
      : { facts: signals.facts.length ? [factsBlock(signals.facts), 'Brand → verified facts'] : null };
  },
  loop: (signals) => {
    const piece = justPublished(signals) ?? signals.pieces.find((row) => row.status === 'published' && TOOL_PLATFORMS.includes(row.platform));
    return piece ? { post: [clip(piece.text, 4000), `your post “${clip(piece.title || piece.topic, 60)}”`], platform: [piece.platform, 'that post’s platform'], piece: [piece.id, 'that post'] } : {};
  },
  magnet: (signals) => ({
    offer: signals.offerings[0] ? [clip(offeringLine(signals.offerings[0]), 4000), 'your first offering'] : null,
    platforms: onlyToolPlatforms(signals.brand.platforms).length ? [onlyToolPlatforms(signals.brand.platforms), 'Brand → channels'] : null,
    segment: [signals.personas[0], 'your first persona'],
  }),
  qualify: (signals) => {
    const lead = leadToQualify(signals);
    return lead
      ? {
          message: [clip(lead.lastMessage, 4000), `the latest message from lead “${lead.name}”`],
          handle: [clip(lead.contact || lead.name, 300), 'that lead'],
          platform: TOOL_PLATFORMS.includes(lead.platform) ? [lead.platform, 'that lead'] : null,
        }
      : {};
  },
  growth: (signals) => ({
    platforms: onlyToolPlatforms(signals.brand.platforms).length ? [onlyToolPlatforms(signals.brand.platforms), 'Brand → channels'] : null,
  }),
  virality: (signals) => {
    const piece = awaitingPiece(signals, VIRALITY_PLATFORMS);
    return {
      draft: piece ? [clip(piece.text, 6000), `the draft “${clip(piece.title || piece.topic, 60)}” waiting for approval`] : null,
      platform: piece ? [piece.platform, 'that draft’s platform'] : null,
      piece: piece ? [piece.id, 'that draft'] : null,
      keyword: [signals.queries[0], 'your top Search Console query'],
    };
  },
  personas: (signals) => ({
    source: signals.leads.length >= 3 ? [PERSONA_SOURCES[0], `${signals.leads.length} leads in the pipeline`] : [PERSONA_SOURCES[1], 'too few leads yet, so the brand only'],
    extra: [clip([signals.brand.audience, signals.brand.summary].filter(Boolean).join('\n'), 4000) || null, 'Sites → audience and Brand → summary'],
  }),
  grid: (signals) => {
    const [topic, from] = signals.brand.topics[0] ? [signals.brand.topics[0], 'Brand → topics to prioritise'] : brandTopic(signals);
    return {
      theme: [topic, from],
      colors: signals.colors.length ? [signals.colors.join(', '), 'Brand kit colours'] : null,
    };
  },
  // The focus stays empty: every measured keyword is wanted; a person narrows it when they want to
  keywords: (signals) => ({
    platforms: onlyToolPlatforms(signals.brand.platforms).length ? [onlyToolPlatforms(signals.brand.platforms), 'Brand → channels'] : null,
    languages: signals.brand.languages.length ? [signals.brand.languages.join(', '), 'Brand → voice'] : null,
  }),
  pr: (signals) => ({
    facts: signals.facts.length ? [factsBlock(signals.facts), 'Brand → verified facts'] : null,
  }),
  directory: (signals) => ({
    keyword: [signals.queries[0] ?? signals.brand.category, signals.queries[0] ? 'your top Search Console query' : 'the site’s focus category'],
    extra: signals.facts.length ? [clip(factsBlock(signals.facts), 4000), 'Brand → verified facts'] : null,
  }),
  backlinks: (signals) => {
    const page = signals.offerings.find((offering) => offering.url)?.url ?? signals.brand.website;
    return {
      target: [page, page === signals.brand.website ? 'your home page' : 'your first offering’s page'],
    };
  },
  socialseo: (signals) => ({
    platforms: onlyToolPlatforms(signals.brand.platforms).length ? [onlyToolPlatforms(signals.brand.platforms), 'Brand → channels'] : null,
    keyword: [signals.queries[0] ?? signals.brand.category, signals.queries[0] ? 'your top Search Console query' : 'the site’s focus category'],
    website: [signals.brand.website, 'your website'],
  }),
};

/**
 * What the app can fill in for one tool. `missing` lists the required fields it could not, so the
 * screen asks only for those.
 * @returns {{ values: object, sources: object, missing: string[] }}
 */
export function prefillTool(tool, signals) {
  const filled = FILLERS[tool.id]?.(signals) ?? {};
  const values = {};
  const sources = {};
  for (const field of tool.fields) {
    const entry = filled[field.key];
    const value = entry?.[0];
    const empty = value == null || value === '' || (Array.isArray(value) && !value.length);
    if (empty) continue;
    if (field.kind === 'select' && !field.options.includes(value)) continue;
    if (field.kind === 'platform' && !(field.options ?? TOOL_PLATFORMS).includes(value)) continue;
    values[field.key] = value;
    sources[field.key] = entry[1];
  }
  const missing = tool.fields.filter((field) => field.required && values[field.key] == null && field.default == null).map((field) => field.key);
  return { values, sources, missing };
}

// ---------------------------------------------------------------------------------------------------
// Recommending

/**
 * The tools worth running now, most useful first, each with its reason. Only a tool whose required
 * fields are all filled is recommended, and never twice for the same input.
 * @returns {{ toolId, reason, priority }[]}
 */
export function recommendTools(tools, signals) {
  const out = [];
  const add = (toolId, priority, reason) => {
    const tool = tools.find((entry) => entry.id === toolId);
    if (!tool || !reason) return;
    if (prefillTool(tool, signals).missing.length) return;
    out.push({ toolId, priority, reason });
  };
  const neverOrOlder = (toolId, days) => lastRunDays(signals, toolId) > days;

  const waitingComments = signals.comments.filter((row) => !ranOn(signals, 'reply', 'message', row.text)).length;
  if (waitingComments) add('reply', 100, `${waitingComments} comment${waitingComments === 1 ? '' : 's'} came in with no reply drafted.`);

  const lead = leadToQualify(signals);
  if (lead) add('qualify', 95, `“${lead.name}” wrote in and has not been scored yet.`);

  const live = justPublished(signals);
  if (live && !ranOn(signals, 'loop', 'post', live.text)) add('loop', 90, `“${clip(live.title || live.topic, 50)}” went live in the last two days: plan its first 48 hours.`);

  if (!signals.personas.length) add('personas', 85, 'The brand has no personas, so every tool writes for a generic audience.');
  else {
    // Personas drift as real leads arrive: five new ones since the last build is worth a rebuild
    const lastBuild = Math.max(0, ...signals.runs.filter((run) => run.toolId === 'personas' && run.status === 'done').map((run) => new Date(run.createdAt).getTime()));
    const fresh = signals.leads.filter((lead) => new Date(lead.createdAt ?? 0).getTime() > lastBuild).length;
    if (fresh >= 5) add('personas', 60, `${fresh} new leads since the personas were last built: rebuild them from what these people said.`);
  }

  const forVirality = awaitingPiece(signals, VIRALITY_PLATFORMS);
  if (forVirality && !ranOn(signals, 'virality', 'draft', forVirality.text)) add('virality', 80, `“${clip(forVirality.title || forVirality.topic, 50)}” is waiting for approval: score its reach first.`);

  const forHumanise = awaitingPiece(signals);
  if (forHumanise && forHumanise !== forVirality && !ranOn(signals, 'humanise', 'text', forHumanise.text)) add('humanise', 70, `“${clip(forHumanise.title || forHumanise.topic, 50)}” is waiting for approval: check it reads like a person.`);

  if (signals.followerTarget == null && neverOrOlder('growth', 30)) add('growth', 65, 'No follower target is set: get a realistic 90-day target from your current numbers.');
  if (neverOrOlder('socialseo', 90)) add('socialseo', 60, 'Your social profiles have not been set up to be found in search.');
  if (!signals.links.directories && neverOrOlder('directory', 90)) add('directory', 55, 'No directory listings are in the link tracker yet.');
  if (signals.queries.length && neverOrOlder('keywords', 60)) add('keywords', 50, 'Map the words people search to your bios, captions and titles.');
  if (signals.links.total < 10 && neverOrOlder('backlinks', 30)) add('backlinks', 45, `Only ${signals.links.total} link opportunit${signals.links.total === 1 ? 'y is' : 'ies are'} tracked: find more.`);
  if (signals.brand.platforms.includes('instagram') && neverOrOlder('grid', 30)) add('grid', 35, 'Plan the next nine tiles of the Instagram grid.');
  if (signals.offerings.length && neverOrOlder('magnet', 60)) add('magnet', 30, 'No lead magnet has been planned recently.');
  if (neverOrOlder('comment', 7)) add('comment', 25, 'Find this week’s conversations where your audience is asking about your topics.');

  return out.sort((a, b) => b.priority - a.priority);
}

/** What the scheduler's `toolkit` task runs in one tick: the top few, capped. */
export const autoRunsFor = (recommendations) => recommendations.slice(0, AUTO_RUNS_PER_TICK);
