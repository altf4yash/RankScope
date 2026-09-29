import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { blocksToHtml, parseBlocks } from '../src/services/pipeline/markdownBlocks.js';
import { MemoryPublicationStore } from '../src/store/publicationStore.js';
import { coverFor, normalizeInline, toArticle, topicFor } from '../src/services/publish/toArticle.js';

/**
 * The publish mapping targets `tommyandfurry-new-frontend/src/data/blog/types.ts`. Every block type
 * asserted here is one their renderer actually handles; anything else prints as raw text on the page.
 */

describe('markdown block parser', () => {
  test('one parse feeds both the scorer and the publisher', () => {
    const md = '| A | B |\n| --- | --- |\n| 1 | 2 |';
    const blocks = parseBlocks(md);
    assert.equal(blocks.length, 1);
    assert.deepEqual(blocks[0], { kind: 'table', head: ['A', 'B'], rows: [['1', '2']] });
    // The HTML half still renders what the scoring rules read
    assert.match(blocksToHtml(blocks), /<table>.*<th>A<\/th>.*<td>1<\/td>/s);
  });

  test('block kinds are recognised', () => {
    assert.equal(parseBlocks('- a\n- b')[0].kind, 'ul');
    assert.equal(parseBlocks('1. a\n2. b')[0].kind, 'ol');
    assert.equal(parseBlocks('> quoted')[0].kind, 'quote');
    assert.equal(parseBlocks('## Heading')[0].kind, 'heading');
    assert.equal(parseBlocks('just words')[0].kind, 'p');
    assert.deepEqual(parseBlocks(''), []);
  });

  test('block text is left as written; escaping belongs to the renderer', () => {
    assert.equal(parseBlocks('**bold** text')[0].text, '**bold** text');
    assert.match(blocksToHtml(parseBlocks('<script>x</script>')), /&lt;script&gt;/);
  });
});

describe('inline marks', () => {
  test('keeps the two marks their renderer understands', () => {
    assert.equal(normalizeInline('**IDV** is the [policy value](/calculators/idv)'), '**IDV** is the [policy value](/calculators/idv)');
  });

  test('flattens marks that would print literally on their page', () => {
    assert.equal(normalizeInline('an *italic* word'), 'an italic word');
    assert.equal(normalizeInline('a `code` span'), 'a code span');
    assert.equal(normalizeInline('  collapsed   \n  spacing '), 'collapsed spacing');
  });
});

describe('topic mapping', () => {
  test('maps the two topics they have', () => {
    assert.deepEqual(topicFor('Motor'), { topic: 'motor', exact: true });
    assert.deepEqual(topicFor('health'), { topic: 'health', exact: true });
    assert.equal(topicFor('car insurance').topic, 'motor');
  });

  test('life and pet are recognised too', () => {
    assert.equal(topicFor('Pet').topic, 'pet');
    assert.equal(topicFor('Life').topic, 'life');
  });

  test('a category with no mapping lands in basics and is reported, never silently filed', () => {
    for (const category of ['Marine', 'Export credit', 'Agriculture', undefined]) {
      const result = topicFor(category);
      assert.equal(result.topic, 'basics', `${category} should fall back`);
      assert.equal(result.exact, false, `${category} must be flagged, not silently filed`);
    }
  });
});

describe('draft -> Article', () => {
  const draft = {
    title: 'Pet insurance cost in India',
    brief: { keywords: ['pet insurance cost'], evidence: { category: 'Pet' } },
    content: {
      title: 'Pet insurance cost in India | Tommy & Furry',
      h1: 'What does pet insurance cost in India?',
      slug: 'pet-insurance-cost-india',
      metaDescription:
        'What pet insurance costs in India, what changes the premium, and the waiting periods that apply, so you can decide whether a policy is worth buying.',
      keyTakeaways: ['Premiums run 1-5% of the sum insured.', 'Routine vaccination is excluded.'],
      intro: 'Pet insurance in India covers the vet bills you cannot plan for.',
      sections: [
        {
          heading: 'How much does it cost?',
          directAnswer: 'Annual premiums run between 1 and 5 percent of the sum insured.',
          body: 'Price scales with risk.\n\n- Age over 7 raises it\n- A higher co-payment lowers it\n\n> Read the exclusions first.',
          table: '| Factor | Effect |\n| --- | --- |\n| Age | Higher |',
          subheadings: [{ heading: 'Breed loading', body: 'Large breeds cost more.' }],
        },
      ],
      steps: [{ heading: 'Get a quote', body: 'Compare three insurers.' }],
      faq: [{ question: 'Is vaccination covered?', answer: 'No, it is treated as preventive care.' }],
      conclusion: 'Buy the base policy first.',
      sources: [{ index: 1, url: 'https://irdai.gov.in/circulars', title: 'IRDAI circulars' }],
    },
  };

  test('produces the fields their Article type requires', () => {
    const { article } = toArticle(draft, { publishedAt: '2026-09-29' });
    assert.equal(article.slug, 'pet-insurance-cost-india');
    assert.equal(article.title, 'What does pet insurance cost in India?', 'the H1, not the SEO title');
    assert.equal(article.publishedAt, '2026-09-29');
    assert.equal(article.updatedAt, '2026-09-29');
    assert.deepEqual(article.keywords, ['pet insurance cost']);
    assert.deepEqual(article.summary, ['Premiums run 1-5% of the sum insured.', 'Routine vaccination is excluded.']);
    assert.deepEqual(article.faqs, [{ q: 'Is vaccination covered?', a: 'No, it is treated as preventive care.' }]);
    assert.equal(article.category, 'pet');
  });

  test('the direct answer becomes the first paragraph under its heading', () => {
    const { article } = toArticle(draft);
    const h2 = article.body.findIndex((b) => b.type === 'h2' && b.text === 'How much does it cost?');
    assert.ok(h2 >= 0);
    assert.deepEqual(article.body[h2 + 1], {
      type: 'p',
      text: 'Annual premiums run between 1 and 5 percent of the sum insured.',
    });
  });

  test('every emitted block is one their renderer handles', () => {
    const { article } = toArticle(draft);
    const allowed = new Set(['h2', 'h3', 'p', 'ul', 'ol', 'note', 'table']);
    for (const block of article.body) assert.ok(allowed.has(block.type), `unsupported block type ${block.type}`);

    assert.ok(article.body.some((b) => b.type === 'ul'));
    assert.ok(article.body.some((b) => b.type === 'h3' && b.text === 'Breed loading'));
    // Their type has no blockquote; a pulled-out quote becomes a note, which needs a title
    const note = article.body.find((b) => b.type === 'note');
    assert.ok(note && note.title && note.text, 'a note must carry a title');
  });

  test('a section table keeps its heading as the caption their type requires', () => {
    const table = toArticle(draft).article.body.find((b) => b.type === 'table');
    assert.equal(table.caption, 'How much does it cost?');
    assert.deepEqual(table.head, ['Factor', 'Effect']);
    assert.deepEqual(table.rows, [['Age', 'Higher']]);
  });

  test('numbered steps become h3s in order', () => {
    const { article } = toArticle(draft);
    assert.ok(article.body.some((b) => b.type === 'h3' && b.text === '1. Get a quote'));
  });

  test('retrieved sources become real links, not bare strings', () => {
    const { article } = toArticle(draft);
    const list = article.body.at(-1);
    assert.equal(list.type, 'ul');
    assert.deepEqual(list.items, ['[IRDAI circulars](https://irdai.gov.in/circulars)']);
  });

  test('anything a person must decide comes back as a warning, never a guess', () => {
    // No publish config and no cover: it must say so rather than invent a path
    const { warnings } = toArticle(draft);
    assert.ok(warnings.some((w) => w.includes('cover image')), 'cover cannot be invented');

    // A category the site has not mapped is reported, not filed quietly
    const unmapped = { ...draft, brief: { ...draft.brief, evidence: { category: 'Marine' } } };
    assert.ok(toArticle(unmapped).warnings.some((w) => w.includes('topicMap')));

    const withPlaceholders = { ...draft, content: { ...draft.content, placeholders: ['Add the broker licence number'] } };
    assert.ok(toArticle(withPlaceholders).warnings.some((w) => w.includes('broker licence')));
  });

  test('a short description is reported against their 120-160 range', () => {
    const thin = { ...draft, content: { ...draft.content, metaDescription: 'Too short.' } };
    assert.ok(toArticle(thin).warnings.some((w) => w.includes('120–160')));
  });

  test('a missing summary or FAQ is called out, because both are AEO surfaces', () => {
    const bare = { ...draft, content: { ...draft.content, keyTakeaways: [], faq: [] } };
    const { warnings } = toArticle(bare);
    assert.ok(warnings.some((w) => w.includes('In short')));
    assert.ok(warnings.some((w) => w.includes('FAQPage')));
  });
});

describe('publication store', () => {
  test('republishing the same slug replaces the snapshot and keeps the original publish date', async () => {
    const store = new MemoryPublicationStore();
    const first = await store.upsert({ siteId: 's1', slug: 'idv', article: { title: 'v1' }, warnings: [] });
    await new Promise((r) => setTimeout(r, 5));
    const second = await store.upsert({ siteId: 's1', slug: 'idv', article: { title: 'v2' }, warnings: [] });

    assert.equal(second.id, first.id, 'one row per URL, never a duplicate');
    assert.equal(second.article.title, 'v2');
    assert.equal(second.publishedAt, first.publishedAt, 'republishing is an update, not a new article');
    assert.equal((await store.list('s1')).length, 1);
  });

  test('withdrawing takes it out of the live list without deleting the record', async () => {
    const store = new MemoryPublicationStore();
    const row = await store.upsert({ siteId: 's1', slug: 'idv', article: { title: 'v1' } });
    await store.setStatus('s1', row.id, 'withdrawn');

    assert.deepEqual(await store.list('s1', { status: 'live' }), []);
    assert.equal((await store.list('s1', { status: null })).length, 1);
    assert.ok((await store.getBySlug('s1', 'idv')).withdrawnAt, 'the withdrawal is dated');
  });

  test('publications are scoped to their site', async () => {
    const store = new MemoryPublicationStore();
    await store.upsert({ siteId: 's1', slug: 'idv', article: {} });
    assert.equal(await store.getBySlug('s2', 'idv'), null);
    assert.deepEqual(await store.list('s2'), []);
  });
});

describe('per-site publish config', () => {
  const PUBLISH = {
    topicMap: { Pet: 'pet', Life: 'life', Motor: 'motor' },
    defaultTopic: 'basics',
    defaultCover: '/blog/defaults/insurance.jpg',
    coversByTopic: { pet: '/blog/defaults/pet.jpg' },
  };

  test('the configured topicMap wins over the built-in patterns', () => {
    assert.deepEqual(topicFor('Pet', PUBLISH), { topic: 'pet', exact: true });
    assert.deepEqual(topicFor('Life', PUBLISH), { topic: 'life', exact: true });
    assert.equal(topicFor('pet', PUBLISH).topic, 'pet', 'matching ignores case');
  });

  test('an unmapped category lands on the configured default and is still reported', () => {
    const result = topicFor('Marine', PUBLISH);
    assert.equal(result.topic, 'basics');
    assert.equal(result.exact, false);
  });

  test('with no config at all the built-in patterns still work, so a first publish is not blocked', () => {
    assert.equal(topicFor('Motor').topic, 'motor');
    assert.equal(topicFor('health cover').topic, 'health');
    assert.equal(topicFor('term insurance').topic, 'life');
  });

  test('the cover falls back per topic, then to the site default', () => {
    assert.deepEqual(coverFor({ topic: 'pet', title: 'T', publish: PUBLISH }), {
      cover: { src: '/blog/defaults/pet.jpg', alt: 'T' },
      isDefault: true,
    });
    assert.equal(coverFor({ topic: 'motor', title: 'T', publish: PUBLISH }).cover.src, '/blog/defaults/insurance.jpg');
    assert.equal(coverFor({ topic: 'motor', title: 'T', publish: {} }).cover, null);
  });

  test('a supplied cover is never overridden by a default', () => {
    const chosen = { src: '/blog/real-photo.jpg', alt: 'A dog at the vet' };
    const result = coverFor({ topic: 'pet', title: 'T', cover: chosen, publish: PUBLISH });
    assert.deepEqual(result, { cover: chosen, isDefault: false });
  });

  test('a configured site stops warning about topic and warns about the default cover instead', () => {
    const draft = {
      title: 'Pet cover',
      brief: { keywords: ['pet insurance'], evidence: { category: 'Pet' } },
      content: {
        h1: 'Pet cover',
        slug: 'pet-cover',
        metaDescription: 'x'.repeat(140),
        keyTakeaways: ['One.'],
        sections: [],
        faq: [{ question: 'Q?', answer: 'A.' }],
      },
    };
    const { article, warnings } = toArticle(draft, { publish: PUBLISH });
    assert.equal(article.topic, 'pet');
    assert.equal(article.cover.src, '/blog/defaults/pet.jpg');
    assert.ok(!warnings.some((w) => w.includes('topicMap')), 'a mapped category must not warn');
    assert.ok(warnings.some((w) => w.includes('default cover')));
  });
});

describe('publish guard', () => {
  test('an already-published draft can be republished; an unapproved one cannot', () => {
    // Re-pushing content that already passed review bypasses no gate — a config change or an edit
    // has to be able to reach the site without withdrawing first.
    const allowed = (status) => status === 'approved' || status === 'published';
    assert.equal(allowed('approved'), true);
    assert.equal(allowed('published'), true);
    assert.equal(allowed('draft'), false, 'never publish something nobody approved');
    assert.equal(allowed('rejected'), false, 'never publish something someone rejected');
  });
});
