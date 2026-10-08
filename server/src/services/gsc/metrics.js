/**
 * Pure Search Console maths: no network, no database. Everything the reports compute lives here so it
 * can be unit tested against hand-built rows.
 *
 * Row shape used throughout: `{ query, page, clicks, impressions, position }`, where `position` is
 * Google's average position for that row. Positions are always combined weighted by impressions:
 * a query seen 1,000 times at #4 and once at #40 sits at ~#4, not #22.
 */

// ---------------------------------------------------------------------------------------------------
// Dates. GSC speaks `YYYY-MM-DD` (Pacific time); we never convert, only do day arithmetic on them.

export const toDay = (date) => new Date(date).toISOString().slice(0, 10);

export function addDays(day, delta) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return toDay(date);
}

/**
 * The reporting window and the one before it, anchored on the latest day that has data rather than
 * on today. GSC lags two to three days, so "last 28 days ending today" would silently include days
 * that can only be empty and make every comparison look like a drop.
 */
export function periodFor(latestDay, days) {
  const to = latestDay;
  const from = addDays(to, -(days - 1));
  return { from, to, days, previous: { from: addDays(from, -days), to: addDays(from, -1) } };
}

// ---------------------------------------------------------------------------------------------------
// Aggregation

const round = (value, places) => (value == null ? null : Math.round(value * 10 ** places) / 10 ** places);

/** Totals over any set of rows. CTR is recomputed from the sums, never averaged. */
export function sumTotals(rows) {
  let clicks = 0;
  let impressions = 0;
  let weighted = 0;
  for (const row of rows) {
    clicks += row.clicks;
    impressions += row.impressions;
    weighted += row.position * row.impressions;
  }
  return {
    clicks,
    impressions,
    ctr: impressions ? round(clicks / impressions, 4) : null,
    position: impressions ? round(weighted / impressions, 1) : null,
  };
}

function groupRows(rows, keyOf) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return groups;
}

/**
 * One entry per query.
 *
 * Totals and position come from `queryRows` (pulled without the page dimension). `pairs` (query ×
 * page) only name the pages: `topPage` is the one that earned most of the query's impressions, the
 * page to improve when the query is worth pushing. Summing `pairs` instead would count an impression
 * once per URL shown and average positions across URLs, which is how a #3 query gets reported at #21.
 */
export function summarizeQueries(queryRows, { pairs = [], brandKeys = [] } = {}) {
  const pagesByQuery = groupRows(pairs, (row) => row.query);
  return [...groupRows(queryRows, (row) => row.query)].map(([query, group]) => {
    const pages = [...groupRows(pagesByQuery.get(query) ?? [], (row) => row.page)]
      .map(([page, pageRows]) => ({ page, ...sumTotals(pageRows) }))
      .sort((a, b) => b.impressions - a.impressions);
    return {
      query,
      ...sumTotals(group),
      brand: isBrandQuery(query, brandKeys),
      topPage: pages[0]?.page ?? null,
      pageCount: pages.length,
    };
  }).sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks);
}

/** One entry per page, with how many distinct queries it shows up for. */
export function summarizePages(rows) {
  return [...groupRows(rows, (row) => row.page)].map(([page, group]) => ({
    page,
    ...sumTotals(group),
    queryCount: new Set(group.map((row) => row.query)).size,
  })).sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks);
}

// ---------------------------------------------------------------------------------------------------
// Brand vs non-brand. Branded clicks come from people who already know the company; they say nothing
// about whether the content ranks. The split is the first thing worth knowing about a young site.

const compact = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Second-level labels that sit under a country code: `example.co.in`, `example.com.au`. */
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'ac', 'edu', 'nic', 'res', 'gen', 'firm', 'ind', 'ltd', 'plc']);

/**
 * The name part of a domain: `tommyandfurry` for `new.tommyandfurry.com`, `acme` for `www.acme.co.in`.
 *
 * Taking the first label instead read `new.tommyandfurry.com` as the brand "new", which is too short
 * to count, so "tommy and furry" stopped being a brand search the day the site moved to a subdomain.
 */
export function registrableLabel(domain) {
  const labels = String(domain ?? '').toLowerCase().replace(/^www\./, '').split('.').filter(Boolean);
  if (labels.length < 2) return labels[0] ?? '';
  let end = labels.length - 1; // the top-level domain
  if (labels.length >= 3 && labels[end].length === 2 && SECOND_LEVEL.has(labels[end - 1])) end -= 1;
  return labels[end - 1];
}

/**
 * The brand's whole domain: `tommyandfurry.com` for `new.tommyandfurry.com`, `acme.co.in` for `www.acme.co.in`.
 * Pure. Off-page SEO counts a link to any subdomain of it as the brand's.
 */
export function registrableDomain(domain) {
  const labels = String(domain ?? '').toLowerCase().replace(/^www\./, '').split('.').filter(Boolean);
  if (labels.length < 2) return labels[0] ?? '';
  let end = labels.length - 1;
  if (labels.length >= 3 && labels[end].length === 2 && SECOND_LEVEL.has(labels[end - 1])) end -= 1;
  return labels.slice(end - 1).join('.');
}

/**
 * Brand spellings for a site, squashed to letters and digits so "Tommy & Furry", "tommy and furry"
 * and "tommyandfurry" all compare equal to something.
 */
export function brandKeysFor(site) {
  const keys = new Set([compact(registrableLabel(site?.domain)), compact(site?.name)]);
  // Other names the business goes by, from the marketing brand profile ("tommy insurance")
  for (const term of site?.brandTerms ?? []) keys.add(compact(term));
  // "tommyandfurry" also gets typed "tommy furry"
  for (const key of [...keys]) if (key.includes('and')) keys.add(key.replace(/and/g, ''));
  return [...keys].filter((key) => key.length >= 4);
}

export function isBrandQuery(query, brandKeys) {
  const squashed = compact(query);
  return brandKeys.some((key) => squashed.includes(key));
}

// ---------------------------------------------------------------------------------------------------
// Striking distance

/**
 * Industry-average organic CTR by position (blended desktop + mobile). An estimate for sizing
 * opportunities, not a prediction; real CTR moves with SERP features, intent and snippet quality.
 */
const CTR_BY_POSITION = [0.27, 0.15, 0.1, 0.07, 0.05, 0.04, 0.03, 0.025, 0.02, 0.017];

export function ctrAt(position) {
  if (position == null || position < 1) return CTR_BY_POSITION[0];
  if (position <= 10) return CTR_BY_POSITION[Math.round(position) - 1];
  // Page two gets a fraction of page one's attention
  return position <= 20 ? 0.01 : 0.003;
}

/**
 * Queries ranking just off the top of page one, with real impressions behind them: the cheapest
 * traffic a site can win, because Google already considers the page relevant.
 *
 * `estimatedGain` is extra clicks per period if the query moved to `targetPosition` at today's
 * impressions. It is conservative on purpose: moving onto page one also *raises* impressions, which
 * this ignores rather than guesses at.
 */
export function strikingDistance(queries, { min = 8, max = 20, minImpressions = 3, targetPosition = 3 } = {}) {
  return queries
    .filter((q) => q.position != null && q.position >= min && q.position <= max && q.impressions >= minImpressions)
    .map((q) => ({
      ...q,
      estimatedGain: Math.max(0, Math.round(q.impressions * ctrAt(targetPosition) - q.clicks)),
    }))
    .sort((a, b) => b.estimatedGain - a.estimatedGain || b.impressions - a.impressions);
}

// ---------------------------------------------------------------------------------------------------
// Properties and URLs

/**
 * Picks the Search Console property that covers a site's domain.
 *
 * A Domain property (`sc-domain:example.com`) covers every subdomain and protocol, so it beats a
 * URL-prefix property; `tommyandfurry.com`'s traffic actually lands on `insurance.tommyandfurry.com`,
 * which only the Domain property sees in full.
 */
export function matchProperty(domain, properties) {
  const host = String(domain ?? '').toLowerCase().replace(/^www\./, '');
  if (!host) return null;
  const covers = (propHost) => host === propHost || host.endsWith(`.${propHost}`) || propHost.endsWith(`.${host}`);

  const domainProps = properties.filter((p) => p.siteUrl.startsWith('sc-domain:'));
  const domainMatch = domainProps.find((p) => covers(p.siteUrl.slice('sc-domain:'.length).toLowerCase()));
  if (domainMatch) return domainMatch;

  return (
    properties.find((p) => {
      try {
        return covers(new URL(p.siteUrl).hostname.toLowerCase().replace(/^www\./, ''));
      } catch {
        return false;
      }
    }) ?? null
  );
}

/**
 * Canonical form for joining GSC pages to crawled pages: lowercase host, no `www.`, no fragment, no
 * trailing slash. The protocol is dropped too, since GSC reports whichever one Google indexed.
 */
export function pageKey(url) {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/+$/, '') || '';
    return `${parsed.hostname.toLowerCase().replace(/^www\./, '')}${path}${parsed.search}`;
  } catch {
    return String(url ?? '');
  }
}
