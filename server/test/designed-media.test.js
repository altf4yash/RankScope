import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { getBrowser } from '../src/services/crawler/renderer.js';
import { autoMedia } from '../src/services/marketing/media/auto.js';
import { checkWords, designInput, designModels, designPrompt, designProblem, designWords, iconFor, isScene, judgeDesign, nearestRatio, occasionOf, pieceTheme, sceneProblem } from '../src/services/marketing/media/designed.js';
import { designAspect, drawCard, drawSlides, saveKit } from '../src/services/marketing/media/index.js';
import { cleanKit, defaultKit, sizeFor } from '../src/services/marketing/media/kit.js';
import { renderJpeg } from '../src/services/marketing/media/render.js';
import { designLayout } from '../src/services/marketing/media/templates.js';
import { _falPollMs } from '../src/services/marketing/premium/fal.js';
import { _resetBrandKits } from '../src/store/brandKitStore.js';
import { contentStore } from '../src/store/contentStore.js';
import { _resetMediaSpend, mediaSpendStore } from '../src/store/mediaSpendStore.js';

/** AI-designed posts and carousels. fal.ai and the vision check are stubbed: nothing is called for real. */

const person = { type: 'user', id: 'u1', username: 'dev2' };
const saved = { media: { ...config.media }, ai: { provider: config.ai.provider, gemini: { ...config.ai.gemini }, maxRetries: config.ai.maxRetries }, fetch: globalThis.fetch };
let dir;
let jpeg;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'rankscope-designed-'));
  Object.assign(config.media, {
    dir,
    falApiKey: 'fal-test',
    falDesignModel: 'fal-ai/bytedance/seedream/v5/lite/text-to-image',
    falDesignFallbackModel: 'fal-ai/nano-banana-pro',
    cloudflareAccountId: '',
    cloudflareApiToken: '',
    cloudflareAccountId2: '',
    cloudflareApiToken2: '',
    pixabayApiKey: '',
  });
  // The check reads the picture with Gemini here; its key is a stub's, and fetch never leaves the process
  Object.assign(config.ai, { provider: 'gemini', maxRetries: 0 });
  config.ai.gemini.apiKey = 'gemini-test';
  _falPollMs(1);
  _resetBrandKits();
  _resetMediaSpend();
  jpeg = await renderJpeg('<!doctype html><body style="margin:0;background:#f5efe2"><script>document.body.dataset.ready="1"</script></body>', { width: 640, height: 800 });
});
after(async () => {
  Object.assign(config.media, saved.media);
  config.ai.provider = saved.ai.provider;
  config.ai.maxRetries = saved.ai.maxRetries;
  Object.assign(config.ai.gemini, saved.ai.gemini);
  globalThis.fetch = saved.fetch;
  _falPollMs();
  await (await getBrowser()).close();
  await rm(dir, { recursive: true, force: true });
});

const kit = { ...defaultKit({ domain: 'acme.in' }), colors: { primary: '#0a773c', accent: '#d82813', dark: '#111827', light: '#f5f7fb' } };

describe('the design prompt and its checks (pure)', () => {
  test('a design letters only short text: a long headline, line or label is drawn another way', () => {
    assert.equal(designProblem({ heading: 'Their *health* deserves a safety net.' }), null);
    assert.match(designProblem({ heading: '' }), /no headline/);
    assert.match(designProblem({ heading: 'x'.repeat(81) }), /over 80 characters/);
    assert.match(designProblem({ heading: 'Short', sub: 'y'.repeat(101) }), /line under the headline/);
    assert.match(designProblem({ heading: 'Short', items: ['a', 'b', 'c', 'd', 'e'] }), /labels/);
    assert.deepEqual(designWords({ heading: 'Their *health* matters', sub: ' Cover  for pets ', items: ['Illness'] }), ['Their health matters', 'Cover for pets', 'Illness']);
  });

  test('labels get friendly icons chosen by code: never a blade for surgery (found 2026-10-21: a kitchen knife beside a puppy)', () => {
    assert.equal(iconFor('Surgery'), 'a stethoscope');
    assert.equal(iconFor('Accident'), 'a first-aid kit with a cross');
    assert.equal(iconFor('Illness'), 'a thermometer');
    assert.equal(iconFor('Vaccination'), 'a shield with a medical cross');
    assert.equal(iconFor('Something else'), 'a simple friendly icon');
    const size = sizeFor('4:5');
    const prompt = designPrompt({ kit, heading: 'What *pet insurance* covers', items: ['Illness', 'Accident', 'Surgery'], subject: 'A fluffy white puppy at home', size, layout: designLayout(size, { logo: true, footer: true }) });
    assert.doesNotMatch(prompt, /knife|blade|scalpel|needle|syringe|blood/i, 'nothing frightening is even named: image models draw the words they read');
    assert.match(prompt, /"Surgery" with a stethoscope/);
    assert.match(prompt, /friendly, reassuring symbols/, 'a medical subject is shown with reassuring symbols');
  });

  test('the prompt names every allowed word and the brand colours, never the brand name, for the artwork band only', () => {
    const size = sizeFor('4:5');
    const layout = designLayout(size, { logo: true, footer: true });
    const prompt = designPrompt({ kit, brand: 'Acme', heading: 'Their *health* deserves a safety net.', sub: 'Cover for happier tomorrows.', subject: 'A dog owner with their golden retriever at home', size, setting: 'India', layout });
    assert.match(prompt, /square advertising design \(1:1\)/, 'the band between the header and the contact bar of a 4:5 post is about square');
    assert.doesNotMatch(prompt, /Acme/, 'given a brand name, a model lettered it and invented a slogan beside it');
    assert.match(prompt, /reading exactly "Their health deserves a safety net\.", the words "health" in #d82813 and the other words in #0a773c/);
    assert.match(prompt, /These are the only words in the image, each spelled exactly: "Their health deserves a safety net\.", "Cover for happier tomorrows\."/);
    assert.match(prompt, /The hero of the image: A happy, healthy golden retriever at home, in India, big and close-up/, 'with a person beside an animal, the person is left out (photoPrompt.js)');
    assert.match(prompt, /fades to a plain #f5f7fb background near its top and bottom edges/);
    assert.match(prompt, /never inside a box or frame/);
  });

  test('the hero is counted exactly, and a subject with no person in it is kept as written', () => {
    const size = sizeFor('4:5');
    const layout = designLayout(size, { logo: true, footer: true });
    const beagle = designPrompt({ kit, heading: 'Accident', subject: 'A playful beagle puppy on a rug at home', size, layout });
    assert.match(beagle, /The hero of the image: A playful beagle puppy on a rug at home, .*Exactly one puppy, nothing else alive/, 'found 2026-10-21: "a beagle puppy" was counted as two animals and drawn as two');
    assert.match(designPrompt({ kit, heading: 'Surgery', subject: 'A happy shih tzu at a vet clinic', size, layout }), /Exactly one dog/);
    assert.match(designPrompt({ kit, heading: 'Illness', subject: '', size, layout }), /Above the headline, a big round soft pastel badge with a thermometer/, 'a one-word item slide gets its icon badge');
  });

  test('Nano Banana takes a ratio; Seedream the exact shape, at least 1024px on the short side, in multiples of 16', () => {
    assert.equal(nearestRatio(1080, 1350), '4:5');
    assert.equal(nearestRatio(1200, 628), '16:9');
    assert.equal(nearestRatio(1080, 1080), '1:1');
    assert.deepEqual(designInput('fal-ai/nano-banana-pro', 'p', { width: 1080, height: 1350 }), { prompt: 'p', aspect_ratio: '4:5', resolution: '1K', num_images: 1 });
    assert.deepEqual(designInput('fal-ai/bytedance/seedream/v5/lite/text-to-image', 'p', { width: 1080, height: 1350 }).image_size, { width: 1088, height: 1344 });
    assert.deepEqual(designInput('fal-ai/bytedance/seedream/v5/lite/text-to-image', 'p', { width: 1200, height: 628 }).image_size, { width: 1952, height: 1024 });
  });

  test('words: every approved word, spelled right, nothing else; case, punctuation and curly quotes do not count', () => {
    const expected = ['Their Health Deserves A Safety Net.', 'Cover for others’ losses'];
    assert.equal(checkWords(expected, ['THEIR HEALTH', 'Deserves a Safety Net', "Cover for others' losses"]).ok, true);
    assert.deepEqual(checkWords(expected, ['Their Helth Deserves A Safety Net.', 'Cover for others’ losses']).missing, ['health']);
    assert.deepEqual(checkWords(expected, ['Their Health Deserves A Safety Net.', 'Cover for others’ losses', 'Call now']).extra, ['call', 'now']);
    assert.deepEqual(checkWords(['A safety net, a promise'], ['A safety net, promise']).missing, ['a'], 'a word used twice must be drawn twice');
  });

  test('the verdict is code’s: any yes from the check, or a word wrong, fails the design', () => {
    const clean = { text: ['Plans compared'], coversBrandAreas: false, sharpTools: false, bloodOrInjury: false, frightening: false, malformed: false, garbled: false };
    assert.deepEqual(judgeDesign(['Plans compared'], clean), { ok: true, problems: [] });
    assert.deepEqual(judgeDesign(['Plans compared'], { ...clean, sharpTools: true }).problems, ['it shows a blade or needle']);
    assert.deepEqual(judgeDesign(['Plans compared'], { ...clean, coversBrandAreas: true, text: ['Plans compred'] }).problems, ['it runs into the logo, the contact bar or the text panel', 'missing or misspelt: compared', 'words not asked for: compred']);
    assert.equal(judgeDesign(['Plans compared'], null).ok, false, 'no report is a failed check');
  });

  test('found 2026-10-21: "Diwali traffic is no joke." got a lone car key; an object idea now sits inside a scene of the headline, with its occasion', () => {
    assert.equal(isScene('a car key'), false);
    assert.equal(isScene('A happy golden retriever at home'), true);
    assert.equal(isScene('A driver in Mumbai traffic'), true);
    assert.equal(isScene(''), false);
    assert.deepEqual(occasionOf('Before the Diwali Drive: A Motor Insurance Checklist')?.name, 'Diwali');
    assert.equal(occasionOf('Monsoon car care tips')?.name, 'the monsoon');
    assert.equal(occasionOf('What a broker does'), null);
    const size = sizeFor('4:5');
    const prompt = designPrompt({ kit, heading: 'Diwali traffic is *no joke.*', subject: 'a car key', theme: 'Before the Diwali Drive: A Motor Insurance Checklist', size, setting: 'India', layout: designLayout(size, { logo: true, footer: true }) });
    assert.match(prompt, /a real, lived-in, photorealistic scene that shows what the headline says \("Diwali traffic is no joke\."\), in India, .*with a car key as a small detail inside the scene/);
    assert.match(prompt, /It is Diwali: glowing diyas, marigold garlands and warm string lights/);
    assert.equal(pieceTheme({ title: 'Diwali drive', body: { hook: 'Traffic!', caption: 'x'.repeat(400) } }).length, 'Diwali drive. Traffic!. '.length + 300);
  });

  test("the art director's scene is checked by code: no words to letter, nothing frightening, no brand, a sensible length", () => {
    const good = 'A bustling Indian city street at dusk during Diwali, cars in slow traffic under strings of warm lights.';
    assert.equal(sceneProblem(good), null);
    assert.equal(sceneProblem('A car.'), 'too short');
    assert.equal(sceneProblem('x '.repeat(300)), 'too long');
    assert.match(sceneProblem('A street with a big sign reading SALE above the shops at dusk in the city'), /"sign"/);
    assert.match(sceneProblem('A car crash on a busy road at night under the orange street lights'), /"crash"/);
    assert.equal(sceneProblem('An Acme Insurance advisor smiling at a customer in a bright modern office', { brand: 'Acme Insurance' }), 'it names the brand');
    assert.deepEqual(designModels('seed', 'nano'), ['seed', 'seed', 'nano'], 'Seedream twice (a quarter of the price), then the backup');
    assert.deepEqual(designModels('seed', 'seed'), ['seed', 'seed']);
  });

  test('a designed image is tall 4:5 whenever the format takes it; a slide keeps a text panel only when it has body text', () => {
    assert.equal(designAspect('1.91:1 or 4:5'), '4:5');
    assert.equal(designAspect('1:1'), '1:1');
    const plain = designLayout(sizeFor('4:5'), { logo: true, footer: true });
    const slide = designLayout(sizeFor('4:5'), { logo: true, footer: true, panel: true });
    assert.equal(plain.panelH, 0);
    assert.ok(slide.panelH > 300);
    assert.equal(plain.art.top + plain.art.height + plain.bottom, 1350, 'header, artwork and contact bar fill the image with no overlap');
    assert.equal(slide.art.height, plain.art.height - slide.panelH, 'a slide’s text panel takes its room from the artwork');
    assert.equal(cleanKit({ autoPhotoSource: 'designed' }).autoPhotoSource, 'designed');
  });
});

/**
 * fal and Gemini, stubbed. fal remembers the words each design was asked for; the "vision model" reads back
 * those words, unless `read` says otherwise for that try (a misspelling, a blade).
 */
function stubServices({ reads = [], scene = 'A busy city street at dusk in warm festive light, cars moving slowly under strings of lights, a calm driver smiling behind the wheel.' } = {}) {
  const calls = { designs: [], checks: 0, scenes: 0, prompts: [] };
  let words = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith('https://queue.fal.run/') && init.method === 'POST') {
      const body = JSON.parse(init.body);
      calls.designs.push(u.replace('https://queue.fal.run/', ''));
      calls.prompts.push(body.prompt);
      // The prompt's last sentence lists the allowed words
      words = [...new Set(body.prompt.split('These are the only words in the image, each spelled exactly: ')[1].split('. No other words')[0].match(/"([^"]+)"/g).map((quoted) => quoted.slice(1, -1)))];
      return Response.json({ request_id: 'r1', status_url: 'https://queue.fal.run/x/requests/r1/status', response_url: 'https://queue.fal.run/x/requests/r1' });
    }
    if (u.endsWith('/requests/r1/status')) return Response.json({ status: 'COMPLETED' });
    if (u.endsWith('/requests/r1')) return Response.json({ images: [{ url: 'https://v3.fal.media/files/design.jpg' }] });
    if (u === 'https://v3.fal.media/files/design.jpg') return new Response(jpeg);
    if (u.includes('generativelanguage.googleapis.com')) {
      const body = JSON.parse(init.body);
      const pictures = body.contents[0].parts.filter((part) => part.inline_data).length;
      // The art director (text only): the scene for the design
      if (pictures === 0) {
        calls.scenes += 1;
        return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ scene }) }] }, finishReason: 'STOP' }], usageMetadata: {} });
      }
      assert.equal(pictures, 2, 'the check sees the design and the stamped image');
      const override = reads[calls.checks] ?? {};
      calls.checks += 1;
      const report = { text: words, coversBrandAreas: false, sharpTools: false, bloodOrInjury: false, frightening: false, malformed: false, garbled: false, plain: false, ...override };
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(report) }] }, finishReason: 'STOP' }], usageMetadata: {} });
    }
    throw new Error(`unexpected fetch ${u}`);
  };
  return calls;
}

describe('AI-designed posts in a piece (headless Chrome, stubbed fal and check)', () => {
  const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme' };
  const post = async () => {
    const media = [{ type: 'image', description: 'A happy dog at home', aspectRatio: '', altText: '' }];
    return contentStore.items.insert({ siteId: site.id, platform: 'instagram', format: 'post', title: 'Cover', body: { caption: 'Their health deserves a safety net.', media }, text: 'x', media, hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });
  };

  test('a design that passes its check becomes the card: AI-marked, checked, and its spend recorded', async () => {
    await saveKit(site, { premiumMonthlyUsd: 5, footer: 'acme.in' }, person);
    const calls = stubServices();
    const row = await post();
    const updated = await drawCard(site, row.id, { template: 'designed', heading: 'Their *health* deserves a safety net.' }, person);
    const card = updated.media[0];
    assert.deepEqual([card.width, card.height, card.aiGenerated, card.drawn.template, card.drawn.checked, card.drawn.model], [1080, 1350, true, 'designed', true, 'fal-ai/bytedance/seedream/v5/lite/text-to-image']);
    assert.deepEqual(calls.designs, ['fal-ai/bytedance/seedream/v5/lite/text-to-image']);
    const spent = await mediaSpendStore.find({ siteId: site.id, contentId: row.id });
    assert.deepEqual(spent.map((entry) => [entry.provider, entry.costUsd]), [['fal', 0.035]]);
  });

  test('a failed design is tried again on Seedream, then the backup model; all failing is refused with what went wrong', async () => {
    const seed = 'fal-ai/bytedance/seedream/v5/lite/text-to-image';
    const again = stubServices({ reads: [{ text: ['Their helth deserves a safety net.'] }] });
    const row = await post();
    const updated = await drawCard(site, row.id, { template: 'designed', heading: 'Their *health* deserves a safety net.' }, person);
    assert.equal(updated.media[0].drawn.model, seed, 'a second Seedream try fixes most misspellings, at a quarter of the backup’s price');
    assert.deepEqual(again.designs, [seed, seed]);
    assert.deepEqual((await mediaSpendStore.find({ siteId: site.id, contentId: row.id })).map((entry) => entry.costUsd), [0.035, 0.035], 'both tries were paid for and recorded');

    const backup = stubServices({ reads: [{ plain: true }, { plain: true }] });
    const plainRow = await post();
    assert.equal((await drawCard(site, plainRow.id, { template: 'designed', heading: 'Diwali traffic is *no joke.*' }, person)).media[0].drawn.model, 'fal-ai/nano-banana-pro', 'plain twice: the backup model');
    assert.deepEqual(backup.designs, [seed, seed, 'fal-ai/nano-banana-pro']);
    assert.equal(backup.scenes, 1, 'the art director writes the scene once per design, not once per try');

    stubServices({ reads: [{ sharpTools: true }, { plain: true }, { frightening: true }] });
    const other = await post();
    await assert.rejects(drawCard(site, other.id, { template: 'designed', heading: 'What pet insurance covers' }, person), (err) => err.status === 422 && /blade or needle/.test(err.message) && /looks plain/.test(err.message) && /frighten/.test(err.message));
    assert.equal((await contentStore.items.get(site.id, other.id)).media[0].url, undefined, 'nothing unchecked is kept');
  });

  test("the art director's scene drives the picture; one that breaks a rule is dropped for the code-built scene", async () => {
    const calls = stubServices({ scene: 'A bustling Indian city street at dusk during Diwali, cars and scooters in slow traffic under strings of warm lights, a calm driver smiling behind the wheel of a hatchback.' });
    const row = await post();
    await drawCard(site, row.id, { template: 'designed', heading: 'Diwali traffic is *no joke.*' }, person);
    assert.match(calls.prompts[0], /The hero of the image, photorealistic, .*: A bustling Indian city street at dusk during Diwali/);
    assert.match(calls.prompts[0], /It is Diwali: glowing diyas, marigold garlands/);

    const unsafe = stubServices({ scene: 'A car crash on a busy road at night with a shattered windscreen and the driver bleeding.' });
    const second = await post();
    // The writer's idea was an object ("a car key"): the code-built hero is a scene of the headline around it
    await drawCard(site, second.id, { template: 'designed', heading: 'Diwali traffic is *no joke.*', subject: 'a car key' }, person);
    assert.doesNotMatch(unsafe.prompts[0], /crash|bleeding/, 'a frightening scene never reaches the image model');
    assert.match(unsafe.prompts[0], /a real, lived-in, photorealistic scene that shows what the headline says \("Diwali traffic is no joke\."\)/);
  });

  test('the media agent designs when the kit asks, and falls back to the brand poster when a design cannot be made', async () => {
    await saveKit(site, { autoPhotoSource: 'designed', premiumMonthlyUsd: 5 }, person);
    stubServices();
    const first = await post();
    await autoMedia(site, first.id);
    assert.equal((await contentStore.items.get(site.id, first.id)).media[0].drawn.template, 'designed');

    // No budget: the design is refused before anything is spent, and the piece still gets its picture
    await saveKit(site, { premiumMonthlyUsd: 0 }, person);
    const calls = stubServices();
    const second = await post();
    await autoMedia(site, second.id);
    const row = await contentStore.items.get(site.id, second.id);
    assert.equal(row.media[0].drawn.template, 'poster');
    assert.match(row.mediaAgent.note, /No AI design .*premium budget/);
    assert.deepEqual(calls.designs, [], 'nothing was asked of fal');
  });

  test('a carousel: each slide designed with its body on a code-drawn panel; a slide that fails is drawn by code', async () => {
    await saveKit(site, { premiumMonthlyUsd: 5 }, person);
    // Slide 2's two Seedream tries and its backup design all fail; slides 1 and 3 pass first time
    stubServices({ reads: [{}, { garbled: true }, { garbled: true }, { garbled: true }, {}] });
    const slides = [
      { heading: 'Which cover fits your car?', body: '' },
      { heading: 'Third-party', body: 'Covers your legal liability to others. It does not cover your own vehicle.' },
      { heading: 'Compare plans', body: 'Talk to a real advisor.' },
    ];
    const row = await contentStore.items.insert({ siteId: site.id, platform: 'instagram', format: 'carousel', title: 'Motor cover', body: { caption: 'Which cover?', slides }, text: 'x', media: [], hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });
    const result = await drawSlides(site, row.id, { designed: true }, person);
    assert.deepEqual(result.media.map((item) => item.drawn.template), ['designed', 'slide', 'designed']);
    assert.equal(result.designed, 2);
    assert.match(result.notes[0], /^slide 2: .*garbled/);
  });
});
