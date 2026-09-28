import { domainOf } from '../visibility/citations.js';

/**
 * Who to treat as a competitor, and how strongly.
 *
 * Phase 8 already answers the expensive half of the question: every sweep records which domains the
 * answer engine cited instead of us, on questions our own customers ask. That is a better competitor
 * list than any guess, because it is scoped to the exact queries we want to win.
 *
 * Pure: takes checks (as `visibilityStore.checksForSweeps` returns them) and gives back ranked rows.
 */

/**
 * Domains cited constantly that we can never take a query from, and should never copy: encyclopedias,
 * forums, regulators, social networks, news. They stay in the list as `reference` rather than being
 * dropped, because "wikipedia is cited in 60% of our questions" is a real finding — it usually means
 * the question is informational and nobody has written the specialist answer yet.
 */
const REFERENCE_DOMAINS = new Set([
  'wikipedia.org', 'reddit.com', 'quora.com', 'youtube.com', 'facebook.com', 'instagram.com',
  'linkedin.com', 'twitter.com', 'x.com', 'medium.com', 'pinterest.com', 'tripadvisor.com',
  'amazon.in', 'amazon.com', 'flipkart.com', 'indiamart.com', 'justdial.com',
  'investopedia.com', 'britannica.com', 'forbes.com', 'businesstoday.in', 'economictimes.com',
  'indiatimes.com', 'livemint.com', 'moneycontrol.com', 'ndtv.com', 'hindustantimes.com',
  'thehindu.com', 'news18.com', 'timesofindia.com',
]);

const REFERENCE_SUFFIXES = ['.gov', '.gov.in', '.nic.in', '.edu', '.ac.in', '.edu.in', '.org.in'];

/** `competitor` (sells what we sell, worth studying) or `reference` (cited, never beatable). */
export function classifyDomain(domain) {
  const name = String(domain ?? '').toLowerCase();
  if (REFERENCE_DOMAINS.has(name)) return 'reference';
  return REFERENCE_SUFFIXES.some((suffix) => name.endsWith(suffix)) ? 'reference' : 'competitor';
}

/**
 * Ranks the domains cited across a set of sweep checks.
 *
 * `cited` counts questions whose *answer* pointed at the domain; `retrieved` counts questions where
 * the engine merely read it. Ranking on `cited` is deliberate: retrieval says a page exists, a
 * citation says the answer a customer reads recommends them.
 *
 * @param {object[]} checks   checks from one or more sweeps, `status`/`domains` required
 * @param {object}   options  `ourDomain` is excluded from the result
 * @returns {{ queries: number, rows: object[] }}
 */
export function rankCompetitors(checks, { ourDomain, limit = 30 } = {}) {
  const ok = checks.filter((check) => check.status === 'ok');
  const ours = domainOf(`https://${ourDomain}`);
  const tally = new Map();

  for (const check of ok) {
    // A domain cited twice in one answer is still one question won
    const seen = new Set();
    for (const entry of check.domains ?? []) {
      if (!entry.domain || entry.domain === ours || seen.has(entry.domain)) continue;
      seen.add(entry.domain);
      const row = tally.get(entry.domain) ?? {
        domain: entry.domain,
        kind: classifyDomain(entry.domain),
        cited: 0,
        retrieved: 0,
        bestCitedRank: null,
        categories: new Map(),
        queries: [],
      };
      row.retrieved += 1;
      if (entry.citedRank != null) {
        row.cited += 1;
        row.bestCitedRank = row.bestCitedRank == null ? entry.citedRank : Math.min(row.bestCitedRank, entry.citedRank);
        row.queries.push(check.query);
        const category = check.category ?? 'Uncategorised';
        row.categories.set(category, (row.categories.get(category) ?? 0) + 1);
      }
      tally.set(entry.domain, row);
    }
  }

  const rows = [...tally.values()]
    .map((row) => ({
      ...row,
      queries: row.queries.slice(0, 10),
      // Where they beat us, so a site selling four product lines sees which line is losing
      categories: [...row.categories.entries()]
        .map(([category, cited]) => ({ category, cited }))
        .sort((a, b) => b.cited - a.cited),
      share: ok.length ? row.cited / ok.length : 0,
    }))
    .sort((a, b) => b.cited - a.cited || b.retrieved - a.retrieved || a.domain.localeCompare(b.domain));

  return { queries: ok.length, rows: rows.slice(0, limit) };
}

/**
 * Merges a ranked list into the stored rows: fresh citation stats for everyone, new rows for domains
 * we have not seen before. Returns what the store should write, one entry per domain.
 *
 * Existing rows keep their `kind` and `status`: `classifyDomain` is a deny-list and will be wrong
 * sometimes, and a person correcting it should not have that undone by the next sweep.
 */
export function mergeDiscovered(ranked, existing) {
  const byDomain = new Map(existing.map((row) => [row.domain, row]));
  return ranked.map((row) => {
    const current = byDomain.get(row.domain);
    const stats = {
      domain: row.domain,
      cited: row.cited,
      retrieved: row.retrieved,
      queries: row.cited,
      bestCitedRank: row.bestCitedRank,
    };
    return current ? { ...stats, id: current.id, isNew: false } : { ...stats, kind: row.kind, source: 'citation', isNew: true };
  });
}
