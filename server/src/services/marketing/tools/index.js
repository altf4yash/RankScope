import { brandKitStore } from '../../../store/brandKitStore.js';
import { contentStore } from '../../../store/contentStore.js';
import { editContent, getContent } from '../content/index.js';
import { createIdea, listIdeas } from '../planning/index.js';
import { ideasFromRun } from './ideas.js';
import { giveawayFrom, magnetDocumentHtml } from './magnetDoc.js';
import { assetsFor, getKit } from '../media/index.js';
import { renderDocumentPdf } from '../media/render.js';
import { storePdf } from '../publishing/uploads.js';
import { createHash } from 'node:crypto';
import { currentMediaUrl, mediaFile } from '../publishing/uploads.js';
import { metricsStore } from '../../../store/metricsStore.js';
import { HttpError } from '../../../utils/errors.js';
import { logger } from '../../../utils/logger.js';
import { generateJson, isAiConfigured, nonSearchingProvider } from '../../ai/aiClient.js';
import { describeProviderError } from '../../ai/providers.js';
import { recordEvent } from '../../audit/index.js';
import { createPersona, getBrand, updateProfile } from '../brand/index.js';
import { brandDigest, buildBrandContext } from '../brand/context.js';
import { getDashboard, saveTargets } from '../dashboard/index.js';
import { postFirstComment } from '../inbox/index.js';
import { leadFromQualifier } from '../leads/index.js';
import { addLinks } from '../links/index.js';
import { commentDrafterTool, hookExtractorTool, storyBuilderTool, viralKitTool } from './create.js';
import { engagementLoopTool, leadMagnetTool, leadQualifierTool, replyHandlerTool } from './engage.js';
import { publicField, validateInput } from './fields.js';
import { keywordMapperTool, socialProfileSeoTool } from './grow.js';
import { growthProgress, growthTool } from './growth.js';
import { gridPlannerTool, personaBuilderTool } from './plan.js';
import { humaniserTool, viralityTool } from './rewrite.js';
import { backlinkPlannerTool, directoryKitTool, pressReleaseTool } from './search.js';
import { HUMAN_STYLE } from './style.js';
import { autoRunsFor, gatherSignals, prefillTool, recommendTools } from './suggest.js';

/**
 * The marketing toolkit: Postroom's modules, each a spec rather than a screen.
 *
 * A spec declares its fields (validated by `fields.js`), the data it reads (`context`), the JSON shape it
 * returns (`schema`), the prompt, and a `finish` pass where code overrides anything the model must not
 * own (current numbers, compliance lists, sanity checks). One generic runner, one generic screen; a new
 * tool is a spec and one line below. Phase 6 shipped the Growth Planner; phase 7 adds the rest, most of
 * them answering in the shared sections shape (`sections.js`).
 *
 * Every run is stored with its cost, and counted in the site's monthly AI spend.
 */

/** In the order the screen lists them, grouped by `group`. */
const TOOLS = [
  viralKitTool,
  hookExtractorTool,
  storyBuilderTool,
  humaniserTool,
  commentDrafterTool,
  replyHandlerTool,
  engagementLoopTool,
  leadQualifierTool,
  leadMagnetTool,
  growthTool,
  viralityTool,
  personaBuilderTool,
  gridPlannerTool,
  keywordMapperTool,
  pressReleaseTool,
  directoryKitTool,
  backlinkPlannerTool,
  socialProfileSeoTool,
];
const DAY_MS = 86_400_000;

const toolById = (id) => TOOLS.find((tool) => tool.id === id) ?? null;
const COUNTRY_NAMES = { IN: 'India', US: 'United States', GB: 'United Kingdom', AU: 'Australia', CA: 'Canada', AE: 'United Arab Emirates', SG: 'Singapore', NZ: 'New Zealand', IE: 'Ireland' };
const addCosts = (...costs) => (costs.some((cost) => cost != null) ? costs.reduce((sum, cost) => sum + (cost ?? 0), 0) : null);

/** The brand kit's logo at today's public address, for listings that ask for one. */
async function logoUrlFor(site) {
  try {
    const kit = (await brandKitStore.find({ siteId: site.id }))[0]?.kit;
    return kit?.logo?.url ? currentMediaUrl(kit.logo.url) : null;
  } catch {
    return null;
  }
}
const actorName = (actor) => actor?.username ?? actor?.name ?? null;

/** What the screen needs to render every tool: no prompts, no schemas. */
export function listTools() {
  return TOOLS.map((tool) => ({
    id: tool.id,
    group: tool.group,
    name: tool.name,
    job: tool.job,
    note: tool.note ?? null,
    // Tools that search the web and open pages first take up to a minute
    slow: Boolean(tool.prepare),
    fields: tool.fields.map(publicField),
    actions: (tool.actions ?? []).map(({ id, label, needsInput }) => ({ id, label, needsInput: needsInput ?? null })),
  }));
}

/**
 * The toolkit for one site: every tool with its fields pre-filled from what the app already holds, and
 * the tools worth running now (`suggest.js`). The screen asks a person only for what is still missing.
 */
export async function toolkitFor(site) {
  const signals = await gatherSignals(site);
  return {
    tools: listTools().map((entry) => ({ ...entry, prefill: prefillTool(toolById(entry.id), signals) })),
    recommended: recommendTools(TOOLS, signals),
    personas: signals.personas,
  };
}

/**
 * The scheduler's `toolkit` task: runs the top recommendations (capped per tick) with their pre-filled
 * inputs, then applies the actions that only add to-do rows (the link tracker de-duplicates). Actions that
 * change the brand or the targets stay a person's click.
 */
export async function runRecommendedTools(site, actor) {
  const signals = await gatherSignals(site);
  const picks = autoRunsFor(recommendTools(TOOLS, signals));
  const done = [];
  for (const pick of picks) {
    const tool = toolById(pick.toolId);
    try {
      const run = await runTool(site, tool.id, prefillTool(tool, signals).values, actor);
      for (const action of tool.actions ?? []) {
        if (action.auto) await runAction(site, run.id, action.id, actor).catch((err) => logger.warn(`Tools: auto ${tool.id}:${action.id} failed: ${err.message}`));
      }
      done.push(tool.name);
    } catch (err) {
      logger.warn(`Tools: scheduled ${tool.id} for ${site.domain} failed: ${err.message}`);
    }
  }
  return { ran: done, recommended: picks.length };
}

/**
 * The provider for a tool run. A search-grounded model (Perplexity) researches while it writes and has
 * slipped outside names and figures into copy before; a plan built from the brand's own numbers does not
 * need the web, so a non-searching model is used when one is configured.
 */
const providerForTools = () => nonSearchingProvider();

/** The data a tool declared it reads, loaded once per run. */
async function loadContext(site, needs = []) {
  const brandContext = await buildBrandContext(site);
  const profile = brandContext.brand?.profile ?? {};
  const context = {
    digest: brandDigest(brandContext),
    // What tools read beyond the digest: the name, verified facts, personas and platforms
    brand: {
      name: profile.brandName || site.name || site.domain,
      domain: site.domain,
      personas: brandContext.brand?.personas ?? [],
      facts: (brandContext.brand?.facts ?? []).filter((fact) => fact.verifiedAt),
      platforms: profile.contentPreferences?.platforms ?? [],
      // What the Directory Kit matches directories on and fills listings from
      market: profile.contentPreferences?.market ?? 'IN',
      country: COUNTRY_NAMES[profile.contentPreferences?.market ?? 'IN'] ?? null,
      industry: site.industry ?? null,
      categories: site.categories ?? [],
      summary: profile.summary ?? null,
      offerings: (brandContext.brand?.offerings ?? []).filter((offering) => offering.active !== false),
      logoUrl: await logoUrlFor(site),
    },
  };
  if (needs.includes('leads')) context.leads = await metricsStore.leads.find({ siteId: site.id });
  if (needs.includes('links')) context.links = await metricsStore.links.find({ siteId: site.id });
  if (needs.includes('performance')) {
    context.performance = await getDashboard(site);
    const published = await contentStore.items.find({ siteId: site.id, status: 'published' }, { fields: ['id', 'publishedAt'] });
    context.recentPosts = published.filter((piece) => piece.publishedAt && Date.now() - new Date(piece.publishedAt).getTime() < 30 * DAY_MS).length;
  }
  return context;
}

/**
 * Runs a tool and stores the run. Synchronous: a plan takes 10–30 seconds and the person is waiting
 * for it. A failure is stored too, so the history shows what was tried.
 */
export async function runTool(site, toolId, body = {}, actor) {
  const tool = toolById(toolId);
  if (!tool) throw new HttpError(404, `No tool "${toolId}"`);
  if (!isAiConfigured()) throw new HttpError(409, 'No AI provider is configured, so tools cannot run.');
  const { values, error } = validateInput(tool.fields, body);
  if (error) throw new HttpError(400, error);

  const context = await loadContext(site, tool.context);
  // A spec may do work before the AI call (the Directory Kit searches the web for more directories)
  if (tool.prepare) context.prepared = await tool.prepare(values, context, site);
  const provider = providerForTools();
  const title = tool.title?.(values) ?? tool.name;
  try {
    const generated = await generateJson({
      label: `marketing:tool:${tool.id}`,
      system: 'You are a senior marketing strategist for the business described below. Be specific to it and honest about what is realistic. Never invent statistics, studies or results.',
      schema: typeof tool.schema === 'function' ? tool.schema(values, context) : tool.schema,
      // Every tool that writes copy carries the house style; planning tools do not need it
      prompt: tool.writes ? `${tool.prompt(values, context)}\n\n${HUMAN_STYLE}` : tool.prompt(values, context),
      provider,
      spend: { siteId: site.id, feature: 'tool' },
    });
    const output = tool.finish ? tool.finish(generated.data ?? {}, values, context) : generated.data;
    const run = await metricsStore.toolRuns.insert({
      siteId: site.id,
      toolId: tool.id,
      title,
      input: values,
      output,
      status: 'done',
      provider: generated.provider,
      model: generated.model,
      costUsd: addCosts(generated.usage?.cost?.total_cost, context.prepared?.costUsd),
      createdBy: actorName(actor),
    });
    recordEvent({ actor, agent: 'marketing-tools', siteId: site.id, action: 'marketing.tool.run', entityType: 'marketing_tool_run', entityId: run.id, summary: `Ran ${tool.name}`, details: { toolId: tool.id, costUsd: run.costUsd } });
    return run;
  } catch (err) {
    const message = err instanceof HttpError ? err.message : describeProviderError(err).message;
    await metricsStore.toolRuns.insert({ siteId: site.id, toolId: tool.id, title, input: values, output: null, status: 'failed', error: message, createdBy: actorName(actor) });
    logger.warn(`Tools: ${tool.id} for ${site.domain} failed: ${err.message}`);
    throw new HttpError(502, `${tool.name} could not run: ${message}`);
  }
}

/** A site's runs, newest first, without their (large) output. */
export async function listRuns(site, { toolId = null } = {}) {
  const rows = await metricsStore.toolRuns.find({ siteId: site.id, ...(toolId ? { toolId } : {}) }, { fields: ['id', 'siteId', 'toolId', 'title', 'status', 'error', 'costUsd', 'createdBy', 'createdAt'] });
  // The memory store ignores `fields`, so the heavy columns are dropped here too
  return rows
    .map(({ output, input, ...row }) => row)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

export async function getRun(site, runId) {
  const run = await metricsStore.toolRuns.get(site.id, runId);
  if (!run) throw new HttpError(404, 'Run not found');
  return run;
}

/** How a Growth Planner run is going, from the dashboard's latest follower numbers. */
export async function runProgress(site, runId) {
  const run = await getRun(site, runId);
  if (run.toolId !== 'growth' || run.status !== 'done') throw new HttpError(409, 'Only a finished growth plan has progress.');
  const dashboard = await getDashboard(site);
  const followersNow = Object.fromEntries((dashboard.platforms ?? []).filter((row) => row.followers != null).map((row) => [row.platform, row.followers]));
  return growthProgress(run.output, followersNow, { createdAt: run.createdAt });
}

export async function deleteRun(site, runId, actor) {
  const run = await getRun(site, runId);
  await metricsStore.toolRuns.remove(site.id, runId);
  recordEvent({ actor, siteId: site.id, action: 'marketing.tool.delete', entityType: 'marketing_tool_run', entityId: runId, summary: `Deleted "${run.title}"` });
}

/**
 * What each tool's actions do with a finished run. Kept here, not in the specs, because they write to
 * other parts of the app (targets, leads, links, the brand); the specs stay pure.
 */
const ACTIONS = {
  // The plan's 90-day high: the stretch end of an honest range, not a promise
  'growth:setFollowerTarget': async (site, run, actor) => {
    const target = run.output?.projection?.high;
    if (!target) throw new HttpError(409, 'This plan has no follower projection to use.');
    const targets = await saveTargets(site, { followers: target }, actor);
    return { targets, message: `Follower target set to ${target.toLocaleString('en-IN')}.` };
  },
  'qualify:saveLead': async (site, run, actor) => {
    const lead = await leadFromQualifier(site, run, actor);
    return { lead, message: `Saved "${lead.name}" to leads.` };
  },
  'directory:addLinks': async (site, run, actor) => {
    const items = (run.output?.directories ?? []).map((row) =>
      run.output?.version === 2
        ? { siteName: row.name, siteUrl: row.domain, type: 'Directory', notes: [`${row.priority} · ${row.cost}`, `Sign up: ${row.submitUrl}`].join(' · ') }
        : { siteName: row.name, siteUrl: row.url, type: 'Directory', notes: [`Priority: ${row.priority}`, row.cost, row.fill].filter(Boolean).join(' · ') },
    );
    const result = await addLinks(site, items, actor, 'Directory Kit');
    return { ...result, message: `Added ${result.added} to the link tracker${result.skipped ? `, ${result.skipped} already there` : ''}.` };
  },
  'backlinks:addLinks': async (site, run, actor) => {
    const items = (run.output?.opportunities ?? []).map((row) =>
      run.output?.version === 2
        ? {
            siteName: row.name,
            siteUrl: row.domain,
            type: row.type,
            target: run.output.target,
            contact: row.contact.emails[0] ?? row.contact.contactUrl ?? null,
            // A resource page or an article that names us is where the link will appear: the crawler watches it
            url: row.watch ? row.url : null,
            notes: [`${row.sourceLabel} · effort ${row.effort}`, row.angle, `Page: ${row.url}`].filter(Boolean).join(' · '),
          }
        : { siteName: row.site, siteUrl: row.domain, type: row.type, target: row.target, notes: [`Effort: ${row.effort}`, row.how].filter(Boolean).join(' · ') },
    );
    const result = await addLinks(site, items, actor, 'Backlink Planner');
    return { ...result, message: `Added ${result.added} to the link tracker${result.skipped ? `, ${result.skipped} already there` : ''}.` };
  },
  'pr:addOutlets': async (site, run, actor) => {
    if (run.output?.outlets?.length) {
      const items = run.output.outlets.map((row) => ({ siteName: row.name, siteUrl: row.domain, type: 'News coverage', contact: row.emails[0] ?? row.contactUrl ?? null, notes: [row.beat, row.why, `Page: ${row.url}`].filter(Boolean).join(' · ') }));
      const result = await addLinks(site, items, actor, 'Press Release');
      return { ...result, message: `Added ${result.added} outlet(s) to the link tracker; coverage is matched by the news-mentions task.` };
    }
    const table = (run.output?.sections ?? []).map((section) => section.table).find((entry) => entry && /outlet/i.test(entry.columns[0] ?? ''));
    if (!table) throw new HttpError(409, 'This release has no list of outlets.');
    const items = table.rows.map((cells) => ({ siteName: cells[0], type: 'News coverage', notes: cells.slice(1).filter(Boolean).join(' · ') }));
    const result = await addLinks(site, items, actor, 'Press Release');
    return { ...result, message: `Added ${result.added} outlet(s) to the link tracker to log coverage against.` };
  },
  'keywords:addTopics': async (site, run, actor) => {
    const top = (run.output?.keywords ?? []).slice(0, 10).map((row) => row.keyword);
    if (!top.length) throw new HttpError(409, 'This map has no measured keywords to add.');
    const { profile } = await getBrand(site);
    const prefs = profile.contentPreferences ?? {};
    const current = prefs.topicsToPrioritize ?? [];
    const merged = [...new Set([...current, ...top])].slice(0, 20);
    const added = merged.length - current.length;
    await updateProfile(site, { contentPreferences: { ...prefs, topicsToPrioritize: merged } }, actor);
    return { added, message: added ? `Added ${added} keyword(s) to Brand → topics to prioritise. The planner uses them from the next plan.` : 'They are already in the plan’s topics.' };
  },
  'loop:postComment': async (site, run, actor) => {
    const pinned = (run.output?.sections ?? []).find((section) => /pinned/i.test(section.heading ?? ''))?.copy?.[0]?.text;
    const posted = await postFirstComment(site, { contentId: run.input?.piece, platform: run.input?.platform, text: pinned }, actor);
    return { ...posted, message: 'Comment posted. Open the post and pin it (no platform lets an app pin a comment).' };
  },
  'magnet:addIdeas': (site, run, actor) => addIdeas(site, run, actor),
  'magnet:makePdf': async (site, run, actor, { force = false } = {}) => {
    // Made once per run: a second click opens the same file instead of drawing it again. "Remake"
    // (force) draws a new version, for after the brand kit or the facts changed.
    const made = run.output?.pdf;
    if (made?.url && !force && (await mediaFile(String(made.url).split('/').pop()))) {
      return { url: currentMediaUrl(made.url), pdf: made, existing: true, message: `"${made.title}" is already made: opening it.` };
    }
    const doc = giveawayFrom(run.output);
    if (!doc?.items?.length) throw new HttpError(409, 'This run has no giveaway to print (runs made before it was added). Run the Lead Magnet again.');
    const { kit } = await getKit(site);
    const brand = await getBrand(site);
    const html = magnetDocumentHtml({ doc, brand: { name: brand.profile.brandName || site.name, domain: site.domain }, kit, assets: await assetsFor(kit), facts: brand.facts.filter((fact) => fact.verifiedAt) });
    const pdf = await renderDocumentPdf(html);
    // A new file per version: a stored file is never overwritten, and a link already shared keeps working
    const version = (made?.version ?? 0) + 1;
    const key = createHash('md5').update(version === 1 ? `magnet:${run.id}` : `magnet:${run.id}:${version}`).digest('hex');
    const stored = await storePdf(pdf, { key, name: `${doc.title}.pdf` });
    const record = { url: stored.url, title: doc.title, version, at: new Date().toISOString() };
    await metricsStore.toolRuns.update(site.id, run.id, { output: { ...run.output, pdf: record } });
    recordEvent({ actor, siteId: site.id, action: 'marketing.tool.pdf', entityType: 'marketing_tool_run', entityId: run.id, summary: `${version > 1 ? 'Remade' : 'Made'} the lead magnet PDF "${doc.title}"` });
    return { url: stored.url, pdf: record, message: `"${doc.title}" is ready as a PDF. Link to it from the landing page or the DM that delivers the offer.` };
  },
  'viral:addIdeas': (site, run, actor) => addIdeas(site, run, actor),
  'hooks:addIdeas': (site, run, actor) => addIdeas(site, run, actor),
  'stories:addIdeas': (site, run, actor) => addIdeas(site, run, actor),
  'grid:addIdeas': (site, run, actor) => addIdeas(site, run, actor),
  'humanise:applyToPiece': (site, run, actor) => applyRewrite(site, run, run.input?.text, run.output?.rewrite?.text, actor),
  'virality:applyToPiece': (site, run, actor) => applyRewrite(site, run, run.input?.draft, run.output?.rewrite?.text, actor),
  'personas:savePersonas': async (site, run, actor) => {
    const fresh = (run.output?.personas ?? []).filter((persona) => !persona.exists);
    if (!fresh.length) throw new HttpError(409, 'Every persona here is already on the brand.');
    for (const persona of fresh) {
      await createPersona(
        site,
        {
          name: persona.name,
          description: [persona.who, persona.closing && `How to close: ${persona.closing}`].filter(Boolean).join('\n'),
          goals: persona.goals,
          pains: persona.worries,
          objections: persona.objections.map((row) => row.objection),
          channels: persona.channels,
        },
        actor,
      );
    }
    return { saved: fresh.length, message: `Saved ${fresh.length} persona(s) to the brand. Every tool can now write for them.` };
  },
};

/** A creative tool's answer as backlog ideas, skipping titles the plan already has. */
async function addIdeas(site, run, actor) {
  const ideas = ideasFromRun(run).filter((idea) => idea.title);
  if (!ideas.length) throw new HttpError(409, 'This run has nothing to add to the plan.');
  const existing = new Set((await listIdeas(site)).map((idea) => String(idea.title).toLowerCase().trim()));
  let added = 0;
  for (const idea of ideas) {
    if (existing.has(idea.title.toLowerCase())) continue;
    await createIdea(site, idea, actor);
    existing.add(idea.title.toLowerCase());
    added += 1;
  }
  return { added, message: added ? `Added ${added} idea(s) to Plan → Ideas. Accept them there and the content agent writes them.` : 'They are already in the plan.' };
}

/**
 * Writes a rewrite back onto the piece its text came from. The field holding the original words is found
 * in the piece's body; if the piece changed since the run, or its words are spread over several parts,
 * it is refused in words rather than guessed. The edit clears any approval (the words changed).
 */
async function applyRewrite(site, run, original, rewrite, actor) {
  const pieceId = run.input?.piece;
  if (!pieceId) throw new HttpError(409, 'This text did not come from a draft, so there is nothing to apply it to. Copy it instead.');
  if (!String(rewrite ?? '').trim()) throw new HttpError(409, 'This run has no rewrite to apply.');
  const piece = await getContent(site, pieceId);
  const same = (a, b) => String(a ?? '').replace(/\s+/g, ' ').trim() === String(b ?? '').replace(/\s+/g, ' ').trim();
  const fields = Object.entries(piece.body ?? {}).filter(([, value]) => typeof value === 'string' && value.trim());
  const field = fields.find(([, value]) => same(value, original))?.[0] ?? fields.filter(([, value]) => String(original ?? '').includes(value.trim()) && value.trim().length >= String(original ?? '').trim().length * 0.6).sort((a, b) => b[1].length - a[1].length)[0]?.[0];
  if (!field) throw new HttpError(409, 'The draft has changed since this run, or its text is in several parts: open the draft and paste the rewrite where it belongs.');
  await editContent(site, pieceId, { body: { [field]: String(rewrite).trim() } }, actor);
  return { pieceId, message: `Applied to "${piece.title ?? 'the draft'}". It goes back for approval, since the words changed.` };
}

/** A tool's follow-up action on one of its runs. */
export async function runAction(site, runId, actionId, actor, options = {}) {
  const run = await getRun(site, runId);
  if (run.status !== 'done') throw new HttpError(409, 'Only a finished run has actions.');
  const action = ACTIONS[`${run.toolId}:${actionId}`];
  if (!action) throw new HttpError(404, `No action "${actionId}" for this tool.`);
  return action(site, run, actor, options);
}

export { toolById as _toolById };
