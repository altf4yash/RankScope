import * as cheerio from 'cheerio';
import { competitorStore } from '../../store/competitorStore.js';
import { jobStore } from '../../store/index.js';
import { generateJson, isProviderConfigured } from '../ai/aiClient.js';
import { toAnalysisDetail } from '../analysis/runAnalysis.js';
import { buildPlan } from '../automation/index.js';
import { buildGapReport } from '../competitors/index.js';
import { httpGet } from '../crawler/httpClient.js';
import { buildOverview } from '../gsc/report.js';
import { getBrand, withBrandTerms } from '../marketing/brand/index.js';
import { listContent } from '../marketing/content/index.js';
import { getDashboard } from '../marketing/dashboard/index.js';
import { listInbox } from '../marketing/inbox/index.js';
import { listLeads } from '../marketing/leads/index.js';
import { listLinks } from '../marketing/links/index.js';
import { calendar, listIdeas } from '../marketing/planning/index.js';
import { offPageSummary } from '../offpage/index.js';
import { buildAgentReport } from '../report/index.js';
import { buildVisibilityReport } from '../visibility/index.js';
import { publishingStore } from '../../store/publishingStore.js';
import { HIDDEN_TASKS } from './actions.js';

/**
 * What the assistant can look at (M11). Every tool reads through the service the screens use, so the
 * assistant cannot see a different answer than a person would; none of them changes anything. Changes
 * are proposals the person confirms (`actions.js`).
 *
 * Each tool: `description` (what it is for, for the model), `args` (name → what to pass), `run(site, args)`.
 * Results are trimmed so one step stays small.
 */

const day = (iso) => (iso ? String(iso).slice(0, 10) : null);
const clip = (value, max) => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

/** The latest crawl's pages, cached briefly (a crawl is several megabytes). */
const pageCache = new Map();
async function latestPages(site) {
  const cached = pageCache.get(site.id);
  if (cached && Date.now() - cached.at < 10 * 60_000) return cached.value;
  const history = await jobStore.history(site.id, 5);
  const latest = history.at(-1);
  const job = latest ? await jobStore.get(latest.jobId) : null;
  const value = { job, pages: job?.pages ?? [] };
  pageCache.set(site.id, { at: Date.now(), value });
  return value;
}

export const TOOLS = {
  brand: {
    description: 'The brand profile (what the business does, positioning, voice, compliance), offerings, personas, verified and unverified facts, and what is missing from it.',
    args: {},
    run: async (site) => {
      const brand = await getBrand(site);
      const profile = brand.profile;
      return {
        name: profile.brandName || site.name,
        domain: site.domain,
        summary: clip(profile.summary, 800),
        positioning: clip(profile.positioning, 400),
        voice: profile.voice,
        objectives: profile.objectives,
        contentPreferences: profile.contentPreferences,
        compliance: profile.compliance,
        offerings: brand.offerings.map((offering) => ({ name: offering.name, description: clip(offering.description, 200), url: offering.url })),
        personas: brand.personas.map((persona) => ({ name: persona.name, description: clip(persona.description, 200) })),
        facts: brand.facts.map((fact) => ({ key: fact.key, label: fact.label, value: fact.value, verified: Boolean(fact.verifiedAt) })),
        missing: brand.completeness.sections.filter((section) => !section.done).map((section) => `${section.label}: ${section.hint}`),
      };
    },
  },
  search_performance: {
    description: 'Google Search Console: clicks, impressions, CTR, position, the top non-brand searches with the page that ranks, and near-wins (positions 8–20).',
    args: { days: 'number of days, default 28' },
    run: async (site, args) => {
      const overview = await buildOverview(await withBrandTerms(site), { days: Math.min(Number(args.days) || 28, 480) });
      if (!overview.period) return { note: 'Search Console has no data for this site yet.' };
      const row = (query) => ({ query: query.query, clicks: query.clicks, impressions: query.impressions, position: query.position == null ? null : Number(Number(query.position).toFixed(1)), page: query.topPage ?? null });
      return {
        period: overview.period,
        totals: overview.totals,
        brandSplit: overview.brandSplit,
        topSearches: overview.queries.filter((query) => !query.brand).slice(0, 15).map(row),
        nearWins: overview.strikingDistance.slice(0, 10).map(row),
        topPages: overview.pages.slice(0, 8),
      };
    },
  },
  ai_visibility: {
    description: 'Whether AI assistants (Perplexity) cite the site for its tracked questions, share of voice, and which sites they cite instead.',
    args: {},
    run: async (site) => {
      const report = await buildVisibilityReport(site);
      if (!report.latest) return { note: 'No AI visibility sweep has finished yet.', questions: report.queries.length };
      return {
        sweptAt: report.latest.sweep.finishedAt,
        shareOfVoice: report.latest.shareOfVoice.rows.slice(0, 8).map((row) => ({ domain: row.domain, cited: row.cited, ours: row.ours })),
        notCited: report.queries.filter((query) => query.latest && !query.latest.cited).slice(0, 12).map((query) => ({ question: query.query, citedInstead: query.latest.topCited })),
        cited: report.queries.filter((query) => query.latest?.cited).map((query) => query.query).slice(0, 12),
      };
    },
  },
  site_audit: {
    description: 'The latest crawl: SEO, AEO and GEO scores and the most important issues to fix, with the fix for each.',
    args: {},
    run: async (site) => {
      const { job } = await latestPages(site);
      if (!job) return { note: 'This site has not been crawled yet.' };
      const detail = toAnalysisDetail(job.analysis);
      const issues = ['seo', 'aeo', 'geo'].flatMap((pillar) => (detail?.[pillar]?.issues ?? []).map((issue) => ({ pillar, priority: issue.priority, title: issue.title, fix: clip(issue.fix, 200), affects: Array.isArray(issue.pages) ? issue.pages.length : null })));
      const rank = { high: 0, medium: 1, low: 2 };
      return {
        crawledAt: day(job.createdAt),
        pages: job.pages?.length ?? null,
        scores: { overall: detail?.overall?.score, seo: detail?.seo?.score, aeo: detail?.aeo?.score, geo: detail?.geo?.score },
        topIssues: issues.sort((a, b) => rank[a.priority] - rank[b.priority]).slice(0, 15),
      };
    },
  },
  site_pages: {
    description: 'Search the pages of the site (from the latest crawl) by words: their URL, title, H1 and a snippet of their text.',
    args: { query: 'words to look for' },
    run: async (site, args) => {
      const { pages } = await latestPages(site);
      const words = String(args.query ?? '').toLowerCase().match(/[a-z0-9]{3,}/g) ?? [];
      const scored = pages
        .map((page) => {
          const title = page.meta?.title ?? page.title ?? '';
          const h1 = page.headings?.items?.find((item) => item.level === 1)?.text ?? '';
          const text = page.content?.text ?? '';
          const hay = `${page.url} ${title} ${h1}`.toLowerCase();
          const score = words.reduce((sum, word) => sum + (hay.includes(word) ? 3 : 0) + (text.toLowerCase().includes(word) ? 1 : 0), 0);
          return { score, url: page.url, title: clip(title, 120), h1: clip(h1, 120), snippet: clip(text, 300) };
        })
        .filter((page) => !words.length || page.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 8)
        .map(({ score, ...page }) => page);
      return { pages: scored, crawled: pages.length };
    },
  },
  read_url: {
    description: 'Open any public web page (the site, a competitor, an article) and read its title, description, headings and text.',
    args: { url: 'the full https:// address' },
    run: async (_site, args) => {
      const response = await httpGet(String(args.url ?? ''), { accept: 'text/html', timeoutMs: 10000 });
      if (!response.ok) return { error: `The page answered ${response.status}.` };
      const $ = cheerio.load(String(response.body));
      $('script, style, noscript, svg').remove();
      return {
        url: response.finalUrl,
        title: clip($('title').first().text(), 200),
        description: clip($('meta[name="description"]').attr('content'), 300),
        headings: $('h1, h2, h3').map((_, element) => clip($(element).text(), 120)).get().filter(Boolean).slice(0, 25),
        text: clip(($('main').text() || $('body').text()), 4000),
      };
    },
  },
  web_search: {
    description: 'Search the live web (news, regulations, competitors, prices, anything current) and get an answer with its sources.',
    args: { question: 'what to find out' },
    run: async (site, args) => {
      if (!isProviderConfigured('perplexity')) return { error: 'Web search needs a Perplexity key (Settings → AI).' };
      const generated = await generateJson({
        label: 'assistant:web',
        provider: 'perplexity',
        system: 'Answer from live web search. Be factual and brief. Cite every claim.',
        prompt: String(args.question ?? ''),
        schema: { type: 'object', properties: { answer: { type: 'string' }, sources: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, url: { type: 'string' } }, required: ['title', 'url'] } } }, required: ['answer', 'sources'] },
        spend: { siteId: site.id, feature: 'assistant' },
      });
      const found = (generated.sources ?? []).map((source) => ({ title: clip(source.title, 120), url: source.url })).filter((source) => source.url);
      return { answer: clip(generated.data?.answer, 2000), sources: [...(generated.data?.sources ?? []), ...found].filter((source) => /^https?:\/\//.test(source.url ?? '')).slice(0, 8), costUsd: generated.usage?.cost?.total_cost ?? null };
    },
  },
  competitors: {
    description: 'Tracked competitors and the top gaps against them (pages, topics and searches they win).',
    args: {},
    run: async (site) => {
      const [tracked, report] = await Promise.all([competitorStore.list(site.id), buildGapReport(site).catch(() => ({ queue: [] }))]);
      return {
        competitors: tracked.filter((row) => row.status === 'tracked').map((row) => ({ domain: row.domain, kind: row.kind, cited: row.cited })).slice(0, 15),
        topGaps: report.queue.slice(0, 12).map((gap) => ({ kind: gap.kind, title: gap.title, priority: gap.priority })),
      };
    },
  },
  content: {
    description: 'Marketing content pieces: drafts, waiting for approval, scheduled and published, newest first.',
    args: { status: 'optional: draft, pending_approval, approved, scheduled, published' },
    run: async (site, args) => {
      const pieces = await listContent(site, { status: args.status || null });
      return { pieces: pieces.slice(0, 15).map((piece) => ({ id: piece.id, title: clip(piece.title, 100), platform: piece.platform, format: piece.format, status: piece.status, date: day(piece.publishedAt ?? piece.scheduledDate ?? piece.createdAt) })), total: pieces.length };
    },
  },
  plan: {
    description: 'The content calendar for the next two weeks, and how many ideas wait in the backlog.',
    args: {},
    run: async (site) => {
      const from = new Date().toISOString().slice(0, 10);
      const to = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
      const [items, ideas] = await Promise.all([calendar(site, { from, to }).catch(() => []), listIdeas(site).catch(() => [])]);
      const list = Array.isArray(items) ? items : items.items ?? [];
      return { next14Days: list.slice(0, 20).map((item) => ({ date: item.scheduledDate, title: clip(item.title, 100), platform: item.platform, format: item.format, status: item.status })), backlogIdeas: ideas.filter((idea) => idea.status === 'backlog').length };
    },
  },
  leads: {
    description: 'The leads pipeline: counts by stage and the most recent leads with their intent and next follow-up.',
    args: {},
    run: async (site) => {
      const data = await listLeads(site);
      const leads = data.leads ?? data;
      return { counts: data.counts ?? null, recent: (Array.isArray(leads) ? leads : []).slice(0, 10).map((lead) => ({ name: lead.name, stage: lead.stage, intent: lead.intent, need: clip(lead.need, 120), nextDue: day(lead.nextDue) })) };
    },
  },
  links: {
    description: 'The link tracker: directories, outreach and coverage, with counts by status.',
    args: {},
    run: async (site) => {
      const data = await listLinks(site);
      return { counts: data.counts, recent: data.links.slice(0, 12).map((link) => ({ site: link.siteName, type: link.type, status: link.status, followUp: link.followUpAt })) };
    },
  },
  offpage: {
    description: 'Off-page SEO: linking sites, live links, average strength, new and lost links.',
    args: {},
    run: async (site) => offPageSummary(site),
  },
  performance: {
    description: 'Social results: followers, views, likes and watch time per platform, against targets.',
    args: {},
    run: async (site) => {
      const dashboard = await getDashboard(site);
      return { platforms: dashboard.platforms, targets: dashboard.targets, kpis: dashboard.kpis };
    },
  },
  inbox: {
    description: 'Comments and messages people sent the brand, and how many wait for a reply.',
    args: {},
    run: async (site) => {
      const data = await listInbox(site);
      return { counts: data.counts, newest: data.items.filter((item) => ['new', 'drafted'].includes(item.status)).slice(0, 6).map((item) => ({ from: item.author, platform: item.platform, message: clip(item.message, 200), risk: item.risk })) };
    },
  },
  agent_report: {
    description: 'What the agents did over a period (1 = the last 24 hours, 7 = the week, 30 = the month), what was published, open alerts, spend, and what is waiting for a person.',
    args: { days: 'optional: 1 to 90, default 7' },
    run: async (site, args) => {
      const report = await buildAgentReport(site, { days: Number(args.days) || 7 });
      return { days: report.days, waitingForYou: report.waiting, done: report.did, published: report.published, moved: report.moved, alerts: Array.isArray(report.alerts) ? report.alerts.slice(0, 8) : report.alerts, spentUsd: report.spentUsd };
    },
  },
  toolkit: {
    description: 'The marketing tools the agent recommends running now, with the reason for each.',
    args: {},
    run: async (site) => {
      const { toolkitFor } = await import('../marketing/tools/index.js');
      const kit = await toolkitFor(site);
      const names = new Map(kit.tools.map((tool) => [tool.id, tool.name]));
      return { recommended: kit.recommended.map((row) => ({ tool: row.toolId, name: names.get(row.toolId), reason: row.reason })), tools: kit.tools.map((tool) => ({ id: tool.id, name: tool.name })) };
    },
  },
  publishing: {
    description: 'How the site publishes: whether n8n is connected, the accounts it posts to (platform, name, ID), the channels and what waits on each. Never any token.',
    args: {},
    run: async (site) => {
      // Only the fields a list may show: credentials never leave the publishing service
      const [connections, channels] = await Promise.all([publishingStore.connections.find({ siteId: site.id }), publishingStore.channels.find({ siteId: site.id })]);
      return {
        connections: connections.map((connection) => ({
          connector: connection.connector,
          status: connection.status,
          accounts: (connection.settings?.accounts ?? []).map((account) => ({ platform: account.platform, name: account.name, id: account.targetId ?? null })),
          workflowBuilt: Boolean(connection.settings?.n8n?.managed),
        })),
        channels: channels.map((channel) => ({ platform: channel.platform, name: channel.name ?? channel.label ?? null, enabled: channel.enabled !== false })),
        note: connections.length ? null : 'Nothing is connected yet: accounts are added on Publishing → Channels, then "Set up n8n".',
      };
    },
  },
  automation: {
    description: 'What runs on its own for this site, how often, and what it spends.',
    args: {},
    run: async (site) => {
      const plan = await buildPlan(site);
      return { tasks: (plan.tasks ?? []).filter((task) => !HIDDEN_TASKS.includes(task.id)).map((task) => ({ id: task.id, label: task.label, frequency: task.frequency, due: task.due ?? null })), spentUsd: plan.spentUsd ?? null, budgetUsd: plan.budgetUsd ?? null };
    },
  },
};

/** The catalogue in words, for the system prompt. */
export const toolCatalogue = () =>
  Object.entries(TOOLS)
    .map(([name, tool]) => `- ${name}(${Object.entries(tool.args).map(([arg, what]) => `${arg}: ${what}`).join(', ')}): ${tool.description}`)
    .join('\n');

/** Runs one tool; never throws (an error is what the model sees). Results are trimmed to keep a step small. */
export async function runAssistantTool(site, name, args = {}) {
  const tool = TOOLS[name];
  if (!tool) return { error: `There is no tool "${name}".` };
  try {
    const result = await tool.run(site, args ?? {});
    const text = JSON.stringify(result);
    return text.length > 9000 ? { trimmed: true, result: JSON.parse(JSON.stringify(result, (key, value) => (typeof value === 'string' && value.length > 400 ? `${value.slice(0, 400)}…` : value))) } : result;
  } catch (err) {
    return { error: String(err.message ?? err).slice(0, 300) };
  }
}
