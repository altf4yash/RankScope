import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyFocus,
  categoriesIn,
  focusContext,
  focusNote,
  focusStanceOf,
  focusTerms,
  termsForCategory,
} from '../src/services/competitors/focus.js';
import { nextIndex, rankForCrawl } from '../src/services/crawler/crawler.js';
import { MemoryFocusStore, parseFocusInput } from '../src/store/focusStore.js';

const INSURER = { categories: ['Motor', 'Life', 'Health', 'Pet'] };
const petFocus = focusContext({ category: 'Pet' }, INSURER);

// The same feature on a site that sells nothing resembling insurance
const API_CO = { categories: ['KYC', 'Onboarding', 'Reporting'] };
const kycFocus = focusContext({ category: 'KYC' }, API_CO);

const gap = (title, extra = {}) => ({ kind: 'topic', title, detail: {}, priority: 50, reasons: [], ...extra });

describe('focus — vocabulary', () => {
  it('builds a category vocabulary from the label itself, so any site works', () => {
    assert.deepEqual(termsForCategory('Onboarding'), ['onboarding']);
    assert.ok(termsForCategory('Claims Reporting').includes('claims reporting'));
    assert.ok(termsForCategory('Claims Reporting').includes('reporting'));
  });

  it('drops words that would match everything on the site', () => {
    // A category called "Insurance plans" must not identify every page on an insurance site
    assert.deepEqual(termsForCategory('Insurance'), []);
    assert.deepEqual(termsForCategory('Insurance plans'), []);
  });

  it('adds known vocabulary for the categories we already run, and accepts site-supplied terms', () => {
    const terms = termsForCategory('Pet', {});
    for (const term of ['pet', 'dog', 'vet', 'kitten']) assert.ok(terms.includes(term), term);

    const custom = termsForCategory('Reporting', { reporting: ['dashboard', 'export'] });
    assert.ok(custom.includes('dashboard') && custom.includes('reporting'));
  });
});

describe('focus — placing a gap', () => {
  it('matches whole words only', () => {
    assert.deepEqual(categoriesIn('Choose a category for your claim', petFocus), []);
    assert.deepEqual(categoriesIn('Does my cat need cover?', petFocus), ['Pet']);
  });

  it('splits a gap three ways: on, off, and neither', () => {
    assert.equal(focusStanceOf('Pet insurance for senior dogs', petFocus), 'on');
    assert.equal(focusStanceOf('Best term life plans in India', petFocus), 'off');
    // The case a naive filter gets wrong: a pricing page is not off-focus, it is what the focus needs
    assert.equal(focusStanceOf('Add a Pricing page', petFocus), 'neutral');
  });

  it('keeps a gap on-focus even when it also mentions another category', () => {
    assert.equal(focusStanceOf('Pet cover vs health cover: what is different', petFocus), 'on');
  });

  it('works the same on a site with nothing to do with insurance', () => {
    assert.equal(focusStanceOf('How long does KYC verification take?', kycFocus), 'on');
    assert.equal(focusStanceOf('Onboarding a new merchant', kycFocus), 'off');
    assert.equal(focusStanceOf('Add a Pricing page', kycFocus), 'neutral');
  });

  it('matches a plural page against a singular category term', () => {
    // Terms come from category labels, which are written singular; pages are written plural
    const docs = focusContext({ category: 'Verification' }, { categories: ['Document collection', 'Verification', 'Lending'] });
    assert.equal(focusStanceOf('Collect documents from borrowers', docs), 'off', '"documents" must reach "document"');
    assert.equal(focusStanceOf('Verifications at scale', docs), 'on');
  });

  it('is a no-op when no focus is set', () => {
    assert.equal(focusContext(null, INSURER), null);
    assert.equal(focusStanceOf('anything at all', null), 'neutral');
  });
});

describe('focus — tilting the queue', () => {
  const queue = [
    gap('Best term insurance plans', { priority: 70 }),
    gap('Pet insurance for dogs', { priority: 60 }),
    gap('Add a Pricing page', { priority: 65, kind: 'page' }),
  ];

  it('lifts the focus category, halves other categories, and leaves neutral gaps alone', () => {
    const tilted = applyFocus(queue, petFocus);
    const byTitle = Object.fromEntries(tilted.map((item) => [item.title, item]));

    assert.equal(byTitle['Pet insurance for dogs'].priority, 80, 'on-focus is boosted');
    assert.equal(byTitle['Best term insurance plans'].priority, 35, 'another category is halved');
    assert.equal(byTitle['Add a Pricing page'].priority, 65, 'neutral is untouched');
    assert.equal(tilted[0].title, 'Pet insurance for dogs', 'and the order follows');
  });

  it('keeps the original priority and says what it did, so the tilt is arguable', () => {
    const [top] = applyFocus(queue, petFocus);
    assert.equal(top.basePriority, 60);
    assert.equal(top.focus, 'on');
    assert.match(top.reasons[0], /focus category \(Pet\)/);
  });

  it('drops nothing, so widening the focus later needs no re-crawl', () => {
    assert.equal(applyFocus(queue, petFocus).length, queue.length);
    const none = applyFocus(queue, null);
    assert.deepEqual(none.map((item) => item.priority), queue.map((item) => item.priority));
    assert.ok(none.every((item) => item.focus === 'neutral'));
  });
});

describe('focus — briefing', () => {
  it('tells the writer to lead with the focus, and says nothing on an off-focus page', () => {
    assert.match(focusNote('on', petFocus, 'Tommy & Furry'), /best page on the pet case/);
    assert.match(focusNote('neutral', petFocus, 'Tommy & Furry'), /lead with the pet case/);
    // Bending a motor page towards pet would produce a page about neither
    assert.equal(focusNote('off', petFocus, 'Tommy & Furry'), null);
    assert.equal(focusNote('on', null, 'Tommy & Furry'), null);
  });
});

describe('focus — steering a crawl', () => {
  const terms = focusTerms(petFocus);

  it('spends a capped crawl on the focus category first', () => {
    const urls = [
      'https://x.com/motor-insurance/car',
      'https://x.com/pet-insurance/dog-plans',
      'https://x.com/about',
      'https://x.com/pet-insurance/cat-plans',
    ];
    const ranked = rankForCrawl(urls, 'https://x.com/', (url) => terms.some((t) => url.includes(t)));
    assert.deepEqual(ranked.slice(0, 2), ['https://x.com/pet-insurance/dog-plans', 'https://x.com/pet-insurance/cat-plans']);
  });

  it('prefers a focused URL among equals but never digs deeper to find one', () => {
    const queue = [
      { url: 'https://x.com/about', depth: 1 },
      { url: 'https://x.com/pet-insurance', depth: 1 },
      { url: 'https://x.com/pet/deep', depth: 2 },
    ];
    const inFocus = (url) => url.includes('pet');
    assert.equal(nextIndex(queue, inFocus), 1, 'the focused URL at this depth');
    assert.equal(nextIndex([{ url: 'https://x.com/a', depth: 1 }, { url: 'https://x.com/pet', depth: 2 }], inFocus), 0,
      'never a deeper page just because it matches');
    assert.equal(nextIndex(queue, null), 0, 'plain BFS without a focus');
    assert.equal(nextIndex([], inFocus), -1);
  });
});

describe('focus — the store', () => {
  it('refuses a category the site does not sell', () => {
    assert.throws(() => parseFocusInput({ category: 'Marine' }, INSURER), /not one of this site's categories/);
    assert.throws(() => parseFocusInput({ category: 'Pet' }, { categories: [] }), /Add categories to the site/);
  });

  it('accepts the site\'s own spelling, case-insensitively, and clears on null', () => {
    assert.equal(parseFocusInput({ category: 'pet' }, INSURER).category, 'Pet');
    assert.equal(parseFocusInput({ category: null }, INSURER), null);
    assert.equal(parseFocusInput({}, INSURER), null);
  });

  it('keeps startedAt across a terms edit but resets it on a new category', async () => {
    // Real elapsed time between writes: all three land in the same millisecond otherwise, and the
    // test would pass whatever the store did
    const tick = () => new Promise((resolve) => setTimeout(resolve, 5));
    const store = new MemoryFocusStore();

    const first = await store.set('s1', { category: 'Pet', terms: {} });
    await tick();
    const edited = await store.set('s1', { category: 'Pet', terms: { pet: ['pawsome'] } });
    assert.equal(edited.startedAt, first.startedAt, 'editing terms is not a new run at the category');

    await tick();
    const moved = await store.set('s1', { category: 'Health', terms: {} });
    assert.notEqual(moved.startedAt, first.startedAt, 'switching category starts the clock again');
  });
});
