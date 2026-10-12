import { registrableDomain } from '../../gsc/metrics.js';
import { domainOf, linkType } from '../links/shape.js';

/**
 * Backlink opportunities from real places, best first. Pure.
 *
 * Sources, in the order a link is easiest to win:
 *   mention   an article that already names the brand without a link (the `mentions` task found it)
 *   cited     a site AI answers cite for the brand's questions, not linking yet (AI visibility sweeps)
 *   search    resource pages, associations, awards, guest-article and podcast pages found by grounded search
 *   platform  journalist-request platforms, from a checked list
 * Every page is opened by `page.js` before it is shown; the contact, the snippet and "already links" come
 * from that read, never from a model.
 */

export const SOURCE_LABEL = { mention: 'Mentions you', cited: 'Cited by AI', search: 'Found by web search', platform: 'Journalist platform' };
const SOURCE_RANK = { mention: 0, cited: 1, search: 2, platform: 3 };
/** How much work a kind of link is, by code: a model calls everything "low effort". */
const EFFORT = { 'Unlinked mention': 'Low', 'Resource page': 'Low', 'Journalist request': 'Low', 'AI-cited source': 'Medium', 'Partner page': 'Medium', Association: 'Medium', Award: 'Medium', Podcast: 'Medium', Community: 'Medium', 'News coverage': 'High', 'Guest article': 'High' };
/** Where the link would appear is the page itself for these, so the crawler can watch it. */
export const WATCH_PAGE = new Set(['Unlinked mention', 'Resource page']);

/** A page that answered "not here": dropped. A 403 or a timeout is often bot protection, so it stays. */
const gone = (read) => Boolean(read && !read.readable && (read.status === 404 || read.status === 410 || read.status >= 500));
const rootOf = (value) => registrableDomain(domainOf(value) ?? value) || domainOf(value) || null;

/** All candidates, one per site, the easiest source winning. */
export function assembleCandidates({ mentions = [], cited = [], found = [], platforms = [], market = 'IN', own = null, tracked = [] }) {
  const seen = new Set(own ? [own] : []);
  const out = [];
  const add = (row) => {
    const root = rootOf(row.url ?? row.domain);
    if (!root || seen.has(root)) return;
    seen.add(root);
    out.push({ ...row, domain: domainOf(row.url) ?? row.domain, root, tracked: tracked.includes(root) });
  };
  for (const link of mentions) add({ id: `mention-${link.id}`, name: link.siteName, url: link.url, type: 'Unlinked mention', source: 'mention', why: link.notes ?? 'This article names the brand without a link.' });
  for (const row of cited.filter((entry) => !entry.linksHere)) {
    add({ id: `cited-${row.domain}`, name: row.domain, url: `https://${row.domain}/`, type: 'AI-cited source', source: 'cited', why: `AI answers cite it${row.cited ? ` ${row.cited} time(s)` : ''}${row.queries?.length ? ` for: ${row.queries.join('; ')}` : ''}.`, pageRank: row.pageRank ?? null });
  }
  for (const row of found) add({ id: `search-${rootOf(row.url)}`, name: row.name, url: row.url, type: linkType(row.type), source: 'search', why: row.why });
  for (const row of platforms.filter((entry) => entry.regions.includes('*') || entry.regions.includes(market))) {
    add({ id: `platform-${row.id}`, name: row.name, url: row.url, type: 'Journalist request', source: 'platform', why: row.why, cost: row.cost });
  }
  return out;
}

/** The whole result, ranked: easiest source, then a contact to write to, then the strongest site. */
export function buildBacklinkOutput({ target, candidates = [], reads = {}, strengths = {}, written = {}, avoid = [], discovery = null }) {
  const opportunities = candidates
    .map((row) => {
      const read = reads[row.id] ?? null;
      const outreach = written.outreach?.[row.id] ?? null;
      return {
        id: row.id,
        name: row.name,
        url: read?.finalUrl ?? row.url,
        domain: row.domain,
        type: row.type,
        source: row.source,
        sourceLabel: SOURCE_LABEL[row.source],
        why: row.why ?? null,
        cost: row.cost ?? null,
        effort: EFFORT[row.type] ?? 'Medium',
        strength: strengths[row.root] ?? row.pageRank ?? null,
        tracked: row.tracked,
        readable: read ? read.readable : null,
        pageTitle: read?.title ?? null,
        contact: { emails: read?.emails ?? [], contactUrl: read?.contactUrl ?? null, guidelinesUrl: read?.guidelinesUrl ?? null },
        alreadyLinks: Boolean(read?.linksHere),
        outreach: outreach?.body ? { subject: outreach.subject || `About ${row.name}`, body: outreach.body } : null,
        angle: outreach?.angle ?? null,
        watch: WATCH_PAGE.has(row.type),
      };
    })
    // A page that already links is done, not an opportunity; one that is gone (404, 410, 5xx) is not one either
    .filter((row) => !row.alreadyLinks && !gone(reads[row.id]))
    .sort(
      (a, b) =>
        SOURCE_RANK[a.source] - SOURCE_RANK[b.source] ||
        // One with someone to write to ahead of one without
        Number(!(a.contact.emails.length || a.contact.contactUrl)) - Number(!(b.contact.emails.length || b.contact.contactUrl)) ||
        (b.strength ?? -1) - (a.strength ?? -1),
    );
  const alreadyLinking = candidates.filter((row) => reads[row.id]?.linksHere).map((row) => row.name);
  return {
    version: 2,
    target,
    opportunities,
    alreadyLinking,
    counts: {
      total: opportunities.length,
      withContact: opportunities.filter((row) => row.contact.emails.length).length,
      bySource: Object.fromEntries(Object.keys(SOURCE_LABEL).map((source) => [source, opportunities.filter((row) => row.source === source).length])),
    },
    expertTopics: written.expertTopics ?? [],
    linkableAsset: written.linkableAsset ?? '',
    avoid,
    discovery,
  };
}
