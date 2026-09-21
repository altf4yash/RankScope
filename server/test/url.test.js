import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPrivateAddress } from '../src/utils/ssrf.js';
import { isCrawlableUrl, isSameSite, normalizeInputUrl, urlKey } from '../src/utils/url.js';

test('normalizeInputUrl adds https and strips fragments and tracking params', () => {
  assert.equal(normalizeInputUrl('Example.com'), 'https://example.com/');
  assert.equal(normalizeInputUrl('https://example.com/a?utm_source=x&id=2#top'), 'https://example.com/a?id=2');
  assert.throws(() => normalizeInputUrl('ftp://example.com'));
  assert.throws(() => normalizeInputUrl(''));
});

test('urlKey treats protocol, www and trailing slash variants as one page', () => {
  assert.equal(urlKey('http://www.example.com/about/'), urlKey('https://example.com/about'));
  assert.notEqual(urlKey('https://example.com/a'), urlKey('https://example.com/b'));
});

test('isSameSite ignores www but not other subdomains', () => {
  assert.ok(isSameSite('https://www.example.com/x', 'example.com'));
  assert.ok(!isSameSite('https://blog.example.com/x', 'example.com'));
});

test('isCrawlableUrl skips files and non-http schemes', () => {
  assert.ok(isCrawlableUrl('https://example.com/page'));
  assert.ok(!isCrawlableUrl('https://example.com/file.pdf'));
  assert.ok(!isCrawlableUrl('mailto:a@b.com'));
});

test('isPrivateAddress detects internal ranges', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.1', '172.20.0.1', '169.254.169.254', '::1', '::ffff:127.0.0.1']) {
    assert.ok(isPrivateAddress(ip), ip);
  }
  assert.ok(!isPrivateAddress('93.184.216.34'));
});
