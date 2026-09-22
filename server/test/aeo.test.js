import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzePageAeo, analyzeSiteAeo } from '../src/services/analysis/aeo/aeoAnalyzer.js';
import { aeoPageRules } from '../src/services/analysis/aeo/rules.js';
import { aeoSiteRules } from '../src/services/analysis/aeo/siteRules.js';
import { isQuestion } from '../src/services/analysis/signals.js';
import { extractPageData } from '../src/services/crawler/extractor.js';

const words = (count, word = 'answer') => Array.from({ length: count }, (_, i) => `${word}${i}`).join(' ');

const jsonLd = (data) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;

const GOOD_HTML = `<!doctype html><html lang="en"><head>
  <title>How long do running shoes last? A complete guide</title>
  ${jsonLd({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Article', headline: 'Running shoes', speakable: { '@type': 'SpeakableSpecification', cssSelector: ['.summary'] } },
      { '@type': 'FAQPage', mainEntity: [{ '@type': 'Question', name: 'How long do running shoes last?' }] },
      { '@type': 'BreadcrumbList', itemListElement: [] },
      { '@type': 'Organization', name: 'Shoe Lab', sameAs: ['https://www.linkedin.com/company/shoelab'] },
    ],
  })}
</head><body><main><article>
  <h1>How long do running shoes last?</h1>
  <h2>How long do running shoes last?</h2>
  <p>${words(50)}</p>
  <h2>When should you replace running shoes?</h2>
  <p>${words(45)}</p>
  <h2>Does cushioning wear out first?</h2>
  <p>${words(55)}</p>
  <ul><li>Check the midsole</li><li>Track your miles</li></ul>
  <table><tr><th>Shoe</th><th>Miles</th></tr><tr><td>A</td><td>400</td></tr></table>
</article></main></body></html>`;

const BAD_HTML = `<html><head><title>Welcome</title>
  <script type="application/ld+json">{ "@type": "Thing", broken </script>
</head><body>
  <h1>Welcome to our site</h1>
  <h2>Our services</h2>
  <p>${words(150, 'long')}</p>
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
    headers: {},
    redirectChain: [],
    ...extractPageData(html, url),
    indexability: { indexable: true, reasons: [] },
    ...overrides,
  };
}

const statusOf = (analysis, ruleId) =>
  analysis.issues.find((i) => i.ruleId === ruleId)?.status ?? (analysis.passed.some((p) => p.ruleId === ruleId) ? 'pass' : 'na');

test('ships at least 10 AEO rules with unique ids, priorities and fixes', () => {
  const rules = [...aeoPageRules, ...aeoSiteRules];
  assert.ok(rules.length >= 10, `only ${rules.length} AEO rules`);
  assert.equal(new Set(rules.map((r) => r.id)).size, rules.length);
  for (const rule of rules) {
    assert.equal(rule.pillar, 'aeo');
    assert.ok(['high', 'medium', 'low'].includes(rule.priority), rule.id);
    assert.ok(rule.fix, `${rule.id} has no fix text`);
  }
});

test('isQuestion accepts wh-questions and ? endings, rejects labels', () => {
  assert.ok(isQuestion('How long do running shoes last?'));
  assert.ok(isQuestion('How to choose running shoes'));
  assert.ok(isQuestion('Does cushioning wear out first?'));
  assert.ok(!isQuestion('Do more with less'));
  assert.ok(!isQuestion('What we do'));
  assert.ok(!isQuestion('Our services'));
});

test('extractor records the paragraph that answers each heading', () => {
  const page = makePage(GOOD_HTML, 'https://example.com/blog/running-shoes');
  const h2 = page.headings.items.find((h) => h.tag === 'h2');
  assert.equal(h2.answerWords, 50);
  assert.ok(h2.answer.startsWith('answer0'));
  assert.equal(page.headings.items[0].answer, null, 'the H1 is directly followed by another heading');
});

test('a well-structured FAQ article passes the AEO checks', () => {
  const analysis = analyzePageAeo(makePage(GOOD_HTML, 'https://example.com/blog/running-shoes'));
  for (const id of ['schema-present', 'faq-schema', 'question-headings', 'direct-answer', 'lists-present', 'tables-present',
    'article-schema', 'breadcrumb-schema', 'speakable', 'concise-paragraphs', 'valid-jsonld', 'howto-schema']) {
    assert.equal(statusOf(analysis, id), id === 'howto-schema' ? 'na' : 'pass', id);
  }
  assert.equal(analysis.questions.length, 3);
  assert.ok(analysis.score >= 80, `score ${analysis.score}`);
});

test('a page without answers or schema fails the high-priority AEO checks', () => {
  const analysis = analyzePageAeo(makePage(BAD_HTML, 'https://example.com/'));
  assert.equal(statusOf(analysis, 'schema-present'), 'fail');
  assert.equal(statusOf(analysis, 'faq-schema'), 'fail');
  assert.equal(statusOf(analysis, 'question-headings'), 'fail');
  assert.equal(statusOf(analysis, 'direct-answer'), 'na', 'no question headings to answer');
  assert.equal(statusOf(analysis, 'valid-jsonld'), 'fail');
  assert.equal(statusOf(analysis, 'breadcrumb-schema'), 'na', 'home page');
  assert.equal(statusOf(analysis, 'concise-paragraphs'), 'fail');
  assert.ok(analysis.score < 40, `score ${analysis.score}`);
});

test('question content without FAQ schema is a warning, and long answers are flagged', () => {
  const html = `<html><body><h1>Guide</h1>
    <h2>What is a tempo run?</h2><p>${words(120)}</p>
    <h2>Why do tempo runs help?</h2><p>${words(130)}</p>
    <h2>How often should I run them?</h2><p>${words(10)}</p></body></html>`;
  const analysis = analyzePageAeo(makePage(html, 'https://example.com/guide'));
  assert.equal(statusOf(analysis, 'faq-schema'), 'warn');
  assert.equal(statusOf(analysis, 'direct-answer'), 'fail');
  assert.equal(statusOf(analysis, 'question-headings'), 'pass');
});

test('instructional pages need HowTo schema', () => {
  const html = `<html><head><title>How to lace running shoes</title></head><body><h1>How to lace running shoes</h1><ol><li>Loop</li></ol></body></html>`;
  assert.equal(statusOf(analyzePageAeo(makePage(html, 'https://example.com/lacing')), 'howto-schema'), 'fail');
});

test('site AEO report scores pages and checks Organization schema once', () => {
  const pages = [
    makePage(GOOD_HTML, 'https://example.com/blog/running-shoes'),
    makePage(BAD_HTML, 'https://example.com/', { id: '2' }),
  ];
  const aeo = analyzeSiteAeo({ pages, siteChecks: null, options: {} });
  assert.equal(aeo.pillar, 'aeo');
  assert.equal(aeo.pagesAnalyzed, 2);
  assert.ok(aeo.passed.some((p) => p.ruleId === 'organization-schema'));
  const faq = aeo.issues.find((i) => i.ruleId === 'faq-schema');
  assert.equal(faq.pageCount, 1);
  assert.equal(faq.pages[0].url, 'https://example.com/');

  const noOrg = analyzeSiteAeo({ pages: [pages[1]], siteChecks: null, options: {} });
  assert.equal(noOrg.issues.find((i) => i.ruleId === 'organization-schema')?.scope, 'site');
});

test('FAQ accordions: the answer <div> after a question heading counts as its answer', () => {
  const html = `<html><body><h2>FAQ</h2>
    <div class="item"><h3>What is AEO?</h3><div class="panel">${words(45)}</div></div>
    <div class="item"><button><h3>Is it free?</h3></button><div class="panel"><span>Yes.</span> ${words(9)}</div></div>
    <div class="item"><h3>Who is it for?</h3><div><h4>Nested heading</h4></div></div>
  </body></html>`;
  const items = makePage(html, 'https://example.com/faq').headings.items;
  const byText = (text) => items.find((h) => h.text === text);
  assert.equal(byText('What is AEO?').answerWords, 45);
  assert.equal(byText('Is it free?').answerWords, 10, 'wrapped heading: answer is the wrapper\'s next sibling');
  assert.equal(byText('Who is it for?').answer, null, 'a following block with headings is not an answer');
  assert.equal(statusOf(analyzePageAeo(makePage(html, 'https://example.com/faq')), 'direct-answer'), 'pass');
});
