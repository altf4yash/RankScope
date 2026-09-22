import assert from 'node:assert/strict';
import { test } from 'node:test';
import { looksClientRendered, rankBySection } from '../src/services/crawler/crawler.js';

test('rankBySection puts sitemap URLs from the start URL section first, keeping sitemap order', () => {
  const urls = [
    'https://a.com/company/board/mike',
    'https://a.com/blog/2010/old-post',
    'https://a.com/products/aeo',
    'https://a.com/products/aeo/demo',
    'https://a.com/products/crm',
    'https://a.com/',
  ];
  assert.deepEqual(rankBySection(urls, 'https://a.com/products/aeo/pricing'), [
    'https://a.com/products/aeo',
    'https://a.com/products/aeo/demo',
    'https://a.com/products/crm',
    'https://a.com/company/board/mike',
    'https://a.com/blog/2010/old-post',
    'https://a.com/',
  ]);
  assert.deepEqual(rankBySection(urls, 'https://a.com/'), urls, 'home page start keeps the sitemap order');
});

test('looksClientRendered spots empty SPA shells, not short real pages', () => {
  const shell = '<html><head><script src="/static/js/main.js"></script></head><body><div id="root"></div></body></html>';
  assert.ok(looksClientRendered(shell, 0));
  assert.ok(!looksClientRendered('<html><body><h1>Contact</h1><p>Call us</p></body></html>', 3), 'no scripts');
  assert.ok(!looksClientRendered(shell, 400), 'enough server-rendered text');
});
