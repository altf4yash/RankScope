import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeScore, gradeFor } from '../src/services/analysis/scoring.js';
import { analyzePageKeywords, extractKeywords, tokenize } from '../src/services/analysis/seo/keywords.js';
import { seoPageRules } from '../src/services/analysis/seo/rules.js';
import { analyzePageSeo, analyzeSiteSeo } from '../src/services/analysis/seo/seoAnalyzer.js';
import { seoSiteRules } from '../src/services/analysis/seo/siteRules.js';
import { extractPageData } from '../src/services/crawler/extractor.js';

const paragraph = (sentence, times) => Array.from({ length: times }, () => sentence).join(' ');

const GOOD_HTML = `<!doctype html>
<html lang="en">
<head>
  <title>Best Running Shoes for Beginners in 2026</title>
  <meta name="description" content="Our guide to the best running shoes for beginners: comfort, cushioning and price compared by expert runners.">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="canonical" href="https://example.com/best-running-shoes">
  <meta property="og:title" content="Best running shoes">
  <meta property="og:description" content="Our guide">
  <meta property="og:image" content="https://example.com/og.png">
</head>
<body><main>
  <h1>Best Running Shoes for Beginners</h1>
  <p>Picking the best running shoes matters. ${paragraph('Comfortable cushioning and a stable fit help new runners train more often without pain or injury.', 12)}</p>
  <h2>How to choose running shoes</h2>
  <p>${paragraph('Try them on in the afternoon when feet are larger, and leave a thumb of space at the toe.', 12)}</p>
  <h3>Cushioning</h3>
  <p>${paragraph('Softer foam absorbs impact while firmer foam feels faster on race day for experienced athletes.', 8)} Running shoes wear out after about 500 miles.</p>
  <img src="/shoe.jpg" alt="Best running shoes on a track" width="600" height="400">
  <a href="/reviews">Shoe reviews</a> <a href="/sizing">Sizing guide</a> <a href="/about">About us</a>
</main></body></html>`;

const BAD_HTML = `<html><head></head><body>
  <h2>Welcome</h2><h4>Skipped</h4>
  <p>Just a few words here.</p>
  <img src="/a.jpg"><img src="/b.jpg">
  <a href="/x"></a>
</body></html>`;

function makePage(html, url, overrides = {}) {
  return {
    id: '1',
    url,
    finalUrl: url,
    depth: 0,
    status: 200,
    ok: true,
    error: null,
    responseTimeMs: 250,
    redirectChain: [],
    headers: {},
    ...extractPageData(html, url),
    indexability: { indexable: true, reasons: [] },
    ...overrides,
  };
}

const resultFor = (analysis, ruleId) =>
  analysis.issues.find((i) => i.ruleId === ruleId)?.status ?? (analysis.passed.some((p) => p.ruleId === ruleId) ? 'pass' : 'na');

test('ships at least 20 SEO rules with unique ids', () => {
  const ids = [...seoPageRules, ...seoSiteRules].map((r) => r.id);
  assert.ok(seoPageRules.length >= 20, `only ${seoPageRules.length} page rules`);
  assert.equal(new Set(ids).size, ids.length);
  for (const rule of [...seoPageRules, ...seoSiteRules]) {
    assert.ok(['high', 'medium', 'low'].includes(rule.priority), rule.id);
    assert.ok(rule.fix, `${rule.id} has no fix text`);
  }
});

test('computeScore weights priorities and ignores na', () => {
  const score = computeScore([
    { priority: 'high', status: 'pass' }, // 10 / 10
    { priority: 'medium', status: 'warn' }, // 2.5 / 5
    { priority: 'low', status: 'fail' }, // 0 / 2
    { priority: 'high', status: 'na' }, // excluded
  ]);
  assert.equal(score, Math.round((100 * 12.5) / 17));
  assert.equal(computeScore([{ priority: 'high', status: 'na' }]), null);
  assert.deepEqual([95, 80, 65, 45, 10].map(gradeFor), ['A', 'B', 'C', 'D', 'F']);
});

test('a well-optimized page scores high with no high-priority issues', () => {
  const analysis = analyzePageSeo(makePage(GOOD_HTML, 'https://example.com/best-running-shoes'));
  assert.ok(analysis.score >= 90, `score was ${analysis.score}: ${JSON.stringify(analysis.issues.map((i) => i.ruleId))}`);
  assert.equal(analysis.counts.high, 0);
  assert.equal(analysis.keywords.primary.term, 'running shoes');
  assert.equal(resultFor(analysis, 'keyword-in-title'), 'pass');
});

test('a poor page gets high-priority issues with fixes', () => {
  const analysis = analyzePageSeo(makePage(BAD_HTML, 'http://example.com/Some_Page'));
  for (const id of ['title-missing', 'description-missing', 'h1-missing', 'thin-content', 'images-alt', 'viewport', 'https']) {
    assert.equal(resultFor(analysis, id), 'fail', id);
  }
  assert.equal(resultFor(analysis, 'heading-hierarchy'), 'warn');
  assert.equal(resultFor(analysis, 'url-structure'), 'warn');
  assert.equal(resultFor(analysis, 'empty-anchors'), 'warn');
  assert.ok(analysis.score < 40, `score was ${analysis.score}`);
  assert.equal(analysis.grade, 'F');
  assert.ok(analysis.issues.every((i) => i.fix && i.message));
  // Sorted high → low
  const order = analysis.issues.map((i) => ['high', 'medium', 'low'].indexOf(i.priority));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

test('tokenize lowercases, strips punctuation and possessives', () => {
  assert.deepEqual(tokenize("Nike's BEST shoes, (2026) — don't run!"), ['nike', 'best', 'shoes', '2026', "don't", 'run']);
});

test('extractKeywords ignores stopwords and keeps phrases inside sentences', () => {
  const { topKeywords, topPhrases, wordCount } = extractKeywords(
    'The trail shoes are great. Trail shoes grip well. Mud? Trail shoes love it.',
  );
  assert.equal(wordCount, 14);
  assert.deepEqual(topKeywords.slice(0, 2).map((k) => [k.term, k.count]).sort(), [['shoes', 3], ['trail', 3]]);
  assert.equal(topPhrases[0].term, 'trail shoes');
  assert.equal(topPhrases[0].count, 3);
  assert.ok(!topKeywords.some((k) => k.term === 'the'));
  assert.ok(!topPhrases.some((p) => p.term.includes('well mud')));
});

test('target keyword drives density and placement', () => {
  const page = makePage(GOOD_HTML, 'https://example.com/best-running-shoes');
  const { primary } = analyzePageKeywords(page, 'Running Shoes');
  assert.equal(primary.term, 'running shoes');
  assert.equal(primary.source, 'target');
  assert.ok(primary.count >= 4);
  assert.deepEqual(primary.placement, {
    title: true,
    description: true,
    h1: true,
    h2: true,
    firstWords: true,
    url: true,
    imageAlt: true,
  });

  const missing = analyzePageKeywords(page, 'trail sandals').primary;
  assert.equal(missing.count, 0);
  assert.equal(missing.placement.title, false);
});

test('keyword stuffing fails the density rule', () => {
  const html = `<html lang="en"><head><title>Cheap shoes</title></head><body><h1>Cheap shoes</h1><p>${paragraph('cheap shoes cheap shoes buy now', 60)}</p></body></html>`;
  const analysis = analyzePageSeo(makePage(html, 'https://example.com/'), { targetKeyword: 'cheap shoes' });
  assert.equal(resultFor(analysis, 'keyword-density'), 'fail');
});

test('site analysis finds duplicates, broken links and orphans and aggregates page issues', () => {
  const siteChecks = {
    https: { usesHttps: true, validCertificate: true, httpRedirectsToHttps: true, hsts: false, hstsHeader: null },
    robots: { exists: true, blocksAllCrawlers: false, url: 'https://example.com/robots.txt' },
    sitemap: { exists: false },
  };
  const home = makePage(`${GOOD_HTML}<a href="/missing">Missing</a>`, 'https://example.com/');
  const copy = makePage(GOOD_HTML, 'https://example.com/copy', { id: '2', depth: 1 });
  const bad = makePage(BAD_HTML, 'https://example.com/bad', { id: '3', depth: 1 });
  const missing = { id: '4', url: 'https://example.com/missing', finalUrl: 'https://example.com/missing', depth: 1, status: 404, error: 'HTTP 404' };

  const seo = analyzeSiteSeo({
    options: { mode: 'site' },
    siteChecks,
    pages: [home, copy, bad, missing],
  });

  const issue = (id) => seo.issues.find((i) => i.ruleId === id);
  assert.equal(seo.pagesAnalyzed, 3);
  assert.equal(seo.pagesSkipped, 1);
  assert.equal(issue('duplicate-titles').pageCount, 2);
  assert.equal(issue('duplicate-content').status, 'fail');
  assert.equal(issue('broken-internal-links').pages[0].pageId, '1');
  assert.equal(issue('page-errors').value, 1);
  assert.equal(issue('sitemap').status, 'fail');
  assert.equal(issue('hsts').status, 'warn');
  // /copy and /bad are not linked from any other crawled page
  assert.equal(issue('orphan-pages').pageCount, 2);
  // Page-level issue aggregated across pages
  assert.equal(issue('title-missing').pageCount, 1);
  assert.equal(issue('title-missing').pages[0].url, 'https://example.com/bad');
  assert.ok(seo.passed.some((p) => p.ruleId === 'robots-txt'));
  assert.equal(seo.counts.total, seo.issues.length);
  assert.ok(seo.score > 0 && seo.score < 100);
  assert.equal(seo.pages.length, 3);
});

test('a throwing rule is reported as na instead of crashing the analysis', () => {
  const page = makePage(GOOD_HTML, 'https://example.com/');
  page.links = null; // corrupt data
  const analysis = analyzePageSeo(page);
  assert.equal(resultFor(analysis, 'internal-links'), 'na');
  assert.ok(analysis.score != null);
});

test('duplicate description/title rules are n/a when fewer than two pages have the field', () => {
  const rule = seoSiteRules.find((r) => r.id === 'duplicate-descriptions');
  const pages = [makePage(BAD_HTML, 'https://example.com/a'), makePage(BAD_HTML, 'https://example.com/b', { id: '2' })];
  assert.equal(rule.check({ pages }).status, 'na', 'no page has a description, so nothing can be unique or duplicated');
});
