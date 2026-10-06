import { contentStore } from '../../../store/contentStore.js';
import { metricsStore } from '../../../store/metricsStore.js';
import { HttpError } from '../../../utils/errors.js';
import { logger } from '../../../utils/logger.js';
import { generateJson, isAiConfigured, isGrounded, isProviderConfigured } from '../../ai/aiClient.js';
import { describeProviderError } from '../../ai/providers.js';
import { recordEvent } from '../../audit/index.js';
import { brandDigest, buildBrandContext } from '../brand/context.js';
import { getDashboard, saveTargets } from '../dashboard/index.js';
import { publicField, validateInput } from './fields.js';
import { growthTool } from './growth.js';

/**
 * The marketing toolkit: Postroom's modules, each a spec rather than a screen.
 *
 * A spec declares its fields (validated by `fields.js`), the data it reads (`context`), the JSON shape it
 * returns (`schema`), the prompt, and a `finish` pass where code overrides anything the model must not
 * own (current numbers, compliance lists, sanity checks). One generic runner, one generic screen; a new
 * tool is one file and one line below. Phase 6 ships the Growth Planner; phase 7 adds the rest.
 *
 * Every run is stored with its cost, and counted in the site's monthly AI spend.
 */

const TOOLS = [growthTool];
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
    actions: tool.actions ?? [],
  }));
}

/**
 * The provider for a tool run. A search-grounded model (Perplexity) researches while it writes and has
 * slipped outside names and figures into copy before; a plan built from the brand's own numbers does not
 * need the web, so a non-searching model is used when one is configured.
 */
function providerForTools() {
  if (!isGrounded()) return null;
  return ['anthropic', 'openai', 'gemini'].find((name) => isProviderConfigured(name)) ?? null;
}

/** The data a tool declared it reads, loaded once per run. */
async function loadContext(site, needs = []) {
  const context = { digest: brandDigest(await buildBrandContext(site)) };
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
      prompt: tool.prompt(values, context),
      provider,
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
 * A tool's follow-up action on one of its runs. Growth Planner: set the Performance follower target to
 * the plan's 90-day high (the stretch end of an honest range, not a promise).
 */
export async function runAction(site, runId, actionId, actor) {
  const run = await getRun(site, runId);
  if (run.status !== 'done') throw new HttpError(409, 'Only a finished run has actions.');
  if (run.toolId === 'growth' && actionId === 'setFollowerTarget') {
    const target = run.output?.projection?.high;
    if (!target) throw new HttpError(409, 'This plan has no follower projection to use.');
    const targets = await saveTargets(site, { followers: target }, actor);
    return { targets, message: `Follower target set to ${target.toLocaleString('en-IN')}.` };
  }
  throw new HttpError(404, `No action "${actionId}" for this tool.`);
}

export { toolById as _toolById };
