import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import * as cheerio from 'cheerio';
import { config } from '../src/config/index.js';
import { runAction } from '../src/services/assistant/actions.js';
import { logoCandidates, logoKind, mergePalette, pickKitColors, rankColors, svgRatio, toHex } from '../src/services/assistant/brandAssets.js';
import { describeKitFill, isKitRequest } from '../src/services/assistant/brandFill.js';
import { getKit } from '../src/services/marketing/media/index.js';

/** The brand kit's logo and colours, read from the brand's own website. */

describe('finding the logo', () => {
  test('structured data first, then the header logo, then the icons (an SVG icon before a bitmap)', () => {
    const $ = cheerio.load(`
      <html><head>
        <link rel="icon" href="/favicon-16.png" sizes="16x16">
        <link rel="icon" href="/favicon.svg" type="image/svg+xml">
        <link rel="apple-touch-icon" href="/apple-180.png" sizes="180x180">
        <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","logo":{"@type":"ImageObject","url":"/assets/logo.jpg"}}]}</script>
      </head><body>
        <header><a class="brand"><img src="/img/site-logo.png" alt="Acme logo"></a></header>
        <img src="/hero.jpg" alt="A family">
      </body></html>`);
    const found = logoCandidates($, 'https://acme.test/');
    assert.deepEqual(found.map((entry) => entry.url), ['https://acme.test/assets/logo.jpg', 'https://acme.test/img/site-logo.png', 'https://acme.test/favicon.svg', 'https://acme.test/apple-180.png']);
    assert.ok(!found.some((entry) => /hero|favicon-16/.test(entry.url ?? '')), 'a photo and a 16px icon are never the logo');
  });

  test('a file is known from its bytes, and an SVG keeps its shape', () => {
    assert.equal(logoKind(Buffer.from('89504e470d0a1a0a', 'hex')), 'png');
    assert.equal(logoKind(Buffer.from('ffd8ffe0', 'hex')), 'jpg');
    assert.equal(logoKind(Buffer.from('<?xml version="1.0"?><svg viewBox="0 0 400 100"></svg>')), 'svg');
    assert.equal(logoKind(Buffer.from('<html>not an image</html>')), null);
    assert.equal(svgRatio('<svg viewBox="0 0 400 100">'), 4);
    assert.equal(svgRatio('<svg width="120" height="60">'), 2);
  });
});

describe('finding the colours', () => {
  test('colours parse however they are written', () => {
    assert.equal(toHex('#0A7'), '#00aa77');
    assert.equal(toHex('rgb(10, 119, 60)'), '#0a773c');
    assert.equal(toHex('#0a773cff'), '#0a773c');
    assert.equal(toHex('red'), null);
  });

  test('the theme colour is the primary; the logo’s clearly different colour is the accent; greys never count', () => {
    const ranked = rankColors({
      themeColor: '#0a773c',
      css: ['body{color:#333;background:#fff} .btn{background:#74e5a4} .x{color:#74e5a4} a{color:#999}'],
      logo: [
        { hex: '#58ce50', share: 0.4 },
        { hex: '#e87b70', share: 0.17 },
        { hex: '#d82813', share: 0.12 },
      ],
    });
    assert.deepEqual(pickKitColors(ranked), { primary: '#0a773c', accent: '#d82813' }, 'a second green is not an accent, a pastel loses to a strong tone');
    assert.deepEqual(pickKitColors(rankColors({ css: ['a{color:#222} b{color:#eee}'] })), {}, 'nothing but greys: nothing to offer');
  });

  test('a CSS variable named for the brand wins over a colour that is merely frequent', () => {
    const css = [`:root{--brand-primary:#1d4ed8;--accent-color:#f97316} ${'.a{color:#16a34a}'.repeat(10)}`];
    assert.deepEqual(pickKitColors(rankColors({ css })), { primary: '#1d4ed8', accent: '#f97316' });
  });

  test('shades of one colour are counted together', () => {
    const merged = mergePalette([
      { hex: '#3bc43c', share: 0.2 },
      { hex: '#3bca3b', share: 0.1 },
      { hex: '#d82813', share: 0.1 },
      { hex: '#ffaa00', share: 0.01 },
    ]);
    assert.deepEqual(merged.map((entry) => [entry.hex, Number(entry.share.toFixed(2))]), [['#3bc43c', 0.3], ['#d82813', 0.1]]);
  });
});

describe('asking for it', () => {
  test('a request for the logo or colours is recognised; the card says what it sets', () => {
    assert.equal(isKitRequest('fetch the logo and colours from our website'), true);
    assert.equal(isKitRequest('Set the brand kit colors'), true);
    assert.equal(isKitRequest('what colour is our logo?'), false);
    assert.deepEqual(describeKitFill({ logoUrl: 'https://acme.test/logo.png', logoSource: 'the site’s structured data', colors: { primary: '#0a773c', accent: '#d82813' } }), [
      '- **Brand kit:** the logo (from the site’s structured data), primary colour #0a773c, accent colour #d82813. The second card shows them; Apply sets them.',
    ]);
  });
});

describe('applying it', () => {
  // A 1×1 PNG, as a website would serve a logo
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const saved = { dir: config.media.dir, fetch: globalThis.fetch, allow: config.crawler.allowPrivateUrls };
  const editor = { type: 'user', username: 'ed', role: 'editor' };
  let dir;

  before(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'kit-'));
    config.media.dir = dir;
    config.crawler.allowPrivateUrls = true;
    globalThis.fetch = async () => new Response(PNG, { status: 200, headers: { 'content-type': 'image/png' } });
  });
  after(async () => {
    config.media.dir = saved.dir;
    config.crawler.allowPrivateUrls = saved.allow;
    globalThis.fetch = saved.fetch;
    await rm(dir, { recursive: true, force: true });
  });

  test('the logo is stored as our own file and the colours are set; a second apply changes nothing', async () => {
    const site = { id: randomUUID(), domain: 'kit.example.com', name: 'Kit Co', categories: [] };
    const first = await runAction(site, 'apply_brand_kit', { logoUrl: 'https://kit.example.com/logo.png', colors: { primary: '#0a773c', accent: '#d82813' } }, editor);
    assert.match(first.message, /Set the logo, the primary colour, the accent colour/);
    const { kit } = await getKit(site);
    assert.match(kit.logo.url, /\/api\/public\/media\/[0-9a-f]{32}\.png$/);
    assert.equal(kit.colors.primary, '#0a773c');
    assert.equal(kit.colors.accent, '#d82813');

    const again = await runAction(site, 'apply_brand_kit', { logoUrl: 'https://kit.example.com/other.png', colors: { primary: '#123456' } }, editor);
    assert.match(again.message, /already had its logo and colours/);
    assert.equal((await getKit(site)).kit.colors.primary, '#0a773c', 'a colour someone set is never replaced');
  });

  test('an address that is not an image is refused in words', async () => {
    globalThis.fetch = async () => new Response('<html>a page</html>', { status: 200 });
    const site = { id: randomUUID(), domain: 'nope.example.com', name: 'Nope', categories: [] };
    await assert.rejects(runAction(site, 'apply_brand_kit', { logoUrl: 'https://nope.example.com/not-a-logo' }, editor), /not an image this app can use/);
    globalThis.fetch = async () => new Response(PNG, { status: 200 });
  });
});
