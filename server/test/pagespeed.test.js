import assert from 'node:assert/strict';
import { test } from 'node:test';
import { belongsToSite } from '../src/services/pagespeed/index.js';
import { parsePageSpeed, vitalRating } from '../src/services/pagespeed/parse.js';

/** A trimmed PageSpeed v5 response in Lighthouse 13's shape (insights with `metricSavings`). */
function fixture({ loadingExperience, originLoadingExperience, runtimeError } = {}) {
  const audit = (id, score, extra = {}) => ({ id, title: id, score, scoreDisplayMode: 'metricSavings', ...extra });
  return {
    loadingExperience,
    originLoadingExperience,
    lighthouseResult: {
      lighthouseVersion: '13.5.0',
      finalDisplayedUrl: 'https://a.com/',
      runtimeError,
      categories: {
        performance: {
          score: 0.83,
          auditRefs: [
            { id: 'largest-contentful-paint', group: 'metrics' },
            { id: 'render-blocking-insight', group: 'insights' },
            { id: 'unused-css-rules', group: 'diagnostics' },
            { id: 'cache-insight', group: 'insights' },
            { id: 'passing-insight', group: 'insights' },
            { id: 'info-only', group: 'diagnostics' },
          ],
        },
        seo: { score: 0.82, auditRefs: [{ id: 'meta-description' }, { id: 'document-title' }] },
        accessibility: { score: 0.55, auditRefs: [{ id: 'image-alt' }] },
        'best-practices': { score: 0.96, auditRefs: [] },
      },
      audits: {
        'first-contentful-paint': { numericValue: 3373.4 },
        'largest-contentful-paint': { numericValue: 3616.2, score: 0.6, scoreDisplayMode: 'numeric' },
        'total-blocking-time': { numericValue: 0 },
        'cumulative-layout-shift': { numericValue: 0.12345 },
        'speed-index': { numericValue: 3373 },
        // Lighthouse 13: savings only in metricSavings, none in details.overallSavingsMs
        'render-blocking-insight': audit('render-blocking-insight', 0, { displayValue: 'Est savings of 2,510 ms', metricSavings: { FCP: 2500, LCP: 0 } }),
        'unused-css-rules': audit('unused-css-rules', 0, { details: { type: 'opportunity', overallSavingsMs: 150 }, metricSavings: { LCP: 150 } }),
        'cache-insight': audit('cache-insight', 0.5, { metricSavings: { LCP: 0, CLS: 0.2 } }),
        'passing-insight': audit('passing-insight', 1),
        'info-only': { id: 'info-only', title: 'x', score: 0, scoreDisplayMode: 'informative' },
        'meta-description': { id: 'meta-description', title: 'No meta description', score: 0, scoreDisplayMode: 'binary' },
        'document-title': { id: 'document-title', title: 'Has a title', score: 1, scoreDisplayMode: 'binary' },
        'image-alt': { id: 'image-alt', title: 'Images lack alt', score: 0, scoreDisplayMode: 'binary' },
      },
    },
  };
}

test('parsePageSpeed reads scores, lab vitals and failing checks', () => {
  const run = parsePageSpeed(fixture(), { strategy: 'mobile' });
  assert.deepEqual(run.scores, { performance: 83, seo: 82, accessibility: 55, bestPractices: 96 });
  assert.deepEqual(run.lab, { fcpMs: 3373, lcpMs: 3616, tbtMs: 0, cls: 0.123, siMs: 3373 });
  assert.equal(run.finalUrl, 'https://a.com/');
  assert.deepEqual(run.failedAudits.map((a) => `${a.category}:${a.id}`), ['seo:meta-description', 'accessibility:image-alt']);
  assert.equal(run.field, null);
});

test('opportunities come from Lighthouse 13 insights, biggest time saving first, skipping passes and info', () => {
  const { opportunities } = parsePageSpeed(fixture(), { strategy: 'mobile' });
  assert.deepEqual(opportunities.map((o) => [o.id, o.savingsMs]), [
    ['render-blocking-insight', 2500],
    ['unused-css-rules', 150],
    // A CLS saving is not time, so it does not count as milliseconds saved
    ['cache-insight', 0],
  ]);
});

test('field data prefers the URL, falls back to the origin, and scales CLS', () => {
  const metrics = {
    LARGEST_CONTENTFUL_PAINT_MS: { percentile: 2100, category: 'FAST' },
    CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 12, category: 'AVERAGE' },
    INTERACTION_TO_NEXT_PAINT: { percentile: 180, category: 'FAST' },
  };
  const url = parsePageSpeed(fixture({ loadingExperience: { metrics, overall_category: 'AVERAGE' } }), { strategy: 'mobile' });
  assert.equal(url.field.scope, 'url');
  assert.equal(url.field.overall, 'AVERAGE');
  assert.deepEqual(url.field.metrics.cls, { p75: 0.12, category: 'AVERAGE' });
  assert.equal(url.field.metrics.lcp.p75, 2100);

  const origin = parsePageSpeed(
    fixture({ loadingExperience: { initial_url: 'https://a.com/' }, originLoadingExperience: { metrics, overall_category: 'FAST' } }),
    { strategy: 'mobile' },
  );
  assert.equal(origin.field.scope, 'origin');
});

test('a page Lighthouse could not load is an error, not a zero score', () => {
  assert.throws(
    () => parsePageSpeed(fixture({ runtimeError: { code: 'FAILED_DOCUMENT_REQUEST', message: 'net::ERR_NAME_NOT_RESOLVED' } }), { strategy: 'mobile' }),
    /could not test the page/,
  );
});

test('only the site’s own domain and subdomains can be tested', () => {
  assert.equal(belongsToSite('https://insurance.tommyandfurry.com/comparison/', 'tommyandfurry.com'), true);
  assert.equal(belongsToSite('https://www.tommyandfurry.com/', 'tommyandfurry.com'), true);
  assert.equal(belongsToSite('https://eviltommyandfurry.com/', 'tommyandfurry.com'), false);
  assert.equal(belongsToSite('https://example.com/?u=tommyandfurry.com', 'tommyandfurry.com'), false);
  assert.equal(belongsToSite('javascript:alert(1)', 'tommyandfurry.com'), false);
});

test('vitalRating uses the Core Web Vitals thresholds', () => {
  assert.equal(vitalRating('lcpMs', 2400), 'good');
  assert.equal(vitalRating('lcpMs', 3616), 'needs-improvement');
  assert.equal(vitalRating('cls', 0.3), 'poor');
  assert.equal(vitalRating('lcpMs', null), null);
});
