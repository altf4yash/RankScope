import assert from 'node:assert/strict';
import { test } from 'node:test';
import robotsParser from 'robots-parser';
import { analyzePageGeo, analyzeSiteGeo } from '../src/services/analysis/geo/geoAnalyzer.js';
import { geoPageRules } from '../src/services/analysis/geo/rules.js';
import { geoSiteRules } from '../src/services/analysis/geo/siteRules.js';
import { overallScore, runAnalysis, toAnalysisSummary } from '../src/services/analysis/runAnalysis.js';
import { findAuthor, findStatistics, isAuthoritativeHost, isEditorial } from '../src/services/analysis/signals.js';
import { extractPageData } from '../src/services/crawler/extractor.js';
import { checkAiCrawlers } from '../src/services/crawler/siteChecks.js';

const NOW = new Date('2026-09-22T00:00:00Z');
const filler = (count) => Array.from({ length: count }, (_, i) => `insight${i}`).join(' ');

const ARTICLE_HTML = `<!doctype html><html lang="en"><head>
  <title>Marathon training in 2026</title>
  <meta name="author" content="Jane Runner">
  <meta property="article:published_time" content="2026-03-01T08:00:00Z">
  <meta property="og:type" content="article">
</head><body><main><article>
  <h1>Marathon training in 2026</h1>
  <h2>Key takeaways</h2>
  <p>Training volume matters most. ${filler(40)}</p>
  <h2>How much should you run?</h2>
  <p>About 68% of finishers ran 40 miles a week, and 1 in 5 used a coach. The average entry fee reached $180. ${filler(300)}</p>
  <blockquote>Consistency beats intensity for first-time marathoners.</blockquote>
  <h2>What does the research say?</h2>
  <p>See <a href="https://www.cdc.gov/physical-activity">CDC guidance</a> and <a href="https://www.nature.com/articles/x">a study in Nature</a>. ${filler(300)}</p>
  <h2>Recovery</h2>
  <p>${filler(200)}</p>
  <a href="/about">About</a> <a href="/contact">Contact</a>
</article></main></body></html>`;

const THIN_HTML = `<html><head><title>Old news</title>
  <meta property="article:published_time" content="2021-01-01">
</head><body><main><article><h1>Old news</h1><p>${filler(420)}</p>
  <a href="https://twitter.com/x">Follow us</a></article></main></body></html>`;

function makePage(html, url, overrides = {}) {
  return {
    id: '1',
    url,
    finalUrl: url,
    depth: 0,
    status: 200,
    ok: true,
    error: null,
    headers: {},
    redirectChain: [],
    ...extractPageData(html, url),
    indexability: { indexable: true, reasons: [] },
    ...overrides,
  };
}

const statusOf = (analysis, ruleId) =>
  analysis.issues.find((i) => i.ruleId === ruleId)?.status ?? (analysis.passed.some((p) => p.ruleId === ruleId) ? 'pass' : 'na');

const ORG = `<script type="application/ld+json">${JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'Run Club',
  sameAs: ['https://en.wikipedia.org/wiki/Run_Club', 'https://www.linkedin.com/company/runclub'],
})}</script>`;

const siteChecks = (robotsTxt, { llms = true } = {}) => ({
  aiCrawlers: checkAiCrawlers('https://example.com/', robotsTxt == null ? null : robotsParser('https://example.com/robots.txt', robotsTxt)),
  llmsTxt: { url: 'https://example.com/llms.txt', exists: llms, linkCount: 3 },
});

test('ships at least 10 GEO rules with unique ids, priorities and fixes', () => {
  const rules = [...geoPageRules, ...geoSiteRules];
  assert.ok(rules.length >= 10, `only ${rules.length} GEO rules`);
  assert.equal(new Set(rules.map((r) => r.id)).size, rules.length);
  for (const rule of rules) {
    assert.equal(rule.pillar, 'geo');
    assert.ok(['high', 'medium', 'low'].includes(rule.priority), rule.id);
    assert.ok(rule.fix, `${rule.id} has no fix text`);
  }
});

test('signals: statistics, author and editorial detection', () => {
  assert.deepEqual(findStatistics('Sales grew 45% to $2.5 million; 1 in 5 buyers returned. Founded in 1999.'), ['45%', '$2.5 million', '1 in 5']);
  const page = makePage(ARTICLE_HTML, 'https://example.com/blog/marathon-training');
  assert.equal(findAuthor(page).name, 'Jane Runner');
  assert.ok(isEditorial(page));
  assert.ok(!isEditorial(makePage(ARTICLE_HTML, 'https://example.com/')), 'the home page is never editorial');

  const byline = makePage('<html><body><main><p>By Maria Lopez · March 2026</p></main></body></html>', 'https://example.com/a');
  assert.equal(findAuthor(byline).name, 'Maria Lopez');
});

test('a sourced, dated, data-rich article passes the GEO page checks', () => {
  const analysis = analyzePageGeo(makePage(ARTICLE_HTML, 'https://example.com/blog/marathon-training'), { now: NOW });
  for (const id of ['author-present', 'publish-date', 'freshness', 'statistics', 'citations', 'quotations', 'content-depth', 'structured-sections', 'summary-tldr']) {
    assert.equal(statusOf(analysis, id), 'pass', id);
  }
  assert.equal(analysis.score, 100);
  assert.deepEqual(analysis.signals.authoritativeSources.sort(), ['cdc.gov', 'nature.com']);
  assert.equal(analysis.signals.published, '2026-03-01');
});

test('an old, unsourced article without an author fails the GEO checks', () => {
  const analysis = analyzePageGeo(makePage(THIN_HTML, 'https://example.com/news/old-news'), { now: NOW });
  assert.equal(statusOf(analysis, 'author-present'), 'fail');
  assert.equal(statusOf(analysis, 'freshness'), 'fail');
  assert.equal(statusOf(analysis, 'statistics'), 'fail');
  assert.equal(statusOf(analysis, 'citations'), 'fail', 'social links are not citations');
  assert.equal(statusOf(analysis, 'content-depth'), 'warn');
  assert.equal(statusOf(analysis, 'structured-sections'), 'fail');
  assert.ok(analysis.score < 30, `score ${analysis.score}`);
});

test('national government and academic domains count as authoritative, not just US and UK ones', () => {
  // `irdai.gov.in` is the regulator every page on an Indian insurance site cites. The old suffix list
  // had `.gov.uk` and `.gov.au` but nothing for India, so those citations scored as ordinary links.
  for (const host of ['irdai.gov.in', 'iitb.ac.in', 'icmr.res.in', 'mhlw.go.jp', 'gob.mx', 'service.gouv.fr', 'nhs.uk', 'gc.ca']) {
    assert.equal(isAuthoritativeHost(host), true, host);
  }
  for (const host of ['tataaig.com', 'policybazaar.com', 'joinditto.in', 'example.co.in', 'govinda.com', 'education.net']) {
    assert.equal(isAuthoritativeHost(host), false, host);
  }
});

test('a page citing one unrecognized source is not reported as citing nothing', () => {
  const html = ARTICLE_HTML.replace(
    '</body>',
    '<p>See <a href="https://someblog.example.net/a">a write-up</a>.</p></body>',
  ).replace(/<a href="https:\/\/(www\.)?(cdc\.gov|nature\.com)[^"]*"[^>]*>[^<]*<\/a>/g, '');

  const analysis = analyzePageGeo(makePage(html, 'https://example.com/blog/x'), { now: NOW });
  const citations = analysis.issues.find((issue) => issue.ruleId === 'citations');
  assert.equal(citations?.status, 'warn', 'one unrecognized source is a warning, not a failure');
  assert.match(citations.message, /someblog\.example\.net/, 'and the message names what it did cite');
});

test('freshness between one and two years is a warning; no date is not double-penalized', () => {
  const html = ARTICLE_HTML.replace('2026-03-01T08:00:00Z', '2025-03-01T08:00:00Z');
  assert.equal(statusOf(analyzePageGeo(makePage(html, 'https://example.com/blog/m'), { now: NOW }), 'freshness'), 'warn');
  const undated = analyzePageGeo(makePage('<html><body><p>Hello</p></body></html>', 'https://example.com/'), { now: NOW });
  assert.equal(statusOf(undated, 'freshness'), 'na');
  assert.equal(statusOf(undated, 'publish-date'), 'na');
});

test('AI crawler check separates search bots from training bots', () => {
  const allowed = checkAiCrawlers('https://example.com/', robotsParser('https://example.com/robots.txt', 'User-agent: *\nAllow: /'));
  assert.deepEqual(allowed.blocked, []);

  const training = checkAiCrawlers('https://example.com/', robotsParser('https://example.com/robots.txt', 'User-agent: GPTBot\nDisallow: /\n\nUser-agent: CCBot\nDisallow: /'));
  assert.deepEqual(training.blocked, ['GPTBot', 'CCBot']);

  const everything = checkAiCrawlers('https://example.com/', robotsParser('https://example.com/robots.txt', 'User-agent: *\nDisallow: /'));
  assert.equal(everything.blocked.length, everything.bots.length);

  assert.equal(checkAiCrawlers('https://example.com/', null).checked, false);
});

test('site GEO rules: AI crawlers, llms.txt, entity and about/contact pages', () => {
  const home = makePage(`<html><head>${ORG}</head><body>${ARTICLE_HTML}</body></html>`, 'https://example.com/');
  const run = (checks, pages = [home]) => analyzeSiteGeo({ pages, siteChecks: checks, options: {} }, { now: NOW });
  const site = (analysis, id) => statusOf(analysis, id);

  const good = run(siteChecks(null));
  assert.equal(site(good, 'ai-crawlers-allowed'), 'pass');
  assert.equal(site(good, 'llms-txt'), 'pass');
  assert.equal(site(good, 'entity-clarity'), 'pass');
  assert.equal(site(good, 'about-contact-pages'), 'pass');

  assert.equal(site(run(siteChecks('User-agent: GPTBot\nDisallow: /')), 'ai-crawlers-allowed'), 'warn');
  assert.equal(site(run(siteChecks('User-agent: PerplexityBot\nDisallow: /')), 'ai-crawlers-allowed'), 'fail');
  assert.equal(site(run(siteChecks(null, { llms: false })), 'llms-txt'), 'fail');

  const bare = run(siteChecks(null), [makePage(THIN_HTML, 'https://example.com/')]);
  assert.equal(site(bare, 'entity-clarity'), 'fail');
  assert.equal(site(bare, 'about-contact-pages'), 'fail');
  assert.equal(site(run(undefined), 'llms-txt'), 'na', 'crawls without the check are not penalized');
});

test('runAnalysis produces SEO, AEO and GEO scores and an overall average', () => {
  const pages = [makePage(ARTICLE_HTML, 'https://example.com/blog/marathon-training')];
  const analysis = runAnalysis({ pages, siteChecks: siteChecks(null), options: {} });
  for (const pillar of ['seo', 'aeo', 'geo']) {
    assert.equal(analysis[pillar].pillar, pillar);
    assert.ok(Number.isInteger(analysis[pillar].score), `${pillar} score`);
  }
  const summary = toAnalysisSummary(analysis);
  const expected = Math.round((analysis.seo.score + analysis.aeo.score + analysis.geo.score) / 3);
  assert.equal(summary.overall.score, expected);
  assert.deepEqual(Object.keys(summary), ['seo', 'aeo', 'geo', 'overall']);
  assert.equal(overallScore({ seo: { score: 80 }, aeo: { error: 'boom' } }).score, 80, 'failed pillars are left out');
});

test('prose like "collected by Acme Insurance" is not an author byline', () => {
  const page = (text) => makePage(`<html><body><main><p>${text}</p></main></body></html>`, 'https://example.com/privacy');
  assert.equal(findAuthor(page('This policy applies to information collected by Tommyandfurry Insurance Broking.')), null);
  assert.equal(findAuthor(page('Posted by Maria Lopez on 3 March')).name, 'Maria Lopez');
  assert.equal(findAuthor(page('Pricing guide By Maria Lopez · 5 min read')).name, 'Maria Lopez');
});
