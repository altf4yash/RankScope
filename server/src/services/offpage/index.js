import { marketingStore } from '../../store/marketingStore.js';
import { metricsStore } from '../../store/metricsStore.js';
import { offpageStore } from '../../store/offpageStore.js';
import { visibilityStore } from '../../store/visibilityStore.js';
import { describeFetchError, HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { raiseAlerts } from '../alerts/index.js';
import { recordEvent } from '../audit/index.js';
import { rankCompetitors } from '../competitors/discovery.js';
import { registrableDomain } from '../gsc/metrics.js';
import { httpGet } from '../crawler/httpClient.js';
import { withBrandTerms } from '../marketing/brand/index.js';
import { addLinks, checkLink, CHECKS_PER_RUN as LINK_CHECKS_PER_RUN } from '../marketing/links/index.js';
import { domainOf, findLinks } from '../marketing/links/shape.js';
import { napFrom } from '../marketing/tools/search.js';
import { bandOf, buildProfile, hostOf, isOwnPage, lostLinkAlert, newsQuery, normalizeUrl, parseLinksExport, realValue, sourceHash } from './shape.js';
import { bingBacklinks, isBingConfigured, isOpenPageRankConfigured, newsMentions, OPR_BATCH, pageRanks } from './sources.js';

/**
 * M9 Off-page SEO: the links that point at a site.
 *
 * Found by Bing Webmaster Tools, a Search Console Links export, the link tracker and news mentions;
 * never taken on trust: our crawler opens each linking page and records whether the link is there,
 * followed or nofollow, and its text. A link that was there and is gone becomes `lost` (and raises an
 * alert); rows are never deleted, so the profile's history stays readable. Every source is free, and
 * everything that fetches other people's pages is capped per run.
 */

/** Pages of other sites opened per run (each is a fetch from someone else's server). */
export const CHECKS_PER_RUN = 25;
/** News articles opened per mention scan. */
export const MENTIONS_PER_RUN = 10;
/** A domain's strength is asked for again after this long. */
const SCORE_MAX_AGE_DAYS = 30;
/** A live link whose page will not open this many checks in a row counts as lost. */
const FAILURES_BEFORE_LOST = 3;
const TIMEOUT_MS = 20_000;
const DAY = 86_400_000;

/**
 * The brand's whole domain (`tommyandfurry.com` for `new.tommyandfurry.com`): a link to any of its subdomains is
 * the brand's backlink, and a link between its own subdomains is internal, not a backlink.
 */
const siteDomain = (site) => registrableDomain(domainOf(site.domain) ?? site.domain) || String(site.domain ?? '').toLowerCase();

// ---------------------------------------------------------------------------------------------------
// Sources → rows

/**
 * Adds or refreshes linking pages. `items`: `[{ url, anchor?, target?, reportedAt? }]`. A page on the
 * site itself is not a backlink and is skipped. Returns `{ added, updated, skipped }`.
 */
async function upsertSources(site, items, origin) {
  const existing = new Map((await offpageStore.backlinks.find({ siteId: site.id })).map((row) => [row.sourceHash, row]));
  const now = new Date().toISOString();
  const domain = siteDomain(site);
  let added = 0;
  let updated = 0;
  let skipped = 0;
  for (const item of items) {
    const url = normalizeUrl(item.url);
    if (!url || isOwnPage(url, domain)) {
      skipped += 1;
      continue;
    }
    const hash = sourceHash(url);
    const target = item.target ? normalizeUrl(item.target) : null;
    const row = existing.get(hash);
    if (row) {
      const targets = target && !(row.targets ?? []).includes(target) ? [...(row.targets ?? []), target].slice(0, 20) : row.targets ?? [];
      const patch = { lastReportedAt: item.reportedAt ?? now, targets };
      if (!row.anchor && item.anchor) patch.anchor = item.anchor.slice(0, 300);
      existing.set(hash, await offpageStore.backlinks.update(site.id, row.id, patch));
      updated += 1;
      continue;
    }
    const inserted = await offpageStore.backlinks.insert({
      siteId: site.id,
      sourceHash: hash,
      sourceUrl: url.slice(0, 1000),
      sourceDomain: hostOf(url),
      targets: target ? [target] : [],
      anchor: item.anchor ? item.anchor.slice(0, 300) : null,
      origin,
      status: item.status ?? 'unchecked',
      linkType: item.linkType ?? 'check',
      checkResult: item.checkResult ?? null,
      checkedAt: item.checkResult ? now : null,
      firstSeenAt: item.reportedAt && !Number.isNaN(Date.parse(item.reportedAt)) ? new Date(item.reportedAt).toISOString() : now,
      lastReportedAt: now,
    });
    existing.set(hash, inserted);
    added += 1;
  }
  return { added, updated, skipped };
}

/** Live links from the link tracker are backlinks too (confirmed by the tracker's own check). */
async function syncTracker(site) {
  const links = (await metricsStore.links.find({ siteId: site.id })).filter((link) => link.url && link.status === 'live' && link.checkResult?.found);
  return upsertSources(site, links.map((link) => ({ url: link.checkResult.finalUrl ?? link.url, anchor: link.checkResult.links?.[0]?.text ?? null, target: link.target ?? null })), 'tracker');
}

/** Pulls from every source that is set up: Bing (when its key is saved) and the tracker. */
export async function syncSources(site, actor = null) {
  const out = { bing: null, tracker: await syncTracker(site) };
  if (isBingConfigured()) {
    try {
      const found = await bingBacklinks(site, siteDomain(site));
      out.bing = { ...(await upsertSources(site, found.links, 'bing')), reported: found.links.length, siteUrl: found.siteUrl, siteUrls: found.siteUrls };
    } catch (err) {
      out.bing = { error: err.message };
    }
  }
  if (actor) {
    recordEvent({ actor, siteId: site.id, action: 'offpage.sync', entityType: 'site', entityId: site.id, summary: `Collected backlinks: ${out.bing?.error ? `Bing: ${out.bing.error}` : out.bing ? `${out.bing.added} new from Bing` : 'Bing not set up'}, ${out.tracker.added} from the link tracker` });
  }
  return out;
}

/** A Search Console Links export (CSV text) uploaded by a person. */
export async function importLinksExport(site, csv, actor) {
  const text = String(csv ?? '');
  if (!text.trim()) throw new HttpError(400, 'Choose the CSV file Search Console exported (Links → Latest links → Export).');
  if (text.length > 5_000_000) throw new HttpError(413, 'That file is larger than a Links export (5 MB at most).');
  const parsed = parseLinksExport(text);
  if (!parsed.urls.length) {
    throw new HttpError(400, parsed.domainsOnly
      ? 'That export lists sites, not pages. In Search Console open Links → "Latest links" (or a site\'s "More" list) and export that.'
      : 'No linking pages were found in that file. Export "Latest links" from Search Console → Links.');
  }
  const result = await upsertSources(site, parsed.urls.slice(0, 5000).map((row) => ({ url: row.url, reportedAt: row.lastCrawled })), 'gsc');
  recordEvent({ actor, siteId: site.id, action: 'offpage.import', entityType: 'site', entityId: site.id, summary: `Imported ${result.added} new linking page(s) from a Search Console export` });
  return { ...result, rows: parsed.urls.length, domainsOnly: parsed.domainsOnly };
}

// ---------------------------------------------------------------------------------------------------
// The check

/**
 * Opens one linking page and records what is there. Returns the updated row and, when a live link went
 * away or turned nofollow, the alert for it.
 */
async function checkOne(site, row, strength) {
  const domain = siteDomain(site);
  const now = new Date();
  let result;
  try {
    const response = await httpGet(row.sourceUrl, { accept: 'text/html', timeoutMs: TIMEOUT_MS });
    result = response.ok
      ? { ok: true, httpStatus: response.status, finalUrl: response.finalUrl, ...findLinks(response.body, response.finalUrl, { domain, brand: site.name }) }
      : { ok: false, httpStatus: response.status, error: `The page answered ${response.status}.` };
  } catch (err) {
    result = { ok: false, httpStatus: null, error: describeFetchError(err) };
  }

  const patch = { checkedAt: now.toISOString() };
  let alert = null;
  if (result.ok) {
    patch.checkResult = { ...result, failures: 0 };
    if (result.found) {
      patch.status = 'live';
      patch.linkType = result.linkType;
      patch.lostAt = null;
      if (!row.anchor && result.links[0]?.text) patch.anchor = result.links[0].text;
      if (row.status === 'live' && row.linkType === 'dofollow' && result.linkType === 'nofollow') alert = lostLinkAlert(row, { pageRank: strength, nofollow: true, at: now });
    } else {
      patch.status = 'lost';
      patch.linkType = 'none';
      if (row.status === 'live') {
        patch.lostAt = now.toISOString();
        alert = lostLinkAlert(row, { pageRank: strength, at: now });
      }
    }
  } else {
    // One page that will not open is not a lost link; a live one that keeps failing is
    const failures = (row.checkResult?.failures ?? 0) + 1;
    patch.checkResult = { ...(row.checkResult ?? {}), ok: false, httpStatus: result.httpStatus, error: result.error, failures };
    if (row.status === 'live' && failures >= FAILURES_BEFORE_LOST) {
      patch.status = 'lost';
      patch.lostAt = now.toISOString();
      alert = lostLinkAlert(row, { pageRank: strength, at: now });
    } else if (row.status !== 'live') patch.status = 'unreachable';
  }
  return { row: await offpageStore.backlinks.update(site.id, row.id, patch), alert };
}

/**
 * Checks the linking pages that most need it: never checked first, then the stalest. Capped per run.
 * Returns `{ checked, live, lost, alerts }`.
 */
export async function checkBacklinks(site, { limit = CHECKS_PER_RUN, ids = null } = {}) {
  const rows = await offpageStore.backlinks.find({ siteId: site.id });
  const strength = new Map((await offpageStore.domains.find({ siteId: site.id })).map((row) => [row.domain, row.pageRank]));
  const due = (ids ? rows.filter((row) => ids.includes(row.id)) : rows)
    // A page already found without the link is looked at again monthly, in case the link comes back
    .filter((row) => ids || row.status !== 'lost' || Date.now() - new Date(row.checkedAt ?? 0).getTime() > 30 * DAY)
    .sort((a, b) => (a.checkedAt ? 1 : 0) - (b.checkedAt ? 1 : 0) || String(a.checkedAt ?? '').localeCompare(String(b.checkedAt ?? '')))
    .slice(0, Math.min(limit, CHECKS_PER_RUN));
  const alerts = [];
  let live = 0;
  let lost = 0;
  for (const row of due) {
    const { row: checked, alert } = await checkOne(site, row, strength.get(row.sourceDomain) ?? null).catch((err) => {
      logger.warn(`Off-page: checking ${row.sourceUrl} failed: ${err.message}`);
      return { row: null, alert: null };
    });
    if (checked?.status === 'live') live += 1;
    if (alert) {
      alerts.push(alert);
      lost += 1;
    }
  }
  const raised = await raiseAlerts(site, alerts);
  return { checked: due.length, live, lost, alerts: raised.length };
}

// ---------------------------------------------------------------------------------------------------
// Strength

/**
 * Scores the domains that link, are tracked or are cited by AI answers, when Open PageRank has no fresh
 * score for them. At most one batch of 100 per run (the free quota is 30,000 a month).
 */
export async function scoreDomains(site, { extra = [] } = {}) {
  if (!isOpenPageRankConfigured()) return { scored: 0, skipped: 'Open PageRank key not set' };
  const [backlinks, tracked, known] = await Promise.all([
    offpageStore.backlinks.find({ siteId: site.id }),
    metricsStore.links.find({ siteId: site.id }),
    offpageStore.domains.find({ siteId: site.id }),
  ]);
  const fresh = new Map(known.map((row) => [row.domain, row]));
  const stale = (domain) => {
    const row = fresh.get(domain);
    return !row || Date.now() - new Date(row.checkedAt).getTime() > SCORE_MAX_AGE_DAYS * DAY;
  };
  const wanted = [...new Set([...backlinks.filter((row) => row.status !== 'lost').map((row) => row.sourceDomain), ...tracked.map((link) => link.siteUrl), ...extra].filter(Boolean))].filter(stale).slice(0, OPR_BATCH);
  if (!wanted.length) return { scored: 0 };
  const scores = await pageRanks(wanted);
  const now = new Date().toISOString();
  for (const score of scores) {
    const values = { pageRank: score.pageRank, globalRank: score.globalRank, referringDomains: score.referringDomains, checkedAt: now };
    const row = fresh.get(score.domain);
    if (row) await offpageStore.domains.update(site.id, row.id, values);
    else await offpageStore.domains.insert({ siteId: site.id, domain: score.domain, ...values });
  }
  return { scored: scores.length };
}

// ---------------------------------------------------------------------------------------------------
// Opportunities

/**
 * The sites AI answer engines cite for the site's questions (from the last AI visibility sweeps), with
 * whether each already links here and whether it is in the link tracker. A site the engines trust for
 * these questions is the best place to be mentioned: it helps search and AI answers at once.
 */
export async function aiCitedSources(site, { limit = 30 } = {}) {
  const sweeps = (await visibilityStore.listSweeps(site.id, 8)).filter((sweep) => sweep.finishedAt).slice(0, 4);
  if (!sweeps.length) return { sweeps: 0, rows: [] };
  const checks = await visibilityStore.checksForSweeps(sweeps.map((sweep) => sweep.id));
  const ranked = rankCompetitors(checks, { ourDomain: site.domain, limit: limit * 2 });
  const [backlinks, tracked, domains] = await Promise.all([
    offpageStore.backlinks.find({ siteId: site.id, status: 'live' }),
    metricsStore.links.find({ siteId: site.id }),
    offpageStore.domains.find({ siteId: site.id }),
  ]);
  const sameSite = (a, b) => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
  const strength = new Map(domains.map((row) => [row.domain, row.pageRank]));
  const rows = ranked.rows.map((row) => ({
    domain: row.domain,
    kind: row.kind,
    cited: row.cited,
    retrieved: row.retrieved,
    queries: row.queries.slice(0, 3),
    linksHere: backlinks.some((link) => sameSite(link.sourceDomain, row.domain)),
    tracked: tracked.some((link) => link.siteUrl && sameSite(link.siteUrl, row.domain)),
    pageRank: strength.get(row.domain) ?? null,
  }));
  // Sites that cite the answers but do not link to us yet come first: they are the outreach list
  rows.sort((a, b) => Number(a.linksHere) - Number(b.linksHere) || b.cited - a.cited || b.retrieved - a.retrieved);
  return { sweeps: sweeps.length, rows: rows.slice(0, limit) };
}

/** Adds AI-cited sites to the link tracker as outreach targets. */
export async function trackCitedSources(site, domains, actor) {
  const { rows } = await aiCitedSources(site, { limit: 60 });
  const chosen = rows.filter((row) => (domains ?? []).includes(row.domain));
  if (!chosen.length) throw new HttpError(400, 'Choose at least one cited site.');
  return addLinks(
    site,
    chosen.map((row) => ({
      siteName: row.domain,
      siteUrl: row.domain,
      type: 'AI-cited source',
      notes: `AI answers cite this site${row.cited ? ` ${row.cited} time(s)` : ''} for: ${row.queries.join('; ')}`.slice(0, 4000),
    })),
    actor,
    'AI visibility',
  );
}

/**
 * News that names the brand (GDELT, free). Each new article is opened: one that links here becomes a
 * backlink; one that only names the brand goes to the link tracker as an unlinked mention, the easiest
 * link to win (the writer already chose to mention you). Capped per run.
 */
export async function scanMentions(site, actor = null) {
  const branded = await withBrandTerms(site);
  const query = newsQuery(branded);
  if (!query) return { query: null, articles: 0, opened: 0, linked: 0, unlinked: 0, throttled: false };
  const { throttled, articles } = await newsMentions(query);
  const domain = siteDomain(site);
  const [backlinks, tracked] = await Promise.all([offpageStore.backlinks.find({ siteId: site.id }), metricsStore.links.find({ siteId: site.id })]);
  const known = new Set(backlinks.map((row) => row.sourceHash));
  const trackedUrls = new Set(tracked.map((link) => normalizeUrl(link.url)).filter(Boolean));
  const fresh = articles.filter((article) => !isOwnPage(article.url, domain) && !known.has(sourceHash(article.url)) && !trackedUrls.has(article.url)).slice(0, MENTIONS_PER_RUN);

  let linked = 0;
  const unlinked = [];
  for (const article of fresh) {
    try {
      const response = await httpGet(article.url, { accept: 'text/html', timeoutMs: TIMEOUT_MS });
      if (!response.ok) continue;
      const found = findLinks(response.body, response.finalUrl, { domain, brand: site.name });
      if (found.found) {
        await upsertSources(site, [{ url: article.url, anchor: found.links[0]?.text ?? null, status: 'live', linkType: found.linkType, checkResult: { ok: true, httpStatus: response.status, finalUrl: response.finalUrl, ...found, failures: 0 } }], 'news');
        linked += 1;
      } else if (found.mention) {
        unlinked.push(article);
      }
    } catch (err) {
      logger.warn(`Off-page: opening ${article.url} failed: ${err.message}`);
    }
  }
  const added = unlinked.length
    ? (await addLinks(site, unlinked.map((article) => ({ siteName: article.domain || hostOf(article.url), siteUrl: article.domain || hostOf(article.url), type: 'Unlinked mention', url: article.url, notes: `Names ${site.name} without a link: "${article.title}". Ask the writer to add one.` })), actor, 'News mentions')).added
    : 0;
  if (actor) recordEvent({ actor, siteId: site.id, action: 'offpage.mentions', entityType: 'site', entityId: site.id, summary: `News mentions: ${articles.length} article(s), ${linked} linking, ${added} unlinked added to the tracker` });
  return { query, throttled, articles: articles.length, opened: fresh.length, linked, unlinked: added };
}

/**
 * Opens the directory listings in the link tracker (those with a page address), stalest first: each is checked
 * for the link and for the business's name, address and phone. Capped per run like every other check.
 */
export async function checkListings(site, actor = null) {
  const due = (await metricsStore.links.find({ siteId: site.id }))
    .filter((link) => link.type === 'Directory' && link.url)
    .sort((a, b) => String(a.checkedAt ?? '').localeCompare(String(b.checkedAt ?? '')))
    .slice(0, LINK_CHECKS_PER_RUN);
  let consistent = 0;
  let different = 0;
  for (const link of due) {
    const checked = await checkLink(site, link.id, actor).catch((err) => {
      logger.warn(`Off-page: listing ${link.url} failed: ${err.message}`);
      return null;
    });
    const nap = checked?.checkResult?.nap;
    if (nap?.consistent === true) consistent += 1;
    else if (nap?.consistent === false) different += 1;
  }
  return { checked: due.length, consistent, different };
}

// ---------------------------------------------------------------------------------------------------
// Reading

/** Everything the Off-page screen shows. */
export async function getOffPage(site) {
  const [backlinks, domains, cited, tracked, facts] = await Promise.all([
    offpageStore.backlinks.find({ siteId: site.id }),
    offpageStore.domains.find({ siteId: site.id }),
    aiCitedSources(site),
    metricsStore.links.find({ siteId: site.id }),
    marketingStore.listFacts(site.id).catch(() => []),
  ]);
  const nap = napFrom({ name: site.name, domain: site.domain, facts });
  const strength = new Map(domains.map((row) => [row.domain, row.pageRank]));
  const today = new Date().toISOString().slice(0, 10);
  const order = { live: 0, unchecked: 1, unreachable: 2, lost: 3 };
  return {
    setup: { bing: isBingConfigured(), openPageRank: isOpenPageRankConfigured() },
    profile: buildProfile(backlinks, { site, domains }),
    backlinks: backlinks
      .map((row) => ({ ...row, pageRank: strength.get(row.sourceDomain) ?? null, band: bandOf(strength.get(row.sourceDomain) ?? null) }))
      .sort((a, b) => (order[a.status] ?? 4) - (order[b.status] ?? 4) || (b.pageRank ?? -1) - (a.pageRank ?? -1) || a.sourceDomain.localeCompare(b.sourceDomain))
      .slice(0, 500),
    total: backlinks.length,
    cited,
    outreach: {
      tracked: tracked.length,
      unlinkedMentions: tracked.filter((link) => link.type === 'Unlinked mention' && link.status !== 'live').length,
      followUpsDue: tracked.filter((link) => link.followUpAt && link.followUpAt <= today && !['live', 'rejected'].includes(link.status)).length,
    },
    // Directory listings (local SEO): each should show the same name, address and phone as Brand → Facts
    listings: {
      nap: { name: realValue(nap.name), address: realValue(nap.address), phone: realValue(nap.phone) },
      rows: tracked
        .filter((link) => link.type === 'Directory')
        .map((link) => ({ id: link.id, siteName: link.siteName, siteUrl: link.siteUrl, url: link.url, status: link.status, linkType: link.linkType, nap: link.checkResult?.nap ?? null, checkedAt: link.checkedAt }))
        .sort((a, b) => Number(Boolean(b.url)) - Number(Boolean(a.url)) || a.siteName.localeCompare(b.siteName)),
    },
  };
}

/** A short summary for the site page and the agent report. */
export async function offPageSummary(site) {
  const [backlinks, domains] = await Promise.all([offpageStore.backlinks.find({ siteId: site.id }), offpageStore.domains.find({ siteId: site.id })]);
  const profile = buildProfile(backlinks, { site, domains });
  return {
    total: backlinks.length,
    referringDomains: profile.referringDomains,
    followedDomains: profile.followedDomains,
    newDomains30: profile.newDomains30,
    lost30: profile.lost30,
    averageStrength: profile.averageStrength,
    unchecked: profile.unchecked,
  };
}

const csvCell = (value) => {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export async function backlinksCsv(site) {
  const [rows, domains] = await Promise.all([offpageStore.backlinks.find({ siteId: site.id }), offpageStore.domains.find({ siteId: site.id })]);
  const strength = new Map(domains.map((row) => [row.domain, row.pageRank]));
  const header = ['linking_page', 'linking_site', 'strength', 'status', 'link_type', 'anchor', 'our_pages', 'found_by', 'first_seen', 'checked', 'lost'];
  const lines = rows.map((row) => [row.sourceUrl, row.sourceDomain, strength.get(row.sourceDomain) ?? '', row.status, row.linkType, row.anchor, (row.targets ?? []).join(' '), row.origin, row.firstSeenAt, row.checkedAt, row.lostAt].map(csvCell).join(','));
  return [header.join(','), ...lines].join('\n');
}

// ---------------------------------------------------------------------------------------------------
// The weekly task

/**
 * The `backlinks` task: collect from the sources, score new domains, then check the pages that most
 * need it. Free; every step is capped. Returns a line for the scheduler's log, or `{ skip }`.
 */
export async function runBacklinkTask(site) {
  const synced = await syncSources(site);
  const total = (await offpageStore.backlinks.find({ siteId: site.id })).length;
  if (!total) {
    // A skip leaves the task due on the next tick: right while nothing is set up, wrong once Bing was asked
    if (!synced.bing) return { skip: 'no backlinks found yet: add the Bing Webmaster key in Settings → SEO, or import a Search Console Links export' };
    return synced.bing.error ? `Bing: ${synced.bing.error}` : 'Bing reports no links to the site yet';
  }
  const scored = await scoreDomains(site).catch((err) => ({ scored: 0, error: err.message }));
  const checked = await checkBacklinks(site);
  return [
    synced.bing ? (synced.bing.error ? `Bing: ${synced.bing.error}` : `Bing reported ${synced.bing.reported} (${synced.bing.added} new)`) : null,
    synced.tracker.added ? `${synced.tracker.added} from the tracker` : null,
    `checked ${checked.checked}: ${checked.live} linking${checked.lost ? `, ${checked.lost} lost` : ''}`,
    scored.scored ? `scored ${scored.scored} site(s)` : null,
  ]
    .filter(Boolean)
    .join('; ');
}

/** The `mentions` task: a news scan; skipped quietly when the news search asks us to wait. */
export async function runMentionTask(site) {
  const result = await scanMentions(site);
  if (!result.query) return { skip: 'the site has no brand name to search for' };
  // Not a skip: a skipped task is due again in 15 minutes, which is exactly what GDELT asked us not to do
  if (result.throttled) return 'the news search (GDELT) asked us to wait; tried again at the next run';
  return `news: ${result.articles} article(s), ${result.linked} linking, ${result.unlinked} unlinked mention(s) added to the tracker`;
}
