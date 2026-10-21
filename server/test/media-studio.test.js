import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { getBrowser } from '../src/services/crawler/renderer.js';
import { cleanKit, defaultKit, inkOn, kitWarnings, normalizeHex, placeOf, PLACES, sizeFor } from '../src/services/marketing/media/kit.js';
import { drawCard, drawSlides, drawStory, getKit, jpegForUploads, orientationFor, saveKit, suggestPhotos, uploadLogo } from '../src/services/marketing/media/index.js';
import { carouselDocument } from '../src/services/marketing/media/pdf.js';
import { _clearPixabayCache, searchPhotos, toPhoto } from '../src/services/marketing/media/pixabay.js';
import { cardHtml, slideHtml, slideRole, storyHtml } from '../src/services/marketing/media/templates.js';
import { imageInfo } from '../src/services/marketing/publishing/media.js';
import { readStored, storeUpload } from '../src/services/marketing/publishing/uploads.js';
import { Readable } from 'node:stream';
import { _resetBrandKits } from '../src/store/brandKitStore.js';
import { contentStore } from '../src/store/contentStore.js';

/** M8 media studio: the brand kit, the templates, and slides and cards drawn into a piece's media. */

const person = { type: 'user', id: 'u1', username: 'dev2' };
const assets = { fonts: { heading: 'data:font/woff2;base64,', body: 'data:font/woff2;base64,' }, logo: null, photo: null };

describe('brand kit (pure)', () => {
  test('colours are checked and normalised; fonts come from the bundled list', () => {
    assert.equal(normalizeHex('0A773C'), '#0a773c');
    assert.equal(normalizeHex('#fff'), '#ffffff');
    assert.equal(normalizeHex('green'), null);
    const kit = cleanKit({ colors: { primary: '0a773c' }, fonts: { heading: 'outfit' }, footer: ' tommyandfurry.com ' }, defaultKit({ domain: 'www.acme.in' }));
    assert.equal(kit.colors.primary, '#0a773c');
    assert.equal(kit.footer, 'tommyandfurry.com');
    assert.equal(defaultKit({ domain: 'www.acme.in' }).footer, 'acme.in');
    assert.throws(() => cleanKit({ colors: { accent: 'red-ish' } }), /accent colour is not a colour/);
    assert.throws(() => cleanKit({ fonts: { body: 'Comic Sans' } }), /from the list/);
    assert.throws(() => cleanKit({ footer: 'x'.repeat(121) }), /120 characters/);
  });

  test('where photos are set is a place from the list; a misspelt one is dropped, never sent to the model', () => {
    assert.equal(placeOf('india'), 'India');
    assert.equal(placeOf('United States'), 'the United States');
    assert.equal(placeOf('the united kingdom'), 'the United Kingdom');
    assert.equal(placeOf('Indai'), '');
    assert.equal(cleanKit({ setting: 'Indai' }).setting, '');
    assert.equal(cleanKit({}, { ...defaultKit(), setting: 'Indai' }).setting, '');
    assert.equal(defaultKit({ country: 'us' }).setting, 'the United States');
    assert.ok(PLACES.every((place) => placeOf(place.value) === place.value));
  });

  test('text colour follows contrast, and a kit that cannot be read is flagged', () => {
    assert.equal(inkOn('#0a773c', '#0d1b2e'), '#ffffff');
    assert.equal(inkOn('#eefdf3', '#0d1b2e'), '#0d1b2e');
    assert.deepEqual(kitWarnings(defaultKit()), []);
    assert.equal(kitWarnings(cleanKit({ colors: { dark: '#dddddd', light: '#eeeeee' } })).length, 1);
  });

  test('a format\'s aspect becomes a pixel size; "1.91:1 or 4:5" takes the first known', () => {
    assert.deepEqual(sizeFor('4:5'), { aspect: '4:5', width: 1080, height: 1350 });
    assert.deepEqual(sizeFor('1.91:1 or 4:5'), { aspect: '1.91:1', width: 1200, height: 628 });
    assert.deepEqual(sizeFor('weird'), { aspect: '1:1', width: 1080, height: 1080 });
  });
});

describe('templates (pure)', () => {
  const kit = defaultKit();
  const size = sizeFor('1:1');
  test('the words are escaped, never markup; the cover, middle and last slides differ', () => {
    const html = slideHtml({ kit, slide: { heading: '<script>alert(1)</script> & co', body: '' }, index: 0, total: 3, size, assets });
    assert.ok(!html.includes('<script>alert(1)'));
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; co/);
    assert.deepEqual([0, 1, 2].map((index) => slideRole(index, 3)), ['cover', 'middle', 'end']);
    assert.deepEqual([0, 1].map((index) => slideRole(index, 2)), ['cover', 'middle'], 'two slides: no separate ending');
    assert.match(slideHtml({ kit, slide: { heading: 'Go', body: '' }, index: 2, total: 3, size, assets: assets }), new RegExp(kit.colors.dark));
  });
  test('a photo card without a photo is drawn in the bold style; nothing loads from the network', () => {
    const html = cardHtml({ kit, template: 'photo', heading: 'Hi', body: '', size, assets });
    assert.match(html, new RegExp(`background: ${kit.colors.primary}`));
    assert.doesNotMatch(html.replace(/data:[^)"]+/g, ''), /https?:\/\//);
  });
});

describe('pixabay', () => {
  const saved = { key: config.media.pixabayApiKey, fetch: globalThis.fetch };
  after(() => {
    config.media.pixabayApiKey = saved.key;
    globalThis.fetch = saved.fetch;
  });
  test('photos are suggested from what the piece says the picture shows, best tag match first, in its shape', async () => {
    config.media.pixabayApiKey = 'test-key';
    _clearPixabayCache();
    const asked = [];
    globalThis.fetch = async (url) => {
      const params = new URL(String(url)).searchParams;
      asked.push([params.get('q'), params.get('orientation')]);
      // The three-word search finds too little; the two-word one finds enough
      const hits = params.get('q') === 'cat vet clinic' ? [] : Array.from({ length: 8 }, (_, n) => ({ id: n + 1, webformatURL: `https://cdn.pixabay.com/${n}.jpg`, imageWidth: 800, imageHeight: 1000, tags: n === 5 ? 'cat, vet' : 'cat, sofa', user: 'u', pageURL: 'https://pixabay.com/x' }));
      return new Response(JSON.stringify({ totalHits: hits.length, hits }), { status: 200 });
    };
    const site = { id: randomUUID(), domain: 'acme.in', categories: ['Pet Insurance'] };
    const row = await contentStore.items.insert({ siteId: site.id, platform: 'instagram', format: 'post', title: 'Cats', body: { caption: 'x', media: [] }, text: 'x', media: [{ type: 'image', description: 'A cat at the vet clinic', aspectRatio: '4:5', altText: '' }], hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });
    const found = await suggestPhotos(site, row.id);
    // "vet clinic" finds photos, but none tagged with both words; "cat vet" does, and is kept
    assert.deepEqual(asked, [['cat vet clinic', 'vertical'], ['vet clinic', 'vertical'], ['cat vet', 'vertical']]);
    assert.equal(found.query, 'cat vet');
    assert.equal(found.photos[0].id, '6', 'the photo tagged with both words first');
    assert.deepEqual([orientationFor('16:9'), orientationFor('1:1'), orientationFor('9:16')], ['horizontal', 'all', 'vertical']);
  });

  test('search needs the key, keeps only what the screen needs, and is cached', async () => {
    config.media.pixabayApiKey = '';
    await assert.rejects(searchPhotos('dog'), /Pixabay API key/);
    config.media.pixabayApiKey = 'test-key';
    _clearPixabayCache();
    let calls = 0;
    globalThis.fetch = async (url) => {
      calls += 1;
      assert.match(String(url), /safesearch=true/);
      return new Response(JSON.stringify({ totalHits: 1, hits: [{ id: 7, webformatURL: 'https://cdn.pixabay.com/p.jpg', largeImageURL: 'https://cdn.pixabay.com/l.jpg', imageWidth: 4000, imageHeight: 3000, tags: 'dog, vet', user: 'ana', pageURL: 'https://pixabay.com/photos/7' }] }), { status: 200 });
    };
    const first = await searchPhotos('dog', { orientation: 'vertical' });
    await searchPhotos('dog', { orientation: 'vertical' });
    assert.equal(calls, 1, 'the same search within 24 hours is not asked again');
    assert.deepEqual(first.photos[0], toPhoto({ id: 7, webformatURL: 'https://cdn.pixabay.com/p.jpg', imageWidth: 4000, imageHeight: 3000, tags: 'dog, vet', user: 'ana', pageURL: 'https://pixabay.com/photos/7' }));
    assert.equal(first.photos[0].id, '7');
  });
});

describe('drawing into a piece (headless Chrome)', () => {
  const saved = { dir: config.media.dir, base: config.publicBaseUrl };
  let dir;
  const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme' };
  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'rankscope-studio-'));
    config.media.dir = dir;
    config.publicBaseUrl = 'https://app.example.com';
    _resetBrandKits();
  });
  after(async () => {
    config.media.dir = saved.dir;
    config.publicBaseUrl = saved.base;
    await (await getBrowser()).close();
    await rm(dir, { recursive: true, force: true });
  });

  const piece = (overrides) =>
    contentStore.items.insert({ siteId: site.id, platform: 'instagram', format: 'carousel', title: 'Tips', text: 'x', hashtags: [], quality: { passed: true }, status: 'approved', approvalStatus: 'approved', version: 1, ...overrides });

  test('a carousel\'s slides are drawn as JPEGs in the kit and replace its media; approval is asked again', async () => {
    await saveKit(site, { colors: { primary: '#0a773c' }, footer: 'acme.in' }, person);
    assert.equal((await getKit(site)).kit.colors.primary, '#0a773c');
    const slides = [{ heading: 'Three checks before you buy', body: '' }, { heading: 'Waiting periods', body: 'Illness cover starts after a few weeks.' }, { heading: 'Ask us', body: 'Enquire online.' }];
    const row = await piece({ body: { slides, media: [{ type: 'image', description: 'cover', aspectRatio: '4:5', altText: '' }] }, media: [{ type: 'image', description: 'cover', aspectRatio: '4:5', altText: '' }] });
    const updated = await drawSlides(site, row.id, {}, person);
    assert.equal(updated.media.length, 3);
    assert.equal(updated.status, 'pending_approval');
    for (const [index, item] of updated.media.entries()) {
      assert.equal(item.drawn.index, index);
      assert.deepEqual([item.width, item.height, item.format, item.kind], [1080, 1350, 'jpg', 'image'], 'Instagram 4:5, JPEG');
      assert.deepEqual(imageInfo(await readStored(item.url)), { format: 'jpg', width: 1080, height: 1350 });
    }
    assert.equal(updated.media[1].altText, 'Waiting periods. Illness cover starts after a few weeks.');
    await assert.rejects(drawSlides(site, (await piece({ format: 'post', body: {}, media: [] })).id, {}, person), /carousel/);
  });

  test('a Story\'s frames are drawn 9:16, the last with the call to action and the small print, word for word', async () => {
    const footnote = 'Insurance is the subject matter of solicitation. IRDAI Reg. No. 123.';
    const frames = [{ text: 'Is your dog covered?', visual: 'a dog' }, { text: 'Check the waiting period', visual: '' }, { text: 'Ask us today', visual: '' }];
    const row = await piece({ platform: 'instagram', format: 'story', body: { frames, cta: 'Get a quote', footnote, sticker: 'Poll: covered?', media: [] }, media: [] });
    const updated = await drawStory(site, row.id, {}, person);
    assert.equal(updated.media.length, 3);
    for (const item of updated.media) assert.deepEqual(imageInfo(await readStored(item.url)), { format: 'jpg', width: 1080, height: 1920 });
    assert.equal(updated.media[2].altText, 'Ask us today. Get a quote');
    // The disclaimer is drawn exactly as written, on the last frame only
    const last = storyHtml({ kit: defaultKit(), frame: { text: 'Ask us today' }, index: 2, total: 3, cta: 'Get a quote', footnote, size: sizeFor('9:16'), assets });
    assert.ok(last.includes(footnote));
    assert.ok(!storyHtml({ kit: defaultKit(), frame: { text: 'Hi' }, index: 1, total: 3, cta: 'Get a quote', footnote, size: sizeFor('9:16'), assets }).includes(footnote));
    await assert.rejects(drawStory(site, (await piece({ format: 'post', body: {}, media: [] })).id, {}, person), /Story/);
  });

  test('a LinkedIn carousel becomes one PDF of its slides, the same file for the same slides', async () => {
    const slides = [{ heading: 'Five checks', body: '' }, { heading: 'One', body: 'Waiting periods' }, { heading: 'Ask us', body: '' }];
    const row = await piece({ platform: 'linkedin', format: 'carousel', body: { slides, media: [] }, media: [] });
    const drawn = await drawSlides(site, row.id, {}, person);
    const post = { platform: 'linkedin', format: 'carousel', title: 'Five checks', media: drawn.media };
    const document = await carouselDocument(post);
    assert.equal(document.pages, 3);
    const pdf = await readStored(document.url);
    assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-');
    assert.equal((pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length, 3, 'one page per slide');
    assert.equal((await carouselDocument(post)).url, document.url, 'publishing again reuses the file');
    assert.equal(await carouselDocument({ ...post, platform: 'instagram' }), null, 'only LinkedIn takes a document');
    assert.equal(await carouselDocument({ ...post, media: [{ url: 'https://elsewhere.com/a.jpg', kind: 'image' }, { url: 'https://elsewhere.com/b.jpg', kind: 'image' }] }), null, 'pictures that are not ours go as images');
  });

  test('the logo is set only by an upload, survives saving the kit, and can be removed', async () => {
    const png = Buffer.alloc(64);
    png.writeUInt32BE(0x89504e47, 0);
    png.writeUInt32BE(400, 16);
    png.writeUInt32BE(120, 20);
    const withLogo = await uploadLogo(site, Readable.from([png]), { declaredType: 'image/png', name: 'logo.png' }, person);
    assert.match(withLogo.kit.logo.url, /\/api\/public\/media\/[0-9a-f]{32}\.png$/, 'kept as PNG: a logo keeps its transparency');
    assert.deepEqual((await getKit(site)).kit.logo, withLogo.kit.logo, 'read back as saved');
    await saveKit(site, { footer: 'acme.in', logo: { url: 'http://169.254.169.254/latest' } }, person);
    assert.deepEqual((await getKit(site)).kit.logo, withLogo.kit.logo, 'an address typed in never becomes the logo');
    assert.equal((await saveKit(site, { logo: null }, person)).kit.logo, null);
  });

  test('an uploaded PNG is kept as a JPEG of the same picture (Instagram takes only JPEG)', async () => {
    const page = await (await getBrowser()).newPage();
    await page.setViewport({ width: 300, height: 200 });
    await page.setContent('<body style="margin:0;background:#0a773c"></body>');
    const png = Buffer.from(await page.screenshot({ type: 'png' }));
    await page.close();
    assert.equal(imageInfo(png).format, 'png');
    const stored = await storeUpload(Readable.from([png]), { declaredType: 'image/png', name: 'card.png', toJpeg: jpegForUploads });
    assert.deepEqual([stored.format, stored.width, stored.height, stored.name], ['jpg', 300, 200, 'card.jpg']);
    assert.equal(imageInfo(await readStored(stored.url)).format, 'jpg');
  });

  test('a card goes into the first empty slot at that slot\'s size, keeping what the slot described', async () => {
    const media = [{ type: 'thumbnail', description: 'A vet and a beagle', aspectRatio: '16:9', altText: 'Vet with a beagle' }];
    const row = await piece({ platform: 'youtube', format: 'video', status: 'pending_approval', body: { media }, media });
    const updated = await drawCard(site, row.id, { template: 'light', heading: 'How claims work', body: 'In four steps' }, person);
    const card = updated.media[0];
    assert.deepEqual([card.width, card.height, card.description, card.altText], [1280, 720, 'A vet and a beagle', 'Vet with a beagle']);
    assert.deepEqual(card.drawn, { template: 'light', heading: 'How claims work', body: 'In four steps' });
    await assert.rejects(drawCard(site, row.id, { template: 'bold', heading: '' }, person), /headline/);
    await assert.rejects(drawCard(site, row.id, { template: 'photo', heading: 'x' }, person), /Choose a photo/);
  });
});
