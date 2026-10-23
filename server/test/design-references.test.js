import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { getBrowser } from '../src/services/crawler/renderer.js';
import { addReference, listReferences, recipeText, removeReference } from '../src/services/marketing/media/references.js';
import { runDesignLearning } from '../src/services/marketing/media/lessons.js';
import { renderJpeg } from '../src/services/marketing/media/render.js';
import { designedHtml, ORNAMENTS, stackParts } from '../src/services/marketing/media/templates.js';
import { defaultKit } from '../src/services/marketing/media/kit.js';
import { storeBuffer } from '../src/services/marketing/publishing/uploads.js';
import { auditStore } from '../src/store/auditStore.js';
import { contentStore } from '../src/store/contentStore.js';
import { learningStore } from '../src/store/learningStore.js';

/** Reference designs (references.js) and agency-style code lettering (templates.js): AI stubbed, nothing spends. */

const person = { type: 'user', id: 'u1', username: 'dev2' };
const saved = { dir: config.media.dir, provider: config.ai.provider, maxRetries: config.ai.maxRetries, gemini: { ...config.ai.gemini }, fetch: globalThis.fetch };
let dir;
let jpeg;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'rankscope-references-'));
  config.media.dir = dir;
  Object.assign(config.ai, { provider: 'gemini', maxRetries: 0 });
  config.ai.gemini.apiKey = 'gemini-test';
  jpeg = await renderJpeg('<!doctype html><body style="margin:0;background:#e8d9c0"><script>document.body.dataset.ready="1"</script></body>', { width: 400, height: 500 });
});
after(async () => {
  config.media.dir = saved.dir;
  Object.assign(config.ai, { provider: saved.provider, maxRetries: saved.maxRetries });
  Object.assign(config.ai.gemini, saved.gemini);
  globalThis.fetch = saved.fetch;
  await (await getBrowser()).close();
  await rm(dir, { recursive: true, force: true });
});

const RECIPE = {
  name: 'Festival greeting: serif, golden hour',
  format: 'festive-greeting',
  canvas: 'Portrait 4:5, one full-bleed photograph.',
  visual: 'A child and a pet seen from behind, big in the lower half, looking at the occasion’s symbol in the distance.',
  light: 'Golden hour, pastel peach sky, warm rim light, cinematic grade.',
  composition: 'Headline block in the calm upper left over the sky; the pair lower left.',
  typography: 'A light lead word in deep green over a very large bold red serif word, like "Happy Diwali"; a thin divider with a small paw; a regular sans line.',
  decoration: 'The slim divider, a few warm sparkles.',
  mood: 'Love, safety and celebration; premium campaign photography.',
};

describe('reference designs and agency lettering (pure)', () => {
  test('a recipe is labelled sections, one per line, with no quoted words (they would be lettered)', () => {
    const text = recipeText(RECIPE);
    assert.equal(text.split('\n').length, 7);
    assert.match(text, /^Canvas & format: Portrait 4:5/);
    assert.match(text, /\nTypography: .*like Happy Diwali;/);
    assert.ok(!/["“”]/.test(text), 'quotes stripped');
    assert.equal(recipeText({ canvas: 'Square.' }), 'Canvas & format: Square.', 'empty sections are left out');
  });

  test('a short greeting stacks a light lead word over a big word; a long headline does not', () => {
    assert.deepEqual(stackParts('Happy Dussehra'), { lead: 'Happy', big: 'Dussehra' });
    assert.deepEqual(stackParts('Happy *Diwali* to all'), null, 'a mark in the middle is set as one two-tone headline');
    assert.deepEqual(stackParts('Season’s *Greetings*'), { lead: 'Season’s', big: 'Greetings' });
    assert.equal(stackParts('Is your pet covered right for its age?'), null);
    assert.equal(stackParts('Diwali'), null);
  });

  test('code lettering takes the art director’s type style and divider ornament', () => {
    const kit = { ...defaultKit(), colors: { primary: '#0a773c', accent: '#d82813', dark: '#123524', light: '#ffffff' } };
    const assets = { fonts: { heading: 'data:font/woff2;base64,AA', body: 'data:font/woff2;base64,AA', serif: 'data:font/woff2;base64,BB', rounded: 'data:font/woff2;base64,CC' }, logo: null, photo: null };
    const box = { x: 44, y: 60, w: 990, h: 400 };
    const html = designedHtml({ kit, size: { width: 1080, height: 1350 }, assets, art: 'data:image/jpeg;base64,AA', lettering: { heading: 'Happy Dussehra', sub: 'For every furry friend.', style: 'serif', ornament: 'paw', box, tone: 'dark' } });
    assert.match(html, /font-family: 'Serif'; src: url\(data:font\/woff2;base64,BB\)/);
    assert.match(html, /font-family:'Serif', serif/);
    assert.ok(html.includes(ORNAMENTS.paw), 'the paw on the divider');
    assert.match(html, />Happy<\/span><span style="display:block;color:#d82813">Dussehra</, 'the lead word over the big coloured word');
    const plain = designedHtml({ kit, size: { width: 1080, height: 1350 }, assets, art: 'data:image/jpeg;base64,AA', lettering: { heading: 'Pet costs *by the numbers*', style: 'sans', box, tone: 'dark' } });
    assert.match(plain, /font-family:'Heading', sans-serif/);
    assert.ok(!Object.values(ORNAMENTS).some((svg) => plain.includes(svg)), 'no ornament unless chosen');
  });
});

describe('reference designs (memory stores, stubbed vision model)', () => {
  test('a reference is read once into its recipe, kept through the weekly lessons, offered to the art director, and removed', async () => {
    const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme' };
    let looks = 0;
    globalThis.fetch = async (url, init = {}) => {
      assert.match(String(url), /generativelanguage\.googleapis\.com/);
      const body = JSON.parse(init.body);
      assert.equal(body.contents[0].parts.filter((part) => part.inline_data).length, 1, 'the vision model sees the post');
      looks += 1;
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(RECIPE) }] }, finishReason: 'STOP' }], usageMetadata: {} });
    };
    const upload = async () => storeBuffer(jpeg, { format: 'jpg', name: 'agency.jpg' });
    const reference = await addReference(site, upload, person);
    assert.equal(looks, 1);
    assert.equal(reference.name, RECIPE.name);
    assert.equal(reference.format, 'festive-greeting');
    assert.match(reference.url, /\/api\/public\/media\/[0-9a-f]{32}\.jpg$/);
    assert.match(reference.recipe, /^Canvas & format:/);
    assert.equal((await auditStore.list({ siteId: site.id })).filter((row) => row.action === 'marketing.design.reference').length, 1);

    // The weekly lessons rewrite the row: the references stay
    await contentStore.items.insert({ siteId: site.id, platform: 'instagram', format: 'post', title: 'Post', text: 'x', status: 'approved', approvalStatus: 'approved', media: [{ type: 'image', url: '/x.jpg', drawn: { template: 'designed', format: 'lifestyle-photo', brief: 'A brief.', story: 'A story' } }], version: 1 });
    await runDesignLearning(site, { now: new Date('2026-10-23T00:00:00Z') });
    assert.equal((await listReferences(site)).length, 1, 'kept through the lessons task');
    assert.equal((await learningStore.designLessons.find({ siteId: site.id })).length, 1, 'one row per site');

    assert.deepEqual(await removeReference(site, reference.id, person), []);
    await assert.rejects(removeReference(site, reference.id, person), /not here/);
  });

  test('no model that can see: refused before anything is stored', async () => {
    config.ai.gemini.apiKey = '';
    const keys = { anthropic: config.ai.anthropic?.apiKey, openai: config.ai.openai?.apiKey };
    if (config.ai.anthropic) config.ai.anthropic.apiKey = '';
    if (config.ai.openai) config.ai.openai.apiKey = '';
    let stored = false;
    try {
      await assert.rejects(addReference({ id: randomUUID(), name: 'Acme' }, async () => { stored = true; }, person), /needs a Gemini, Claude or OpenAI key/);
      assert.equal(stored, false);
    } finally {
      config.ai.gemini.apiKey = 'gemini-test';
      if (config.ai.anthropic) config.ai.anthropic.apiKey = keys.anthropic;
      if (config.ai.openai) config.ai.openai.apiKey = keys.openai;
    }
  });
});
