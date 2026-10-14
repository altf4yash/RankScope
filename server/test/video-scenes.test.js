import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { getBrowser } from '../src/services/crawler/renderer.js';
import { defaultKit } from '../src/services/marketing/media/kit.js';
import { FALLBACK_SUBJECT } from '../src/services/marketing/media/photoPrompt.js';
import { saveKit } from '../src/services/marketing/media/index.js';
import { renderJpeg } from '../src/services/marketing/media/render.js';
import { motionArgs, MOTIONS } from '../src/services/marketing/video/compose.js';
import { ffmpeg, findFfmpeg } from '../src/services/marketing/video/ffmpeg.js';
import { _useVideoServices, _videosSettled, startVideo, videoJob } from '../src/services/marketing/video/index.js';
import { VERTICAL, videoPlan } from '../src/services/marketing/video/plan.js';
import { isStrongMatch, pickScenes, pieceSubject, sceneSubject } from '../src/services/marketing/video/scenes.js';
import { SAMPLE_RATE, wavOf } from '../src/services/marketing/video/tts.js';
import { _resetBrandKits } from '../src/store/brandKitStore.js';
import { contentStore } from '../src/store/contentStore.js';
import { _resetMediaSpend, mediaSpendStore } from '../src/store/mediaSpendStore.js';

/** What each scene of a video shows, chosen automatically: matching footage, else a matching photo, else a free AI photo. */

const person = { type: 'user', id: 'u1', username: 'dev2' };
const saved = { ...config.media, base: config.publicBaseUrl, fetch: globalThis.fetch };
const clip = (id, tags) => ({ id, tags, seconds: 8, width: 1080, height: 1920, url: `https://cdn.pixabay.com/video/${id}.mp4` });
const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme', categories: ['Pet'] };
// AI photos in a video only when the brand kit chose free AI photos
const kit = { ...defaultKit(site), autoPhotoSource: 'free-ai' };
let dir;
let jpeg;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'rankscope-scenes-'));
  Object.assign(config.media, { dir, cloudflareAccountId: 'a'.repeat(32), cloudflareApiToken: 'cf-test-token' });
  config.publicBaseUrl = 'https://app.example.com';
  _resetBrandKits();
  _resetMediaSpend();
  jpeg = await renderJpeg('<!doctype html><body style="margin:0;background:#c98a4b"><script>document.body.dataset.ready="1"</script></body>', { width: 720, height: 1280 });
});
after(async () => {
  Object.assign(config.media, saved);
  config.publicBaseUrl = saved.base;
  globalThis.fetch = saved.fetch;
  _useVideoServices({});
  await (await getBrowser()).close();
  await rm(dir, { recursive: true, force: true });
});

const cloudflare = (refuse = () => false) => {
  const prompts = [];
  globalThis.fetch = async (_url, init) => {
    prompts.push(init.body.get('prompt'));
    if (refuse(prompts.length)) return Response.json({ success: false, errors: [{ message: 'daily free allocation used up' }] }, { status: 429 });
    return Response.json({ success: true, result: { image: jpeg.toString('base64') } });
  };
  return prompts;
};
const reel = (scenes) => ({ body: { hook: 'Hook', scenes, cta: 'Compare' }, title: 'Reel' });

describe('matching (pure)', () => {
  test("footage matches only when its tags name most of the scene's words, as whole words; layout words do not count", () => {
    assert.equal(isStrongMatch(clip('1', 'dog, veterinarian, clinic'), 'dog veterinarian checkup'), true);
    assert.equal(isStrongMatch(clip('2', 'dog, park, running'), 'dog veterinarian checkup'), false, 'found live: any dog clip for any dog line');
    assert.equal(isStrongMatch(clip('3', 'dandelion, flower, two bunches, plant'), 'two neutral plan'), false, 'found live: "plan" is not "plant"');
    assert.equal(isStrongMatch(clip('4', 'man, tailor measurements, measuring tape estimate'), 'veterinary estimate lies'), false, 'found live: a tailor');
    assert.equal(isStrongMatch(clip('5', 'vet, veterinarians, dogs'), 'dog veterinarian'), true, 'plurals count');
  });

  test("a scene's photo shows the writer's camera prompt, else its filmed line; a piece's subject is its first scene that names something", () => {
    assert.equal(sceneSubject({ photo: 'A woman hugging her beagle', visual: 'Close-up of a checklist' }), 'A woman hugging her beagle');
    assert.equal(sceneSubject({ photo: '', visual: 'A vet examining a calm beagle on the table', narration: '' }), 'A vet examining a calm beagle on the table');
    assert.equal(sceneSubject({ photo: '', visual: 'Close-up of a hand scrolling through a checklist', narration: 'Check the exclusions.' }), FALLBACK_SUBJECT);
    assert.equal(pieceSubject({ scenes: [{ visual: 'Policy pages', narration: 'Read exclusions.' }, { visual: 'A man walking his dog', narration: '' }] }), 'A man walking his dog');
  });

  test('a still picture moves: a slow zoom or pan, the scene\'s exact length, from a picture twice the frame', () => {
    const args = motionArgs({ image: 'p.jpg', frame: VERTICAL, seconds: 4, motion: 'pan-left', out: 'o.mp4' }).join(' ');
    assert.match(args, /scale=2160:3840.*zoompan=z='1\.12':x='\(iw-iw\/zoom\)\*\(1-on\/120\)'.*d=120:s=1080x1920:fps=30/);
    assert.match(motionArgs({ image: 'p.jpg', frame: VERTICAL, seconds: 2, motion: 'zoom-in', out: 'o.mp4' }).join(' '), /z='1\+0\.12\*on\/60'/);
    assert.equal(MOTIONS.length, 4);
  });
});

describe('choosing the scenes (headless Chrome)', async () => {
  const ffmpegFound = await findFfmpeg();
  test('matching footage, else a matching stock photo, else a free AI photo; never a loose clip; AI photos logged at no cost', async () => {
    const prompts = cloudflare();
    const plan = videoPlan(reel([
      { seconds: 2, visual: 'Vet examining a dog', voiceover: 'A vet visit can be costly.', onScreenText: 'Vet', search: 'dog veterinarian checkup', photo: '' },
      { seconds: 2, visual: 'Calendar on a desk', voiceover: 'Waiting periods matter.', onScreenText: 'Wait', search: 'calendar desk', photo: 'A man checking a calendar beside his dog' },
      { seconds: 2, visual: 'Folder of claim papers', voiceover: 'Keep your records.', onScreenText: 'Records', search: 'folder records', photo: 'A woman organising papers with her cat nearby' },
    ]), { categories: ['Pet'] });
    const search = async (query) => (query.startsWith('dog veterinarian') ? [clip('10', 'dog, park'), clip('11', 'dog, veterinarian, checkup')] : query.startsWith('folder') ? [clip('30', 'folder, blue, office')] : []);
    const photoSearch = async (query) => ({ photos: query.startsWith('calendar') ? [{ id: '501', tags: 'calendar, desk, office' }] : [] });
    const scenes = await pickScenes(site, 'piece-1', plan, kit, person, { search, photoSearch, photoDownload: async () => ({ buffer: jpeg }) });
    assert.deepEqual([scenes[0].pick.kind, scenes[0].pick.clip.id], ['stock', '11'], 'the vet clip, not the park one');
    assert.deepEqual([scenes[1].pick.kind, scenes[1].pick.photoId], ['stockPhoto', '501']);
    assert.equal(scenes[2].pick.kind, 'photo', 'the folder clip names one word of two: not used; the AI photo of the line');
    assert.ok(prompts.at(-1).startsWith('A happy, healthy cat at home.'));
    assert.equal(prompts.length, 1, 'one AI photo: the others found stock');
    assert.equal((await mediaSpendStore.find({ siteId: site.id, contentId: 'piece-1' })).length, 1);
  });

  test('stock photos chosen in the brand kit: no AI photo, though Cloudflare is set up', async () => {
    const prompts = cloudflare();
    const plan = videoPlan(reel([
      { seconds: 2, visual: 'A man walking his dog in the park', voiceover: 'Your dog deserves care.', onScreenText: 'Care', search: 'man dog park', photo: '' },
      { seconds: 2, visual: 'Folder of claim papers', voiceover: 'Keep your records.', onScreenText: 'Records', search: 'folder records', photo: 'A woman organising papers with her cat nearby' },
    ]), { categories: ['Pet'] });
    const photoSearch = async (query) => ({ photos: query.includes('dog') ? [{ id: 'd1', tags: 'man, dog, park' }, { id: 'd2', tags: 'man, dog, park, walk' }] : [] });
    const scenes = await pickScenes(site, 'piece-stock', plan, defaultKit(site), person, { search: async () => [], photoSearch, photoDownload: async () => ({ buffer: jpeg }) });
    assert.equal(prompts.length, 0, 'Cloudflare is set up, but the kit says stock');
    assert.ok(!scenes.some((scene) => scene.pick.kind === 'photo'), 'no scene is an AI photo');
  });

  test("no AI photo today: a scene that names nothing gets a photo of what the piece is about, else a nearby scene's picture", async () => {
    cloudflare(() => true);
    const plan = videoPlan(reel([
      { seconds: 2, visual: 'A man walking his dog in the park', voiceover: 'Your dog deserves care.', onScreenText: 'Care', search: 'man dog park', photo: '' },
      { seconds: 2, visual: 'Policy pages show exclusions', voiceover: 'Read exclusions carefully.', onScreenText: 'Exclusions', search: 'policy pages exclusions', photo: '' },
      { seconds: 2, visual: 'A form', voiceover: 'Fill it in.', onScreenText: 'Form', search: 'paperwork form', photo: '' },
    ]), { categories: ['Pet'] });
    const asked = [];
    let downloads = 0;
    const photoSearch = async (query) => {
      asked.push(query);
      return { photos: query.includes('dog') ? [{ id: 'a', tags: 'man, dog, park, walk' }, { id: 'b', tags: 'man, dog, leash' }, { id: 'c', tags: 'man, dog, park' }] : [] };
    };
    // The second scene's first photo will not download (found live: Pixabay throttling): its next one is used
    const photoDownload = async () => {
      downloads += 1;
      if (downloads === 2) throw new Error('Pixabay answered 404 for the photo.');
      return { buffer: jpeg };
    };
    const scenes = await pickScenes(site, 'piece-2', plan, kit, person, { search: async () => [], photoSearch, photoDownload });
    assert.equal(scenes[0].pick.kind, 'stockPhoto');
    assert.equal(scenes[1].pick.kind, 'stockPhoto', "the piece's subject (a man and his dog), not the background");
    assert.notEqual(scenes[1].pick.photoId, scenes[0].pick.photoId, 'each photo used once');
    assert.ok(asked.includes('man dog park'));
    assert.equal(scenes[2].pick.kind, 'stockPhoto', 'all three photos of the subject used or failed: the nearest scene\'s photo again, not the bare background');
    assert.equal(scenes[2].pick.borrowed, true);
    assert.equal(scenes[2].pick.photoId, scenes[1].pick.photoId);
  });

  test('a scene that names nothing borrows an unused clip that matched a nearby scene; the background only when nothing was found', async () => {
    const prompts = cloudflare();
    const plan = videoPlan(reel([
      { seconds: 2, visual: 'A car on a city road', voiceover: 'Third-party cover is the law.', onScreenText: 'Law', search: 'car city road', photo: '' },
      { seconds: 6, visual: 'Four quick text cards: valid licence, lawful use', voiceover: 'Check the exclusions.', onScreenText: 'Exclusions', search: '', photo: '' },
    ]), { categories: ['Motor'] });
    const search = async (query) => (query.startsWith('car city') ? [clip('71', 'car, city, road'), clip('72', 'car, road, city, traffic')] : []);
    const scenes = await pickScenes(site, 'piece-borrow', plan, defaultKit(site), person, { search, photoSearch: async () => ({ photos: [] }), photoDownload: async () => ({ buffer: jpeg }) });
    assert.equal(prompts.length, 0);
    assert.deepEqual([scenes[1].pick.kind, scenes[1].pick.borrowed], ['stock', true]);
    assert.notEqual(scenes[1].pick.clip.id, scenes[0].pick.clip.id, 'the other matching clip, not a repeat');
    const none = await pickScenes(site, 'piece-none', plan, defaultKit(site), person, { search: async () => [], photoSearch: async () => ({ photos: [] }), photoDownload: async () => ({ buffer: jpeg }) });
    assert.deepEqual(none.map((scene) => scene.pick.kind), ['backdrop', 'backdrop']);
  });

  test('a Reel is made from the chosen scenes: the photo scene moves, the piece is marked as AI-made', { skip: !ffmpegFound && 'ffmpeg is not installed' }, async () => {
    cloudflare();
    const tone = (seconds) => wavOf(Buffer.alloc(Math.round(seconds * SAMPLE_RATE) * 2));
    _useVideoServices({
      synthesize: async (text) => ({ wav: tone(1), seconds: 1, characters: text.length, voice: { name: 'test' } }),
      searchClips: async (query) => (query.startsWith('dog veterinarian') ? [clip('11', 'dog, veterinarian, checkup')] : []),
      downloadClip: async (_clip, file) => {
        await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=size=1080x1920:rate=30', '-t', '3', '-pix_fmt', 'yuv420p', file]);
        return file;
      },
      searchPhotos: async () => ({ photos: [] }),
    });
    await saveKit(site, { autoPhotoSource: 'free-ai' }, person);
    const scenes = [
      { seconds: 2, visual: 'Vet examining a dog', voiceover: 'A vet visit can be costly.', onScreenText: 'Vet', search: 'dog veterinarian checkup', photo: '' },
      { seconds: 2, visual: 'A checklist', voiceover: 'Check the exclusions.', onScreenText: 'Check', search: 'checklist exclusions', photo: 'A worried woman stroking her beagle at home' },
    ];
    const media = [{ type: 'video', description: 'The Reel', aspectRatio: '9:16', altText: '' }];
    const row = await contentStore.items.insert({ siteId: site.id, platform: 'instagram', format: 'reel', title: 'Vet bills', body: { hook: 'Vet bills?', scenes, cta: 'Compare plans', media }, text: 'x', media, hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });
    await startVideo(site, row.id, person, { captions: false, music: false });
    await _videosSettled();
    assert.equal(videoJob(row.id).status, 'done', videoJob(row.id).error ?? '');
    const video = (await contentStore.items.get(site.id, row.id)).media[0];
    assert.deepEqual([video.drawn.clips, video.drawn.aiScenes, video.aiGenerated], [['11'], 1, true]);
    await unlink(path.join(dir, video.url.split('/').pop())).catch(() => {});
  });
});
