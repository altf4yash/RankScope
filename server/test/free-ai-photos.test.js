import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { getBrowser } from '../src/services/crawler/renderer.js';
import { autoMedia } from '../src/services/marketing/media/auto.js';
import { _resetCloudflareAccounts, cloudflareError, cloudflarePhoto, cloudflareRequest, cloudflareSize, freePhotosPerDay } from '../src/services/marketing/media/cloudflare.js';
import { aiPhotoOptions, drawCard, photoBoxFor, photoSubjectFor, saveKit } from '../src/services/marketing/media/index.js';
import { FALLBACK_SUBJECT, fewerPeople, nearestAspect, photoBrief, photoSubject, subjectOfText, withoutPeople } from '../src/services/marketing/media/photoPrompt.js';
import { posterPhotoSize } from '../src/services/marketing/media/templates.js';
import { cleanKit, defaultKit, sizeFor } from '../src/services/marketing/media/kit.js';
import { renderJpeg } from '../src/services/marketing/media/render.js';
import { parseValue, settingByKey } from '../src/services/settings/registry.js';
import { _resetBrandKits } from '../src/store/brandKitStore.js';
import { contentStore } from '../src/store/contentStore.js';
import { _resetMediaSpend, mediaSpendStore } from '../src/store/mediaSpendStore.js';

/** Free AI photos through Cloudflare Workers AI. Cloudflare is stubbed: nothing is called for real. */

const person = { type: 'user', id: 'u1', username: 'dev2' };
const ACCOUNT = 'a'.repeat(32);
const saved = { ...config.media, base: config.publicBaseUrl, fetch: globalThis.fetch };
let dir;
let jpeg;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'rankscope-free-ai-'));
  Object.assign(config.media, { dir, cloudflareAccountId: ACCOUNT, cloudflareApiToken: 'cf-test-token', pixabayApiKey: '' });
  config.publicBaseUrl = 'https://app.example.com';
  _resetBrandKits();
  _resetMediaSpend();
  jpeg = await renderJpeg('<!doctype html><body style="margin:0;background:#0a773c"><script>document.body.dataset.ready="1"</script></body>', { width: 640, height: 800 });
});
after(async () => {
  Object.assign(config.media, saved);
  config.publicBaseUrl = saved.base;
  globalThis.fetch = saved.fetch;
  await (await getBrowser()).close();
  await rm(dir, { recursive: true, force: true });
});

describe('the Cloudflare request (pure)', () => {
  test("sizes are the shape the photo is shown in, its longer side 1280, in multiples of 16", () => {
    assert.deepEqual(cloudflareSize('4:5'), { width: 1024, height: 1280 });
    assert.deepEqual(cloudflareSize('9:16'), { width: 720, height: 1280 });
    assert.deepEqual(cloudflareSize('1.91:1'), { width: 1280, height: 672 });
    assert.deepEqual(cloudflareSize('4:5', { width: 930, height: 557 }), { width: 1280, height: 768 }, "a poster's photo frame");
  });

  test('FLUX.2 takes multipart with a seed; FLUX.1 [schnell] the prompt and 8 steps; Leonardo a negative prompt', () => {
    const form = cloudflareRequest('@cf/black-forest-labs/flux-2-klein-4b', 'A dog', { width: 1024, height: 1280 }, { seed: 7 });
    assert.ok(form.body instanceof FormData);
    assert.deepEqual([form.body.get('prompt'), form.body.get('width'), form.body.get('height'), form.body.get('seed')], ['A dog', '1024', '1280', '7']);
    assert.deepEqual(form.headers, {}, 'fetch sets the multipart boundary itself');
    assert.ok(cloudflareRequest('@cf/black-forest-labs/flux-2-klein-9b', 'A dog', { width: 1024, height: 1280 }).body instanceof FormData, 'klein 9B too');
    assert.deepEqual(JSON.parse(cloudflareRequest('@cf/black-forest-labs/flux-1-schnell', 'A dog', { width: 1, height: 1 }).body), { prompt: 'A dog', steps: 8 });
    const leonardo = JSON.parse(cloudflareRequest('@cf/leonardo/phoenix-1.0', 'A dog', { width: 512, height: 640 }).body);
    assert.deepEqual([leonardo.width, leonardo.height, leonardo.num_steps], [512, 640, 25]);
    assert.match(leonardo.negative_prompt, /extra tails.*merged bodies/);
  });

  test('photos a day per account: by the model, null when not measured', () => {
    assert.deepEqual([freePhotosPerDay('@cf/black-forest-labs/flux-2-klein-4b'), freePhotosPerDay('@cf/black-forest-labs/flux-2-klein-9b'), freePhotosPerDay('@cf/leonardo/phoenix-1.0')], [40, 7, 4]);
    assert.equal(freePhotosPerDay('@cf/black-forest-labs/flux-2-dev'), null);
  });

  test("Cloudflare's refusals in words: the token, the day's allowance, a refused picture", () => {
    assert.match(cloudflareError(401, {}).message, /refused the API token/);
    assert.equal(cloudflareError(429, {}).status, 429);
    assert.match(cloudflareError(400, { errors: [{ code: 4006, message: 'you have used up your daily free allocation of 10,000 neurons' }] }).message, /allowance is used up.*05:30 India time/);
    assert.match(cloudflareError(400, { errors: [{ message: 'Input flagged as NSFW' }] }).message, /would not draw that picture/);
  });

  test('the settings check the account id and the model path; the kit takes the photo source', () => {
    assert.equal(parseValue(settingByKey('media.cloudflareAccountId'), ` ${ACCOUNT} `), ACCOUNT);
    assert.throws(() => parseValue(settingByKey('media.cloudflareAccountId'), 'not-an-id'), /32 letters and numbers/);
    assert.equal(parseValue(settingByKey('media.cloudflareImageModel'), '@cf/black-forest-labs/flux-1-schnell'), '@cf/black-forest-labs/flux-1-schnell');
    assert.throws(() => parseValue(settingByKey('media.cloudflareImageModel'), 'https://evil.example.com'), /Workers AI model id/);
    assert.equal(cleanKit({}).autoPhotoSource, 'stock');
    assert.equal(cleanKit({ autoPhotoSource: 'free-ai' }).autoPhotoSource, 'free-ai');
    assert.throws(() => cleanKit({ autoPhotoSource: 'bot' }), /stock photos, free AI photos or AI-designed posts/);
  });
});

describe('free AI photos in a piece (headless Chrome)', () => {
  const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme' };
  const piece = async () => {
    const media = [{ type: 'image', description: 'A family with their dog at the vet', aspectRatio: '4:5', altText: '' }];
    return contentStore.items.insert({ siteId: site.id, platform: 'instagram', format: 'post', title: 'Vet', body: { caption: 'Is the next vet visit covered?', media }, text: 'x', media, hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });
  };

  test('a photo is asked for with the account, the token and the prompt, and comes back as bytes', async () => {
    const asked = [];
    globalThis.fetch = async (url, init) => {
      asked.push([String(url), init.headers.authorization, init.body.get('prompt')]);
      return Response.json({ success: true, result: { image: jpeg.toString('base64') } });
    };
    const bytes = await cloudflarePhoto('A dog owner at home', { aspect: '4:5', setting: 'India' });
    assert.deepEqual(bytes, jpeg);
    assert.equal(asked[0][0], `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/ai/run/@cf/black-forest-labs/flux-2-klein-4b`);
    assert.equal(asked[0][1], 'Bearer cf-test-token');
    assert.match(asked[0][2], /^A happy, healthy dog at home\. Set in India, in a real place\. Only one dog in the picture, nobody else\..*No text/);
  });

  test('a card with a free AI photo needs no premium budget, is marked as AI, and is logged at no cost', async () => {
    globalThis.fetch = async () => Response.json({ success: true, result: { image: jpeg.toString('base64') } });
    const row = await piece();
    const updated = await drawCard(site, row.id, { template: 'photo', heading: 'Is the next vet visit covered?', photoSource: 'free-ai' }, person);
    const card = updated.media[0];
    assert.deepEqual([card.width, card.height, card.aiGenerated, card.credit.model], [1080, 1350, true, '@cf/black-forest-labs/flux-2-klein-4b']);
    const spent = await mediaSpendStore.find({ siteId: site.id, contentId: row.id });
    assert.deepEqual(spent.map((entry) => [entry.provider, entry.costUsd]), [['cloudflare', 0]]);
  });

  test("the media agent uses a free AI photo when the kit asks, and a drawn card when the day's allowance is used up", async () => {
    await saveKit(site, { autoPhotoSource: 'free-ai' }, person);
    globalThis.fetch = async () => Response.json({ success: true, result: { image: jpeg.toString('base64') } });
    const first = await piece();
    await autoMedia(site, first.id);
    assert.equal((await contentStore.items.get(site.id, first.id)).media[0].credit?.source, 'AI');

    globalThis.fetch = async () => Response.json({ success: false, errors: [{ code: 4006, message: 'daily free allocation used up' }] }, { status: 429 });
    const second = await piece();
    await autoMedia(site, second.id);
    const card = (await contentStore.items.get(site.id, second.id)).media[0];
    assert.ok(card.url, 'the piece still got its picture');
    assert.equal(card.drawn.template, 'poster', 'no stock key here, so the brand poster without a photo');
    assert.equal(card.aiGenerated, undefined);
  });
});

describe('what an AI photo is asked for (pure)', () => {
  test("a designer's description is cleaned into what the camera should see", () => {
    assert.equal(
      photoSubject('Create a professional LinkedIn banner showing a calm pet owner at a desk with a dog nearby. Arrange clearly visible, generic documents labelled claim form, vet invoice and diagnostic report; do not show insurer logos.'),
      'A calm pet owner at a desk with a dog nearby',
    );
    assert.equal(photoSubject('A warm portrait of an Indian pet parent with their dog at home. Include a tablet showing a simple checklist'), 'A warm portrait of an Indian pet parent with their dog at home');
    // Found live: a crowded clinic drew merged bodies and a headless dog
    assert.equal(photoSubject('A family at a busy veterinary clinic with several people around a sick dog on a stretcher, documents and charts on the wall'), 'A pet parent at a veterinary clinic beside a sick dog on a stretcher');
    assert.equal(fewerPeople('An Indian family playing with their puppy'), 'a young Indian pet parent playing with their puppy');
  });

  test("the brief names one moment, one person and the pet, natural anatomy, the frame's shape, and no text", () => {
    const brief = photoBrief('A relieved woman hugging her golden retriever', { setting: 'India', width: 1280, height: 768, people: 'allow' });
    for (const part of ['A relieved woman hugging her golden retriever.', 'Set in India', 'Exactly one person and exactly one dog', 'the dog sitting close beside the person', 'Wide framing', 'No text']) assert.ok(brief.includes(part), part);
    // Body parts are never listed: naming hands and legs drew extra ones (found live, 2026-10-10)
    assert.ok(!/legs|tail|fingers/.test(brief), brief);
    assert.match(photoBrief('x', { width: 720, height: 1280 }), /Vertical framing/);
    // Found live: a post about insurance regulation got a cat on the advisor's desk
    const office = photoBrief(FALLBACK_SUBJECT);
    assert.ok(office.includes('no animals') &&!/pet|animal clearly|four legs/.test(office), office);
    assert.equal(fewerPeople('A couple reviewing their policy'), 'a person reviewing their policy');
    assert.equal(fewerPeople('A man with his two dogs'), 'A man with his dog');
    // A Reel's director lines (found live): the subject is kept, the phone, checklist and laptop go
    assert.equal(photoSubject('Film a vertical home scene with a dog owner beside their dog, speaking to camera while showing a neutral checklist. Cut to close-ups of a blurred veterinary estimate.'), 'A dog owner beside their dog at home');
    assert.equal(photoSubject('Dog owner sits beside their dog and holds a phone displaying a neutral checklist.'), 'Dog owner sits beside their dog');
    assert.equal(photoSubject('Laptop displays a neutral page titled “Compare dog insurance plans.”'), '');
    assert.equal(nearestAspect(930, 557), '16:9');
  });

  test('the agent leaves the person out when there is an animal; a piece about nothing gets what the piece is about', () => {
    // Found live (2026-10-10): a person holding a dog drew a third hand; the dog alone cannot. Nobody sets this
    const alone = photoBrief('A dog owner beside their dog at home', { setting: 'India' });
    assert.match(alone, /^A happy, healthy dog at home\. Set in India, in a real place\. Only one dog in the picture, nobody else\./);
    assert.ok(!/person|hands?\b/.test(alone), alone);
    assert.match(photoBrief('A woman with her golden retriever and tabby cat on the sofa'), /^A happy, healthy golden retriever and a tabby cat on a sofa at home\. Only one dog and one cat in the picture/);
    // What a person typed is drawn as typed
    assert.match(photoBrief('A woman hugging her beagle', { people: 'allow' }), /^A woman hugging her beagle\. Exactly one person and exactly one dog/);
    // People and things with no animal stay as they are, for any business
    assert.equal(withoutPeople('Fresh bread on a bakery counter'), null);
    assert.match(photoBrief('A woman at her desk'), /^A woman at her desk\. One or two people/);
    // A slot with nothing to photograph: what the piece is about
    assert.equal(subjectOfText('Before you enquire about dog insurance, ask what paperwork a claim may need'), 'A happy, healthy dog at home');
    assert.equal(subjectOfText('IRDAI proposes clearer commission disclosure'), FALLBACK_SUBJECT);
    assert.equal(photoSubjectFor({ description: 'Show three themes' }, 'Compare plans', { title: 'Claim paperwork', text: 'Keep your dog’s records' }), 'A happy, healthy dog at home');
    // Nothing about photos in the brand kit: the agent decides
    assert.ok(!('photoPeople' in defaultKit()) && !('photoPeople' in cleanKit({ photoPeople: 'avoid' }, defaultKit())));
  });

  test("a slot's own photo prompt wins; a poster's photo is made at its frame's shape", () => {
    assert.equal(photoSubjectFor({ photo: 'A woman hugging her dog', description: 'Create a banner showing a crowd' }, 'Headline', { title: 'T' }), 'A woman hugging her dog');
    assert.equal(photoSubjectFor({ description: '' }, 'A dog asleep on the sofa', { title: 'T' }), 'A dog asleep on the sofa');
    assert.equal(photoSubjectFor({ photo: 'A woman hugging her dog' }, 'h', {}, '  An Indian couple with their cat  '), 'An Indian couple with their cat', 'what a person typed wins');
    // Found live: a slot briefed as a graphic of ideas has nothing a camera can point at
    const graphic = { description: 'Create a clean branded LinkedIn graphic with the headline “IRDAI distribution reset”. Show three customer-facing themes: commission disclosure and documented suitability.' };
    assert.equal(photoSubjectFor(graphic, 'IRDAI’s proposed distribution reset could make insurance conversations more transparent', { title: 'IRDAI reset' }), FALLBACK_SUBJECT);
    const kit = { ...defaultKit({ domain: 'acme.in' }), phone: '+91 84700 67555' };
    const frame = posterPhotoSize(kit, sizeFor('4:5'));
    assert.ok(frame.width > frame.height, `the 4:5 poster's photo frame is wide (${frame.width}×${frame.height})`);
    assert.deepEqual(photoBoxFor('poster', kit, sizeFor('4:5')), frame);
    assert.deepEqual(photoBoxFor('photo', kit, sizeFor('4:5')), { width: 1080, height: 1350 });
  });
});

describe('three free AI photos to pick from (headless Chrome)', () => {
  const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme' };
  const piece = async (slot = {}) => {
    const media = [{ type: 'image', description: 'A family at a busy clinic with several people around a dog', aspectRatio: '4:5', altText: '', ...slot }];
    return contentStore.items.insert({ siteId: site.id, platform: 'instagram', format: 'post', title: 'Vet', body: { caption: 'x', media }, text: 'x', media, hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });
  };

  test('three are made at the frame shape from the slot\'s photo prompt, stored, logged at no cost; the piece is unchanged', async () => {
    const asked = [];
    globalThis.fetch = async (_url, init) => {
      asked.push({ prompt: init.body.get('prompt'), width: init.body.get('width'), height: init.body.get('height'), seed: init.body.get('seed') });
      return Response.json({ success: true, result: { image: jpeg.toString('base64') } });
    };
    const row = await piece({ photo: 'A relieved woman hugging her golden retriever on the sofa' });
    // One at a time by default: each uses some of the account's daily allowance
    const one = await aiPhotoOptions(site, row.id, { template: 'poster' }, person);
    assert.equal(one.options.length, 1);
    assert.ok(one.today >= 1, "today's count across sites comes back for the screen");
    asked.length = 0;
    const made = await aiPhotoOptions(site, row.id, { template: 'poster', count: 3 }, person);
    assert.equal(made.options.length, 3);
    assert.equal(made.today, one.today + 3);
    assert.ok(made.options.every((option) => /\/api\/public\/media\/[0-9a-f]{32}\.jpg$/.test(option.url)));
    assert.equal(asked.length, 3);
    assert.ok(asked.every((call) => call.prompt.startsWith('A happy, healthy golden retriever on a sofa at home.')));
    assert.ok(Number(asked[0].width) > Number(asked[0].height), "the 4:5 poster's photo frame is wide");
    assert.equal(new Set(asked.map((call) => call.seed)).size, 3, 'each option has its own seed');
    assert.equal((await mediaSpendStore.find({ siteId: site.id, contentId: row.id })).length, 4, 'one, then three: each logged');
    assert.equal((await contentStore.items.get(site.id, row.id)).media[0].url, undefined, 'nothing attached yet');

    const updated = await drawCard(site, row.id, { template: 'poster', heading: 'Is the next vet visit *covered?*', aiPhotoUrl: made.options[1].url }, person);
    assert.deepEqual([updated.media[0].aiGenerated, updated.media[0].credit.source], [true, 'AI']);
    assert.equal((await mediaSpendStore.find({ siteId: site.id, contentId: row.id })).length, 4, 'the chosen one was already logged');
    await assert.rejects(drawCard(site, row.id, { template: 'poster', heading: 'x', aiPhotoUrl: 'https://evil.example.com/a.jpg' }, person), /not one of the photo options/);
  });

  test('a description without a photo prompt is cleaned first; some refused still leaves the rest; all refused says why', async () => {
    let calls = 0;
    let prompt = '';
    globalThis.fetch = async (_url, init) => {
      prompt = init.body.get('prompt');
      calls += 1;
      return calls === 2 ? Response.json({ success: false, errors: [{ message: 'Input flagged as NSFW' }] }, { status: 400 }) : Response.json({ success: true, result: { image: jpeg.toString('base64') } });
    };
    const row = await piece();
    const made = await aiPhotoOptions(site, row.id, { template: 'poster', count: 3 }, person);
    assert.equal(made.options.length, 2);
    assert.match(prompt, /^A happy, healthy dog at a vet clinic\./);

    globalThis.fetch = async () => Response.json({ success: false, errors: [{ message: 'daily free allocation used up' }] }, { status: 429 });
    await assert.rejects(aiPhotoOptions(site, row.id, { template: 'poster' }, person), /allowance is used up/);
  });
});

describe('the backup Cloudflare account', () => {
  const MAIN = 'a'.repeat(32);
  const BACKUP = 'b'.repeat(32);
  test("used only once the main account's daily allowance is used up, then until it resets; both used up says so", async () => {
    _resetCloudflareAccounts();
    Object.assign(config.media, { cloudflareAccountId: MAIN, cloudflareApiToken: 'main-token', cloudflareAccountId2: BACKUP, cloudflareApiToken2: 'backup-token' });
    const calls = [];
    let mainSpent = false;
    let backupSpent = false;
    globalThis.fetch = async (url, init) => {
      const account = String(url).includes(MAIN) ? 'main' : 'backup';
      calls.push([account, init.headers.authorization]);
      if ((account === 'main' && mainSpent) || (account === 'backup' && backupSpent)) return Response.json({ success: false, errors: [{ code: 3036, message: 'you have used up your daily free allocation of 10,000 neurons' }] }, { status: 429 });
      return Response.json({ success: true, result: { image: jpeg.toString('base64') } });
    };
    try {
      await cloudflarePhoto('A dog');
      assert.deepEqual(calls, [['main', 'Bearer main-token']], 'the main account while it has allowance');

      mainSpent = true;
      calls.length = 0;
      assert.ok(await cloudflarePhoto('A dog'));
      assert.deepEqual(calls.map(([account]) => account), ['main', 'backup'], 'refused by the main one: the backup');

      calls.length = 0;
      await cloudflarePhoto('A cat');
      assert.deepEqual(calls.map(([account]) => account), ['backup'], 'the main one is skipped for the rest of the day');

      backupSpent = true;
      calls.length = 0;
      await assert.rejects(cloudflarePhoto('A dog'), /allowance is used up/);

      // Not the allowance (a bad token): said as it is, the backup is not tried
      _resetCloudflareAccounts();
      globalThis.fetch = async () => Response.json({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }, { status: 401 });
      await assert.rejects(cloudflarePhoto('A dog'), /refused the API token/);
      assert.equal(parseValue(settingByKey('media.cloudflareAccountId2'), BACKUP), BACKUP);
    } finally {
      Object.assign(config.media, { cloudflareAccountId: ACCOUNT, cloudflareApiToken: 'cf-test-token', cloudflareAccountId2: '', cloudflareApiToken2: '' });
      _resetCloudflareAccounts();
    }
  });
});
