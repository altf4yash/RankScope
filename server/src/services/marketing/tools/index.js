import { contentStore } from '../../../store/contentStore.js';
import { metricsStore } from '../../../store/metricsStore.js';
import { HttpError } from '../../../utils/errors.js';
import { logger } from '../../../utils/logger.js';
import { generateJson, isAiConfigured, nonSearchingProvider } from '../../ai/aiClient.js';
import { describeProviderError } from '../../ai/providers.js';
import { recordEvent } from '../../audit/index.js';
import { createPersona } from '../brand/index.js';
import { brandDigest, buildBrandContext } from '../brand/context.js';
import { getDashboard, saveTargets } from '../dashboard/index.js';
import { leadFromQualifier } from '../leads/index.js';
import { addLinks } from '../links/index.js';
import { commentDrafterTool, hookExtractorTool, storyBuilderTool, viralKitTool } from './create.js';
import { engagementLoopTool, leadMagnetTool, leadQualifierTool, replyHandlerTool } from './engage.js';
import { publicField, validateInput } from './fields.js';
import { keywordMapperTool, profileOptimizerTool, socialProfileSeoTool } from './grow.js';
import { growthTool } from './growth.js';
import { gridPlannerTool, personaBuilderTool } from './plan.js';
import { humaniserTool, viralityTool } from './rewrite.js';
import { backlinkPlannerTool, directoryKitTool, pressReleaseTool } from './search.js';
import { HUMAN_STYLE } from './style.js';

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
  profileOptimizerTool,
  keywordMapperTool,
  pressReleaseTool,
  directoryKitTool,
  backlinkPlannerTool,
  socialProfileSeoTool,
];
const DAY_MS = 86_400_000;

const toolById = (id) => TOOLS.find((tool) => tool.id === id) ?? null;
const actorName = (actor) => actor?.username ?? actor?.name ?? null;

/** What the screen needs to render every tool: no prompts, no schemas. */
export function listTools() {
  return TOOLS.map((tool) => ({
    id: tool.id,
    group: tool.group,
    name: tool.name,
    job: tool.job,
    note: tool.note ?? null,
    fields: tool.fields.map(publicField),
    actions: (tool.actions ?? []).map(({ id, label }) => ({ id, label })),
  }));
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
  const provider = providerForTools();
  const title = tool.title?.(values) ?? tool.name;
  try {
    const generated = await generateJson({
      label: `marketing:tool:${tool.id}`,
      system: 'You are a senior marketing strategist for the business described below. Be specific to it and honest about what is realistic. Never invent statistics, studies or results.',
      schema: tool.schema,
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
      costUsd: generated.usage?.cost?.total_cost ?? null,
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
    const items = (run.output?.directories ?? []).map((row) => ({ siteName: row.name, siteUrl: row.url, type: 'Directory', notes: [`Priority: ${row.priority}`, row.cost, row.fill].filter(Boolean).join(' · ') }));
    const result = await addLinks(site, items, actor, 'Directory Kit');
    return { ...result, message: `Added ${result.added} to the link tracker${result.skipped ? `, ${result.skipped} already there` : ''}.` };
  },
  'backlinks:addLinks': async (site, run, actor) => {
    const items = (run.output?.opportunities ?? []).map((row) => ({ siteName: row.site, siteUrl: row.domain, type: row.type, target: row.target, notes: [`Effort: ${row.effort}`, row.how].filter(Boolean).join(' · ') }));
    const result = await addLinks(site, items, actor, 'Backlink Planner');
    return { ...result, message: `Added ${result.added} to the link tracker${result.skipped ? `, ${result.skipped} already there` : ''}.` };
  },
  'pr:addOutlets': async (site, run, actor) => {
    const table = (run.output?.sections ?? []).map((section) => section.table).find((entry) => entry && /outlet/i.test(entry.columns[0] ?? ''));
    if (!table) throw new HttpError(409, 'This release has no list of outlets.');
    const items = table.rows.map((cells) => ({ siteName: cells[0], type: 'News coverage', notes: cells.slice(1).filter(Boolean).join(' · ') }));
    const result = await addLinks(site, items, actor, 'Press Release');
    return { ...result, message: `Added ${result.added} outlet(s) to the link tracker to log coverage against.` };
  },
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

/** A tool's follow-up action on one of its runs. */
export async function runAction(site, runId, actionId, actor) {
  const run = await getRun(site, runId);
  if (run.status !== 'done') throw new HttpError(409, 'Only a finished run has actions.');
  const action = ACTIONS[`${run.toolId}:${actionId}`];
  if (!action) throw new HttpError(404, `No action "${actionId}" for this tool.`);
  return action(site, run, actor);
}

export { toolById as _toolById };
