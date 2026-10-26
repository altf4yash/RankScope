import { config } from '../../config/index.js';
import { HttpError } from '../../utils/errors.js';
import { normalizeInputUrl } from '../../utils/url.js';
import { recordEvent } from '../audit/index.js';
import { startCrawlJob } from '../crawlJobService.js';
import { syncSite } from '../gsc/sync.js';
import { automationStore } from '../../store/automationStore.js';
import { isAppMode } from '../auth/index.js';
import { canDo, moduleLabel, resolveAccess } from '../auth/access.js';
import { frequenciesFor, resolveSchedules, taskById } from '../automation/schedule.js';
import { createOffering, createPersona, getBrand, saveFact, updateProfile } from '../marketing/brand/index.js';
import { CONTENT_FORMATS, EMOJI_POLICIES, OBJECTIVE_METRICS, PLATFORMS as PROFILE_PLATFORMS, PRIORITIES, TONES } from '../marketing/brand/profile.js';
import { listContent, removeContent, writeOne, writePlan } from '../marketing/content/index.js';
import { draftReplies, qualifyNewLeads } from '../marketing/inbox/index.js';
import { createIdea, generatePlan, listPlans, updatePlan } from '../marketing/planning/index.js';

/** Automation tasks the assistant neither lists nor changes: AI calling phones customers, so only a person switches it. */
export const HIDDEN_TASKS = ['calling'];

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

/** The module each action works in (services/auth/access.js); every other action is Digital marketing's. */
const ACTION_MODULE = { start_crawl: 'seo', sync_search_console: 'seo' };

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
      if (missing.length) throw new HttpError(400, `${tool.name} needs “${missing.join('”, “')}”. Tell ${config.assistant.name} and it will run it.`);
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
  fill_brand: {
    label: 'Fill in the brand',
    describe: (params) => `Fill in the brand: ${brandFillSummary(params) || 'what is missing'}`,
    run: async (site, params, actor) => {
      // Works from any Brand tab (no form needs to be open), and only ever fills what is empty
      const brand = await getBrand(site);
      const { patch, offerings, personas } = brandFill(brand, params, site);
      const added = [];
      if (Object.keys(patch).length) {
        await updateProfile(site, patch, actor);
        added.push(...Object.keys(patch).map((field) => PROFILE_LABELS[field] ?? field));
      }
      for (const offering of offerings) await createOffering(site, offering, actor);
      for (const persona of personas) await createPersona(site, persona, actor);
      if (offerings.length) added.push(`${offerings.length} offering${offerings.length === 1 ? '' : 's'}`);
      if (personas.length) added.push(`${personas.length} persona${personas.length === 1 ? '' : 's'}`);
      if (!added.length) return { message: 'Nothing to add: everything proposed was already filled in, so nothing was changed.', link: { label: 'Open Brand', path: `/marketing/${site.id}/brand` }, changed: 'brand' };
      return { message: `Added to the brand: ${added.join(', ')}. Check them on Brand and edit anything that is not right.`, link: { label: 'Open Brand', path: `/marketing/${site.id}/brand` }, changed: 'brand' };
    },
  },
  apply_brand_kit: {
    label: 'Set the brand kit from the website',
    describe: (params) => `Set the brand kit from your website: ${[params.logoUrl || params.logoSvg ? 'the logo' : null, params.colors?.primary ? 'the primary colour' : null, params.colors?.accent ? 'the accent colour' : null].filter(Boolean).join(', ') || 'nothing new'}`,
    run: async (site, params, actor) => {
      const { applyKitFromWebsite } = await import('../marketing/media/index.js');
      const colors = Object.fromEntries(['primary', 'accent', 'dark', 'light'].filter((key) => /^#[0-9a-f]{6}$/i.test(params.colors?.[key] ?? '')).map((key) => [key, params.colors[key].toLowerCase()]));
      const logoUrl = /^https?:\/\//i.test(params.logoUrl ?? '') ? params.logoUrl : null;
      const logoSvg = !logoUrl && typeof params.logoSvg === 'string' && params.logoSvg.length < 200_000 ? params.logoSvg : null;
      const { changed } = await applyKitFromWebsite(site, { logoUrl, logoSvg, colors }, actor);
      return {
        message: changed.length ? `Set ${changed.join(', ')} from your website. Change anything on Brand → Brand kit.` : 'The brand kit already had its logo and colours, so nothing was changed.',
        link: { label: 'Open the brand kit', path: `/marketing/${site.id}/brand?tab=kit` },
        changed: 'brand',
      };
    },
  },
  plan_week: {
    label: 'Plan a week of content',
    describe: (params) => `Plan the week of ${params.weekStart || 'next Monday'} (research, then a calendar for you to accept)`,
    run: async (site, params, actor) => {
      // The same planner as Plan → Generate: researched opportunities, dates by code, a draft to accept
      const { plan, items } = await generatePlan(site, { weekStart: params.weekStart || undefined, weeks: 1, replace: params.replace === true }, actor);
      return {
        message: `Planned ${items.length} post(s) for ${plan.periodStart} – ${plan.periodEnd}. It is a draft: accept it (here or in Plan) and the posts can be written.`,
        link: { label: 'Open the plan', path: `/marketing/${site.id}/plan` },
        changed: 'plan',
      };
    },
  },
  accept_plan: {
    label: 'Accept a plan',
    describe: (params) => `Accept the plan for ${params.period || 'the next draft week'} so its posts can be written`,
    run: async (site, params, actor) => {
      const plan = await planToUse(site, params.planId, 'draft');
      if (!plan) throw new HttpError(404, 'There is no draft plan to accept. Ask me to plan a week first.');
      await updatePlan(site, plan.id, { status: 'accepted' }, actor);
      return { message: `Accepted the plan for ${plan.periodStart} – ${plan.periodEnd}.`, link: { label: 'Open the plan', path: `/marketing/${site.id}/plan` }, changed: 'plan' };
    },
  },
  write_content: {
    label: 'Write content',
    describe: (params) => (params.title ? `Write "${params.title}" for ${params.platform ?? 'the chosen platform'}` : `Write every planned post of ${params.period || 'the accepted plan'}`),
    run: async (site, params, actor) => {
      // One piece from a title, or every planned post of an accepted plan; both are written in the background
      // by the same engine as the Content screen, and land in Content for review
      if (params.title) {
        const piece = await writeOne(site, { platform: params.platform ?? 'instagram', format: params.format || undefined, title: params.title, angle: params.angle || undefined, scheduledDate: params.scheduledDate || undefined }, actor);
        return { message: `Writing "${piece.title}". It appears in Content for review in a minute or two.`, link: { label: 'Open Content', path: `/marketing/${site.id}/content` }, changed: 'content' };
      }
      const plan = await planToUse(site, params.planId, 'accepted');
      if (!plan) throw new HttpError(409, 'There is no accepted plan with posts to write. Plan a week and accept it first.');
      const { queued = [], linked = 0 } = await writePlan(site, plan.id, actor);
      if (!queued.length) return { message: `Every post of ${plan.periodStart} – ${plan.periodEnd} already has content${linked ? ` (${linked} linked to pieces written before)` : ''}.`, link: { label: 'Open Content', path: `/marketing/${site.id}/content` }, changed: 'content' };
      return {
        message: `Writing ${queued.length} planned post${queued.length === 1 ? '' : 's'} for ${plan.periodStart} – ${plan.periodEnd}. They appear in Content for review as each is ready.`,
        link: { label: 'Open Content', path: `/marketing/${site.id}/content` },
        changed: 'content',
      };
    },
  },
  remove_content: {
    label: 'Delete a content piece',
    destructive: true,
    describe: (params) => `Delete "${params.title ?? 'this piece'}"${params.platform ? ` (${params.platform})` : ''}`,
    run: async (site, params, actor) => {
      const piece = await pieceToRemove(site, params);
      await removeContent(site, piece.id, actor);
      return { message: `Deleted "${piece.title}". A post already published stays on the platform.`, changed: 'content' };
    },
  },
  set_automation: {
    label: 'Change what runs on its own',
    needs: 'admin',
    describe: (params) => (params.paused != null ? `${params.paused ? 'Pause' : 'Resume'} all automation for this site` : `Set "${taskById(params.taskId)?.label ?? params.taskId}" to ${params.frequency}`),
    run: async (site, params, actor) => {
      const automation = await automationStore.get(site.id);
      if (params.paused != null) {
        await automationStore.set(site.id, { paused: Boolean(params.paused) });
        recordEvent({ actor, siteId: site.id, action: 'automation.update', entityType: 'site', entityId: site.id, summary: `${params.paused ? 'Paused' : 'Resumed'} all automation (from the assistant)` });
        return { message: params.paused ? 'All automation is paused for this site.' : 'Automation is running again.', link: { label: 'Open Settings', path: `/settings/${site.id}` }, changed: 'automation' };
      }
      const task = taskById(params.taskId);
      if (!task || HIDDEN_TASKS.includes(task.id)) throw new HttpError(404, `There is no task "${params.taskId}".`);
      if (!frequenciesFor(task).includes(params.frequency)) throw new HttpError(400, `"${task.label}" can be ${frequenciesFor(task).join(', ')}.`);
      await automationStore.set(site.id, { schedules: { ...resolveSchedules(automation.schedules), [task.id]: params.frequency } });
      recordEvent({ actor, siteId: site.id, action: 'automation.update', entityType: 'site', entityId: site.id, summary: `Set "${task.label}" to ${params.frequency} (from the assistant)` });
      return { message: `"${task.label}" is now ${params.frequency}.${task.costPerRun ? ' It spends money each run, within the monthly cap.' : ''}`, link: { label: 'Open Settings', path: `/settings/${site.id}` }, changed: 'automation' };
    },
  },
};

/**
 * The brand profile's own limits (`brand/profile.js`): characters per entry and entries per list. A fill
 * keeps to them, because one entry over its limit refuses the whole save (found live: a drafted priority
 * topic of more than 120 characters failed "Fill in the brand" with nothing saved).
 */
const LIMITS = {
  'voice.traits': [40, 8],
  'voice.do': [200, 15],
  'voice.dont': [200, 15],
  'voice.preferredTerms': [60, 30],
  'voice.bannedTerms': [60, 50],
  'voice.languages': [40, 5],
  'contentPreferences.ctas': [120, 10],
  'contentPreferences.hashtags': [40, 30],
  'contentPreferences.topicsToPrioritize': [120, 20],
  'contentPreferences.topicsToAvoid': [120, 20],
  'compliance.disclaimers': [500, 10],
  'compliance.bannedClaims': [200, 30],
  'compliance.regulator': [200],
  summary: [4000],
  positioning: [2000],
  'objectives.goal': [200],
  'offering.name': [200],
  'offering.description': [4000],
  'offering.audience': [500],
  'offering.benefits': [200, 12],
  'persona.name': [120],
  'persona.description': [2000],
  'persona.list': [200, 10],
};

/** A text cut to `max` characters at the last whole word (never mid-word). Pure. */
export function clipText(value, max) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!max || text.length <= max) return text;
  const cut = text.slice(0, max + 1);
  const space = cut.lastIndexOf(' ');
  return (space > max * 0.5 ? cut.slice(0, space) : text.slice(0, max)).replace(/[\s,;:.–-]+$/, '');
}

/** A list kept to its limits: each entry clipped, duplicates and empties dropped, at most `items` long. Pure. */
const clipList = (items, [length, count = 20] = []) => {
  const seen = new Set();
  const out = [];
  for (const item of asList(items)) {
    const clipped = clipText(item, length);
    if (!clipped || seen.has(clipped.toLowerCase())) continue;
    seen.add(clipped.toLowerCase());
    out.push(clipped);
  }
  return out.slice(0, count);
};

/** The fixed choices of the brand profile's fields (`brand/profile.js`). */
const CHOICES = {
  'voice.tone': TONES,
  'voice.emoji': EMOJI_POLICIES,
  'contentPreferences.platforms': PROFILE_PLATFORMS,
  'contentPreferences.formats': CONTENT_FORMATS,
};

/** An objective's metric however it was written: "Qualified leads" is leads, "Website traffic" is traffic. Pure. */
export function metricNamed(text) {
  const words = String(text ?? '').toLowerCase().split(/[^a-z]+/).filter(Boolean);
  return OBJECTIVE_METRICS.find((metric) => words.some((word) => word === metric || `${word}s` === metric || word === `${metric}s`)) ?? null;
}

const PROFILE_LABELS = { summary: 'summary', positioning: 'positioning', voice: 'brand voice', objectives: 'objectives', contentPreferences: 'channels and content preferences', compliance: 'compliance rules', brandTerms: 'brand terms' };
const isEmpty = (value) => value == null || value === '' || (Array.isArray(value) && !value.length);
const asList = (value) => (Array.isArray(value) ? value : value == null || value === '' ? [] : String(value).split(/\s*[\n;]\s*/)).map((entry) => String(entry).trim()).filter(Boolean);
const nameKey = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * The proposed fill with every text that carries an unverified number taken out. "Claims to avoid" and
 * banned terms keep theirs: "100% claim settlement" there is a warning, not a claim. Pure.
 */
function withoutUnverifiedNumbers(params, unverified) {
  const keep = (text) => (text && !unverified(text) ? text : null);
  const keepList = (items) => (Array.isArray(items) ? items.filter((item) => !unverified(item)) : items);
  const out = { ...params };
  for (const field of ['summary', 'positioning']) if (out[field] != null) out[field] = keep(out[field]);
  if (out.compliance) out.compliance = { ...out.compliance, disclaimers: keepList(out.compliance.disclaimers), regulator: keep(out.compliance.regulator) ?? null };
  if (out.voice) out.voice = { ...out.voice, do: keepList(out.voice.do), dont: keepList(out.voice.dont) };
  if (out.contentPreferences) out.contentPreferences = { ...out.contentPreferences, ctas: keepList(out.contentPreferences.ctas) };
  if (Array.isArray(out.objectives)) out.objectives = out.objectives.filter((objective) => !unverified(objective?.goal));
  if (Array.isArray(out.offerings)) out.offerings = out.offerings.map((offering) => ({ ...offering, description: keep(offering?.description), audience: keep(offering?.audience), benefits: keepList(offering?.benefits) }));
  if (Array.isArray(out.personas)) out.personas = out.personas.map((persona) => ({ ...persona, description: keep(persona?.description) }));
  return out;
}

/** What a fill would add, in words, for the card. Pure. */
export function brandFillSummary(params = {}) {
  const parts = [];
  for (const field of ['summary', 'positioning']) if (params[field]) parts.push(field);
  if (params.voice && Object.keys(params.voice).length) parts.push('voice');
  if (asList(params.objectives).length || (Array.isArray(params.objectives) && params.objectives.length)) parts.push('objectives');
  if (params.contentPreferences && Object.keys(params.contentPreferences).length) parts.push('channels');
  if (params.compliance && Object.keys(params.compliance).length) parts.push('compliance');
  if (Array.isArray(params.offerings) && params.offerings.length) parts.push(`${params.offerings.length} offering${params.offerings.length === 1 ? '' : 's'}`);
  if (Array.isArray(params.personas) && params.personas.length) parts.push(`${params.personas.length} persona${params.personas.length === 1 ? '' : 's'}`);
  return parts.join(', ');
}

/**
 * What a brand fill may change, from what was proposed and what the brand already holds. Pure.
 *
 * Only empty things are filled: a field someone wrote is never overwritten, nested fields (voice,
 * channels, compliance) are filled key by key, and an offering or persona with a name already there is
 * skipped. Objective targets are numbers only the business can set, so they are always left empty, and
 * facts (licence numbers, phone…) are not part of a fill at all: they are asked for and saved as facts.
 */
export function brandFill(brand, params = {}, site = {}) {
  const profile = brand.profile ?? {};
  const patch = {};
  // A number in drafted text (a licence number, a price, a count) is a fact: kept only if a verified fact
  // holds it. Found live: a drafted disclaimer read "Licence No. 1135" while the licence was not verified
  const verified = (brand.facts ?? []).filter((fact) => fact.verifiedAt).map((fact) => String(fact.value).replace(/\D/g, '')).join(' ');
  const unverified = (text) => (String(text ?? '').match(/\d[\d,.]{2,}/g) ?? []).some((number) => !verified.includes(number.replace(/\D/g, '')));
  params = withoutUnverifiedNumbers(params, unverified);
  for (const field of ['summary', 'positioning']) {
    if (isEmpty(profile[field]) && String(params[field] ?? '').trim()) patch[field] = clipText(params[field], LIMITS[field][0]);
  }
  const fillObject = (field, given, listKeys = []) => {
    if (!given || typeof given !== 'object') return;
    const current = profile[field] ?? {};
    const next = { ...current };
    let changed = false;
    for (const [key, value] of Object.entries(given)) {
      if (!(key in current) || !isEmpty(current[key])) continue;
      const limit = LIMITS[`${field}.${key}`];
      let clean = listKeys.includes(key) ? clipList(value, limit) : typeof value === 'string' && limit ? clipText(value, limit[0]) : value;
      // A choice the profile does not know would refuse the whole save: it is dropped instead
      const allowed = CHOICES[`${field}.${key}`];
      if (allowed) clean = Array.isArray(clean) ? clean.map((entry) => String(entry).toLowerCase()).filter((entry) => allowed.includes(entry)) : allowed.includes(String(clean).toLowerCase()) ? String(clean).toLowerCase() : null;
      if (field === 'contentPreferences' && key === 'postsPerWeek') clean = Number.isInteger(Number(clean)) && Number(clean) >= 0 && Number(clean) <= 50 ? Number(clean) : null;
      if (isEmpty(clean)) continue;
      next[key] = clean;
      changed = true;
    }
    if (changed) patch[field] = next;
  };
  fillObject('voice', params.voice, ['traits', 'do', 'dont', 'preferredTerms', 'bannedTerms', 'languages']);
  fillObject('contentPreferences', params.contentPreferences, ['platforms', 'formats', 'ctas', 'hashtags', 'topicsToPrioritize', 'topicsToAvoid']);
  fillObject('compliance', params.compliance, ['disclaimers', 'bannedClaims']);
  if (isEmpty(profile.objectives) && Array.isArray(params.objectives) && params.objectives.length) {
    patch.objectives = params.objectives
      .filter((entry) => entry?.goal)
      .slice(0, 5)
      .map(({ goal, metric = null, priority = 'medium' }) => ({
        goal: clipText(goal, LIMITS['objectives.goal'][0]),
        metric: metricNamed(metric),
        target: null,
        priority: PRIORITIES.includes(String(priority).toLowerCase()) ? String(priority).toLowerCase() : 'medium',
      }));
  }
  if (isEmpty(profile.brandTerms) && asList(params.brandTerms).length) patch.brandTerms = clipList(params.brandTerms, [60, 20]);

  const categories = (site.categories ?? []).map((entry) => String(entry).toLowerCase());
  const haveOfferings = new Set((brand.offerings ?? []).map((offering) => nameKey(offering.name)));
  const offerings = (Array.isArray(params.offerings) ? params.offerings : [])
    .filter((offering) => offering?.name && !haveOfferings.has(nameKey(offering.name)))
    .slice(0, 8)
    .map(({ name, description = null, category = null, benefits = [], audience = null }) => ({
      name: clipText(name, LIMITS['offering.name'][0]),
      description: description ? clipText(description, LIMITS['offering.description'][0]) : null,
      // A category the site does not have would be refused: left empty rather than failing the fill
      category: category && categories.includes(String(category).toLowerCase()) ? category : null,
      benefits: clipList(benefits, LIMITS['offering.benefits']),
      audience: audience ? clipText(audience, LIMITS['offering.audience'][0]) : null,
    }));
  const havePersonas = new Set((brand.personas ?? []).map((persona) => nameKey(persona.name)));
  const personas = (Array.isArray(params.personas) ? params.personas : [])
    .filter((persona) => persona?.name && !havePersonas.has(nameKey(persona.name)))
    .slice(0, 6)
    .map(({ name, description = null, goals = [], pains = [], objections = [], channels = [] }) => ({
      name: clipText(name, LIMITS['persona.name'][0]),
      description: description ? clipText(description, LIMITS['persona.description'][0]) : null,
      goals: clipList(goals, LIMITS['persona.list']),
      pains: clipList(pains, LIMITS['persona.list']),
      objections: clipList(objections, LIMITS['persona.list']),
      channels: asList(channels).map((entry) => entry.toLowerCase()).filter((entry) => PROFILE_PLATFORMS.includes(entry)),
    }));
  return { patch, offerings, personas };
}

const PLAN_ORDER = (a, b) => String(a.periodStart).localeCompare(String(b.periodStart));

/** The plan an action works on: the one named, else the soonest current or future plan in that status. */
async function planToUse(site, planId, status) {
  const plans = await listPlans(site);
  if (planId) return plans.find((plan) => plan.id === planId && plan.status === status) ?? null;
  const today = new Date().toISOString().slice(0, 10);
  return plans.filter((plan) => plan.status === status && plan.periodEnd >= today).sort(PLAN_ORDER)[0] ?? null;
}

const normal = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * The piece a delete is about: its id, else one piece whose title matches what the person said. More than
 * one match is refused with the candidates, so a delete never guesses. Exported for the card's preview.
 */
export async function pieceToRemove(site, params = {}) {
  const pieces = await listContent(site);
  if (params.contentId) {
    const byId = pieces.find((piece) => piece.id === params.contentId);
    if (byId) return byId;
  }
  const wanted = normal(params.title);
  if (!wanted) throw new HttpError(400, 'Say which piece to delete (its title).');
  const exact = pieces.filter((piece) => normal(piece.title) === wanted);
  const matches = exact.length ? exact : pieces.filter((piece) => normal(piece.title).includes(wanted) || wanted.includes(normal(piece.title)));
  const narrowed = params.platform ? matches.filter((piece) => piece.platform === params.platform) : matches;
  const found = narrowed.length ? narrowed : matches;
  if (!found.length) throw new HttpError(404, `No content piece is called "${params.title}".`);
  if (found.length > 1) throw new HttpError(409, `${found.length} pieces match "${params.title}": ${found.slice(0, 4).map((piece) => `"${piece.title}" (${piece.platform})`).join(', ')}. Say which one.`);
  return found[0];
}

/** The catalogue in words, for the system prompt. */
export const actionCatalogue = () =>
  [
    '- save_fact { label, value, key? }: save a fact the person told you (verified by them)',
    '- update_brand { field: "summary" | "positioning", value }: change one of these profile texts when the person is not on the Brand screen',
    '- fill_brand { summary?, positioning?, voice?: { tone, traits[], do[], dont[], preferredTerms[], bannedTerms[], emoji, languages[] }, objectives?: [{ goal, metric, priority }], contentPreferences?: { platforms[], formats[], postsPerWeek, ctas[], hashtags[], topicsToPrioritize[], topicsToAvoid[] }, compliance?: { regulator, disclaimers[], bannedClaims[] }, offerings?: [{ name, description, category, benefits[], audience }], personas?: [{ name, description, goals[], pains[], objections[], channels[] }] }: fill in everything the brand is missing, from any Brand tab, in one card. Only empty fields are filled; never facts or targets',
    `- run_tool { toolId, values? }: run a marketing tool with the app's own filling (values change fields). toolId is one of: ${TOOL_IDS.join(', ')}`,
    '- start_crawl {}: crawl the whole site again',
    '- sync_search_console {}: pull the latest Search Console data',
    '- draft_inbox {}: draft replies to new comments',
    '- qualify_leads {}: score new leads',
    '- add_idea { title, platform, format?, angle? }: add one idea to Plan → Ideas',
    '- plan_week { weekStart? "YYYY-MM-DD" (a Monday; default next Monday), replace? true to redo a draft }: research and plan a week of posts as a draft calendar',
    '- accept_plan { planId?, period? "5 Oct – 11 Oct" for the card }: accept a draft plan so its posts can be written',
    '- write_content { planId?, period? } to write every planned post of an accepted plan; or { title, platform, format?, angle?, scheduledDate? "YYYY-MM-DD" } to write one piece (e.g. "something that will go viral"). Written in the background, reviewed in Content',
    '- remove_content { contentId, title, platform }: delete one content piece. Take contentId and title from the content lookup; the card says it cannot be undone',
    '- set_automation { taskId, frequency } to turn a scheduled task on, off or change how often (ids and frequencies from the automation lookup); or { paused: true | false } to pause or resume all of it. Admins only',
  ].join('\n');

/** Runs a confirmed action as the person. */
export async function runAction(site, type, params = {}, actor, io = null) {
  const action = ACTIONS[type];
  if (!action) throw new HttpError(400, `The assistant cannot "${type}".`);
  // The endpoint is shared by every module; each action is checked here against its own module and level
  const module = ACTION_MODULE[type] ?? 'marketing';
  if (isAppMode() && !canDo(actor?.access ?? resolveAccess(actor), action.needs === 'admin' ? null : module, action.needs ?? 'write')) {
    throw new HttpError(403, action.needs === 'admin' ? 'You cannot do that: only a super admin can.' : `You cannot do that in ${moduleLabel(module)}: ask a super admin.`);
  }
  const result = await action.run(site, params ?? {}, actor, io);
  recordEvent({ actor, agent: 'assistant', siteId: site.id, action: `assistant.${type}`, entityType: 'site', entityId: site.id, summary: action.describe(params ?? {}) });
  return result;
}

