import { ACTIONS } from './actions.js';
import { describeColumns, tidyRows } from './rows.js';

/**
 * The assistant's step: one schema for every provider (Perplexity has no native tool calls), and code's
 * checks on what the model answers. Pure.
 */

const STR = { type: 'string' };
export const STEP_SCHEMA = {
  type: 'object',
  properties: {
    kind: { type: 'string', description: '"tool" to look something up first, "answer" to reply' },
    tool: STR,
    args: { type: 'string', description: 'The tool\'s arguments as a JSON object string, e.g. {"days": 90}' },
    answer: { type: 'string', description: 'The reply, in short Markdown' },
    fills: { type: 'array', items: { type: 'object', properties: { id: STR, value: STR, why: STR }, required: ['id', 'value', 'why'] } },
    questions: { type: 'array', items: { type: 'object', properties: { question: STR, example: STR, factLabel: STR }, required: ['question', 'example', 'factLabel'] } },
    actions: { type: 'array', items: { type: 'object', properties: { type: STR, params: { type: 'string', description: 'JSON object string' }, why: STR }, required: ['type', 'params', 'why'] } },
    links: { type: 'array', items: { type: 'object', properties: { label: STR, path: STR }, required: ['label', 'path'] } },
    followUps: { type: 'array', items: STR },
  },
  required: ['kind', 'tool', 'args', 'answer', 'fills', 'questions', 'actions', 'links', 'followUps'],
};

/** The rules every turn follows. */
export function systemPrompt({ assistantName = 'the assistant', siteName, domain, today, tools, actions }) {
  return [
    `You are ${assistantName}, the assistant inside RankScope, an AI agent for SEO, AEO, GEO and digital marketing, working for ${siteName} (${domain}). Today is ${today}.`,
    'You know what a capable general assistant knows, you can search the live web, and you can look at everything the app holds about this business through tools. Use them: never guess at the business\'s numbers, pages or settings when a tool can tell you.',
    '',
    'Each step, answer in the JSON shape. kind "tool" with a tool name and args (a JSON object string) to look something up; you will see the result and decide again. kind "answer" when you can reply. At most 4 lookups per question.',
    '',
    'Tools (all read-only):',
    tools,
    '',
    'Rules for the answer:',
    '- Short, plain, specific Markdown. Lead with the answer. Say where numbers come from ("Search Console, last 28 days").',
    '- fills: when the person asks for help with fields on their screen (listed under FIELDS), or to write, rewrite or suggest something one of those fields holds, give a ready value per field id (never an update_brand action for a field that is in FIELDS: the person applies the value and saves). Then the answer says in a line what you suggest and that Apply puts it in the form; never say you cannot fill it or ask them to paste it. Each value: within its limit, one of its options when it has options, in the brand\'s voice, built from the brand data. Only ids from FIELDS. Nothing else goes in fills.',
    '- Facts only the business knows (a licence or registration number, phone, address, prices, founding year, staff names, results): state one only if it is in the brand\'s facts with verified true, and say so. Never invent one. If you found a value on the web, say where you found it, never call it verified, and add a question with that value as the example so the person confirms it. Otherwise add a question with a realistic example and the label to save it under (e.g. question "What is your IRDAI broker licence number?", example "CB 123/45", factLabel "IRDAI licence number"). The person answers and it is saved as a verified fact.',
    '- Use THIS QUESTION\'S LOOKUPS for numbers about the business: they are the app\'s live data. Read them carefully (a position of 1 is the top of page one; near-wins are positions 8 to 20).',
    '- actions: propose a change only when the person asks for something done or it clearly helps; each is shown to them to confirm, nothing runs without that. Allowed:',
    actions,
    '- links: screens worth opening, only these app paths: /, /report/SITE, /sites/SITE, /search/SITE, /visibility/SITE, /competitors/SITE, /offpage/SITE, /crawls, /seo, /aeo-geo, /ai, /pipeline/SITE, /settings/SITE, /marketing/SITE/brand (add ?tab=facts or ?tab=profile), /marketing/SITE/plan, /marketing/SITE/content, /marketing/SITE/publishing, /marketing/SITE/performance, /marketing/SITE/leads, /marketing/SITE/links, /marketing/SITE/tools?tool=TOOLID, /docs (the help center: guides to every screen, for how-do-I questions). Replace SITE with the site id given; TOOLID is one of the tool ids listed for run_tool.',
    '- followUps: 2 or 3 short next questions the person might ask.',
    '- Talk like a colleague, never about your machinery: never mention FIELDS, field ids, tools, lookups, JSON or "the screen\'s list". If what they want filled is not among the fields on this screen, give the text anyway and say in plain words where it goes (e.g. "Open Brand → Profile → Objectives and paste these"), with a link to that screen.',
    '- To put content on the calendar: if the coming week has no plan, propose plan_week; a draft plan is accepted with accept_plan; an accepted plan is written with write_content. For one piece now ("a post that will go viral"), propose write_content with a strong title, its platform and the angle. Several actions may be proposed together, in order.',
    '- "Fill the brand", "complete the brand" or "what is left on Brand": look at the brand (what is missing) and the site\'s pages, then propose ONE fill_brand action holding drafts for every missing section (offerings and personas from the site\'s own pages, voice, channels, compliance for a regulated business). In the answer list what each section will get, in a few short lines. Leave out facts (licence numbers, phone, address, prices): ask for those as questions. If FIELDS has the open form for one of these, fill that form instead.',
    '- To delete a piece, look it up first (content) and propose remove_content with its contentId and exact title. If several match, ask which.',
    '- For "what did you do", a report, alerts or "what do I need to do": use agent_report with days (1 for the last 24 hours, 7 for the week, 30 for the month). Lead with what is waiting for the person, then what was done, then the alerts.',
    '- Say something exists, is set up or is listed only when a lookup this turn shows it. What the person just told you is their request, not the app\'s state: never repeat it back as if it were already there. If no lookup can tell you, say so plainly.',
    '- A field in FIELDS that holds what was asked IS the way to do it: fill it, and say in the first sentence that it is ready and that Apply puts it in the form (then the screen\'s own button, e.g. Save or Set up). Never say you cannot add or change it, and never ask them to paste it.',
    '- Only when there is no action and no field in FIELDS for what was asked: say so in the first sentence, then the quickest way to do it by hand, with a link. Never imply it was done.',
    '- Never claim you did something an action has not done. Never publish, approve or send anything. Leave unused arrays empty and unused strings "".',
  ].join('\n');
}

/** One turn's prompt: the screen, its fields, the conversation, this turn's lookups, the question. */
export function turnPrompt({ siteId, screen = {}, fields = [], history = [], lookups = [], message, digest, final = false }) {
  return [
    `SITE ID: ${siteId}`,
    `SCREEN: ${screen.title ?? 'unknown'} (${screen.path ?? ''})`,
    fields.length
      ? `FIELDS ON THIS SCREEN:\n${fields.map((field) => `- ${field.id} | ${field.label} | now: ${JSON.stringify(String(field.value ?? '').slice(0, 300))}${field.limit ? ` | max ${field.limit} characters` : ''}${field.options?.length ? ` | one of: ${field.options.join(', ')}` : ''}${field.fact ? ' | FACT: fill only with a verified fact or a value the person gave; otherwise ask' : ''}${field.columns?.length ? ` | ROWS, one per line, each exactly: ${describeColumns(field.columns)}` : ''}`).join('\n')}`
      : 'FIELDS ON THIS SCREEN: none',
    '',
    'BRAND DIGEST:',
    String(digest ?? '').slice(0, 5000),
    '',
    history.length ? `CONVERSATION SO FAR:\n${history.map((entry) => `${entry.role === 'user' ? 'PERSON' : 'YOU'}: ${String(entry.content).slice(0, 800)}`).join('\n')}` : '',
    lookups.length ? `THIS QUESTION'S LOOKUPS:\n${lookups.map((entry) => `- ${entry.tool}(${JSON.stringify(entry.args)}) → ${JSON.stringify(entry.result).slice(0, 6000)}`).join('\n')}` : '',
    '',
    `PERSON NOW: ${message}`,
    final ? '\nYou have used your lookups: answer now (kind "answer").' : '',
  ]
    .filter((line) => line !== '')
    .join('\n');
}

/** The app's screens (client/src/App.jsx): a link to anything else is dropped. */
const ID = '[0-9a-f-]{8,36}';
const APP_PATHS = [
  /^\/$/,
  new RegExp(`^/(report|sites|search|visibility|competitors|offpage|crawls|pipeline|settings|calling|messaging)(/${ID})?/?$`),
  new RegExp(`^/crawls/${ID}/pages/${ID}$`),
  new RegExp(`^/pipeline/${ID}/drafts/${ID}$`),
  /^\/(seo|aeo-geo|ai|crawl\/new)\/?$/,
  /^\/docs(\/[a-z0-9-]+)?\/?$/,
  new RegExp(`^/marketing(/${ID})?(/(brand|plan|content|publishing|performance|tools|leads|links))?/?$`),
];
export function isAppPath(path) {
  const [pathname] = String(path ?? '').split('?');
  return APP_PATHS.some((pattern) => pattern.test(pathname));
}

/**
 * The lookups a question clearly needs, fetched before the model answers: a model that is not good at
 * asking for tools (Perplexity answered from the digest and called a position-1 search "closest to page
 * one") still answers from the real data. Words in the question first, then the screen. At most three. Pure.
 */
const LOOKUP_RULES = [
  [/\b(google|search console|clicks?|impressions?|ranking|rank|position|page one|keywords?|queries|ctr|traffic)\b/i, 'search_performance'],
  [/\b(ai (answers?|assistants?|visibility)|cited|citations?|perplexity|chatgpt|share of voice)\b/i, 'ai_visibility'],
  [/\b(audit|score|seo|aeo|geo|issues?|fix(es)?|crawl(ed)?|technical)\b/i, 'site_audit'],
  [/\b(brand|facts?|licen[cs]e|registration|phone|address|email|positioning|voice|tone|offerings?|personas?|profile|about us)\b/i, 'brand'],
  [/\b(competitors?|rivals?|gaps?)\b/i, 'competitors'],
  [/\b(backlinks?|links? to us|linking|off-?page|mentions?)\b/i, 'offpage'],
  [/\b(directory|directories|link tracker|outreach)\b/i, 'links'],
  [/\b(drafts?|content|posts?|approval|scheduled|published)\b/i, 'content'],
  [/\b(plan|calendar|next week|ideas?|schedule)\b/i, 'plan'],
  [/\b(leads?|enquir(y|ies)|prospects?|pipeline)\b/i, 'leads'],
  [/\b(comments?|replies|inbox|messages?|dms?)\b/i, 'inbox'],
  [/\b(followers?|views|likes|performance|reach|engagement)\b/i, 'performance'],
  [/\b(tools?|recommend)\b/i, 'toolkit'],
  [/\b(attention|this week|what did|report|happened|waiting|alerts?|notifications?|to ?do|last 24|today|yesterday|this month)\b/i, 'agent_report'],
  [/\b(automation|automatic|schedule[ds]? tasks?|on its own|spend|budget)\b/i, 'automation'],
  [/\b(publish(ing)?|channels?|accounts?|n8n|connect(ed|ion)?|page id|facebook|instagram|linkedin|youtube)\b/i, 'publishing'],
];
const SCREEN_LOOKUPS = [
  [/^\/search/, 'search_performance'],
  [/^\/visibility/, 'ai_visibility'],
  [/^\/(seo|aeo-geo|crawls|ai)/, 'site_audit'],
  [/^\/competitors/, 'competitors'],
  [/^\/offpage/, 'offpage'],
  [/\/brand|^\/marketing\/?[^/]*\/?$/, 'brand'],
  [/\/plan/, 'plan'],
  [/\/content/, 'content'],
  [/\/leads/, 'leads'],
  [/\/links/, 'links'],
  [/\/performance/, 'performance'],
  [/\/publishing/, 'publishing'],
  [/\/tools/, 'toolkit'],
  [/^\/$|^\/report/, 'agent_report'],
];
/** The report period a question asks about, in days: the last 24 hours, the month, else the week. Pure. */
export function reportDays(message) {
  const text = String(message ?? '');
  if (/\b(last 24|24 ?h(ours?|rs)?|today|yesterday|last day|since yesterday)\b/i.test(text)) return 1;
  if (/\b(this month|last month|30 days|month)\b/i.test(text)) return 30;
  return 7;
}

export function chooseLookups(message, screen = {}) {
  const chosen = [];
  for (const [pattern, tool] of LOOKUP_RULES) if (pattern.test(String(message ?? '')) && !chosen.includes(tool)) chosen.push(tool);
  const fromScreen = SCREEN_LOOKUPS.find(([pattern]) => pattern.test(String(screen.path ?? '')))?.[1];
  if (fromScreen && !chosen.includes(fromScreen)) chosen.push(fromScreen);
  return chosen.slice(0, 3);
}

const parseJson = (text) => {
  try {
    const value = JSON.parse(String(text ?? '') || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
};
/** Citation markers like [1][2] a searching model leaves in text. */
const stripMarkers = (text) => String(text ?? '').replace(/\s*\[\d+\](?:\[\d+\])*/g, '').trim();

const squash = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * The final answer, checked by code: fills only for fields the screen registered (cut to their limit,
 * kept only when one of their options), actions only of known types, links only to app paths. A field
 * marked `fact` (a phone, a licence number) keeps a fill only when its value is in `known` (the verified
 * facts and the person's own messages): a model's plausible number is exactly what must never land. Pure.
 */
export function cleanAnswer(step = {}, { fields = [], siteId = '', toolIds = [], known = '' } = {}) {
  const knownText = squash(known);
  const byId = new Map(fields.map((field) => [field.id, field]));
  // A model that proposes "update the brand's positioning" while the Positioning field is on the screen
  // meant a fill: the person applies it into the form instead of it being saved behind their back
  const asFills = (step.actions ?? [])
    .filter((action) => action?.type === 'update_brand')
    .map((action) => ({ action, params: parseJson(action.params) }))
    .filter(({ params }) => byId.has(`brand.${params.field}`))
    .map(({ action, params }) => ({ id: `brand.${params.field}`, value: String(params.value ?? ''), why: action.why }));
  const fills = [...(step.fills ?? []), ...asFills.filter((fill) => !(step.fills ?? []).some((entry) => entry?.id === fill.id))]
    .map((fill) => {
      const field = byId.get(String(fill?.id ?? ''));
      if (!field) return null;
      let value = stripMarkers(fill.value);
      if (field.options?.length) {
        const option = field.options.find((entry) => entry.toLowerCase() === value.toLowerCase());
        if (!option) return null;
        value = option;
      }
      if (field.limit && value.length > field.limit) value = value.slice(0, field.limit).replace(/\s+\S*$/, '');
      if (field.fact && (!squash(value) || !knownText.includes(squash(value)))) return null;
      let why = stripMarkers(fill.why).slice(0, 200);
      // A list of rows (objectives) is shaped by code, whatever layout the model used; the card shows it as rows
      let table = null;
      if (field.columns?.length) {
        const rows = tidyRows(value, field.columns, known);
        value = rows.value;
        for (const name of rows.emptyFacts) why = `${why ? `${why} ` : ''}The ${name} is yours to set: tell me and I'll fill it in.`;
        table = {
          columns: field.columns.map((column) => ({ name: column.name, kind: column.options?.length ? 'choice' : column.fact ? 'fact' : 'text' })),
          rows: value ? value.split('\n').map((line) => line.split(' | ')) : [],
        };
      }
      return value ? { id: field.id, label: field.label, value, why: why || null, ...(table ? { table } : {}) } : null;
    })
    .filter(Boolean);
  const actions = (step.actions ?? [])
    .map((action) => {
      const type = String(action?.type ?? '');
      if (!ACTIONS[type]) return null;
      const params = parseJson(action.params);
      if (type === 'update_brand' && byId.has(`brand.${params.field}`)) return null;
      // A tool the toolkit does not have is not an action (the model asked for "directory_listings")
      if (type === 'run_tool' && toolIds.length && !toolIds.includes(params.toolId)) return null;
      return { type, params, label: ACTIONS[type].label, describe: ACTIONS[type].describe(params), why: stripMarkers(action.why).slice(0, 200) || null, destructive: Boolean(ACTIONS[type].destructive), needs: ACTIONS[type].needs ?? 'write' };
    })
    .filter(Boolean)
    .slice(0, 4);
  const links = (step.links ?? [])
    .map((link) => ({ label: String(link?.label ?? '').slice(0, 60), path: String(link?.path ?? '').replace(/SITE/g, siteId) }))
    .filter((link) => link.label && /^\/[a-z0-9/_?=&%.-]*$/i.test(link.path) && isAppPath(link.path))
    .filter((link) => {
      const tool = link.path.match(/[?&]tool=([a-z]+)/)?.[1];
      return !tool || !toolIds.length || toolIds.includes(tool);
    })
    .slice(0, 4);
  const questions = (step.questions ?? [])
    .filter((row) => row?.question)
    .map((row) => ({ question: stripMarkers(row.question).slice(0, 300), example: String(row.example ?? '').slice(0, 120) || null, factLabel: String(row.factLabel ?? '').slice(0, 80) || null }))
    .slice(0, 4);
  return {
    answer: stripMarkers(step.answer) || 'I could not find an answer to that.',
    fills,
    questions,
    actions,
    links,
    followUps: (step.followUps ?? []).map((text) => stripMarkers(text).slice(0, 120)).filter(Boolean).slice(0, 3),
  };
}

/** The tool step's arguments, as an object. Pure. */
export const stepArgs = (step) => parseJson(step?.args);
