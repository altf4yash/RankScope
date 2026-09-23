import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allIssues, buildDigest } from '../src/services/ai/digest.js';
import { buildFallbackInsights, isQuickWin } from '../src/services/ai/fallback.js';
import { AiProviderError, PROVIDERS } from '../src/services/ai/providers.js';

/** A job shaped like what `runAnalysis` leaves on a finished crawl, minus everything the AI never sees. */
const issue = (over = {}) => ({
  ruleId: 'title-length',
  pillar: 'seo',
  category: 'meta',
  priority: 'high',
  status: 'fail',
  scope: 'page',
  title: 'Title length',
  message: 'Affects 6 of 8 pages',
  fix: 'Keep the title between 30 and 60 characters.',
  value: 6,
  pageCount: 6,
  ...over,
});

const pillar = (name, score, issues) => ({
  pillar: name,
  score,
  grade: 'C',
  counts: { high: issues.filter((i) => i.priority === 'high').length, medium: 0, low: 0, total: issues.length },
  breakdown: { pageAverage: score, siteChecks: score },
  issues,
  passed: [{ ruleId: `${name}-ok`, category: 'meta', priority: 'low', title: 'Fine', message: 'ok' }],
  pagesAnalyzed: 2,
  pagesSkipped: 0,
  pages: [
    { pageId: '1', url: 'https://example.com/', score: score + 5, grade: 'B', counts: {}, issues: [], passed: [] },
    { pageId: '2', url: 'https://example.com/blog', score: score - 5, grade: 'D', counts: {}, issues: [], passed: [] },
  ],
});

const makeJob = () => ({
  id: 'job-1',
  url: 'https://example.com',
  options: { targetKeyword: 'widgets' },
  pages: [{ id: '1' }, { id: '2' }],
  siteChecks: {
    https: { usesHttps: true, validCertificate: true, hsts: false },
    robots: { exists: true },
    sitemap: { exists: false, urlCount: null },
    llmsTxt: { exists: false },
    aiCrawlers: {
      checked: true,
      blocked: ['GPTBot', 'PerplexityBot'],
      bots: [
        { agent: 'GPTBot', purpose: 'training', allowed: false },
        { agent: 'PerplexityBot', purpose: 'search', allowed: false },
        { agent: 'OAI-SearchBot', purpose: 'search', allowed: true },
      ],
    },
  },
  analysis: {
    seo: pillar('seo', 88, [issue()]),
    aeo: pillar('aeo', 18, [issue({ ruleId: 'faq-schema', pillar: 'aeo', category: 'schema', scope: 'site', pageCount: 0 })]),
    geo: pillar('geo', 41, [
      issue({ ruleId: 'author-byline', pillar: 'geo', category: 'authority', priority: 'medium' }),
      issue({ ruleId: 'tldr', pillar: 'geo', category: 'answers', priority: 'low', status: 'warn' }),
    ]),
  },
});

test('digest carries scores, capped issues and site facts but no page content', () => {
  const digest = buildDigest(makeJob());

  assert.equal(digest.site.url, 'https://example.com');
  assert.equal(digest.site.targetKeyword, 'widgets');
  assert.deepEqual(digest.scores, { seo: 88, aeo: 18, geo: 41, overall: 49 });
  assert.equal(digest.pillars.seo.issues.length, 1);
  assert.equal(digest.pillars.geo.issues.length, 2);

  // Only search bots being blocked is the actionable half of the AI-crawler check
  assert.deepEqual(digest.site.checks.blockedSearchBots, ['PerplexityBot']);
  assert.deepEqual(digest.site.checks.blockedAiCrawlers, ['GPTBot', 'PerplexityBot']);
  assert.equal(digest.site.checks.sitemap, false);
  assert.equal(digest.site.checks.usesHttps, true);

  // The weakest page is surfaced by name so recommendations can point at a real URL
  assert.equal(digest.weakestPages[0].url, 'https://example.com/blog');

  // Nothing resembling raw HTML or page text made it in
  const serialized = JSON.stringify(digest);
  assert.ok(!serialized.includes('<'), 'digest must not carry markup');
});

test('digest reports a failed pillar instead of dropping it', () => {
  const job = makeJob();
  job.analysis.aeo = { pillar: 'aeo', error: 'boom' };
  const digest = buildDigest(job);
  assert.deepEqual(digest.pillars.aeo, { error: 'boom' });
  assert.equal(digest.scores.aeo, null);
});

test('digest caps issues per pillar and records how many were dropped', () => {
  const job = makeJob();
  job.analysis.seo.issues = Array.from({ length: 20 }, (_, i) => issue({ ruleId: `rule-${i}` }));
  const digest = buildDigest(job);
  assert.equal(digest.pillars.seo.issues.length, 8);
  assert.equal(digest.pillars.seo.omittedIssues, 12);
});

test('fallback produces a full payload with no API key and no AI call', () => {
  const insights = buildFallbackInsights(makeJob());

  assert.equal(insights.source, 'fallback');
  assert.equal(insights.model, null);
  assert.deepEqual(insights.scores, { seo: 88, aeo: 18, geo: 41, overall: 49 });
  assert.equal(insights.recommendations.length, 4);
  assert.ok(insights.summary.includes('example.com'));
  assert.ok(insights.summary.includes('49/100'));
  // AEO is the weakest pillar at 18, so the summary must say so
  assert.ok(insights.summary.includes('AEO is the weakest'), insights.summary);

  // Every recommendation lands in exactly one of the two lists
  assert.equal(insights.quickWins.length + insights.strategic.length, insights.recommendations.length);
});

test('quick wins are low-effort work that still matters', () => {
  const insights = buildFallbackInsights(makeJob());

  // meta/high → low effort, high impact
  const titleRec = insights.recommendations.find((rec) => rec.ruleId === 'title-length');
  assert.equal(titleRec.effort, 'low');
  assert.equal(titleRec.impact, 'high');
  assert.ok(isQuickWin(titleRec));
  assert.ok(insights.quickWins.includes(titleRec));

  // schema/high → real markup work, so not a quick win despite the priority
  const schemaRec = insights.recommendations.find((rec) => rec.ruleId === 'faq-schema');
  assert.equal(schemaRec.effort, 'medium');
  assert.ok(!isQuickWin(schemaRec));
  assert.ok(insights.strategic.includes(schemaRec));

  // answers/low → neither low effort nor high impact
  const tldrRec = insights.recommendations.find((rec) => rec.ruleId === 'tldr');
  assert.equal(tldrRec.impact, 'low');
  assert.ok(!isQuickWin(tldrRec));
});

test('recommendations are ordered by impact, then effort', () => {
  const insights = buildFallbackInsights(makeJob());
  const rank = insights.recommendations.map((rec) => `${rec.impact}/${rec.effort}`);
  assert.deepEqual(rank[0], 'high/low');
  assert.equal(rank.at(-1), 'low/high');
});

test('site-scope issues say so in the reason instead of counting pages', () => {
  const insights = buildFallbackInsights(makeJob());
  const siteRec = insights.recommendations.find((rec) => rec.ruleId === 'faq-schema');
  assert.ok(siteRec.why.includes('site-wide'), siteRec.why);

  const pageRec = insights.recommendations.find((rec) => rec.ruleId === 'title-length');
  assert.ok(pageRec.why.includes('affects 6 pages'), pageRec.why);
});

test('fallback survives a job with no issues at all', () => {
  const job = makeJob();
  for (const name of ['seo', 'aeo', 'geo']) job.analysis[name].issues = [];
  const insights = buildFallbackInsights(job);
  assert.deepEqual(insights.recommendations, []);
  assert.deepEqual(insights.quickWins, []);
  assert.ok(insights.summary.includes('No issues were found'));
});

test('fallback merges a reason when it stands in for a failed AI call', () => {
  const insights = buildFallbackInsights(makeJob(), { reason: 'planner: 503 high demand' });
  assert.equal(insights.source, 'fallback');
  assert.equal(insights.reason, 'planner: 503 high demand');
});

test('allIssues flattens every pillar in priority order', () => {
  const issues = allIssues(makeJob().analysis);
  assert.equal(issues.length, 4);
  assert.deepEqual([...new Set(issues.map((i) => i.pillar))], ['seo', 'aeo', 'geo']);
  assert.deepEqual(allIssues(null), []);
});

test('every provider adapter exists and reports retryability', () => {
  assert.deepEqual(Object.keys(PROVIDERS), ['gemini', 'anthropic', 'openai', 'perplexity']);
  for (const provider of Object.values(PROVIDERS)) assert.equal(typeof provider.generate, 'function');

  assert.equal(new AiProviderError('x', { status: 503, retryable: true }).retryable, true);
  assert.equal(new AiProviderError('x').retryable, false);
});

test('a daily quota 429 is not retryable, however short its retryDelay hint', () => {
  // Gemini answers a used-up daily quota with retryDelay: 13s, which cannot possibly help:
  // waiting it out changes nothing and each retry spends another of the 20 requests/day.
  const daily = new AiProviderError('429 quota', { status: 429, retryable: false, retryAfterMs: 13000, quotaScope: 'day' });
  assert.equal(daily.retryable, false);
  assert.equal(daily.quotaScope, 'day');

  const perMinute = new AiProviderError('429 quota', { status: 429, retryable: true, retryAfterMs: 13000, quotaScope: 'minute' });
  assert.equal(perMinute.retryable, true);
});
