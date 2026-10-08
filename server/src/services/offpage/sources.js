import { config } from '../../config/index.js';
import { HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { bingError, readLinkCounts, readNewsArticles, readPageRanks, readUrlLinks } from './shape.js';

/**
 * The free sources off-page SEO reads, each behind one function. Keys are read from `config` at call
 * time (App settings → SEO → Off-page SEO). Nothing here stores anything.
 */

const TIMEOUT_MS = 30_000;

// ---------------------------------------------------------------------------------------------------
// Bing Webmaster Tools: the pages linking to a site verified there

const BING = 'https://ssl.bing.com/webmaster/api.svc/json';
/** Each run reads at most this many of our linked pages, and this many result pages for each. */
export const BING_MAX_TARGETS = 30;
export const BING_MAX_PAGES = 5;

export const isBingConfigured = () => Boolean(config.offpage.bingApiKey);

async function bingGet(method, params) {
  const query = new URLSearchParams({ ...params, apikey: config.offpage.bingApiKey });
  let res;
  try {
    res = await fetch(`${BING}/${method}?${query}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    throw new HttpError(502, `Bing Webmaster Tools did not answer (${err.cause?.code ?? err.name}).`);
  }
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  if (!res.ok || body?.ErrorCode != null) throw new HttpError(502, bingError(res.status, body));
  return body;
}

/**
 * GetUrlLinks names the page as a plain address in Bing's XML samples and as a quoted JSON string in its
 * JSON samples; whichever form Bing accepts first is kept for the rest of the process.
 */
let quotedLink = null;
async function urlLinks(siteUrl, link, page) {
  const forms = quotedLink === null ? [false, true] : [quotedLink];
  let lastError;
  for (const quoted of forms) {
    try {
      const body = await bingGet('GetUrlLinks', { siteUrl, link: quoted ? JSON.stringify(link) : link, page });
      quotedLink = quoted;
      return body;
    } catch (err) {
      lastError = err;
      if (/API key/.test(err.message)) throw err;
    }
  }
  throw lastError;
}

/** The site addresses Bing may have the site under, when its site list cannot be read: an exact match counts. */
export const bingSiteCandidates = (site) => {
  const domain = String(site.domain ?? '').toLowerCase().replace(/^www\./, '');
  return [...new Set([`https://${domain}/`, `https://www.${domain}/`, `http://${domain}/`, `http://www.${domain}/`])];
};

/**
 * The sites in the Bing account that belong to the brand: every verified site under its whole domain
 * (`tommyandfurry.com`, `new.tommyandfurry.com`, `insurance.tommyandfurry.com`…), since a link to any of them
 * is the brand's. Pure. `userSites` is GetUserSites' `d` list.
 */
export function brandSitesIn(userSites, brandDomain) {
  return (userSites ?? [])
    .filter((entry) => entry?.Url && entry.IsVerified !== false)
    .filter((entry) => {
      let host;
      try {
        host = new URL(entry.Url).hostname.toLowerCase().replace(/^www\./, '');
      } catch {
        return false;
      }
      return host === brandDomain || host.endsWith(`.${brandDomain}`);
    })
    .map((entry) => entry.Url);
}

/**
 * Every page Bing knows linking to the brand: `{ siteUrls, links: [{ url, anchor, target }], targets }`. Reads each
 * of the brand's sites in the account; capped per run (BING_MAX_TARGETS × BING_MAX_PAGES link requests at most).
 */
export async function bingBacklinks(site, brandDomain) {
  if (!isBingConfigured()) throw new HttpError(409, 'Add the Bing Webmaster Tools API key in Settings → SEO first.');
  let siteUrls = [];
  try {
    siteUrls = brandSitesIn((await bingGet('GetUserSites', {}))?.d, brandDomain);
  } catch (err) {
    if (/API key/.test(err.message)) throw err;
  }
  if (!siteUrls.length) siteUrls = bingSiteCandidates(site);

  // Our linked pages across the brand's sites, each remembered with the site Bing filed it under
  const pages = [];
  let known = 0;
  let lastError = null;
  for (const siteUrl of siteUrls) {
    try {
      const first = readLinkCounts(await bingGet('GetLinkCounts', { siteUrl, page: 0 }));
      known += 1;
      pages.push(...first.pages.map((entry) => ({ ...entry, siteUrl })));
      for (let page = 1; page < Math.min(first.totalPages, BING_MAX_PAGES); page += 1) {
        pages.push(...readLinkCounts(await bingGet('GetLinkCounts', { siteUrl, page })).pages.map((entry) => ({ ...entry, siteUrl })));
      }
    } catch (err) {
      lastError = err;
      // A refused key is the same for every address: stop at once
      if (/API key/.test(err.message)) throw err;
    }
  }
  if (!known) throw lastError ?? new HttpError(502, 'Bing does not know this site.');
  const targets = pages.sort((a, b) => b.count - a.count).slice(0, BING_MAX_TARGETS);

  const links = [];
  for (const target of targets) {
    for (let page = 0; page < BING_MAX_PAGES; page += 1) {
      let result;
      try {
        result = readUrlLinks(await urlLinks(target.siteUrl, target.url, page));
      } catch (err) {
        logger.warn(`Off-page: Bing links to ${target.url}: ${err.message}`);
        break;
      }
      links.push(...result.links.map((link) => ({ ...link, target: target.url })));
      if (page + 1 >= result.totalPages) break;
    }
  }
  return { siteUrls, siteUrl: siteUrls[0], links, targets: targets.length, linkedPages: pages.length };
}

// ---------------------------------------------------------------------------------------------------
// Open PageRank: how strong a domain is, 0–10 (free: 100 domains a request, 30,000 a month)

const OPR_BULK = 'https://openpagerank.keywordseverywhere.com/v1/domains/bulk';
const OPR_LEGACY = 'https://openpagerank.com/api/v1.0/getPageRank';
export const OPR_BATCH = 100;

export const isOpenPageRankConfigured = () => Boolean(config.offpage.openPageRankApiKey);

/** Scores for up to 100 domains: `[{ domain, found, pageRank, globalRank, referringDomains }]`. */
export async function pageRanks(domains) {
  if (!isOpenPageRankConfigured()) throw new HttpError(409, 'Add the Open PageRank API key in Settings → SEO first.');
  const batch = [...new Set(domains)].slice(0, OPR_BATCH);
  if (!batch.length) return [];
  const key = config.offpage.openPageRankApiKey;
  // The current endpoint first; keys issued before it moved still work on the older one
  let res = await fetch(OPR_BULK, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ domains: batch }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);
  if (!res?.ok) {
    const query = batch.map((domain) => `domains[]=${encodeURIComponent(domain)}`).join('&');
    res = await fetch(`${OPR_LEGACY}?${query}`, { headers: { 'API-OPR': key, accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) }).catch((err) => {
      throw new HttpError(502, `Open PageRank did not answer (${err.cause?.code ?? err.name}).`);
    });
  }
  if (res.status === 401 || res.status === 403) throw new HttpError(502, 'Open PageRank refused the API key. Copy it again from your Open PageRank account.');
  if (res.status === 429) throw new HttpError(429, 'Open PageRank\'s free quota is used up for now; scores resume later.');
  if (!res.ok) throw new HttpError(502, `Open PageRank answered ${res.status}.`);
  return readPageRanks(await res.json());
}

// ---------------------------------------------------------------------------------------------------
// GDELT: worldwide news that names the brand (free, no key; one request every 5 seconds)

const GDELT = 'https://api.gdeltproject.org/api/v2/doc/doc';

/** News articles naming the brand in the last 3 months: `{ throttled, articles }`. */
export async function newsMentions(query, { max = 75 } = {}) {
  if (!query) return { throttled: false, articles: [] };
  const params = new URLSearchParams({ query, mode: 'artlist', format: 'json', maxrecords: String(max), timespan: '3months', sort: 'datedesc' });
  let res;
  try {
    res = await fetch(`${GDELT}?${params}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    throw new HttpError(502, `The news search (GDELT) did not answer (${err.cause?.code ?? err.name}).`);
  }
  if (!res.ok) throw new HttpError(502, `The news search (GDELT) answered ${res.status}.`);
  return readNewsArticles(await res.text());
}
