import { logger } from '../../../utils/logger.js';
import { generateJson, isProviderConfigured } from '../../ai/aiClient.js';
import { httpGet } from '../../crawler/httpClient.js';
import { registrableDomain } from '../../gsc/metrics.js';
import { domainOf } from '../links/shape.js';

/**
 * More directories than the catalog holds, found for this business by a search-grounded engine
 * (Perplexity), and kept only when the crawler can open the page it names.
 *
 * A model names directories that closed years ago and "submit to 500 sites" services; neither is kept.
 * A page that answers 401/403/429 exists behind bot protection and is kept (the person opens it in a
 * browser); one that fails to answer, or answers 404/410/5xx, is dropped.
 */

const PROVIDER = 'perplexity';
const MAX_KEPT = 40;
const CHECKS_AT_ONCE = 6;
const TIMEOUT_MS = 8000;
// Paid link schemes and mass submission are spam, whatever the engine calls them
const SPAMMY = /\b(bulk|mass|submission service|submit to \d+|backlinks?|seo service|link building|pbn|web ?2\.0)\b/i;
const EXISTS = new Set([401, 403, 405, 429]);

const SCHEMA = {
  type: 'object',
  properties: {
    directories: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          url: { type: 'string', description: 'The exact page where a business adds or claims its listing' },
          kind: { type: 'string', description: 'business, industry, b2b, reviews, maps, startup, software or local' },
          cost: { type: 'string', description: 'Free, Freemium or Paid' },
          why: { type: 'string', description: 'One short line: who uses it and why it suits this business' },
        },
        required: ['name', 'url', 'kind', 'cost', 'why'],
      },
    },
  },
  required: ['directories'],
};

export const isDiscoveryConfigured = () => isProviderConfigured(PROVIDER);

/** Does the page exist? Never throws. */
async function opens(url) {
  try {
    const response = await httpGet(url, { accept: 'text/html', timeoutMs: TIMEOUT_MS });
    return response.ok || EXISTS.has(response.status);
  } catch {
    return false;
  }
}

/** The candidates worth opening: a real web address, not ours, not already known, not spam. Pure. */
export function candidatesFrom(rows = [], { known = new Set(), own = null } = {}) {
  const seen = new Set();
  const out = [];
  for (const row of rows) {
    const url = String(row?.url ?? '').trim();
    const domain = domainOf(url);
    if (!/^https?:\/\//i.test(url) || !domain) continue;
    const root = registrableDomain(domain) || domain;
    if (seen.has(root) || known.has(root) || known.has(domain) || (own && root === own)) continue;
    if (SPAMMY.test(`${row.name} ${row.why} ${url}`)) continue;
    seen.add(root);
    out.push({ name: String(row.name ?? '').trim().slice(0, 120) || domain, url, domain, kind: String(row.kind ?? '').trim().toLowerCase(), cost: ['Free', 'Freemium', 'Paid'].find((cost) => cost.toLowerCase() === String(row.cost ?? '').trim().toLowerCase()) ?? 'Unknown', why: String(row.why ?? '').trim().slice(0, 200) });
  }
  return out;
}

/**
 * @returns {Promise<{ found: object[], searched: boolean, asked: number, kept: number, costUsd: number|null, note: string|null }>}
 */
export async function discoverDirectories(site, { country, industry, city = null, known = [] }) {
  if (!isDiscoveryConfigured()) {
    return { found: [], searched: false, asked: 0, kept: 0, costUsd: null, note: 'Web search needs a Perplexity key (Settings → AI); showing the known directories only.' };
  }
  const knownSet = new Set(known.flatMap((domain) => [domain, registrableDomain(domain) || domain]));
  try {
    const where = [city, country || 'India'].filter(Boolean).join(', ');
    const ask = (focus) =>
      generateJson({
        label: 'marketing:tool:directory-discovery',
        provider: PROVIDER,
        system: 'You research where a business can list itself online. Use live web search. Only name directories and listing sites that exist today and accept new businesses. Never name link-selling, bulk submission or SEO services.',
        prompt: [
          `Business: ${industry || 'a business'} in ${where}.`,
          `List up to 30 ${focus} where this business can create or claim a listing.`,
          `Leave out these, already covered: ${known.slice(0, 60).join(', ')}.`,
          'For each: the name, the exact URL of the page where a business signs up or adds a listing (not a search result page), the kind, the cost, and one line on why it suits this business.',
        ].join('\n'),
        schema: SCHEMA,
        spend: { siteId: site.id, feature: 'tool' },
      });
    // Two angles at once, because one question returns the same handful of national names
    const answers = await Promise.allSettled([
      ask(`local, city and regional business directories and listing sites in ${where}, and general business directories in ${country || 'the country'}`),
      ask(`directories, marketplaces, review sites and associations specific to this industry (${industry || 'its industry'}), and B2B listing sites`),
    ]);
    const generated = answers.filter((answer) => answer.status === 'fulfilled').map((answer) => answer.value);
    if (!generated.length) throw answers[0].reason;
    const own = registrableDomain(domainOf(site.domain) ?? site.domain);
    const candidates = candidatesFrom(generated.flatMap((answer) => answer.data?.directories ?? []), { known: knownSet, own }).slice(0, MAX_KEPT + 15);
    const found = [];
    for (let i = 0; i < candidates.length && found.length < MAX_KEPT; i += CHECKS_AT_ONCE) {
      const batch = candidates.slice(i, i + CHECKS_AT_ONCE);
      const results = await Promise.all(batch.map((row) => opens(row.url)));
      batch.forEach((row, index) => results[index] && found.push(row));
    }
    return {
      found: found.slice(0, MAX_KEPT),
      searched: true,
      asked: candidates.length,
      kept: Math.min(found.length, MAX_KEPT),
      costUsd: generated.reduce((sum, answer) => sum + (answer.usage?.cost?.total_cost ?? 0), 0) || null,
      note: candidates.length > found.length ? `${candidates.length - found.length} suggested page(s) did not open and were left out.` : null,
    };
  } catch (err) {
    logger.warn(`Directory discovery for ${site.domain} failed: ${err.message}`);
    return { found: [], searched: false, asked: 0, kept: 0, costUsd: null, note: `Web search did not answer (${err.message.slice(0, 120)}); showing the known directories only.` };
  }
}
