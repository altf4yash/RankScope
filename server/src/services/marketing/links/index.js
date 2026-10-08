import * as cheerio from 'cheerio';
import { marketingStore } from '../../../store/marketingStore.js';
import { metricsStore } from '../../../store/metricsStore.js';
import { describeFetchError, HttpError } from '../../../utils/errors.js';
import { logger } from '../../../utils/logger.js';
import { recordEvent } from '../../audit/index.js';
import { httpGet } from '../../crawler/httpClient.js';
import { brandKeysFor, registrableDomain } from '../../gsc/metrics.js';
import { listingCheck, realValue } from '../../offpage/shape.js';
import { withBrandTerms } from '../brand/index.js';
import { napFrom } from '../tools/search.js';
import { domainOf, findLinks, LINK_STATUSES, linkType, parseLinkInput } from './shape.js';

/**
 * The link tracker: every directory listing, press release, coverage, guest article and partner page
 * that should point at the site, from "to do" to "live".
 *
 * "Live" is not taken on trust. The crawler's fetcher (SSRF-checked, redirects followed) opens the page
 * and looks for a link to the site's domain: found or not, followed or nofollow, and whether it goes to
 * the page it was meant to. A weekly task re-checks live links, so one that disappears is noticed.
 */

const TIMEOUT_MS = 20_000;
/** A check run fetches other people's pages: never more than this many per site per run. */
export const CHECKS_PER_RUN = 20;
const actorName = (actor) => actor?.username ?? actor?.name ?? null;

async function find(site, id) {
  const link = await metricsStore.links.get(site.id, id);
  if (!link) throw new HttpError(404, 'Link not found');
  return link;
}

export async function listLinks(site, { status = null } = {}) {
  const all = await metricsStore.links.find({ siteId: site.id });
  return {
    counts: Object.fromEntries(LINK_STATUSES.map((name) => [name, all.filter((link) => link.status === name).length])),
    total: all.length,
    followed: all.filter((link) => link.status === 'live' && link.linkType === 'dofollow').length,
    links: all.filter((link) => !status || link.status === status).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))),
  };
}

export async function createLink(site, body = {}, actor) {
  const { link, error } = parseLinkInput(body);
  if (error) throw new HttpError(400, error);
  const row = await metricsStore.links.insert({ siteId: site.id, ...link, status: link.status ?? 'todo', linkType: link.linkType ?? 'check', source: body.source ? String(body.source).slice(0, 60) : 'by hand', createdBy: actorName(actor) });
  recordEvent({ actor, siteId: site.id, action: 'marketing.link.create', entityType: 'marketing_link', entityId: row.id, summary: `Added "${row.siteName}" to the link tracker` });
  return row;
}

/**
 * Adds several from a tool run. A site already in the tracker (same domain, or same name without a
 * domain) is skipped rather than doubled.
 */
export async function addLinks(site, items = [], actor, source) {
  const existing = await metricsStore.links.find({ siteId: site.id });
  const domains = new Set(existing.map((link) => link.siteUrl).filter(Boolean));
  const names = new Set(existing.map((link) => link.siteName.toLowerCase()));
  let added = 0;
  let skipped = 0;
  for (const item of items) {
    const domain = domainOf(item.siteUrl);
    if ((domain && domains.has(domain)) || (!domain && names.has(String(item.siteName ?? '').toLowerCase()))) {
      skipped += 1;
      continue;
    }
    const { link, error } = parseLinkInput({ ...item, status: 'todo', linkType: 'check' }, { statusAsGiven: true });
    if (error) {
      skipped += 1;
      continue;
    }
    await metricsStore.links.insert({ siteId: site.id, ...link, source, createdBy: actorName(actor) });
    if (domain) domains.add(domain);
    names.add(link.siteName.toLowerCase());
    added += 1;
  }
  if (added) recordEvent({ actor, siteId: site.id, action: 'marketing.link.import', entityType: 'site', entityId: site.id, summary: `Added ${added} link(s) to the tracker from ${source}` });
  return { added, skipped };
}

export async function updateLink(site, id, body = {}, actor) {
  const current = await find(site, id);
  const { link, error } = parseLinkInput(body, { partial: true });
  if (error) throw new HttpError(400, error);
  // A live URL pasted on a link not yet live makes it live; the check confirms or corrects that
  if (link.url && !body.status && current.status !== 'live') link.status = 'live';
  const updated = await metricsStore.links.update(site.id, id, link);
  if (link.status && link.status !== current.status) {
    recordEvent({ actor, siteId: site.id, action: 'marketing.link.status', entityType: 'marketing_link', entityId: id, summary: `"${current.siteName}": ${current.status} → ${link.status}` });
  }
  return updated;
}

export async function deleteLink(site, id, actor) {
  const link = await find(site, id);
  await metricsStore.links.remove(site.id, id);
  recordEvent({ actor, siteId: site.id, action: 'marketing.link.delete', entityType: 'marketing_link', entityId: id, summary: `Removed "${link.siteName}" from the link tracker` });
}

/** The business's name, address and phone from Brand → Facts (null where not filled in), for listing checks. */
async function napFor(site) {
  const facts = await marketingStore.listFacts(site.id).catch(() => []);
  const nap = napFrom({ name: site.name, domain: site.domain, facts });
  return {
    nap: { name: realValue(nap.name), address: realValue(nap.address), phone: realValue(nap.phone) },
    brandKeys: brandKeysFor(await withBrandTerms(site)),
  };
}

/** One line on what a listing shows. Pure. */
export function napVerdict(nap) {
  const parts = [];
  if (nap.name !== null) parts.push(nap.name ? 'name ✓' : 'name missing');
  if (nap.phone !== null) parts.push(nap.phone ? 'phone ✓' : 'phone missing or different');
  if (nap.address !== null) parts.push(nap.address === 'match' ? 'address ✓' : nap.address === 'partial' ? 'address partly different' : 'address missing or different');
  if (nap.phone === null || nap.address === null) parts.push('add the address and phone in Brand → Facts to compare them');
  return `Listing: ${parts.join(', ')}.`;
}

/**
 * Opens the link's page and records what is there. Never throws for a page that will not load: that is
 * a result ("could not open it"), stored like any other.
 */
export async function checkLink(site, id, actor = null) {
  const link = await find(site, id);
  if (!link.url) throw new HttpError(409, 'Add the URL of the page that carries the link first.');
  // The brand's whole domain: a listing that links to tommyandfurry.com counts for new.tommyandfurry.com
  const domain = registrableDomain(domainOf(site.domain) ?? site.domain) || domainOf(site.domain);
  const listing = link.type === 'Directory' ? await napFor(site) : null;
  let result;
  try {
    const response = await httpGet(link.url, { accept: 'text/html', timeoutMs: TIMEOUT_MS });
    if (!response.ok) {
      result = { ok: false, httpStatus: response.status, verdict: `The page answered ${response.status}.` };
    } else {
      const found = findLinks(response.body, response.finalUrl, { domain, target: link.target, brand: site.name });
      // A directory listing should show the business exactly as its own facts do (local SEO)
      const nap = listing ? listingCheck(cheerio.load(String(response.body)).root().text().replace(/\s+/g, ' '), listing.nap, listing.brandKeys) : null;
      result = {
        ok: true,
        httpStatus: response.status,
        finalUrl: response.finalUrl,
        ...found,
        ...(nap ? { nap } : {}),
        verdict:
          (found.found
            ? `Links to ${domain}${found.linkType === 'nofollow' ? ' (nofollow)' : ''}${link.target ? (found.toTarget ? ', to the right page' : ', but not to the page it should') : ''}.`
            : found.mention
              ? `Mentions ${site.name} without a link: ask them to add one.`
              : `No link to ${domain} in the page as served. A link added by JavaScript is not seen.`) + (nap ? ` ${napVerdict(nap)}` : ''),
      };
    }
  } catch (err) {
    result = { ok: false, httpStatus: null, verdict: `Could not open it: ${describeFetchError(err)}` };
  }

  const patch = { checkResult: result, checkedAt: new Date().toISOString() };
  if (result.ok) {
    patch.linkType = result.linkType;
    // A found link makes it live; a live link that has gone is flagged, not silently demoted
    if (result.found) patch.status = 'live';
  }
  const updated = await metricsStore.links.update(site.id, id, patch);
  if (actor) recordEvent({ actor, siteId: site.id, action: 'marketing.link.check', entityType: 'marketing_link', entityId: id, summary: `Checked "${link.siteName}": ${result.verdict}` });
  return updated;
}

/**
 * The `linkcheck` task: re-checks links that have a URL, stalest first, capped per run because every
 * check is a fetch from someone else's server.
 */
export async function runLinkChecks(site) {
  const due = (await metricsStore.links.find({ siteId: site.id }))
    .filter((link) => link.url && ['live', 'submitted'].includes(link.status))
    .sort((a, b) => String(a.checkedAt ?? '').localeCompare(String(b.checkedAt ?? '')))
    .slice(0, CHECKS_PER_RUN);
  let found = 0;
  let lost = 0;
  for (const link of due) {
    const wasLinked = link.checkResult?.found === true;
    const checked = await checkLink(site, link.id).catch((err) => {
      logger.warn(`Links: checking ${link.url} failed: ${err.message}`);
      return null;
    });
    if (checked?.checkResult?.found) found += 1;
    else if (wasLinked) lost += 1;
  }
  return { checked: due.length, found, lost };
}

/** The tracker's rows as CSV. Pure apart from reading the store. */
export async function linksCsv(site) {
  const rows = (await metricsStore.links.find({ siteId: site.id })).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  const columns = ['siteName', 'siteUrl', 'type', 'status', 'url', 'target', 'linkType', 'contact', 'followUpAt', 'notes', 'source', 'checkedAt', 'createdAt'];
  const quote = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  return [columns.join(','), ...rows.map((row) => columns.map((column) => quote(row[column])).join(','))].join('\n');
}

export { linkType };
