import { config } from '../../config/index.js';
import { HttpError } from '../../utils/errors.js';
import { normalizeInputUrl } from '../../utils/url.js';
import { recordEvent } from '../audit/index.js';
import { startCrawlJob } from '../crawlJobService.js';
import { syncSite } from '../gsc/sync.js';
import { saveFact, updateProfile } from '../marketing/brand/index.js';
import { draftReplies, qualifyNewLeads } from '../marketing/inbox/index.js';
import { createIdea } from '../marketing/planning/index.js';

/**
 * What the assistant may do (M11), each only after the person confirms it on its card. Every action goes
 * through the service the screens use, with the person as the actor, so the audit trail, the role checks
 * (the endpoint is an editor's) and the guards are the same as clicking the button on its screen.
 * Publishing and approving are not here on purpose: they keep their own screens.
 */

const PROFILE_TEXT = ['summary', 'positioning'];
const squash = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const PLATFORMS = ['facebook', 'instagram', 'linkedin', 'x', 'youtube', 'google_business'];

/** The choice a value names: equal once squashed, else the longest choice it starts with ("X (Twitter)" is x). */
function choiceFor(value, choices) {
  const text = squash(value);
  if (!text) return null;
  return choices.find((choice) => squash(choice) === text) ?? [...choices].sort((a, b) => squash(b).length - squash(a).length).find((choice) => text.startsWith(squash(choice))) ?? null;
}

/**
 * A run's values as the tool's own fields: found live, the model keyed them by the screen's field ids
 * ("tool.news"), so the news was dropped and the run failed with "What is the news? is required". Keys are
 * matched by field key or label, a choice must be one of the field's options, and empty values are left
 * out so they never blank what the app filled in. Pure.
 */
export function toolValues(fields = [], values = {}) {
  const out = {};
  for (const [rawKey, raw] of Object.entries(values && typeof values === 'object' ? values : {})) {
    const key = String(rawKey).replace(/^tool\./, '');
    const field = fields.find((entry) => entry.key === key) ?? fields.find((entry) => squash(entry.label) === squash(key));
    if (!field || field.kind === 'piece') continue;
    if (raw == null || (Array.isArray(raw) ? !raw.length : !String(raw).trim())) continue;
    if (field.kind === 'platforms') {
      const list = (Array.isArray(raw) ? raw : String(raw).split(/\s*[,;\n]\s*/)).map((entry) => choiceFor(entry, field.options ?? PLATFORMS)).filter(Boolean);
      if (list.length) out[field.key] = [...new Set(list)];
    } else if (field.kind === 'select' || field.kind === 'platform') {
      const choice = choiceFor(raw, field.options ?? (field.kind === 'platform' ? PLATFORMS : []));
      if (choice) out[field.key] = choice;
    } else {
      out[field.key] = Array.isArray(raw) ? raw.join(', ') : String(raw);
    }
  }
  return out;
}

/** The labels of a tool's required fields still empty in these values. */
export const missingFor = (fields = [], values = {}) =>
  fields.filter((field) => field.required && (Array.isArray(values[field.key]) ? !values[field.key].length : !String(values[field.key] ?? '').trim())).map((field) => field.label);
/** The toolkit's ids, for the prompt and for checking a proposed run (kept in step with `tools/index.js` by a test). */
export const TOOL_IDS = ['viral', 'hooks', 'stories', 'humanise', 'comment', 'reply', 'loop', 'qualify', 'magnet', 'growth', 'virality', 'personas', 'grid', 'keywords', 'pr', 'directory', 'backlinks', 'socialseo'];
const keyFrom = (label) =>
  String(label ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 49);

export const ACTIONS = {
  save_fact: {
    label: 'Save to Brand → Facts',
    describe: (params) => `Save "${params.label}: ${params.value}" as a verified fact`,
    run: async (site, params, actor) => {
      const label = String(params.label ?? '').trim();
      const value = String(params.value ?? '').trim();
      if (!label || !value) throw new HttpError(400, 'A fact needs a name and a value.');
      const fact = await saveFact(site, params.key || keyFrom(label), { label, value, source: 'Told to the assistant', verified: true }, actor);
      return { message: `Saved "${label}" to Brand → Facts, verified by you. Every agent uses it from now on.`, fact, changed: 'brand' };
    },
  },
  update_brand: {
    label: 'Update the brand profile',
    describe: (params) => `Set the brand's ${params.field} to "${String(params.value).slice(0, 80)}…"`,
    run: async (site, params, actor) => {
      if (!PROFILE_TEXT.includes(params.field)) throw new HttpError(400, `The assistant can update ${PROFILE_TEXT.join(' and ')} directly; open Brand for the rest.`);
      await updateProfile(site, { [params.field]: String(params.value ?? '').slice(0, 4000) }, actor);
      return { message: `Updated the brand's ${params.field}.`, changed: 'brand' };
    },
  },
  run_tool: {
    label: 'Run a marketing tool',
    describe: (params) => `Run ${params.toolId}`,
    run: async (site, params, actor) => {
      const { runTool, toolkitFor } = await import('../marketing/tools/index.js');
      const kit = await toolkitFor(site);
      const tool = kit.tools.find((entry) => entry.id === params.toolId);
      if (!tool) throw new HttpError(404, `There is no tool "${params.toolId}".`);
      // The app's own filling, with anything the assistant was asked to change on top, as the tool's own fields
      const values = { ...tool.prefill.values, ...toolValues(tool.fields, params.values) };
      const missing = missingFor(tool.fields, values);
      if (missing.length) throw new HttpError(400, `${tool.name} needs “${missing.join('”, “')}”. Tell Scout and it will run it.`);
      const run = await runTool(site, tool.id, values, actor);
      return { message: `${tool.name} is ready.`, link: { label: `Open ${tool.name}`, path: `/marketing/${site.id}/tools?tool=${tool.id}&run=${run.id}` }, changed: 'tools' };
    },
  },
  start_crawl: {
    label: 'Crawl the site',
    describe: () => 'Crawl the whole site again (the audit and the gaps update when it finishes)',
    run: async (site, _params, actor, io) => {
      const defaults = site.crawlDefaults ?? {};
      const job = await startCrawlJob(
        { startUrl: normalizeInputUrl(defaults.startUrl || `https://${site.domain}`), mode: 'site', maxPages: Math.min(defaults.maxPages ?? config.crawler.maxPagesLimit, config.crawler.maxPagesLimit), maxDepth: defaults.maxDepth ?? 3, render: defaults.render ?? false, respectRobots: true, useSitemap: true, siteId: site.id },
        io,
      );
      recordEvent({ actor, agent: 'assistant', siteId: site.id, action: 'assistant.crawl', entityType: 'crawl_job', entityId: job.id, summary: 'Started a crawl from the assistant' });
      return { message: 'The crawl has started.', link: { label: 'Watch it', path: `/crawls/${job.id}` }, changed: 'crawl' };
    },
  },
  sync_search_console: {
    label: 'Sync Search Console',
    describe: () => 'Pull the latest Search Console data',
    run: async (site) => {
      const state = await syncSite(site);
      return { message: `Search Console synced to ${state?.lastSyncedTo ?? 'the latest day'}.`, changed: 'search' };
    },
  },
  draft_inbox: {
    label: 'Draft inbox replies',
    describe: () => 'Draft replies for every new comment (each still needs your approval)',
    run: async (site, _params, actor) => {
      const result = await draftReplies(site, { limit: 20 }, actor);
      return { message: `Drafted ${result.drafted} repl${result.drafted === 1 ? 'y' : 'ies'}. Approve them in Tools → Reply Handler.`, link: { label: 'Open the inbox', path: `/marketing/${site.id}/tools?tool=reply` }, changed: 'inbox' };
    },
  },
  qualify_leads: {
    label: 'Score new leads',
    describe: () => 'Score every new lead with a message',
    run: async (site, _params, actor) => {
      const result = await qualifyNewLeads(site, { limit: 10 }, actor);
      return { message: `Scored ${result.qualified} lead(s).`, link: { label: 'Open leads', path: `/marketing/${site.id}/leads` }, changed: 'leads' };
    },
  },
  add_idea: {
    label: 'Add an idea to the plan',
    describe: (params) => `Add "${params.title}" to Plan → Ideas`,
    run: async (site, params, actor) => {
      const idea = await createIdea(site, { title: params.title, angle: params.angle ?? null, platform: params.platform ?? 'instagram', format: params.format ?? undefined }, actor);
      return { message: `Added "${idea.title}" to Plan → Ideas.`, link: { label: 'Open the plan', path: `/marketing/${site.id}/plan` }, changed: 'plan' };
    },
  },
};

/** The catalogue in words, for the system prompt. */
export const actionCatalogue = () =>
  [
    '- save_fact { label, value, key? }: save a fact the person told you (verified by them)',
    '- update_brand { field: "summary" | "positioning", value }: change one of these profile texts when the person is not on the Brand screen',
    `- run_tool { toolId, values? }: run a marketing tool with the app's own filling (values change fields). toolId is one of: ${TOOL_IDS.join(', ')}`,
    '- start_crawl {}: crawl the whole site again',
    '- sync_search_console {}: pull the latest Search Console data',
    '- draft_inbox {}: draft replies to new comments',
    '- qualify_leads {}: score new leads',
    '- add_idea { title, platform, format?, angle? }: add an idea to the plan',
  ].join('\n');

/** Runs a confirmed action as the person. */
export async function runAction(site, type, params = {}, actor, io = null) {
  const action = ACTIONS[type];
  if (!action) throw new HttpError(400, `The assistant cannot "${type}".`);
  const result = await action.run(site, params ?? {}, actor, io);
  recordEvent({ actor, agent: 'assistant', siteId: site.id, action: `assistant.${type}`, entityType: 'site', entityId: site.id, summary: action.describe(params ?? {}) });
  return result;
}

