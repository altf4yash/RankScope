import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractPageData } from '../src/services/crawler/extractor.js';

const HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>  Best Running Shoes 2026 | Shop </title>
  <meta name="description" content="Compare the best running shoes.">
  <meta name="robots" content="index, follow">
  <link rel="canonical" href="/running-shoes">
  <meta property="og:title" content="Best Running Shoes">
  <meta name="twitter:card" content="summary">
  <script type="application/ld+json">
    {"@context":"https://schema.org","@graph":[{"@type":"Article","author":{"@type":"Person","name":"A"}},{"@type":"FAQPage"}]}
  </script>
  <script type="application/ld+json">{ broken json </script>
</head>
<body>
  <main>
    <h1>Best Running Shoes</h1><p>First paragraph here.</p>
    <h2>Top Picks</h2><p>Second paragraph.</p>
    <img src="/a.jpg" alt="Shoe A" width="100" height="100">
    <img src="/b.jpg">
    <a href="/about">About us</a>
    <a href="https://www.example.com/contact" rel="nofollow">Contact</a>
    <a href="https://other.org/">Other</a>
    <a href="mailto:hi@example.com">Mail</a>
    <a href="#top">Top</a>
    <div itemscope itemtype="https://schema.org/Product"></div>
  </main>
  <script>var hidden = "should not count";</script>
</body>
</html>`;

test('extracts meta tags', () => {
  const { meta } = extractPageData(HTML, 'https://example.com/shoes');
  assert.equal(meta.title, 'Best Running Shoes 2026 | Shop');
  assert.equal(meta.description, 'Compare the best running shoes.');
  assert.equal(meta.canonical, 'https://example.com/running-shoes');
  assert.equal(meta.lang, 'en');
  assert.equal(meta.charset, 'utf-8');
  assert.equal(meta.openGraph.title, 'Best Running Shoes');
  assert.equal(meta.twitter.card, 'summary');
});

test('keeps word boundaries around buttons and labels', () => {
  const html = '<html><body><span>JavaScript</span><button>Copy to clipboard</button><label>Name</label><span>inline</span>text</body></html>';
  const { content } = extractPageData(html, 'https://example.com/');
  assert.equal(content.text, 'JavaScript Copy to clipboard Name inlinetext');
});

test('ignores <title> elements inside inline SVG', () => {
  const html = '<html><head><title>Real title</title></head><body><svg><title>Home icon</title></svg></body></html>';
  const { meta } = extractPageData(html, 'https://example.com/');
  assert.equal(meta.title, 'Real title');
  assert.equal(meta.titleCount, 1);
});

test('extracts headings in document order', () => {
  const { headings } = extractPageData(HTML, 'https://example.com/shoes');
  assert.deepEqual(headings.items.map((h) => h.tag), ['h1', 'h2']);
  assert.equal(headings.counts.h1, 1);
});

test('extracts readable content without scripts and with word boundaries', () => {
  const { content } = extractPageData(HTML, 'https://example.com/shoes');
  assert.ok(content.text.startsWith('Best Running Shoes First paragraph'));
  assert.ok(!content.text.includes('should not count'));
  assert.equal(content.paragraphCount, 2);
});

test('extracts images with alt status', () => {
  const { images } = extractPageData(HTML, 'https://example.com/shoes');
  assert.equal(images.total, 2);
  assert.equal(images.missingAlt, 1);
  assert.equal(images.items[0].src, 'https://example.com/a.jpg');
});

test('classifies links as internal (incl. www) and external', () => {
  const { links } = extractPageData(HTML, 'https://example.com/shoes');
  assert.equal(links.internal, 2);
  assert.equal(links.external, 1);
  assert.equal(links.nofollow, 1);
  assert.equal(links.other.mailto, 1);
  assert.equal(links.other.fragment, 1);
});

test('extracts JSON-LD (incl. @graph and nested) and microdata types', () => {
  const { schema } = extractPageData(HTML, 'https://example.com/shoes');
  assert.deepEqual(schema.types, ['Article', 'FAQPage', 'Person', 'Product']);
  assert.equal(schema.jsonLdCount, 2);
  assert.equal(schema.invalidJsonLdCount, 1);
});
