import { logger } from '../../../utils/logger.js';
import { buildGapReport } from '../../competitors/index.js';
import { buildOverview } from '../../gsc/report.js';
import { buildVisibilityReport } from '../../visibility/index.js';
import { withBrandTerms } from '../brand/index.js';

/**
 * The keywords a site's audience really uses, from the app's own data (M10): Google searches it already
 * appears for (Search Console, with impressions, position and the page that ranks), the questions AI
 * assistants are asked where it is not cited, and searches competitors win. No guessed volumes: every
 * number here was measured.
 */

const MAX = 60;
const lower = (value) => String(value ?? '').toLowerCase().trim();

/** One list, one row per keyword, the measured source winning; filtered to a focus when one is given. Pure. */
export function mergeKeywords({ queries = [], questions = [], gaps = [] }, { focus = '' } = {}) {
  const words = lower(focus).match(/[a-z0-9]+/g) ?? [];
  const fits = (text) => !words.length || words.some((word) => word.length > 2 && lower(text).includes(word));
  const out = new Map();
  for (const row of queries) {
    if (!row.query || row.brand || !fits(row.query)) continue;
    out.set(lower(row.query), { keyword: row.query, source: 'search', impressions: row.impressions ?? null, clicks: row.clicks ?? null, position: row.position == null ? null : Number(Number(row.position).toFixed(1)), page: row.topPage ?? row.page ?? null });
  }
  for (const row of questions) {
    const text = row.query ?? row.text;
    if (!text || out.has(lower(text)) || !fits(text)) continue;
    out.set(lower(text), { keyword: text, source: 'ai-question', cited: Boolean(row.latest?.cited), citedInstead: row.latest?.topCited ?? [] });
  }
  for (const row of gaps) {
    const text = row.title;
    if (!text || out.has(lower(text)) || !fits(text)) continue;
    out.set(lower(text), { keyword: text, source: 'gap', impressions: row.detail?.impressions ?? null, position: row.detail?.position ?? null, competitors: row.detail?.competitors ?? [] });
  }
  const rank = (row) => (row.source === 'search' ? 0 : row.source === 'gap' ? 1 : 2);
  return [...out.values()].sort((a, b) => rank(a) - rank(b) || (b.impressions ?? 0) - (a.impressions ?? 0)).slice(0, MAX);
}

/** Loads the three sources; each fails soft (a site without Search Console still gets the other two). */
export async function gatherKeywords(site, { focus = '' } = {}) {
  const soft = async (load, fallback) => {
    try {
      return await load();
    } catch (err) {
      logger.warn(`Keywords: a source for ${site.domain} is unavailable: ${err.message}`);
      return fallback;
    }
  };
  const [overview, visibility, gaps] = await Promise.all([
    soft(async () => buildOverview(await withBrandTerms(site), { days: 90 }), null),
    soft(() => buildVisibilityReport(site), null),
    soft(() => buildGapReport(site), null),
  ]);
  const keywords = mergeKeywords(
    {
      queries: overview?.period ? overview.queries : [],
      questions: (visibility?.queries ?? []).filter((row) => !row.latest?.cited),
      gaps: (gaps?.queue ?? []).filter((row) => row.kind === 'query'),
    },
    { focus },
  );
  return {
    keywords,
    sources: { search: Boolean(overview?.period), questions: (visibility?.queries ?? []).length, gaps: (gaps?.queue ?? []).filter((row) => row.kind === 'query').length },
    period: overview?.period ?? null,
  };
}
