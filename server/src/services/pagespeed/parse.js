/**
 * Turns a PageSpeed Insights v5 response into the small record we store. Pure: no network.
 *
 * Shaped against Lighthouse 13, where most performance advice moved from "opportunities"
 * (`details.overallSavingsMs`) into "insights" audits that report `metricSavings` per metric instead.
 * Reading only the old field would find almost nothing to fix on a modern run.
 */

const CATEGORY_KEYS = {
  performance: 'performance',
  seo: 'seo',
  accessibility: 'accessibility',
  'best-practices': 'bestPractices',
};

const LAB_METRICS = {
  fcpMs: 'first-contentful-paint',
  lcpMs: 'largest-contentful-paint',
  tbtMs: 'total-blocking-time',
  cls: 'cumulative-layout-shift',
  siMs: 'speed-index',
};

// Chrome UX Report metric names → ours. CLS arrives multiplied by 100.
const FIELD_METRICS = {
  LARGEST_CONTENTFUL_PAINT_MS: 'lcp',
  INTERACTION_TO_NEXT_PAINT: 'inp',
  CUMULATIVE_LAYOUT_SHIFT_SCORE: 'cls',
  FIRST_CONTENTFUL_PAINT_MS: 'fcp',
  EXPERIMENTAL_TIME_TO_FIRST_BYTE: 'ttfb',
};

const FIX_GROUPS = new Set(['insights', 'diagnostics', 'load-opportunities']);

const score100 = (score) => (score == null ? null : Math.round(score * 100));
const roundTo = (value, places) => (value == null ? null : Math.round(value * 10 ** places) / 10 ** places);

/** Largest time saving an audit claims, in ms. CLS savings are not time, so they are left out. */
function savingsMs(audit) {
  const fromMetrics = Object.entries(audit.metricSavings ?? {})
    .filter(([metric]) => metric !== 'CLS')
    .map(([, value]) => value ?? 0);
  return Math.round(Math.max(0, audit.details?.overallSavingsMs ?? 0, ...fromMetrics));
}

/**
 * Real-user data from the Chrome UX Report. Absent for low-traffic pages: a page needs enough Chrome
 * visitors over 28 days, so a young site gets nothing, not even for the origin. `scope` says whether the
 * numbers describe this URL or were widened to the whole origin.
 */
function parseField(response) {
  const page = response.loadingExperience;
  const origin = response.originLoadingExperience;
  const source = page?.metrics ? page : origin?.metrics ? origin : null;
  if (!source) return null;

  const metrics = {};
  for (const [name, key] of Object.entries(FIELD_METRICS)) {
    const metric = source.metrics[name];
    if (!metric) continue;
    metrics[key] = {
      p75: key === 'cls' ? metric.percentile / 100 : metric.percentile,
      category: metric.category, // FAST | AVERAGE | SLOW
    };
  }
  return {
    scope: source === page && !page.origin_fallback ? 'url' : 'origin',
    overall: source.overall_category ?? null,
    metrics,
  };
}

export function parsePageSpeed(response, { strategy }) {
  const lighthouse = response.lighthouseResult;
  if (!lighthouse) throw new Error('PageSpeed returned no Lighthouse result');
  if (lighthouse.runtimeError?.code) {
    // e.g. FAILED_DOCUMENT_REQUEST: Lighthouse could not load the page at all
    throw new Error(`Lighthouse could not test the page: ${lighthouse.runtimeError.message ?? lighthouse.runtimeError.code}`);
  }
  const { audits, categories } = lighthouse;

  const scores = {};
  for (const [id, key] of Object.entries(CATEGORY_KEYS)) scores[key] = score100(categories[id]?.score);

  const lab = {};
  for (const [key, id] of Object.entries(LAB_METRICS)) {
    const value = audits[id]?.numericValue;
    lab[key] = value == null ? null : key === 'cls' ? roundTo(value, 3) : Math.round(value);
  }

  // What to fix for speed: performance audits that fall short, biggest time saving first
  const opportunities = (categories.performance?.auditRefs ?? [])
    .filter((ref) => FIX_GROUPS.has(ref.group))
    .map((ref) => audits[ref.id])
    .filter((audit) => audit && audit.score != null && audit.score < 0.9 && !['informative', 'notApplicable', 'manual'].includes(audit.scoreDisplayMode))
    .map((audit) => ({
      id: audit.id,
      title: audit.title,
      displayValue: audit.displayValue ?? null,
      savingsMs: savingsMs(audit),
      score: audit.score,
    }))
    .sort((a, b) => b.savingsMs - a.savingsMs || a.score - b.score)
    .slice(0, 10);

  // Pass/fail checks from the other categories. Several overlap our own SEO rules (meta description,
  // image alt); they are kept because Lighthouse sees the rendered page, which a raw-HTML crawl may not.
  const failedAudits = [];
  for (const [categoryId, key] of Object.entries(CATEGORY_KEYS)) {
    if (categoryId === 'performance') continue;
    for (const ref of categories[categoryId]?.auditRefs ?? []) {
      const audit = audits[ref.id];
      if (audit?.score === 0 && audit.scoreDisplayMode === 'binary') {
        failedAudits.push({ category: key, id: audit.id, title: audit.title });
      }
    }
  }

  return {
    strategy,
    finalUrl: lighthouse.finalDisplayedUrl ?? lighthouse.finalUrl ?? null,
    lighthouseVersion: lighthouse.lighthouseVersion ?? null,
    scores,
    lab,
    field: parseField(response),
    opportunities,
    failedAudits,
  };
}

/**
 * Core Web Vitals thresholds (Google's "good" / "needs improvement" bounds), used to colour lab values
 * the same way the field data is categorised.
 */
export const VITALS = {
  lcpMs: [2500, 4000],
  fcpMs: [1800, 3000],
  tbtMs: [200, 600],
  cls: [0.1, 0.25],
  siMs: [3400, 5800],
};

export function vitalRating(key, value) {
  const bounds = VITALS[key];
  if (!bounds || value == null) return null;
  return value <= bounds[0] ? 'good' : value <= bounds[1] ? 'needs-improvement' : 'poor';
}
