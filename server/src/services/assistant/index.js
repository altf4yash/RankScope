import { config } from '../../config/index.js';
import { assistantStore } from '../../store/assistantStore.js';
import { HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { generateJson, isAiConfigured } from '../ai/aiClient.js';
import { describeProviderError } from '../ai/providers.js';
import { aiSpent } from '../ai/spend.js';
import { brandDigest, buildBrandContext } from '../marketing/brand/context.js';
import { getBrand } from '../marketing/brand/index.js';
import { listInbox, unqualifiedLeads } from '../marketing/inbox/index.js';
import { ACTIONS, actionCatalogue, missingFor, pieceToRemove, runAction, TOOL_IDS, toolValues } from './actions.js';
import { describeBrandFill, describeKitFill, draftBrandFill, draftKitFill, factQuestion, isBrandFillRequest, isKitRequest } from './brandFill.js';
import { chooseLookups, cleanAnswer, reportDays, STEP_SCHEMA, stepArgs, systemPrompt, turnPrompt } from './prompt.js';
import { safeColumns } from './rows.js';
import { runAssistantTool, toolCatalogue, TOOLS } from './tools.js';

/**
 * The AI assistant (M11): a chat on every screen that knows what the app knows, searches the web, and
 * proposes changes the person confirms.
 *
 * One question is a short loop: the model looks things up with read-only tools (at most four), then answers
 * with the reply and, where it fits, ready values for the fields on the screen, questions for facts only
 * the business has, actions to confirm, and links. Every provider runs the same loop (structured JSON per
 * step), so it works on Perplexity today and on Gemini, Claude or OpenAI when their keys are added.
 * Spend goes in the ledger as feature `assistant`, capped per site per day (Settings → AI).
 */

const MAX_LOOKUPS = 4;
const HISTORY = 12;
const userOf = (actor) => actor?.username ?? actor?.name ?? 'anonymous';
const startOfDay = () => `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;

const LOOKUP_WORDS = {
  brand: 'Reading the brand',
  search_performance: 'Reading Search Console',
  ai_visibility: 'Checking AI visibility',
  site_audit: 'Reading the site audit',
  site_pages: 'Searching the site’s pages',
  read_url: 'Reading the page',
  web_search: 'Searching the web',
  competitors: 'Looking at competitors',
  content: 'Looking at content',
  plan: 'Reading the plan',
  leads: 'Reading the leads',
  links: 'Reading the link tracker',
  offpage: 'Reading off-page SEO',
  performance: 'Reading social results',
  inbox: 'Reading the inbox',
  agent_report: 'Reading the agent report',
  toolkit: 'Checking the tools',
  automation: 'Reading the automation',
  publishing: 'Reading the publishing setup',
};

/** Whether the assistant can answer now, and why not. */
export async function assistantStatus(site) {
  if (!isAiConfigured()) return { ready: false, reason: 'No AI provider is configured (Settings → AI).' };
  const cap = Number(config.assistant?.dailyUsd ?? 2);
  if (!(cap > 0)) return { ready: false, reason: 'The assistant is turned off (Settings → AI: daily limit 0).' };
  const spent = await aiSpent(site.id, { feature: 'assistant', since: startOfDay() }).catch(() => 0);
  return spent >= cap ? { ready: false, reason: `Today's assistant limit ($${cap}) is used up. It resets at midnight UTC, or raise it in Settings → AI.`, spent, cap } : { ready: true, spent, cap };
}

/** A person's conversation on one site, oldest first. */
export async function listMessages(site, actor) {
  const rows = await assistantStore.find({ siteId: site.id, userName: userOf(actor) });
  return rows.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))).slice(-60);
}

export async function clearMessages(site, actor) {
  return { removed: await assistantStore.removeWhere({ siteId: site.id, userName: userOf(actor) }) };
}

const digestCache = new Map();
async function digestFor(site) {
  const cached = digestCache.get(site.id);
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached.value;
  const value = brandDigest(await buildBrandContext(site));
  digestCache.set(site.id, { at: Date.now(), value });
  return value;
}

/**
 * One question. `screen` is where the person is ({ path, title }); `fields` what that screen lets the
 * assistant fill ({ id, label, value, limit, options }). `onStep` hears each lookup, for a live status line.
 */
export async function ask(site, actor, { message, screen = {}, fields = [] }, { onStep = () => {} } = {}) {
  const text = String(message ?? '').trim();
  if (!text) throw new HttpError(400, 'Ask something first.');
  const status = await assistantStatus(site);
  if (!status.ready) throw new HttpError(409, status.reason);

  const safeFields = (Array.isArray(fields) ? fields : []).slice(0, 40).map((field) => ({
    id: String(field.id ?? '').slice(0, 60),
    label: String(field.label ?? field.id ?? '').slice(0, 80),
    value: String(field.value ?? '').slice(0, 2000),
    limit: Number(field.limit) || null,
    options: Array.isArray(field.options) ? field.options.map(String).slice(0, 30) : null,
    fact: field.fact === true,
    columns: safeColumns(field.columns),
  })).filter((field) => field.id);
  const history = (await listMessages(site, actor)).slice(-HISTORY).map(({ role, content }) => ({ role, content }));
  await assistantStore.insert({ siteId: site.id, userName: userOf(actor), role: 'user', content: text.slice(0, 4000), data: { screen } });

  const system = systemPrompt({ assistantName: config.assistant.name, siteName: site.name ?? site.domain, domain: site.domain, today: new Date().toISOString().slice(0, 10), tools: toolCatalogue(), actions: actionCatalogue() });
  const digest = await digestFor(site);
  const lookups = [];
  const sources = [];
  let cost = 0;
  let step = null;
  // What the question clearly needs is fetched first, so the answer rests on live data whatever the model
  for (const tool of chooseLookups(text, screen)) {
    onStep({ label: `${LOOKUP_WORDS[tool] ?? 'Looking it up'}…`, tool });
    // "What did you do in the last 24 hours" reads a one-day report, not the week's
    const args = tool === 'agent_report' ? { days: reportDays(text) } : {};
    lookups.push({ tool, args, result: await runAssistantTool(site, tool, args) });
  }
  try {
    for (let round = 0; round <= MAX_LOOKUPS; round += 1) {
      const final = round === MAX_LOOKUPS;
      onStep({ label: round === 0 ? 'Thinking' : 'Putting it together' });
      const generated = await generateJson({
        label: 'assistant:step',
        system,
        prompt: turnPrompt({ siteId: site.id, screen, fields: safeFields, history, lookups, message: text, digest, final }),
        schema: STEP_SCHEMA,
        spend: { siteId: site.id, feature: 'assistant' },
      });
      cost += generated.usage?.cost?.total_cost ?? 0;
      for (const source of generated.sources ?? []) if (source?.url) sources.push({ title: String(source.title ?? source.url).slice(0, 120), url: source.url });
      step = generated.data ?? {};
      if (step.kind !== 'tool' || final || !TOOLS[step.tool]) break;
      const args = stepArgs(step);
      onStep({ label: `${LOOKUP_WORDS[step.tool] ?? 'Looking it up'}…`, tool: step.tool });
      const result = await runAssistantTool(site, step.tool, args);
      if (result?.costUsd) cost += result.costUsd;
      if (step.tool === 'web_search') for (const source of result.sources ?? []) sources.push(source);
      lookups.push({ tool: step.tool, args, result });
    }
  } catch (err) {
    logger.warn(`Assistant for ${site.domain} failed: ${err.message}`);
    throw new HttpError(502, `The assistant could not answer: ${describeProviderError(err).message}`);
  }

  // A fact field may only be filled with a value the business has given: a verified fact (the digest) or the person's own words
  const known = [digest, ...history.filter((entry) => entry.role === 'user').map((entry) => entry.content), text].join('\n');
  const answer = cleanAnswer(step ?? {}, { fields: safeFields, siteId: site.id, toolIds: TOOL_IDS, known });
  // A proposed tool run is shown by the tool's name, with its values as the tool's own fields, and says
  // up front what it still needs instead of failing after the person confirms it
  if (answer.actions.some((action) => action.type === 'run_tool')) {
    const { toolkitFor } = await import('../marketing/tools/index.js');
    const kit = await toolkitFor(site).catch(() => null);
    for (const action of answer.actions.filter((entry) => entry.type === 'run_tool')) {
      const tool = kit?.tools.find((entry) => entry.id === action.params.toolId);
      if (!tool) continue;
      action.params.values = toolValues(tool.fields, action.params.values);
      action.describe = `Run ${tool.name}`;
      const missing = missingFor(tool.fields, { ...tool.prefill.values, ...action.params.values });
      if (missing.length) action.missing = missing;
    }
  }
  // "Fill the brand": drafted in a fixed shape and answered by code, never left to the model's format
  const cardFor = (type, params) => ({ type, params, label: ACTIONS[type].label, describe: ACTIONS[type].describe(params), why: null, destructive: false, needs: 'write' });
  const kitOnly = !isBrandFillRequest(text, screen) && isKitRequest(text);
  if (kitOnly) {
    // "Get the logo and colours from the website": the kit card alone
    onStep({ label: 'Reading the logo and colours on your website…' });
    try {
      const kit = await draftKitFill(site);
      answer.actions = [...(kit.params ? [cardFor('apply_brand_kit', kit.params)] : []), ...answer.actions.filter((action) => action.type !== 'apply_brand_kit')].slice(0, 4);
      answer.fills = answer.fills.filter((fill) => !String(fill.id).startsWith('kit.color'));
      answer.answer = kit.params ? ['Here is what your website shows for the brand kit:', ...describeKitFill(kit.params)].join('\n') : kit.reason;
      sources.length = 0;
    } catch (err) {
      logger.warn(`Assistant: reading the brand kit from ${site.domain} failed: ${err.message}`);
    }
  }
  if (isBrandFillRequest(text, screen)) {
    onStep({ label: 'Drafting what the brand is missing…' });
    try {
      const [draft, kit] = await Promise.all([draftBrandFill(site), draftKitFill(site).catch(() => ({ params: null }))]);
      cost += draft.costUsd ?? 0;
      const cards = [...(draft.params ? [cardFor('fill_brand', draft.params)] : []), ...(kit.params ? [cardFor('apply_brand_kit', kit.params)] : [])];
      answer.actions = [...cards, ...answer.actions.filter((action) => !['fill_brand', 'apply_brand_kit'].includes(action.type))].slice(0, 4);
      // The card fills only what is empty; a form suggestion would replace what is already written
      // (found live: "What the business does" was offered over the business's own summary)
      answer.fills = [];
      answer.answer = describeBrandFill(draft.params, draft.sections, draft.facts ?? [], describeKitFill(kit.params));
      // Facts the site states come first, already filled in to confirm. The model's own questions stay only
      // for what neither the site nor the app's defaults answer (market, time zone and languages are on the card)
      const foundKeys = new Set((draft.facts ?? []).map((fact) => fact.key));
      const asked = answer.questions.filter((question) => {
        const label = `${question.factLabel} ${question.question}`.toLowerCase();
        if (/market|time ?zone|language/.test(label)) return false;
        if (foundKeys.has('licence-number') && /licen[cs]e|registration/.test(label)) return false;
        if (foundKeys.has('phone') && /phone|contact number|mobile/.test(label)) return false;
        if (foundKeys.has('email') && /e-?mail/.test(label)) return false;
        if (foundKeys.has('cin') && /\bcin\b|company number|corporate identity/.test(label)) return false;
        return true;
      });
      answer.questions = [...(draft.facts ?? []).map(factQuestion), ...asked].slice(0, 6);
      // The answer is written from the brand and the site's own pages, so the model's web results are not its sources
      sources.length = 0;
    } catch (err) {
      logger.warn(`Assistant: drafting the brand fill for ${site.domain} failed: ${err.message}`);
    }
  }
  // A delete names the exact piece on its card, found before the person confirms; one that matches nothing,
  // or several, says so instead of offering a button that would fail or guess
  for (const action of answer.actions.filter((entry) => entry.type === 'remove_content')) {
    try {
      const piece = await pieceToRemove(site, action.params);
      action.params = { contentId: piece.id, title: piece.title, platform: piece.platform };
      action.describe = `Delete "${piece.title}" (${piece.platform}${piece.status ? `, ${piece.status.replace(/_/g, ' ')}` : ''})`;
    } catch (err) {
      action.missing = [err.message];
    }
  }
  const seen = new Set();
  const data = {
    ...answer,
    sources: sources.filter((source) => /^https?:\/\//.test(source.url) && !seen.has(source.url) && seen.add(source.url)).slice(0, 6),
    used: lookups.map((entry) => entry.tool),
    screen,
  };
  const saved = await assistantStore.insert({ siteId: site.id, userName: userOf(actor), role: 'assistant', content: answer.answer, data, costUsd: cost || null });
  return saved;
}

/** Runs an action the person confirmed on a card. */
export async function act(site, actor, { type, params, messageId = null, ref = null }, io) {
  const result = await runAction(site, type, params, actor, io);
  // Kept on the answer it came from, so the card shows "done" after the panel is closed and opened again:
  // a question is not asked twice, and an action cannot be run twice from the same card
  if (messageId && /^(question|action):\d{1,2}$/.test(String(ref ?? ''))) {
    const message = await assistantStore.get(site.id, String(messageId)).catch(() => null);
    if (message && message.role === 'assistant' && message.userName === userOf(actor)) {
      const done = { message: result.message ?? null, link: result.link ?? null, value: type === 'save_fact' ? String(params?.value ?? '').slice(0, 500) : null, at: new Date().toISOString() };
      await assistantStore.update(site.id, message.id, { data: { ...(message.data ?? {}), done: { ...(message.data?.done ?? {}), [ref]: done } } }).catch((err) => logger.warn(`Assistant: could not mark ${ref} done: ${err.message}`));
    }
  }
  return result;
}

/**
 * What needs the person, before they ask anything (A4): no AI, so opening the assistant costs nothing.
 * Each item names the question to ask or the screen to open.
 */
export async function assistantBrief(site) {
  const [brand, inbox, leads] = await Promise.all([getBrand(site).catch(() => null), listInbox(site).catch(() => null), unqualifiedLeads(site).catch(() => [])]);
  const items = [];
  const verified = (brand?.facts ?? []).filter((fact) => fact.verifiedAt).length;
  if (brand && !verified) items.push({ text: 'No verified facts yet: posts and listings leave out phone, address and licence numbers.', ask: 'Which facts should I add first, and why?', path: `/marketing/${site.id}/brand?tab=facts` });
  const missing = (brand?.completeness?.sections ?? []).filter((section) => !section.done && section.id !== 'facts').map((section) => section.label);
  if (missing.length) items.push({ text: `The brand is missing: ${missing.slice(0, 3).join(', ')}.`, ask: `Help me fill in ${missing[0].toLowerCase()}.`, path: `/marketing/${site.id}/brand?tab=profile` });
  if (inbox?.counts?.new) items.push({ text: `${inbox.counts.new} new comment${inbox.counts.new === 1 ? '' : 's'} with no reply.`, ask: 'Draft replies to the new comments.', path: `/marketing/${site.id}/tools?tool=reply` });
  if (inbox?.counts?.drafted) items.push({ text: `${inbox.counts.drafted} drafted repl${inbox.counts.drafted === 1 ? 'y waits' : 'ies wait'} for your approval.`, path: `/marketing/${site.id}/tools?tool=reply` });
  if (leads.length) items.push({ text: `${leads.length} new lead${leads.length === 1 ? '' : 's'} not scored yet.`, ask: 'Score the new leads.', path: `/marketing/${site.id}/tools?tool=qualify` });
  return { items: items.slice(0, 5) };
}
