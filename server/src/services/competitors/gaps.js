import { NON_OPPORTUNITY, PAGE_TYPES } from './profile.js';

/**
 * The three gaps, and the one number that orders them.
 *
 * Every function here is pure and takes profiles (from `profile.js`) plus whatever real demand data
 * exists — GSC impressions and Phase 8 citation counts. Nothing is ranked on gut feel: a gap with no
 * evidence behind it sorts below one with impressions or citations, and says so.
 */

// A gap needs corroboration. One competitor doing something is their strategy; most of them doing it
// is the shape of the market, and the only version worth acting on.
const MIN_COMPETITORS = 2;

/**
 * A profile built from one or two pages is not a profile.
 *
 * zurichkotak.com and icicilombard.com both crawled to a single page (JavaScript shells that serve
 * nothing to a crawler). Counting them as "crawled competitors" made every coverage figure wrong in
 * the same direction: Pricing read 67% when in truth 4 of the 4 competitors we can actually see have
 * a pricing page. They are excluded from both sides rather than counted as absent.
 */
export const MIN_PROFILE_PAGES = 3;

export const hasUsableProfile = (entry) => (entry?.profile?.pagesSucceeded ?? 0) >= MIN_PROFILE_PAGES;

const pct = (part, whole) => (whole ? part / whole : 0);

// ---------------------------------------------------------------------------------------------------
// Page gap

/**
 * Page types most competitors have and we do not.
 *
 * @param {object}   ours          our profile
 * @param {object[]} competitors   `{ domain, cited, profile }`, already filtered to tracked competitors
 */
export function pageGap(ours, competitors) {
  const withProfile = competitors.filter((entry) => entry.profile?.pageTypes && hasUsableProfile(entry));
  if (!withProfile.length) return [];

  const oursByType = new Set((ours?.pageTypes ?? []).map((entry) => entry.type));

  return PAGE_TYPES.filter((type) => !NON_OPPORTUNITY.has(type.id) && !oursByType.has(type.id))
    .map((type) => {
      const have = withProfile.filter((entry) => entry.profile.pageTypes.some((page) => page.type === type.id));
      return {
        type: type.id,
        label: type.label,
        needs: type.needs,
        competitors: have.map((entry) => ({
          domain: entry.domain,
          cited: entry.cited,
          // The actual URL to read before writing ours
          example: entry.profile.pageTypes.find((page) => page.type === type.id)?.pages?.[0]?.url ?? null,
        })),
        coverage: pct(have.length, withProfile.length),
        // Citations held by competitors who have this page type: what the gap is plausibly costing
        citedBy: have.reduce((total, entry) => total + (entry.cited ?? 0), 0),
      };
    })
    .filter((gap) => gap.competitors.length >= MIN_COMPETITORS)
    .sort((a, b) => b.citedBy - a.citedBy || b.coverage - a.coverage);
}

// ---------------------------------------------------------------------------------------------------
// Content gap

/**
 * Phrases that name a page type or a legal document rather than a subject. "Frequently asked
 * questions" came top of the first live content gap, which is the page gap saying the same thing
 * twice, and legal boilerplate is on every site and worth writing about on none.
 */
const STOPISH = new RegExp(
  [
    // Calls to action and navigation furniture, which every site repeats on every page
    '^(read|learn|know|find out) more',
    '^(contact|about|follow|call) us',
    '^(home page|our team|customer care|toll free)',
    '^(quick|useful|important|related|popular|other) links?',
    '^(site ?map|main menu|skip to)',
    // The page gap already reports these as page types; repeating them here is the same finding twice
    '^(frequently asked|asked questions)',
    '^(privacy policy|terms (of|conditions)|cookie policy|refund policy|cancellation|grievance|governing law|acceptance of|disclaimer)',
    // Error and block pages: a crawler that got a 403 shell should not turn it into a content strategy
    '^(access denied|page not found|not found|error|are you a human|just a moment|enable javascript|request blocked)',
  ].join('|'),
  'i',
);

/** "insurance plan" and "insurance plans" are one topic; keep whichever spelling is more common. */
const singularize = (phrase) => phrase.replace(/(\w)s\b/g, '$1');

/**
 * Topics competitors write about and we do not.
 *
 * Matching is substring-based both ways, so "health insurance claim" on our site covers a competitor's
 * "insurance claim". Without that, a gap list is mostly the same topic phrased three ways.
 */
export function contentGap(ours, competitors, { limit = 40 } = {}) {
  const withProfile = competitors.filter((entry) => entry.profile?.topics?.length && hasUsableProfile(entry));
  if (!withProfile.length) return [];

  const ourTopics = (ours?.topics ?? []).map((topic) => topic.phrase);
  const covered = (phrase) => ourTopics.some((mine) => mine.includes(phrase) || phrase.includes(mine));

  // Keyed on the singular form so plural variants merge, but the label stays the spelling seen most
  const tally = new Map();
  for (const entry of withProfile) {
    for (const topic of entry.profile.topics) {
      if (covered(topic.phrase) || STOPISH.test(topic.phrase)) continue;
      const key = singularize(topic.phrase);
      const row = tally.get(key) ?? { topic: topic.phrase, spellings: new Map(), competitors: [], pages: 0, citedBy: 0 };
      row.spellings.set(topic.phrase, (row.spellings.get(topic.phrase) ?? 0) + topic.pages);
      // One competitor listing a topic on 12 pages is still one competitor
      const seen = row.competitors.find((item) => item.domain === entry.domain);
      if (seen) seen.pages += topic.pages;
      else row.competitors.push({ domain: entry.domain, pages: topic.pages });
      row.pages += topic.pages;
      row.citedBy += seen ? 0 : entry.cited ?? 0;
      tally.set(key, row);
    }
  }

  const rows = [...tally.values()]
    .filter((row) => row.competitors.length >= MIN_COMPETITORS)
    .map((row) => ({
      topic: [...row.spellings.entries()].sort((a, b) => b[1] - a[1])[0][0],
      competitors: row.competitors,
      pages: row.pages,
      citedBy: row.citedBy,
      coverage: pct(row.competitors.length, withProfile.length),
    }))
    .sort((a, b) => b.competitors.length - a.competitors.length || b.pages - a.pages || b.citedBy - a.citedBy);

  // Drop a phrase wholly contained in a more specific one that is nearly as common ("insurance plan"
  // inside "health insurance plan"): the same n-gram collapse `keywords.js` does, for the same reason
  // — three phrasings of one subject read as three pieces of work. The specific phrase is the one
  // kept, because "cover health insurance plans" is a brief and "cover insurance" is not.
  const padded = rows.map((row) => ` ${singularize(row.topic)} `);
  return rows
    .filter((row, index) =>
      !rows.some(
        (other, j) =>
          j !== index && padded[j].length > padded[index].length && padded[j].includes(padded[index]) && other.pages >= row.pages * 0.6,
      ),
    )
    .slice(0, limit);
}

// ---------------------------------------------------------------------------------------------------
// Keyword gap

/**
 * Questions where an answer engine cites a competitor and not us, joined to what Google says the same
 * phrase is worth.
 *
 * The two sources measure different things and both matter: a question can have zero Google
 * impressions and still be worth winning if three competitors are cited on it, because that is where
 * buyers are asking now. `evidence` names which signals a row actually has, so nothing looks more
 * certain than it is.
 *
 * @param {object[]} checks    latest sweep checks (status, query, cited, domains)
 * @param {object[]} gscQueries  `summarizeQueries` output for the same site, or []
 * @param {Set<string>} trackedDomains  domains counted as competitors (ignored ones excluded)
 */
export function keywordGap(checks, gscQueries = [], trackedDomains = new Set()) {
  const byQuery = new Map(gscQueries.map((row) => [row.query.toLowerCase(), row]));

  return checks
    .filter((check) => check.status === 'ok' && !check.cited)
    .map((check) => {
      const winners = (check.domains ?? [])
        .filter((entry) => entry.citedRank != null && trackedDomains.has(entry.domain))
        .sort((a, b) => a.citedRank - b.citedRank)
        .slice(0, 5)
        .map((entry) => entry.domain);
      const gsc = byQuery.get(check.query.toLowerCase()) ?? null;

      return {
        query: check.query,
        category: check.category ?? null,
        // Read by the engine but not quoted: the page exists and lost on content, not on discovery
        nearMiss: Boolean(check.retrieved),
        retrievedRank: check.retrievedRank ?? null,
        competitors: winners,
        impressions: gsc?.impressions ?? 0,
        clicks: gsc?.clicks ?? 0,
        position: gsc?.position ?? null,
        evidence: [winners.length && 'citations', gsc && 'search-console'].filter(Boolean),
      };
    })
    .filter((row) => row.competitors.length)
    .sort((a, b) => b.competitors.length - a.competitors.length || b.impressions - a.impressions);
}

// ---------------------------------------------------------------------------------------------------
// Priority

/**
 * One 0–100 number per gap so the three lists can be read as a single queue.
 *
 * Deliberately crude and explainable. Every input is a count we actually hold, and `reasons` says in
 * words where the number came from — a priority nobody can argue with is a priority nobody trusts.
 *
 *   demand    log-scaled Google impressions: the difference between 10 and 100 matters far more
 *             than between 10,000 and 100,000
 *   citations how many tracked competitors are cited where we are not
 *   coverage  what share of competitors already do this
 *   reach     how much competitor material sits behind the gap (their pages on it, or the citations
 *             they hold). Worth few points, but it is what separates a block of otherwise identical
 *             scores — the first live run put ten gaps at exactly 50 and left them unordered.
 *   effort    a near miss (page exists, lost on content) is cheaper than a page that does not exist
 */
export function prioritize({
  impressions = 0,
  competitors = 0,
  coverage = 0,
  reach = 0,
  nearMiss = false,
  totalCompetitors = 1,
} = {}) {
  const demand = Math.min(1, Math.log10(impressions + 1) / 4); // 10,000 impressions saturates
  const citations = Math.min(1, competitors / Math.max(1, Math.min(totalCompetitors, 5)));
  const depth = Math.min(1, Math.log10(reach + 1) / 2); // 100 pages or citations saturates
  const score = Math.round(
    100 * (0.4 * demand + 0.3 * citations + 0.15 * coverage + 0.1 * depth + (nearMiss ? 0.05 : 0)),
  );

  const reasons = [];
  if (impressions) reasons.push(`${impressions.toLocaleString()} Google impressions`);
  if (competitors) reasons.push(`${competitors} competitor${competitors === 1 ? '' : 's'} cited instead of us`);
  if (coverage >= 0.5) reasons.push(`${Math.round(coverage * 100)}% of competitors cover it`);
  if (nearMiss) reasons.push('already read by the engine, not quoted');
  return { priority: Math.min(100, score), reasons };
}

/**
 * The three gap lists merged into one ranked queue — what Phase 10 will pick its topic from.
 * Every entry keeps its own shape under `detail`, so a caller can render the right card.
 */
export function buildQueue({ pages = [], content = [], keywords = [] }, { totalCompetitors = 1 } = {}) {
  const items = [
    ...pages.map((gap) => ({
      kind: 'page',
      title: `Add a ${gap.label} page`,
      detail: gap,
      ...prioritize({ competitors: gap.competitors.length, coverage: gap.coverage, reach: gap.citedBy, totalCompetitors }),
    })),
    ...content.map((gap) => ({
      kind: 'topic',
      title: `Cover "${gap.topic}"`,
      detail: gap,
      ...prioritize({ competitors: gap.competitors.length, coverage: gap.coverage, reach: gap.pages, totalCompetitors }),
    })),
    ...keywords.map((gap) => ({
      kind: 'query',
      title: gap.query,
      detail: gap,
      ...prioritize({
        impressions: gap.impressions,
        competitors: gap.competitors.length,
        nearMiss: gap.nearMiss,
        totalCompetitors,
      }),
    })),
  ];
  return items.sort((a, b) => b.priority - a.priority);
}
