import { createHash } from 'node:crypto';
import { brandKeysFor, isBrandQuery } from '../gsc/metrics.js';

/**
 * M9 Off-page SEO, as pure functions: what the free sources answer, how a linking page is named, and
 * what a site's backlink profile says. No I/O; `offpage/index.js` fetches and stores.
 */

/** Where a backlink was found. */
export const ORIGINS = ['bing', 'gsc', 'tracker', 'news'];
/** A backlink's state, after our crawler opened the page. */
export const BACKLINK_STATUSES = ['unchecked', 'live', 'lost', 'unreachable'];

/**
 * A linking page's address in one form, so the same page from Bing, Search Console and the tracker is
 * one row: lower-case host without `www.`, no fragment, no trailing slash. Null when it is not a web
 * address. Pure.
 */
export function normalizeUrl(value) {
  let url;
  try {
    url = new URL(String(value ?? '').trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  url.hash = '';
  url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
  const text = url.toString();
  return text.endsWith('/') && url.pathname !== '/' ? text.slice(0, -1) : text.replace(/\/$/, '');
}

export const sourceHash = (normalized) => createHash('sha256').update(normalized).digest('hex');

/** "https://www.news.example.co.in/a" → "news.example.co.in". Pure. */
export const hostOf = (normalized) => {
  try {
    return new URL(normalized).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
};

const sameSite = (host, domain) => host === domain || host.endsWith(`.${domain}`);

/** Is this linking page on the site itself (an internal link, not a backlink)? Pure. */
export const isOwnPage = (normalized, siteDomain) => {
  const host = hostOf(normalized);
  const own = String(siteDomain ?? '').toLowerCase().replace(/^www\./, '');
  return Boolean(host && own && (sameSite(host, own) || sameSite(own, host)));
};

// ---------------------------------------------------------------------------------------------------
// Sources

/**
 * Bing Webmaster Tools' answer to GetLinkCounts: our pages that have inbound links, with how many.
 * Pure. `{ pages: [{ url, count }], totalPages }`.
 */
export function readLinkCounts(json) {
  const data = json?.d ?? json ?? {};
  return {
    pages: (data.Links ?? []).map((row) => ({ url: String(row.Url ?? ''), count: Number(row.Count) || 0 })).filter((row) => row.url),
    totalPages: Number(data.TotalPages) || 0,
  };
}

/** Bing's answer to GetUrlLinks: the pages linking to one of ours, with the link text. Pure. */
export function readUrlLinks(json) {
  const data = json?.d ?? json ?? {};
  return {
    links: (data.Details ?? []).map((row) => ({ url: String(row.Url ?? ''), anchor: String(row.AnchorText ?? '').trim().slice(0, 300) })).filter((row) => row.url),
    totalPages: Number(data.TotalPages) || 0,
  };
}

/** Bing's refusal, in its own words where it gives them. Pure. */
export function bingError(status, body) {
  const message = String(body?.Message ?? body?.message ?? body?.ErrorMessage ?? '').trim();
  if (status === 401 || /api ?key|unauthori[sz]ed|invalid.*key/i.test(message)) return 'Bing refused the API key. Copy it again from Bing Webmaster Tools → Settings → API access.';
  if (/not.*(verified|authori[sz]ed|found)|site.*not/i.test(message)) return `Bing does not have this site in your Webmaster Tools account yet (${message}). Add it there (Import from Google Search Console).`;
  return `Bing answered ${status}${message ? `: ${message}` : ''}.`;
}

/**
 * Open PageRank's answer, in either of its shapes (the bulk endpoint, or the older getPageRank one).
 * Pure. `[{ domain, found, pageRank (0–10 or null), globalRank, referringDomains }]`.
 */
export function readPageRanks(json) {
  if (Array.isArray(json?.results)) {
    return json.results.map((row) => ({
      domain: String(row.domain ?? '').toLowerCase(),
      found: row.found !== false && row.open_page_rank != null,
      pageRank: row.open_page_rank == null ? null : Number(Number(row.open_page_rank).toFixed(2)),
      globalRank: row.rank == null ? null : Number(row.rank) || null,
      referringDomains: row.referring_domains == null ? null : Number(row.referring_domains),
    }));
  }
  return (json?.response ?? []).map((row) => {
    const found = Number(row.status_code) === 200 && row.page_rank_decimal !== '' && row.page_rank_decimal != null;
    return {
      domain: String(row.domain ?? '').toLowerCase(),
      found,
      pageRank: found ? Number(Number(row.page_rank_decimal).toFixed(2)) : null,
      globalRank: found && row.rank ? Number(row.rank) || null : null,
      referringDomains: null,
    };
  });
}

/**
 * GDELT's news search answer. It answers a throttle notice as plain text, not JSON; that is
 * `{ throttled: true }`, not an error to show. Pure.
 */
export function readNewsArticles(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    return { throttled: /limit requests|one every/i.test(String(text)), articles: [] };
  }
  return {
    throttled: false,
    articles: (json?.articles ?? [])
      .map((row) => ({ url: normalizeUrl(row.url), title: String(row.title ?? '').slice(0, 300), domain: String(row.domain ?? '').toLowerCase(), seenAt: row.seendate ?? null, language: row.language ?? null }))
      .filter((row) => row.url),
  };
}

/** The GDELT query for a brand: its names as phrases, any of them. Pure. */
export function newsQuery(site, extraTerms = []) {
  // One spelling per name, whatever its capitals ("Acme" and the domain's "acme" are one term)
  const names = new Map();
  const add = (text) => {
    if (text.length >= 4 && !names.has(text.toLowerCase())) names.set(text.toLowerCase(), text);
  };
  for (const value of [site?.name, ...(site?.brandTerms ?? []), ...extraTerms]) {
    // GDELT ignores phrases shorter than 4 characters; generic words would match the whole news
    add(String(value ?? '').replace(/["()]/g, ' ').replace(/\s+/g, ' ').trim());
  }
  const label = String(site?.domain ?? '').toLowerCase().replace(/^www\./, '').split('.').filter((part) => part.length >= 4 && !['blog', 'shop', 'news'].includes(part))[0];
  if (label) add(label);
  const phrases = [...names.values()].slice(0, 6).map((name) => (/\s/.test(name) ? `"${name}"` : name));
  return phrases.length > 1 ? `(${phrases.join(' OR ')})` : phrases[0] ?? null;
}

/**
 * A Search Console Links export, as CSV text: the linking pages it lists ("Latest links" or a
 * sample-links export). Rows that are only a site name ("Top linking sites") have no page to check
 * and are counted, not imported. Pure. `{ urls: [{ url, lastCrawled }], domainsOnly, rows }`.
 */
export function parseLinksExport(csv) {
  const lines = String(csv ?? '').replace(/^﻿/, '').split(/\r?\n/).filter((line) => line.trim());
  const urls = [];
  let domainsOnly = 0;
  const seen = new Set();
  for (const [index, line] of lines.entries()) {
    const cells = splitCsvLine(line);
    if (index === 0 && !cells.some((cell) => /^https?:\/\//i.test(cell))) continue;
    const page = cells.find((cell) => /^https?:\/\//i.test(cell));
    if (!page) {
      if (cells[0] && /\.[a-z]{2,}$/i.test(cells[0])) domainsOnly += 1;
      continue;
    }
    const url = normalizeUrl(page);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const date = cells.find((cell) => /^\d{4}-\d{2}-\d{2}/.test(cell) || /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/.test(cell));
    urls.push({ url, lastCrawled: date ?? null });
  }
  return { urls, domainsOnly, rows: lines.length };
}

function splitCsvLine(line) {
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',' || char === '\t') {
      cells.push(cell.trim());
      cell = '';
    } else cell += char;
  }
  cells.push(cell.trim());
  return cells;
}

// ---------------------------------------------------------------------------------------------------
// The profile

const GENERIC = /^(click here|here|read more|more|learn more|this|this site|this website|website|visit|visit site|visit website|link|source|view|details|more info|homepage|home|official site|go|see more)$/i;

/**
 * What kind of anchor text a link has. Pure.
 *   brand    names the business (Tommy & Furry, tommyandfurry)
 *   url      the address itself
 *   keyword  a topic the site is about (one of its categories)
 *   generic  "click here", "read more"
 *   empty    no text (an image link)
 *   other    anything else
 */
export function classifyAnchor(anchor, { brandKeys = [], keywords = [] } = {}) {
  const text = String(anchor ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return 'empty';
  if (/^(https?:\/\/|www\.)\S+$/i.test(text) || /^[a-z0-9-]+(\.[a-z0-9-]+)+\/?\S*$/i.test(text)) return 'url';
  if (brandKeys.length && isBrandQuery(text, brandKeys)) return 'brand';
  if (GENERIC.test(text)) return 'generic';
  const lower = text.toLowerCase();
  if (keywords.some((keyword) => keyword && lower.includes(keyword.toLowerCase()))) return 'keyword';
  return 'other';
}

const DAY = 86_400_000;
/** Open PageRank bands, as people read them. */
export const STRENGTH_BANDS = [
  { id: 'strong', label: 'Strong (6+)', min: 6 },
  { id: 'good', label: 'Good (4–6)', min: 4 },
  { id: 'fair', label: 'Fair (2–4)', min: 2 },
  { id: 'weak', label: 'Weak (under 2)', min: 0 },
];
export const bandOf = (pageRank) => (pageRank == null ? null : STRENGTH_BANDS.find((band) => pageRank >= band.min)?.id ?? 'weak');

/**
 * The backlink profile: how many sites link, how many follow, what they say, which pages they point
 * at, how strong they are, and what changed in the last 30 days. Pure.
 *
 * @param {object[]} backlinks  rows of offpage_backlinks
 * @param {object} options      { site, domains: rows of offpage_domains, now }
 */
export function buildProfile(backlinks, { site, domains = [], now = new Date() } = {}) {
  const since = now.getTime() - 30 * DAY;
  const strength = new Map(domains.map((row) => [row.domain, row.pageRank]));
  const live = backlinks.filter((row) => row.status === 'live');
  const liveDomains = [...new Set(live.map((row) => row.sourceDomain))];
  const followedDomains = new Set(live.filter((row) => row.linkType === 'dofollow').map((row) => row.sourceDomain));
  const lost30 = backlinks.filter((row) => row.status === 'lost' && row.lostAt && new Date(row.lostAt).getTime() >= since);
  const firstSeenByDomain = new Map();
  for (const row of live) {
    const at = new Date(row.firstSeenAt).getTime();
    if (!firstSeenByDomain.has(row.sourceDomain) || at < firstSeenByDomain.get(row.sourceDomain)) firstSeenByDomain.set(row.sourceDomain, at);
  }
  const newDomains30 = [...firstSeenByDomain.values()].filter((at) => at >= since).length;

  // Anchors of live links
  const brandKeys = brandKeysFor(site ?? {});
  const keywords = (site?.categories ?? []).flatMap((category) => String(category).toLowerCase().split(/[,/&]|\band\b/)).map((word) => word.trim()).filter((word) => word.length >= 4);
  const anchorKinds = { brand: 0, keyword: 0, url: 0, generic: 0, other: 0, empty: 0 };
  const anchorCounts = new Map();
  for (const row of live) {
    const kind = classifyAnchor(row.anchor, { brandKeys, keywords });
    anchorKinds[kind] += 1;
    if (row.anchor) anchorCounts.set(row.anchor, (anchorCounts.get(row.anchor) ?? 0) + 1);
  }

  // Our pages that receive links (a row's reported targets, else what the check found)
  const pageCounts = new Map();
  for (const row of live) {
    const targets = row.targets?.length ? row.targets : (row.checkResult?.links ?? []).map((link) => link.href);
    for (const target of new Set(targets.map((value) => normalizeUrl(value)).filter(Boolean))) pageCounts.set(target, (pageCounts.get(target) ?? 0) + 1);
  }

  // Strength of the linking domains, where Open PageRank knows them
  const scored = liveDomains.map((domain) => strength.get(domain)).filter((value) => value != null);
  const bands = Object.fromEntries(STRENGTH_BANDS.map((band) => [band.id, 0]));
  for (const value of scored) bands[bandOf(value)] += 1;

  // Domains first seen per month, the last 12 months
  const months = [];
  for (let back = 11; back >= 0; back -= 1) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    months.push({ month: date.toISOString().slice(0, 7), newDomains: 0 });
  }
  for (const at of firstSeenByDomain.values()) {
    const month = new Date(at).toISOString().slice(0, 7);
    const entry = months.find((row) => row.month === month);
    if (entry) entry.newDomains += 1;
  }

  const total = live.length || 1;
  const notes = [];
  if (live.length && followedDomains.size / Math.max(1, liveDomains.length) < 0.3) notes.push('Most linking sites use nofollow. Followed links from relevant sites pass the most value.');
  if (live.length >= 10 && anchorKinds.keyword / total > 0.3) notes.push('Many links use keyword anchors. Google can read that as unnatural; brand and plain anchors are safer.');
  if (lost30.length) notes.push(`${lost30.length} link${lost30.length === 1 ? '' : 's'} disappeared in the last 30 days. Ask those sites to restore them.`);
  if (live.length && liveDomains.length < 10) notes.push('Fewer than 10 sites link here. A handful of relevant directories, partners and press mentions is the quickest gain.');

  return {
    referringDomains: liveDomains.length,
    followedDomains: followedDomains.size,
    liveLinks: live.length,
    nofollowLinks: live.filter((row) => row.linkType === 'nofollow').length,
    unchecked: backlinks.filter((row) => row.status === 'unchecked').length,
    unreachable: backlinks.filter((row) => row.status === 'unreachable').length,
    lost30: lost30.length,
    newDomains30,
    averageStrength: scored.length ? Number((scored.reduce((sum, value) => sum + value, 0) / scored.length).toFixed(1)) : null,
    scoredDomains: scored.length,
    bands,
    anchorKinds,
    topAnchors: [...anchorCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([anchor, count]) => ({ anchor, count, kind: classifyAnchor(anchor, { brandKeys, keywords }) })),
    topPages: [...pageCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([url, links]) => ({ url, links })),
    months,
    notes,
  };
}

// ---------------------------------------------------------------------------------------------------
// Directory listings: the same name, address and phone everywhere (local SEO)

/** A value from the brand's facts, or null when it is the "[add in Brand → Facts]" placeholder. Pure. */
export const realValue = (value) => (value && !/^\[add /.test(String(value)) ? String(value) : null);

const squash = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
/** Words an address shares with many others, which prove nothing on their own. */
const COMMON_ADDRESS_WORDS = new Set(['road', 'street', 'floor', 'near', 'opposite', 'building', 'office', 'india', 'nagar', 'colony', 'sector', 'plot', 'lane', 'marg', 'chowk', 'tower', 'society', 'phase', 'house', 'block']);

/** The last 10 digits of a phone number (Indian numbers with or without +91 or a leading 0 compare equal). Pure. */
export const phoneKey = (value) => {
  const digits = String(value ?? '').replace(/\D/g, '');
  return digits.length >= 8 ? digits.slice(-10) : null;
};

/**
 * Does a directory listing show the business the way its own facts do? Pure. `text` is the listing page's
 * visible text; `nap` is `{ name, address, phone }` from Brand → Facts (null where not filled in).
 *
 * `{ name, phone, address }` each `true`/`false` (address: 'match' | 'partial' | 'missing'), null where the brand
 * has no value to compare, and `consistent` when everything we can compare matches.
 */
export function listingCheck(text, nap, brandKeys = []) {
  const body = String(text ?? '');
  // "Tommy & Furry" and "Tommy and Furry" are one name
  const forms = [squash(body), squash(body.replace(/&/g, ' and '))];
  const wanted = [...brandKeys, squash(nap.name), squash(String(nap.name ?? '').replace(/&/g, ' and '))].filter((key) => key && key.length >= 4);
  const name = nap.name ? forms.some((form) => wanted.some((key) => form.includes(key))) : null;

  let phone = null;
  const ours = phoneKey(nap.phone);
  if (ours) {
    const numbers = (body.match(/\+?\d[\d\s().-]{6,}\d/g) ?? []).map((run) => phoneKey(run)).filter(Boolean);
    phone = numbers.some((number) => number === ours || number.endsWith(ours.slice(-8)));
  }

  let address = null;
  if (nap.address) {
    const pin = String(nap.address).match(/\b\d{6}\b/)?.[0] ?? null;
    const words = [...new Set(String(nap.address).toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 4 && !COMMON_ADDRESS_WORDS.has(word) && !/^\d+$/.test(word)))];
    const lower = body.toLowerCase();
    const share = words.length ? words.filter((word) => lower.includes(word)).length / words.length : 0;
    const pinFound = pin ? body.includes(pin) : null;
    address = (pinFound !== false && share >= 0.6) ? 'match' : pinFound || share >= 0.4 ? 'partial' : 'missing';
  }

  const checks = [name, phone, address === null ? null : address === 'match'].filter((value) => value !== null);
  return { name, phone, address, consistent: checks.length ? checks.every(Boolean) : null };
}

/** The alert for a link that disappeared (or turned nofollow). Pure. */
export function lostLinkAlert(row, { pageRank = null, nofollow = false, at = new Date() } = {}) {
  const strong = pageRank != null && pageRank >= 4;
  return {
    kind: nofollow ? 'backlink_nofollow' : 'backlink_lost',
    severity: strong ? 'high' : 'medium',
    fingerprint: `${nofollow ? 'nofollow' : 'lost'}:${row.sourceHash.slice(0, 40)}:${at.toISOString().slice(0, 10)}`,
    title: nofollow ? `A link from ${row.sourceDomain} is now nofollow` : `Lost a link from ${row.sourceDomain}`,
    detail: `${row.sourceUrl}${pageRank != null ? ` (strength ${pageRank}/10)` : ''}. ${nofollow ? 'It still links, but no longer passes value.' : 'The page no longer links to the site.'} Ask the site to restore it.`,
  };
}
