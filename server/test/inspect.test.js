import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  mergeSuggestion,
  nameFromTitle,
  navLabels,
  organizationOf,
  pathSections,
  suggestFromPage,
} from '../src/services/sites/inspect.js';
import { extractPageData } from '../src/services/crawler/extractor.js';

/** A crawled page, built the way the crawler builds one, so the tests read real extractor output. */
const pageFrom = (html, url = 'https://tommyandfurry.com/') => ({
  id: '0',
  url,
  finalUrl: url,
  status: 200,
  ok: true,
  error: null,
  ...extractPageData(html, url),
});

const ORG_HTML = `<!doctype html><html><head>
  <title>Tommy &amp; Furry | Insurance Broker in India</title>
  <meta name="description" content="Compare motor, health and pet cover.">
  <script type="application/ld+json">
    {"@context":"https://schema.org","@type":"InsuranceAgency","name":"Tommy & Furry","description":"An IRDAI-licensed broker."}
  </script>
</head><body><main>
  <h1>Insurance that pays out</h1>
  <h2>What we cover</h2>
  <nav>
    <a href="/pet-insurance/">Pet insurance</a>
    <a href="/motor-insurance/">Motor insurance</a>
    <a href="/health-insurance/">Health</a>
    <a href="/about">About us</a>
    <a href="/pet-insurance/dogs">Pet insurance</a>
    <a href="/blog/why-idv-matters-and-what-it-means-for-your-claim-payout">Why IDV matters and what it means for your claim payout</a>
  </nav>
</main></body></html>`;

describe('site inspection — the name', () => {
  it('takes the name from the title and drops the tagline', () => {
    assert.equal(nameFromTitle('Tommy & Furry | Insurance Broker in India'), 'Tommy & Furry');
    assert.equal(nameFromTitle('Ditto — Insurance advice, done right'), 'Ditto');
    assert.equal(nameFromTitle('Acme Corp: Better widgets'), 'Acme Corp');
  });

  it('keeps a plain title that has no tagline structure', () => {
    assert.equal(nameFromTitle('Policybazaar'), 'Policybazaar');
  });

  it('gives up rather than guessing from a sentence', () => {
    // A wrong name becomes the company's identity in every later prompt, so an empty field is better
    const sentence = 'We help families across India choose the right cover for their needs and budget';
    assert.equal(nameFromTitle(sentence), null);
    assert.equal(nameFromTitle(''), null);
    assert.equal(nameFromTitle(null), null);
  });

  it('prefers the shorter half when the first half reads as prose', () => {
    assert.equal(nameFromTitle('Compare and buy insurance online in minutes | Ditto'), 'Ditto');
  });
});

describe('site inspection — reading the page', () => {
  it('reads the organisation out of its own structured data', () => {
    const org = organizationOf(pageFrom(ORG_HTML));
    assert.equal(org.name, 'Tommy & Furry');
    assert.equal(org.type, 'InsuranceAgency');
    assert.equal(org.description, 'An IRDAI-licensed broker.');
  });

  it('collects short internal link text and skips headlines', () => {
    const labels = navLabels(pageFrom(ORG_HTML));
    assert.ok(labels.includes('Pet insurance'));
    assert.ok(labels.includes('About us'));
    assert.equal(labels.filter((entry) => entry === 'Pet insurance').length, 1, 'deduplicated');
    assert.ok(!labels.some((entry) => entry.length > 32), 'a blog headline is not a nav label');
  });

  it('collects the first path segment of internal links as a section', () => {
    const sections = pathSections(pageFrom(ORG_HTML));
    assert.ok(sections.includes('pet insurance'));
    assert.ok(sections.includes('motor insurance'));
    assert.equal(sections.filter((entry) => entry === 'pet insurance').length, 1);
  });
});

describe('site inspection — the suggestion', () => {
  it('prefers structured data over the title, and says where each value came from', () => {
    const { suggestion, source } = suggestFromPage(pageFrom(ORG_HTML), 'tommyandfurry.com');
    assert.equal(suggestion.name, 'Tommy & Furry');
    assert.equal(source.name, 'Organization schema');
    assert.equal(suggestion.industry, 'Insurance agency', 'a schema type is a better industry than a guess');
    assert.equal(source.industry, 'Organization schema');
  });

  it('falls back to the title when there is no structured data', () => {
    const html = ORG_HTML.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, '');
    const { suggestion, source } = suggestFromPage(pageFrom(html), 'tommyandfurry.com');
    assert.equal(suggestion.name, 'Tommy & Furry');
    assert.equal(source.name, 'page title');
    assert.equal(suggestion.industry, null, 'and offers no industry rather than inventing one');
  });

  it('records the URL a domain really redirects to, and stays quiet when it does not', () => {
    // The reason a site whose content lives on a subdomain kept being crawled at its apex domain
    const moved = { ...pageFrom(ORG_HTML), finalUrl: 'https://insurance.tommyandfurry.com/' };
    assert.equal(suggestFromPage(moved, 'tommyandfurry.com').suggestion.startUrl, 'https://insurance.tommyandfurry.com/');

    assert.equal(suggestFromPage(pageFrom(ORG_HTML), 'tommyandfurry.com').suggestion.startUrl, null);
    const www = { ...pageFrom(ORG_HTML), finalUrl: 'https://www.tommyandfurry.com/' };
    assert.equal(suggestFromPage(www, 'tommyandfurry.com').suggestion.startUrl, null, 'www is not a move');
  });

  it('carries the evidence a person can check the suggestion against', () => {
    const { evidence } = suggestFromPage(pageFrom(ORG_HTML), 'tommyandfurry.com');
    assert.equal(evidence.title, 'Tommy & Furry | Insurance Broker in India');
    assert.ok(evidence.headings.includes('Insurance that pays out'));
    assert.ok(evidence.nav.length > 0);
    assert.ok(evidence.schemaTypes.includes('InsuranceAgency'));
  });

  it('never throws on a page with nothing in it', () => {
    const empty = pageFrom('<html><head></head><body></body></html>');
    const { suggestion } = suggestFromPage(empty, 'example.com');
    assert.equal(suggestion.name, null);
    assert.deepEqual(suggestion.categories, []);
  });
});

describe('site inspection — merging what a model read', () => {
  const base = suggestFromPage(pageFrom(ORG_HTML), 'tommyandfurry.com');

  it('lets markup win over inference', () => {
    const merged = mergeSuggestion(base, { name: 'Tommy and Furry Insurance Brokers Pvt Ltd', industry: 'Insurance' });
    assert.equal(merged.suggestion.name, 'Tommy & Furry', 'the site\'s own name stands');
    assert.equal(merged.suggestion.industry, 'Insurance agency');
  });

  it('fills only what markup could not say', () => {
    const merged = mergeSuggestion(base, {
      audience: 'Families in India buying cover',
      categories: ['Motor', 'motor', 'Pet', ''],
    });
    assert.equal(merged.suggestion.audience, 'Families in India buying cover');
    assert.equal(merged.source.audience, 'read from the page');
    assert.deepEqual(merged.suggestion.categories, ['Motor', 'Pet'], 'deduplicated case-insensitively, blanks dropped');
  });

  it('is a no-op when the model produced nothing', () => {
    assert.deepEqual(mergeSuggestion(base, null).suggestion, base.suggestion);
    assert.deepEqual(mergeSuggestion(base, {}).suggestion, base.suggestion);
  });
});
