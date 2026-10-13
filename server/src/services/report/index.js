import { offPageSummary } from '../offpage/index.js';
import { auditStore } from '../../store/auditStore.js';
import { automationStore } from '../../store/automationStore.js';
import { contentStore } from '../../store/contentStore.js';
import { draftStore } from '../../store/draftStore.js';
import { gscStore } from '../../store/gscStore.js';
import { jobStore } from '../../store/index.js';
import { planningStore } from '../../store/planningStore.js';
import { publicationStore } from '../../store/publicationStore.js';
import { publishingStore } from '../../store/publishingStore.js';
import { visibilityStore } from '../../store/visibilityStore.js';
import { listAlerts } from '../alerts/index.js';
import { periodFor, sumTotals } from '../gsc/metrics.js';
import { articleUrlFor } from '../publish/liveCheck.js';

/**
 * Phase 11b's demo, as a screen: "It ran all week on its own. Here is what it published, what moved,
 * and what it wants approved next." Built only from what is recorded (the audit trail, publications,
 * deliveries, Search Console, crawls, sweeps, alerts), so it costs nothing and cannot invent progress.
 * The weekly view is the routine one; the monthly view is the strategy review.
 */

const DAY_MS = 86_400_000;
const LIST = 20;

const change = (now, before) => (now == null || before == null || before === 0 ? null : Number(((now - before) / before).toFixed(3)));

async function searchMoved(site, days) {
  const coverage = await gscStore.coverage(site.id);
  if (!coverage.to) return null;
  const period = periodFor(coverage.to, days);
  const totals = (rows) => sumTotals(rows.map((row) => ({ ...row, position: row.position ?? 0 })));
  const [now, before] = await Promise.all([gscStore.daily(site.id, period.from, period.to), gscStore.daily(site.id, period.previous.from, period.previous.to)]);
  const current = totals(now);
  const previous = coverage.from <= period.previous.from ? totals(before) : null;
  return {
    period: { from: period.from, to: period.to },
    current,
    previous,
    clicksChange: previous ? change(current.clicks, previous.clicks) : null,
    impressionsChange: previous ? change(current.impressions, previous.impressions) : null,
    // Lower is better for position, so this is how many places it moved up
    positionGain: previous?.position != null && current.position != null ? Number((previous.position - current.position).toFixed(1)) : null,
  };
}

async function scoresMoved(site) {
  const history = await jobStore.history(site.id, 10);
  if (!history.length) return null;
  const latest = history.at(-1);
  const before = history.length > 1 ? history.at(-2) : null;
  const pick = (row) => row && { overall: row.overall, seo: row.seo, aeo: row.aeo, geo: row.geo, at: row.createdAt };
  return { latest: pick(latest), previous: pick(before) };
}

async function visibilityMoved(site) {
  const finished = (await visibilityStore.listSweeps(site.id, 10)).filter((sweep) => sweep.finishedAt);
  if (!finished.length) return null;
  const share = (sweep) => (sweep.succeeded ? Number((sweep.cited / sweep.succeeded).toFixed(3)) : null);
  const pick = (sweep) => sweep && { at: sweep.finishedAt, asked: sweep.succeeded ?? 0, cited: sweep.cited ?? 0, share: share(sweep) };
  return { latest: pick(finished[0]), previous: pick(finished[1] ?? null) };
}

async function published(site, since) {
  const articles = (await publicationStore.list(site.id, { status: null }))
    .filter((row) => row.publishedAt >= since)
    .slice(0, LIST)
    .map((row) => ({ title: row.article?.title ?? row.slug, url: articleUrlFor(site, row.slug), status: row.status, onWebsite: row.live?.status ?? null, at: row.publishedAt }));

  const deliveries = (await publishingStore.deliveries.find({ siteId: site.id, status: 'published' })).filter((row) => row.publishedAt && row.publishedAt >= since);
  const channels = new Map((await publishingStore.channels.find({ siteId: site.id })).map((row) => [row.id, row]));
  const titles = new Map();
  for (const id of [...new Set(deliveries.map((row) => row.contentId))].slice(0, LIST)) {
    const piece = await contentStore.items.get(site.id, id);
    if (piece) titles.set(id, piece);
  }
  const posts = deliveries
    .sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)))
    .slice(0, LIST)
    .map((row) => ({
      title: titles.get(row.contentId)?.title ?? 'A post',
      platform: titles.get(row.contentId)?.platform ?? null,
      where: row.channelId ? channels.get(row.channelId)?.name ?? null : 'by hand',
      url: row.publishedUrl ?? null,
      at: row.publishedAt,
    }));
  return { articles, posts };
}

async function waiting(site) {
  const [drafts, pieces, plans] = await Promise.all([
    draftStore.list(site.id, { status: 'draft', limit: 50 }),
    contentStore.items.find({ siteId: site.id, status: 'pending_approval' }),
    planningStore.plans.find({ siteId: site.id, status: 'draft' }),
  ]);
  return {
    drafts: { count: drafts.length, items: drafts.slice(0, 5).map((row) => ({ id: row.id, title: row.title })) },
    content: { count: pieces.length, items: pieces.slice(0, 5).map((row) => ({ id: row.id, title: row.title, platform: row.platform })) },
    plans: { count: plans.length, items: plans.slice(0, 5).map((row) => ({ id: row.id, title: row.title ?? `Week of ${row.periodStart}`, periodStart: row.periodStart })) },
  };
}

/** What the agents did on their own: the audit trail's agent rows (scheduler, planning agent…). */
async function didOnItsOwn(site, since) {
  const events = (await auditStore.list({ siteId: site.id, limit: 500 })).filter((event) => event.createdAt >= since && event.actorType === 'agent');
  return {
    count: events.length,
    failed: events.filter((event) => event.result === 'error').length,
    items: events.slice(0, 30).map((event) => ({
      at: event.createdAt,
      who: event.actorName,
      summary: event.summary,
      why: event.details?.why ?? null,
      failed: event.result === 'error',
    })),
  };
}

/**
 * @param {{ days?: number }} options 7 (the week) or 30 (the month: the strategy review) on the Report screen;
 *   the assistant asks for any period from 1 day ("the last 24 hours") to 90
 */
export async function buildAgentReport(site, { days = 7, now = new Date() } = {}) {
  const span = Number.isInteger(Number(days)) ? Math.min(90, Math.max(1, Number(days))) : 7;
  const since = new Date(now.getTime() - span * DAY_MS).toISOString();
  const [did, out, search, scores, visibility, queue, alerts, spentUsd, offPage] = await Promise.all([
    didOnItsOwn(site, since),
    published(site, since),
    searchMoved(site, span),
    scoresMoved(site),
    visibilityMoved(site),
    waiting(site),
    listAlerts(site, { status: 'open', limit: 10 }),
    automationStore.spendSince(site.id, since),
    // Off-page (M9): linking sites now, and what changed in the last 30 days
    offPageSummary(site).catch(() => null),
  ]);
  return {
    site: { id: site.id, name: site.name, domain: site.domain },
    days: span,
    since,
    did,
    published: out,
    moved: { search, scores, visibility, offPage },
    waiting: queue,
    alerts,
    spentUsd: Number(Number(spentUsd ?? 0).toFixed(4)),
  };
}
