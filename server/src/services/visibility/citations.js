/**
 * Pure analysis of one answer-engine response: were we cited, how prominently, and who was cited instead.
 *
 * Perplexity returns ~20 `search_results` but the answer text only cites some of them, as `[n]` markers
 * (1-based into that list). The two are different grades of visibility:
 *
 *   retrieved  our page was among the sources the engine read
 *   cited      the answer a user actually reads points at our page
 *
 * Only `cited` counts as winning a query. `retrieved`-but-not-cited is the near miss worth working on:
 * the engine found the page and chose someone else's.
 */

// Second-level registries where the registrable domain has three labels (bank.co.in, not co.in)
const MULTI_PART_SUFFIXES = new Set([
  'co.in', 'net.in', 'org.in', 'gov.in', 'ac.in', 'edu.in', 'firm.in', 'gen.in', 'ind.in',
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.au', 'net.au', 'org.au', 'co.nz', 'com.sg', 'com.br', 'co.jp',
]);

/**
 * The registrable domain a URL belongs to, so `get.pawcover.in` and `www.pawcover.in` count as one
 * competitor, and `insurance.tommyandfurry.com` counts as us.
 */
export function domainOf(url) {
  let host;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  const labels = host.replace(/^www\./, '').split('.');
  if (labels.length <= 2) return labels.join('.');
  const lastTwo = labels.slice(-2).join('.');
  return MULTI_PART_SUFFIXES.has(lastTwo) ? labels.slice(-3).join('.') : lastTwo;
}

/** 1-based source numbers in the order the answer first cites them. */
export function citedIndexes(answer) {
  const seen = [];
  for (const match of String(answer ?? '').matchAll(/\[(\d{1,3})\]/g)) {
    const index = Number(match[1]);
    if (index > 0 && !seen.includes(index)) seen.push(index);
  }
  return seen;
}

const compact = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * @param {{ answer: string, sources: { url: string, title?: string }[] }} response
 * @param {{ domain: string, brandKeys?: string[] }} site
 */
export function analyzeAnswer({ answer, sources }, { domain, brandKeys = [] }) {
  const ours = domainOf(`https://${domain}`);
  const order = citedIndexes(answer).filter((index) => index <= sources.length);

  // Per competitor domain: best retrieval rank, and whether (and how early) the answer cites it
  const domains = new Map();
  sources.forEach((source, i) => {
    const name = domainOf(source.url);
    if (!name) return;
    const entry = domains.get(name) ?? { domain: name, retrievedRank: i + 1, citedRank: null, urls: [] };
    entry.urls.push(source.url);
    domains.set(name, entry);
  });
  order.forEach((index, position) => {
    const entry = domains.get(domainOf(sources[index - 1].url));
    if (entry && entry.citedRank == null) entry.citedRank = position + 1;
  });

  const us = domains.get(ours) ?? null;
  const squashed = compact(answer);
  return {
    cited: us?.citedRank != null,
    citedRank: us?.citedRank ?? null,
    retrieved: us != null,
    retrievedRank: us?.retrievedRank ?? null,
    // Named in the answer text: a recommendation even without a link
    mentioned: brandKeys.some((key) => squashed.includes(key)),
    ourUrls: us?.urls ?? [],
    citedCount: order.length,
    domains: [...domains.values()].sort(
      (a, b) => (a.citedRank ?? Infinity) - (b.citedRank ?? Infinity) || a.retrievedRank - b.retrievedRank,
    ),
  };
}

/**
 * Share of voice over one sweep: for each domain, the share of queries whose answer cites it.
 * Retrieval is counted too, so "they are read everywhere but cited nowhere" is visible.
 */
export function shareOfVoice(checks, { ourDomain, limit = 15 } = {}) {
  const ok = checks.filter((check) => check.status === 'ok');
  const tally = new Map();
  for (const check of ok) {
    for (const entry of check.domains ?? []) {
      const row = tally.get(entry.domain) ?? { domain: entry.domain, cited: 0, retrieved: 0, bestCitedRank: null };
      row.retrieved += 1;
      if (entry.citedRank != null) {
        row.cited += 1;
        row.bestCitedRank = row.bestCitedRank == null ? entry.citedRank : Math.min(row.bestCitedRank, entry.citedRank);
      }
      tally.set(entry.domain, row);
    }
  }
  const ours = domainOf(`https://${ourDomain}`);
  const rows = [...tally.values()]
    .map((row) => ({ ...row, share: ok.length ? row.cited / ok.length : 0, ours: row.domain === ours }))
    .sort((a, b) => b.cited - a.cited || b.retrieved - a.retrieved);

  // Always report our own row, even at zero: "not in the list" reads as missing data, not as losing
  const top = rows.slice(0, limit);
  const us = rows.find((row) => row.ours) ?? { domain: ours, cited: 0, retrieved: 0, bestCitedRank: null, share: 0, ours: true };
  if (!top.some((row) => row.ours)) top.push({ ...us, rank: rows.indexOf(us) + 1 || null });
  return { queries: ok.length, rows: top.map((row, i) => ({ rank: row.rank ?? i + 1, ...row })) };
}

/** Queries we were cited for in the previous sweep and are not in this one: the alerting signal. */
export function lostQueries(latest, previous) {
  const before = new Set(previous.filter((check) => check.status === 'ok' && check.cited).map((check) => check.queryId));
  return latest.filter((check) => check.status === 'ok' && !check.cited && before.has(check.queryId));
}

export function gainedQueries(latest, previous) {
  const before = new Set(previous.filter((check) => check.status === 'ok' && check.cited).map((check) => check.queryId));
  const ranBefore = new Set(previous.filter((check) => check.status === 'ok').map((check) => check.queryId));
  return latest.filter((check) => check.status === 'ok' && check.cited && ranBefore.has(check.queryId) && !before.has(check.queryId));
}
