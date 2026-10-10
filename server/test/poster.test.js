import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { getBrowser } from '../src/services/crawler/renderer.js';
import { shortHeadline } from '../src/services/marketing/media/auto.js';
import { assetsFor, drawCard, saveKit } from '../src/services/marketing/media/index.js';
import { cleanKit, defaultKit, sizeFor } from '../src/services/marketing/media/kit.js';
import { renderJpeg } from '../src/services/marketing/media/render.js';
import { cardHtml, headlineParts, markColor, plainHeading } from '../src/services/marketing/media/templates.js';
import { imageInfo } from '../src/services/marketing/publishing/media.js';
import { _resetBrandKits } from '../src/store/brandKitStore.js';
import { contentStore } from '../src/store/contentStore.js';

/** The brand poster (a designed post's look, drawn from the kit) and headlines that fit a picture. */

const person = { type: 'user', id: 'u1', username: 'dev2' };
const saved = { ...config.media, base: config.publicBaseUrl };
let dir;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'rankscope-poster-'));
  Object.assign(config.media, { dir });
  config.publicBaseUrl = 'https://app.example.com';
  _resetBrandKits();
});
after(async () => {
  Object.assign(config.media, saved);
  config.publicBaseUrl = saved.base;
  await (await getBrowser()).close();
  await rm(dir, { recursive: true, force: true });
});

describe('headlines (pure)', () => {
  test('a headline is coloured the way a designer sets one: stars, else after a colon or dash, else the last words', () => {
    assert.deepEqual(headlineParts('Their Health Deserves *A Safety Net.*'), [{ text: 'Their Health Deserves ', mark: false }, { text: 'A Safety Net.', mark: true }]);
    assert.deepEqual(headlineParts('Pet Insurance: 4 Questions Answered'), [{ text: 'Pet Insurance: ', mark: false }, { text: '4 Questions Answered', mark: true }]);
    assert.deepEqual(headlineParts('Is your pet covered right for its age?').at(-1), { text: 'for its age?', mark: true });
    assert.deepEqual(headlineParts('Claims made simple'), [{ text: 'Claims made simple', mark: false }]);
    assert.equal(plainHeading('Pet insurance: *4 questions*'), 'Pet insurance: 4 questions');
  });

  test('the coloured words take the accent when it reads on the light background, else the primary', () => {
    assert.equal(markColor({ primary: '#0a773c', accent: '#e8412c', dark: '#16244a', light: '#fdf7ef' }), '#e8412c');
    assert.equal(markColor({ primary: '#0a773c', accent: '#ffe066', dark: '#16244a', light: '#fdf7ef' }), '#0a773c', 'pale yellow on cream does not read');
  });

  test('an automatic headline ends at a clause break past 80 characters, else at a word', () => {
    assert.equal(shortHeadline('Could your dog’s next surgery bill be covered?'), 'Could your dog’s next surgery bill be covered?');
    assert.equal(
      shortHeadline('IRDAI’s proposed distribution reset could make insurance conversations more transparent—but it is still a proposal, not a final rule.'),
      'IRDAI’s proposed distribution reset could make insurance conversations more transparent',
    );
    const cut = shortHeadline('Hereditary conditions may be treated differently across dog insurance plans and you should check the wording before you buy');
    assert.ok(cut.length <= 80 && cut.endsWith('…'));
  });

  test('the kit keeps a phone for the footer strip, and refuses one that is not a number', () => {
    assert.equal(defaultKit().phone, '');
    assert.equal(cleanKit({ phone: '+91  84700 67555' }).phone, '+91 84700 67555');
    assert.throws(() => cleanKit({ phone: 'call us' }), /digits, spaces and dashes/);
  });

  test('a card headline is marked for trimming, so a long one ends with "…" instead of being cut mid-line', () => {
    const kit = defaultKit({ domain: 'acme.in' });
    const assets = { fonts: { heading: 'data:,', body: 'data:,' }, logo: null, photo: null };
    for (const template of ['poster', 'photo', 'bold', 'light']) {
      const html = cardHtml({ kit, template, heading: 'A headline', body: 'A line', size: sizeFor('1.91:1'), assets });
      assert.match(html, /data-trim/, template);
      assert.match(html, /data-optional/, template);
    }
  });
});

describe('the brand poster (headless Chrome)', () => {
  const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme' };

  test('draws at every size, with a sticker and the footer strip, with or without a photo', async () => {
    const kit = { ...defaultKit({ domain: 'acme.in' }), phone: '+91 84700 67555' };
    const photo = await renderJpeg('<!doctype html><body style="margin:0;background:#7aa58f"><script>document.body.dataset.ready="1"</script></body>', { width: 600, height: 600 });
    for (const aspect of ['4:5', '1:1', '1.91:1', '9:16', '16:9']) {
      const size = sizeFor(aspect);
      const html = cardHtml({ kit, template: 'poster', heading: 'Pet insurance: *4 questions answered*', body: 'Save this before you buy.', badge: 'DM PAWS', size, assets: await assetsFor(kit, photo) });
      assert.match(html, /DM PAWS/);
      assert.match(html, /\+91 84700 67555/);
      const info = imageInfo(await renderJpeg(html, size));
      assert.deepEqual([info.width, info.height], [size.width, size.height], aspect);
    }
  });

  test('a poster card for a piece needs no photo, and keeps its sticker', async () => {
    await saveKit(site, { phone: '+91 84700 67555' }, person);
    const media = [{ type: 'image', description: 'A dog at the vet', aspectRatio: '4:5', altText: '' }];
    const row = await contentStore.items.insert({ siteId: site.id, platform: 'instagram', format: 'post', title: 'Vet', body: { caption: 'x', media }, text: 'x', media, hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });
    const updated = await drawCard(site, row.id, { template: 'poster', heading: 'Is the next vet visit *covered?*', badge: 'DM PAWS' }, person);
    assert.deepEqual([updated.media[0].width, updated.media[0].height, updated.media[0].drawn.template, updated.media[0].drawn.badge], [1080, 1350, 'poster', 'DM PAWS']);
    await assert.rejects(drawCard(site, row.id, { template: 'poster', heading: 'x', badge: 'x'.repeat(41) }, person), /sticker is at most 40/);
  });
});
