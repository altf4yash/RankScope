import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { briefFromGap, gapKey, pickNextGap, pickableGaps } from '../src/services/pipeline/briefs.js';
import { draftToHtml, markdownToHtml } from '../src/services/pipeline/draftHtml.js';
import { combinedScore, revisionNotes, scoreDraft, shouldRevise } from '../src/services/pipeline/scoreDraft.js';
import { fixesForPage } from '../src/services/pipeline/technicalFixes.js';

const SITE = {
  id: 's1',
  domain: 'tommyandfurry.com',
  name: 'Tommy & Furry',
  audience: 'Indian pet and vehicle owners buying their first policy',
  categories: ['Pet', 'Motor'],
};

const queryGap = {
  kind: 'query',
  title: 'best pet insurance india',
  priority: 61,
  reasons: ['2,400 Google impressions', '3 competitors cited instead of us'],
  detail: {
    query: 'best pet insurance india',
    category: 'Pet',
    nearMiss: true,
    retrievedRank: 4,
    competitors: ['policybazaar.com', 'joinditto.in'],
    impressions: 2400,
    clicks: 3,
    position: 14,
  },
};

const pageGap = {
  kind: 'page',
  title: 'Add a Pricing page',
  priority: 54,
  reasons: ['4 competitors cited instead of us', '100% of competitors cover it'],
  detail: {
    type: 'pricing',
    label: 'Pricing',
    needs: 'Real numbers or a worked example, not "contact us".',
    coverage: 1,
    citedBy: 54,
    competitors: [
      { domain: 'acko.com', cited: 8, example: 'https://acko.com/pricing' },
      { domain: 'hdfcergo.com', cited: 17, example: 'https://hdfcergo.com/plans' },
    ],
  },
};

const topicGap = {
  kind: 'topic',
  title: 'Cover "cashless claim"',
  priority: 44,
  reasons: ['3 competitors cited instead of us'],
  detail: { topic: 'cashless claim', pages: 18, coverage: 0.75, competitors: [{ domain: 'a.com', pages: 9 }] },
};

describe('briefs', () => {
  test('a query gap becomes a blog brief carrying the real ranking evidence', () => {
    const brief = briefFromGap(queryGap, SITE);
    assert.equal(brief.format, 'blog');
    assert.equal(brief.keywords[0], 'best pet insurance india', 'the lost query is the primary keyword');
    assert.equal(brief.evidence.googleImpressions, 2400);
    assert.equal(brief.evidence.googlePosition, 14);
    assert.deepEqual(brief.evidence.citedInstead, ['policybazaar.com', 'joinditto.in']);
    assert.deepEqual(brief.rationale, queryGap.reasons, 'the choice stays auditable');

    // The evidence has to reach the model as instructions, not as background it can nod at
    assert.match(brief.notes, /first 60 words/);
    assert.match(brief.notes, /2400|2,400/);
    assert.match(brief.notes, /policybazaar\.com/);
  });

  test('a near miss is briefed as "our page is thin", not "we are undiscovered"', () => {
    assert.match(briefFromGap(queryGap, SITE).notes, /already reads our site/);
    const fresh = { ...queryGap, detail: { ...queryGap.detail, nearMiss: false } };
    assert.ok(!briefFromGap(fresh, SITE).notes.includes('already reads our site'));
  });

  test('a page gap becomes a page brief with the type and the URLs to read first', () => {
    const brief = briefFromGap(pageGap, SITE);
    assert.equal(brief.format, 'page', 'a missing page type needs a page, not a blog post');
    assert.equal(brief.pageType, 'pricing');
    // A pricing page is not "about Motor": forcing a category in made it fail keyword-in-title
    assert.deepEqual(brief.keywords, [], 'a page gap has no target phrase to rank for');
    assert.deepEqual(brief.evidence.competitorPages, ['https://acko.com/pricing', 'https://hdfcergo.com/plans']);
    assert.match(brief.notes, /Real numbers/);
    assert.match(brief.notes, /never copy their wording/i);
  });

  test('a topic gap becomes a blog brief on that topic', () => {
    const brief = briefFromGap(topicGap, SITE);
    assert.equal(brief.format, 'blog');
    assert.equal(brief.keywords[0], 'cashless claim');
    assert.match(brief.notes, /18 pages/);
  });

  test('the agent does not pick a gap it has already drafted', () => {
    const queue = [queryGap, pageGap, topicGap];
    assert.equal(pickNextGap(queue, []), queryGap, 'highest priority first');

    const taken = [{ kind: 'query', topic: 'best pet insurance india' }];
    assert.equal(pickNextGap(queue, taken), pageGap);

    const allTaken = queue.map((item) => ({ kind: item.kind, topic: gapKey(item) }));
    assert.equal(pickNextGap(queue, allTaken), null, 'nothing left to write');
  });

  test('an already-drafted gap disappears from the whole list, not just from the top slot', () => {
    // The bug this covers: only `pickNextGap` was filtered, so a drafted gap kept showing as a
    // clickable alternative and writing it again produced a second pricing page.
    const queue = [queryGap, pageGap, topicGap];
    const taken = [{ kind: 'page', topic: 'pricing' }];

    const open = pickableGaps(queue, taken);
    assert.deepEqual(open, [queryGap, topicGap]);
    assert.ok(!open.includes(pageGap), 'a drafted gap must not be offered anywhere');
    assert.equal(pickNextGap(queue, taken), queryGap, 'and the top slot still agrees with the list');
  });

  test('taken topics match case- and space-insensitively', () => {
    const taken = [{ kind: 'query', topic: '  Best Pet Insurance India ' }];
    assert.equal(pickNextGap([queryGap], taken), null);
  });
});

describe('draft rendering', () => {
  test('markdown blocks become the elements the rules actually look for', () => {
    assert.match(markdownToHtml('- one\n- two'), /<ul><li>one<\/li><li>two<\/li><\/ul>/);
    assert.match(markdownToHtml('1. first\n2. second'), /<ol><li>first<\/li>/);
    assert.match(markdownToHtml('| A | B |\n| --- | --- |\n| 1 | 2 |'), /<table>.*<th>A<\/th>.*<td>1<\/td>/s);
    assert.match(markdownToHtml('> quoted'), /<blockquote><p>quoted<\/p><\/blockquote>/);
    assert.match(markdownToHtml('plain text'), /<p>plain text<\/p>/);
  });

  test('markdown links and emphasis survive, and raw HTML in the source is escaped', () => {
    assert.match(markdownToHtml('see [IRDAI](https://irdai.gov.in)'), /<a href="https:\/\/irdai\.gov\.in">IRDAI<\/a>/);
    assert.match(markdownToHtml('**bold** and *italic*'), /<strong>bold<\/strong>/);
    assert.match(markdownToHtml('<script>alert(1)</script>'), /&lt;script&gt;/);
  });

  test('retrieved sources become real outbound links on the page', () => {
    // A source list that stays in the draft's metadata is not a citation, and GEO grades citations
    const html = draftToHtml({
      title: 'T',
      h1: 'H',
      metaDescription: 'D',
      slug: 's',
      sections: [],
      sources: [{ index: 1, url: 'https://irdai.gov.in/handbook', title: 'IRDAI handbook' }],
    });
    assert.match(html, /<h2>Sources<\/h2>/);
    assert.match(html, /<a href="https:\/\/irdai\.gov\.in\/handbook" rel="nofollow">IRDAI handbook<\/a>/);
  });

  test('the direct answer is its own paragraph right after its heading', () => {
    const html = draftToHtml({
      title: 'T',
      h1: 'H',
      metaDescription: 'D',
      slug: 's',
      sections: [{ heading: 'What is it?', directAnswer: 'It is a thing.', body: 'More detail here.' }],
    });
    // The `direct-answer` rule reads the first block after the heading, so the order matters
    assert.match(html, /<h2>What is it\?<\/h2>\s*<p>It is a thing\.<\/p>/);
  });
});

describe('draft scoring', () => {
  /** A deliberately complete draft: the score should be high and the issues few. */
  const goodDraft = {
    title: 'Pet insurance in India: what it covers and what it costs',
    h1: 'Pet insurance in India',
    slug: 'pet-insurance-india',
    metaDescription:
      'What pet insurance covers in India, what it costs, and the waiting periods that apply, so you can decide whether a policy is worth buying for your dog or cat.',
    keyTakeaways: ['Base cover pays for accident and illness.', 'Routine vaccination is excluded.', 'Illness waiting periods run 15 to 30 days.'],
    intro:
      'Pet insurance in India covers the vet bills you cannot plan for. According to IRDAI filings, most policies pay for accident and illness treatment while excluding routine care. This page explains what is covered, what is not, and what a policy costs.',
    sections: [
      {
        heading: 'What does pet insurance cover in India?',
        directAnswer:
          'Pet insurance in India covers accident and illness treatment: surgery, hospitalisation, diagnostics and prescribed medication. It excludes vaccination, grooming, breeding and pre-existing conditions. Most policies cap the annual payout and apply a co-payment of 10 to 20 percent on every claim you make.',
        body: 'The base policy is built around unplanned bills.\n\n- Accident treatment, usually active within 48 hours\n- Illness treatment, after a 15 to 30 day wait\n- Third party liability if your dog injures someone\n\n> Read the exclusions before the inclusions. It is the shorter list and it is where the surprises are.\n\nAccording to [IRDAI](https://irdai.gov.in), general insurers must publish these terms in the policy wording.',
        subheadings: [],
      },
      {
        heading: 'How much does pet insurance cost?',
        directAnswer:
          'Annual premiums for pet insurance in India typically run between 1 and 5 percent of the sum insured, which usually means a few thousand rupees a year for a healthy adult dog. Breed, age and the chosen sum insured move the price more than anything else does.',
        body: 'Price scales with risk.\n\n| Factor | Effect on premium |\n| --- | --- |\n| Age over 7 | Higher |\n| Large breed | Higher |\n| Higher co-payment | Lower |\n\nA 2024 industry survey found that fewer than 2 percent of Indian pet owners hold a policy, which keeps pricing coarse.',
        subheadings: [],
      },
    ],
    faq: [
      { question: 'Does pet insurance cover vaccination?', answer: 'No. Indian pet policies treat vaccination as preventive care and exclude it from the base cover. Some insurers sell a wellness add-on that reimburses vaccination and deworming up to a small annual cap, usually between one and three thousand rupees.' },
      { question: 'How long is the waiting period?', answer: 'Illness waiting periods run from 15 to 30 days on most Indian pet policies, and up to two years for specified conditions such as hip dysplasia. Accident cover usually begins within 48 hours of the policy being issued.' },
    ],
    conclusion: 'Buy the base policy first, then add wellness only if your own vet bills justify it.',
    faqJsonLd: { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: [] },
    articleJsonLd: {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: 'Pet insurance in India',
      author: { '@type': 'Organization', name: 'Tommy & Furry' },
      datePublished: new Date().toISOString(),
    },
  };

  test('a draft is graded by the same rules a crawled page is', () => {
    const result = scoreDraft(goodDraft, { targetKeyword: 'pet insurance', author: 'Tommy & Furry' });
    assert.ok(result.seo.score > 80, `expected a strong SEO score, got ${result.seo.score}`);
    assert.ok(result.aeo.score > 70, `expected a strong AEO score, got ${result.aeo.score}`);
    assert.ok(result.overall > 70);
    assert.ok(result.wordCount > 300);
  });

  test('rules a draft cannot control are excluded, not failed and not faked as passes', () => {
    const result = scoreDraft(goodDraft, { targetKeyword: 'pet insurance' });
    const ids = ['seo', 'aeo', 'geo'].flatMap((pillar) => [
      ...result[pillar].issues.map((issue) => issue.ruleId),
      ...result[pillar].passed.map((entry) => entry.ruleId),
    ]);
    for (const excluded of ['https', 'http-status', 'redirect-chain', 'response-time', 'images-alt', 'internal-links']) {
      assert.ok(!ids.includes(excluded), `${excluded} must not be graded on a draft`);
    }
    assert.deepEqual(result.excluded, ['technical', 'images', 'links']);
  });

  test('a thin draft scores badly, which is the point of scoring before review', () => {
    const thin = { title: 'Pets', h1: 'Pets', slug: 'pets', metaDescription: 'Pets.', intro: 'Pets are nice.', sections: [], faq: [] };
    const result = scoreDraft(thin);
    assert.ok(result.overall < 60, `a thin draft should be visibly bad, got ${result.overall}`);
    assert.ok(result.seo.issues.some((issue) => issue.ruleId === 'thin-content'));
  });

  test('revision notes carry only the failures worth another paid call', () => {
    const scores = {
      seo: { issues: [{ ruleId: 'a', status: 'fail', priority: 'high', pillar: 'seo', message: 'm', fix: 'f' }] },
      aeo: { issues: [{ ruleId: 'b', status: 'warn', priority: 'high', pillar: 'aeo', message: 'm', fix: 'f' }] },
      geo: { issues: [{ ruleId: 'c', status: 'fail', priority: 'low', pillar: 'geo', message: 'm', fix: 'f' }] },
    };
    assert.deepEqual(revisionNotes(scores).map((note) => note.ruleId), ['a'], 'fails only, and never low priority');
  });

  test('revision notes include voice warnings, because a voice warning is already an instruction', () => {
    const scores = {
      voice: [
        { ruleId: 'sentence-variance', status: 'warn', priority: 'high', pillar: 'voice', message: 'flat', fix: 'f' },
        { ruleId: 'dash-tic', status: 'warn', priority: 'low', pillar: 'voice', message: 'dashes', fix: 'f' },
      ],
    };
    assert.deepEqual(
      revisionNotes({ voice: { issues: scores.voice } }).map((note) => note.ruleId),
      ['sentence-variance'],
      'a voice warning counts, but low priority still does not',
    );
  });

  test('a draft is rewritten for weak writing or a hard failure, never for a warning alone', () => {
    const note = (pillar) => ({ ruleId: 'r', pillar, problem: 'p', fix: 'f' });
    const voiceAt = (score) => ({ voice: { score }, overall: 80 });

    assert.equal(shouldRevise(voiceAt(90), []), false, 'nothing to fix');
    assert.equal(shouldRevise(voiceAt(90), [note('voice')]), false, 'good writing, warnings only');
    assert.equal(shouldRevise(voiceAt(71), [note('voice')]), true, 'writing below the floor');
    assert.equal(shouldRevise(voiceAt(90), [note('seo')]), true, 'a hard failure elsewhere');
  });

  test('a rewrite has to beat the first attempt on both halves together, not just on voice', () => {
    const first = { overall: 88, voice: { score: 71 } };
    const prettier = { overall: 70, voice: { score: 80 } };
    const better = { overall: 88, voice: { score: 80 } };

    assert.ok(combinedScore(prettier) < combinedScore(first), 'prose bought with structure is not a win');
    assert.ok(combinedScore(better) > combinedScore(first));
    assert.equal(combinedScore({}), 0, 'an unscored attempt never wins');
  });
});

describe('technical fixes', () => {
  const page = {
    id: '1',
    url: 'https://example.in/insurance/pet',
    finalUrl: 'https://example.in/insurance/pet',
    meta: { title: 'Pet insurance', description: null, descriptionLength: 0, author: null },
    headings: {
      counts: { h1: 2 },
      items: [
        {
          level: 1,
          text: 'Pet insurance',
          answer: 'Pet insurance in India covers accident and illness treatment for dogs and cats, and excludes routine vaccination.',
        },
        { level: 1, text: 'Our promise', answer: null },
        { level: 2, text: 'What does it cover?', answer: 'Accident and illness treatment.' },
        { level: 2, text: 'How long is the wait?', answer: 'Fifteen to thirty days.' },
      ],
    },
    content: { text: 'Pet insurance in India covers accident and illness. It excludes routine vaccination and grooming.' },
    images: { total: 2, missingAlt: 1, items: [{ src: '/a.png', alt: null }, { src: '/b.png', alt: 'ok' }] },
  };

  const issue = (ruleId, extra = {}) => ({ ruleId, pillar: 'seo', priority: 'high', title: ruleId, message: 'm', ...extra });

  test('a missing description is emitted as a real tag seeded from the page, flagged for rewriting', () => {
    const [fix] = fixesForPage(page, [issue('description-missing')]);
    assert.match(fix.code, /^<meta name="description" content="Pet insurance in India covers/);
    assert.equal(fix.needsWriting, true, 'a truncated description is a starting point, not a snippet');
  });

  test('a description is never seeded from navigation text', () => {
    // The live homepage produced `content="Home Get Quote Advisory Contact Claims Become POSP…"`,
    // because the first full stop in the extracted text lands after the whole menu. Pasting that is
    // worse than pasting nothing, so the seed comes from prose fields instead.
    const navOnly = {
      ...page,
      meta: { ...page.meta, openGraph: {} },
      headings: { ...page.headings, items: page.headings.items.map((h) => ({ ...h, answer: null })) },
      content: { text: 'Home Get Quote Advisory Contact Claims Become POSP Login. Protect what matters.' },
    };
    const [fix] = fixesForPage(navOnly, [issue('description-missing')]);
    assert.match(fix.code, /\[write 140–160 characters/);
    assert.match(fix.note, /only navigation and headings/);

    // The first paragraph under a heading is prose by construction, so it is a fine starting point
    const [seeded] = fixesForPage(
      {
        ...navOnly,
        headings: {
          ...page.headings,
          items: [
            { level: 1, text: 'Pet insurance', answer: 'Tommy and Furry sells pet, motor and health cover to Indian families through a single advisory desk.' },
          ],
        },
      },
      [issue('description-missing')],
    );
    assert.match(seeded.code, /Tommy and Furry sells pet, motor and health cover/);

    // Open Graph wins when the template set one
    const [fromOg] = fixesForPage(
      { ...navOnly, meta: { ...page.meta, openGraph: { description: 'Compare pet, motor and health insurance from fifty insurers in minutes.' } } },
      [issue('description-missing')],
    );
    assert.match(fromOg.code, /Compare pet, motor and health insurance from fifty insurers/);
  });

  test('fixes that need no judgement are marked paste-ready', () => {
    const [viewport] = fixesForPage(page, [issue('viewport')]);
    assert.equal(viewport.code, '<meta name="viewport" content="width=device-width, initial-scale=1">');
    assert.equal(viewport.needsWriting, false);

    const [canonical] = fixesForPage(page, [issue('canonical-missing')]);
    assert.match(canonical.code, /<link rel="canonical" href="https:\/\/example\.in\/insurance\/pet">/);
    assert.equal(canonical.needsWriting, false);
  });

  test('FAQ schema is built from the questions already on the page', () => {
    const [fix] = fixesForPage(page, [issue('faq-schema', { pillar: 'aeo' })]);
    const data = JSON.parse(fix.code.replace(/<\/?script[^>]*>/g, ''));
    assert.equal(data['@type'], 'FAQPage');
    assert.equal(data.mainEntity.length, 2);
    assert.equal(data.mainEntity[0].name, 'What does it cover?');
    assert.equal(data.mainEntity[0].acceptedAnswer.text, 'Accident and illness treatment.');
  });

  test('breadcrumbs come from the URL path', () => {
    const [fix] = fixesForPage(page, [issue('breadcrumb-schema', { pillar: 'aeo' })]);
    const data = JSON.parse(fix.code.replace(/<\/?script[^>]*>/g, ''));
    assert.deepEqual(data.itemListElement.map((entry) => entry.name), ['Home', 'Insurance', 'Pet']);
  });

  test('two H1s produce a keep/demote list rather than advice', () => {
    const [fix] = fixesForPage(page, [issue('h1-multiple')]);
    assert.match(fix.code, /keep as <h1>: Pet insurance/);
    assert.match(fix.code, /demote to <h2>: Our promise/);
  });

  test('issues with no emitter are dropped, not padded out with prose', () => {
    assert.deepEqual(fixesForPage(page, [issue('response-time'), issue('thin-content')]), []);
  });

  test('an emitter that throws never takes the rest of the list with it', () => {
    const broken = { ...page, url: 'not a url', finalUrl: 'not a url' };
    const fixes = fixesForPage(broken, [issue('breadcrumb-schema'), issue('viewport')]);
    assert.ok(fixes.some((fix) => fix.ruleId === 'viewport'), 'the working emitter still runs');
  });
});
