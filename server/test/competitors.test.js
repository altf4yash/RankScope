import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { classifyDomain, mergeDiscovered, rankCompetitors } from '../src/services/competitors/discovery.js';
import { buildQueue, contentGap, keywordGap, pageGap, prioritize } from '../src/services/competitors/gaps.js';
import { buildProfile, classifyPage, extractTopics, hasFaqBlock } from '../src/services/competitors/profile.js';

/** A crawled page, with only the fields the profile reads. */
const page = (url, { title = '', headings = [], schema = [], words = 800 } = {}) => ({
  url,
  finalUrl: url,
  error: null,
  meta: { title },
  headings: { items: headings.map((text, i) => ({ level: i === 0 ? 1 : 2, text, answer: null, answerWords: 0 })) },
  content: { wordCount: words },
  schema: { types: schema, hasSchema: schema.length > 0 },
});

const check = (query, domains, { cited = false, retrieved = true, category = null } = {}) => ({
  status: 'ok',
  query,
  category,
  cited,
  retrieved,
  retrievedRank: retrieved ? 3 : null,
  domains,
});

describe('competitor discovery', () => {
  test('ranks by how many answers cite a domain, not by how often it is read', () => {
    const checks = [
      check('best pet insurance india', [
        { domain: 'policybazaar.com', citedRank: 1, retrievedRank: 1 },
        { domain: 'joinditto.in', citedRank: null, retrievedRank: 2 },
      ]),
      check('pet insurance claim process', [
        { domain: 'policybazaar.com', citedRank: 2, retrievedRank: 4 },
        { domain: 'joinditto.in', citedRank: null, retrievedRank: 1 },
      ]),
      check('cheapest pet cover', [{ domain: 'joinditto.in', citedRank: null, retrievedRank: 1 }]),
    ];

    const { rows, queries } = rankCompetitors(checks, { ourDomain: 'tommyandfurry.com' });
    assert.equal(queries, 3);
    assert.equal(rows[0].domain, 'policybazaar.com');
    assert.equal(rows[0].cited, 2);
    assert.equal(rows[0].bestCitedRank, 1);
    // Read every time, cited never: ranks below, and the distinction survives
    assert.equal(rows[1].domain, 'joinditto.in');
    assert.equal(rows[1].cited, 0);
    assert.equal(rows[1].retrieved, 3);
  });

  test('excludes our own domain and its subdomains', () => {
    const checks = [
      check('q', [
        { domain: 'tommyandfurry.com', citedRank: 1, retrievedRank: 1 },
        { domain: 'acme.in', citedRank: 2, retrievedRank: 2 },
      ]),
    ];
    const { rows } = rankCompetitors(checks, { ourDomain: 'insurance.tommyandfurry.com' });
    assert.deepEqual(rows.map((row) => row.domain), ['acme.in']);
  });

  test('classifies encyclopedias, forums and regulators as references', () => {
    assert.equal(classifyDomain('wikipedia.org'), 'reference');
    assert.equal(classifyDomain('irdai.gov.in'), 'reference');
    assert.equal(classifyDomain('reddit.com'), 'reference');
    assert.equal(classifyDomain('policybazaar.com'), 'competitor');
    assert.equal(classifyDomain('joinditto.in'), 'competitor');
  });

  test('merging refreshes stats but never overwrites a hand-set kind or status', () => {
    const ranked = [{ domain: 'a.com', cited: 5, retrieved: 9, bestCitedRank: 1, kind: 'competitor' }];
    const existing = [{ id: 'x1', domain: 'a.com', kind: 'reference', status: 'ignored', cited: 1 }];

    const [merged] = mergeDiscovered(ranked, existing);
    assert.equal(merged.id, 'x1');
    assert.equal(merged.cited, 5);
    assert.equal(merged.isNew, false);
    assert.ok(!('kind' in merged), 'kind is a human decision and must not be in the patch');
    assert.ok(!('status' in merged));
  });
});

describe('competitor profiles', () => {
  test('classifies page types by URL path and by title', () => {
    assert.deepEqual(classifyPage(page('https://a.com/faq')), ['faq']);
    assert.deepEqual(classifyPage(page('https://a.com/about-us')), ['about']);
    assert.ok(classifyPage(page('https://a.com/x', { title: 'Term vs whole life insurance' })).includes('comparison'));
    // A blog post that compares is both, and both count as coverage
    const both = classifyPage(page('https://a.com/blog/mediclaim-vs-health-insurance'));
    assert.ok(both.includes('blog') && both.includes('comparison'));
  });

  test('an FAQ block counts as FAQ coverage without an /faq URL', () => {
    const faqish = page('https://a.com/pet-cover', {
      headings: ['Pet cover', 'What does it cost?', 'Is my dog eligible?', 'How do I claim?'],
    });
    assert.equal(hasFaqBlock(faqish), true);
    assert.ok(classifyPage(faqish).includes('faq'));

    assert.equal(hasFaqBlock(page('https://a.com/x', { schema: ['FAQPage'] })), true);
    assert.equal(hasFaqBlock(page('https://a.com/x', { headings: ['One thing', 'Another?'] })), false);
  });

  test('topics rank by how many pages carry them, not by raw count', () => {
    const pages = [
      page('https://a.com/1', { title: 'Pet insurance india', headings: ['Pet insurance india', 'Claim process'] }),
      page('https://a.com/2', { title: 'Pet insurance cost', headings: ['Pet insurance india', 'Claim process'] }),
      page('https://a.com/3', { title: 'Dog vaccination', headings: ['Dog vaccination guide'] }),
    ];
    const topics = extractTopics(pages);
    assert.ok(topics.length, 'expected topics');
    assert.ok(topics.every((topic) => topic.phrase.split(' ').length >= 2), 'single words are not topics');
    assert.ok(topics[0].pages >= 2);
  });

  test('a profile summarizes types, schema and scores without keeping the pages', () => {
    const profile = buildProfile({
      pages: [
        page('https://a.com/faq', { title: 'FAQ', schema: ['FAQPage'] }),
        page('https://a.com/about', { title: 'About us', schema: ['Organization'] }),
        { url: 'https://a.com/dead', error: 'HTTP 500' },
      ],
      analysis: { seo: { score: 80 }, aeo: { score: 40 }, geo: { score: 60 } },
    });

    assert.equal(profile.pagesCrawled, 3);
    assert.equal(profile.pagesSucceeded, 2);
    assert.deepEqual(profile.pageTypes.map((entry) => entry.type).sort(), ['about', 'faq']);
    assert.equal(profile.schemaTypes.FAQPage, 1);
    assert.equal(profile.scores.seo, 80);
    assert.equal(profile.scores.overall, 60);
  });
});

describe('gap analysis', () => {
  const competitor = (domain, types, { cited = 0, topics = [], pagesSucceeded = 25 } = {}) => ({
    domain,
    cited,
    profile: {
      pagesSucceeded,
      pageTypes: types.map((type) => ({ type, label: type, count: 1, pages: [{ url: `https://${domain}/${type}` }] })),
      topics,
    },
  });

  test('a one-page JavaScript shell does not count as a crawled competitor', () => {
    // zurichkotak.com and icicilombard.com both crawled to a single page: counting them as competitors
    // that "have no pricing page" put Pricing at 67% when every competitor we can see has one
    const thin = { domain: 'shell.com', cited: 9, profile: { pagesSucceeded: 1, pageTypes: [], topics: [{ phrase: 'access denied', pages: 1 }] } };
    const real = (domain) => ({
      domain,
      cited: 3,
      profile: {
        pagesSucceeded: 25,
        pageTypes: [{ type: 'pricing', label: 'Pricing', count: 1, pages: [{ url: `https://${domain}/pricing` }] }],
        topics: [{ phrase: 'cashless claim', pages: 6 }],
      },
    });

    const gaps = pageGap({ pageTypes: [] }, [real('a.com'), real('b.com'), thin]);
    const pricing = gaps.find((gap) => gap.type === 'pricing');
    assert.equal(pricing.coverage, 1, 'both usable competitors have it, so coverage is 100%');
    assert.ok(!pricing.competitors.some((entry) => entry.domain === 'shell.com'));

    const topics = contentGap({ topics: [] }, [real('a.com'), real('b.com'), thin]);
    assert.ok(!topics.some((gap) => gap.topic === 'access denied'), 'an error page is not a content strategy');
  });

  test('navigation furniture and error pages are not topics', () => {
    const topics = [
      { phrase: 'quick links', pages: 29 },
      { phrase: 'access denied', pages: 4 },
      { phrase: 'read more about', pages: 11 },
      { phrase: 'sum insured', pages: 7 },
    ];
    const gaps = contentGap({ topics: [] }, [
      { domain: 'a.com', cited: 1, profile: { pagesSucceeded: 25, topics } },
      { domain: 'b.com', cited: 1, profile: { pagesSucceeded: 25, topics } },
    ]);
    assert.deepEqual(gaps.map((gap) => gap.topic), ['sum insured']);
  });

  test('a page gap needs at least two competitors to have it', () => {
    const ours = { pageTypes: [{ type: 'about' }] };
    const gaps = pageGap(ours, [
      competitor('a.com', ['faq', 'about', 'comparison'], { cited: 4 }),
      competitor('b.com', ['faq', 'about'], { cited: 2 }),
      competitor('c.com', ['about'], { cited: 1 }),
    ]);

    const types = gaps.map((gap) => gap.type);
    assert.ok(types.includes('faq'), 'two competitors have an FAQ and we do not');
    assert.ok(!types.includes('comparison'), 'one competitor alone is not a market signal');
    assert.ok(!types.includes('about'), 'we already have an About page');
    assert.equal(gaps[0].citedBy, 6);
    assert.ok(gaps[0].competitors[0].example, 'a URL to read before writing ours');
  });

  test('legal pages are never reported as an opportunity', () => {
    const gaps = pageGap({ pageTypes: [] }, [competitor('a.com', ['legal']), competitor('b.com', ['legal'])]);
    assert.ok(!gaps.some((gap) => gap.type === 'legal'));
  });

  test('a topic we cover under a longer phrase is not a gap', () => {
    const ours = { topics: [{ phrase: 'pet insurance claim' }] };
    const gaps = contentGap(ours, [
      competitor('a.com', [], { topics: [{ phrase: 'insurance claim', pages: 3 }, { phrase: 'dog vaccination', pages: 2 }] }),
      competitor('b.com', [], { topics: [{ phrase: 'insurance claim', pages: 1 }, { phrase: 'dog vaccination', pages: 4 }] }),
    ]);
    assert.deepEqual(gaps.map((gap) => gap.topic), ['dog vaccination']);
    assert.equal(gaps[0].pages, 6);
  });

  test('plural variants and contained phrases collapse into one topic', () => {
    const topics = [
      { phrase: 'insurance plan', pages: 4 },
      { phrase: 'insurance plans', pages: 9 },
      { phrase: 'health insurance plan', pages: 12 },
      { phrase: 'dog vaccination', pages: 3 },
    ];
    const gaps = contentGap({ topics: [] }, [
      competitor('a.com', [], { topics }),
      competitor('b.com', [], { topics }),
    ]);

    const names = gaps.map((gap) => gap.topic);
    assert.ok(names.includes('health insurance plan'));
    assert.ok(!names.includes('insurance plan'), '"insurance plan" sits inside the longer phrase');
    assert.ok(!names.includes('insurance plans'), 'and so does its plural');
    assert.ok(names.includes('dog vaccination'));
  });

  test('page-type and legal boilerplate are not subjects to write about', () => {
    const topics = [
      { phrase: 'frequently asked questions', pages: 20 },
      { phrase: 'privacy policy', pages: 8 },
      { phrase: 'grievance redressal', pages: 6 },
      { phrase: 'cashless claim', pages: 5 },
    ];
    const gaps = contentGap({ topics: [] }, [
      competitor('a.com', [], { topics }),
      competitor('b.com', [], { topics }),
    ]);
    assert.deepEqual(gaps.map((gap) => gap.topic), ['cashless claim']);
  });

  test('one competitor repeating a topic is still one competitor', () => {
    const gaps = contentGap({ topics: [] }, [
      competitor('a.com', [], { topics: [{ phrase: 'dog vaccination', pages: 5 }, { phrase: 'dog vaccinations', pages: 4 }] }),
    ]);
    assert.equal(gaps.length, 0, 'a single competitor is their strategy, not the market');
  });

  test('keyword gap keeps only questions a tracked competitor won', () => {
    const checks = [
      check('best pet insurance india', [
        { domain: 'policybazaar.com', citedRank: 1, retrievedRank: 1 },
        { domain: 'wikipedia.org', citedRank: 2, retrievedRank: 2 },
      ], { cited: false, retrieved: true }),
      check('we already win this', [{ domain: 'policybazaar.com', citedRank: 1, retrievedRank: 1 }], { cited: true }),
      check('nobody relevant cited', [{ domain: 'wikipedia.org', citedRank: 1, retrievedRank: 1 }], { cited: false }),
    ];
    const gsc = [{ query: 'best pet insurance india', impressions: 2400, clicks: 3, position: 14 }];

    const gaps = keywordGap(checks, gsc, new Set(['policybazaar.com']));
    assert.equal(gaps.length, 1);
    assert.equal(gaps[0].query, 'best pet insurance india');
    assert.deepEqual(gaps[0].competitors, ['policybazaar.com'], 'the reference domain is not a competitor');
    assert.equal(gaps[0].impressions, 2400);
    assert.equal(gaps[0].nearMiss, true);
    assert.deepEqual(gaps[0].evidence, ['citations', 'search-console']);
  });

  test('priority rewards real demand and says why', () => {
    const withData = prioritize({ impressions: 5000, competitors: 3, coverage: 0.8, totalCompetitors: 4 });
    const without = prioritize({ competitors: 1, coverage: 0.2, totalCompetitors: 4 });
    assert.ok(withData.priority > without.priority);
    assert.ok(withData.priority <= 100);
    assert.ok(withData.reasons.some((reason) => reason.includes('5,000')));
    assert.ok(withData.reasons.some((reason) => reason.includes('3 competitors')));
  });

  test('reach breaks ties between otherwise identical gaps', () => {
    const base = { competitors: 2, coverage: 1, totalCompetitors: 2 };
    const deep = prioritize({ ...base, reach: 35 });
    const shallow = prioritize({ ...base, reach: 2 });
    assert.ok(deep.priority > shallow.priority, 'a gap with more competitor material behind it ranks first');
  });

  test('the queue merges all three gap kinds into one ranked list', () => {
    const queue = buildQueue(
      {
        pages: [{ type: 'faq', label: 'FAQ', competitors: [{ domain: 'a.com' }, { domain: 'b.com' }], coverage: 1 }],
        content: [{ topic: 'dog vaccination', competitors: [{ domain: 'a.com' }], coverage: 0.5 }],
        keywords: [{ query: 'best pet insurance india', impressions: 9000, competitors: ['a.com', 'b.com'], nearMiss: true }],
      },
      { totalCompetitors: 2 },
    );

    assert.equal(queue.length, 3);
    assert.deepEqual([...queue].sort((a, b) => b.priority - a.priority), queue, 'sorted by priority');
    assert.equal(queue[0].kind, 'query', 'real impressions outrank a missing page type');
    assert.ok(queue.every((item) => item.title && item.reasons));
  });
});
