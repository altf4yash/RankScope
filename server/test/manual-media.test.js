import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { getBrowser } from '../src/services/crawler/renderer.js';
import { makeManualVideo, manualJobs, manualUpload, removeSceneClip, sceneSeconds, storeFromLink, uploadSceneClip, writeManualPrompts } from '../src/services/marketing/media/manual.js';
import { ffmpeg, findFfmpeg } from '../src/services/marketing/video/ffmpeg.js';
import { createReadStream } from 'node:fs';
import { renderJpeg } from '../src/services/marketing/media/render.js';
import { storeBuffer, storeUpload } from '../src/services/marketing/publishing/uploads.js';
import { contentStore } from '../src/store/contentStore.js';
import { imageInfo } from '../src/services/marketing/publishing/media.js';
import { readStored } from '../src/services/marketing/publishing/uploads.js';

/** The Manual tab (media/manual.js): prompts to make a piece's media by hand, and uploads into the right slot. The AI is stubbed. */

const person = { type: 'user', id: 'u1', username: 'dev2' };
const saved = { dir: config.media.dir, provider: config.ai.provider, gemini: { ...config.ai.gemini }, maxRetries: config.ai.maxRetries, fetch: globalThis.fetch };
let jpeg;
const ffmpegFound = await findFfmpeg();
let dir;
let answer = null;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'rankscope-manual-'));
  config.media.dir = dir;
  Object.assign(config.ai, { provider: 'gemini', maxRetries: 0 });
  config.ai.gemini.apiKey = 'gemini-test';
  jpeg = await renderJpeg('<!doctype html><body style="margin:0;background:#cfe8d5"><script>document.body.dataset.ready="1"</script></body>', { width: 900, height: 900 });
  globalThis.fetch = async (url) => {
    if (!String(url).includes('generativelanguage.googleapis.com')) throw new Error(`unexpected fetch ${url}`);
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] }, finishReason: 'STOP' }], usageMetadata: {} });
  };
});
after(async () => {
  globalThis.fetch = saved.fetch;
  config.media.dir = saved.dir;
  await (await getBrowser()).close();
  await rm(dir, { recursive: true, force: true });
  config.ai.provider = saved.provider;
  config.ai.maxRetries = saved.maxRetries;
  Object.assign(config.ai.gemini, saved.gemini);
});

const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme Insurance' };
const slides = [
  { heading: 'Know your cover', body: 'Read what your plan pays for.' },
  { heading: 'Check waiting periods', body: 'Some treatments wait 30 days.' },
  { heading: 'Keep papers ready', body: 'Bills and reports speed up a claim.' },
];
const insert = (fields) => contentStore.items.insert({ siteId: site.id, title: 'A piece', text: 'x', hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 2, media: [], ...fields });

describe('what a person can make by hand (pure)', () => {
  test('a carousel is a picture per slide, a script one video, a post a picture per image slot; text alone has nothing', () => {
    const carousel = manualJobs({ format: 'carousel', body: { slides } });
    assert.deepEqual(carousel.map((job) => [job.kind, job.index, job.title, job.counter]), [['slide', 0, 'Slide 1 of 3', '1/3'], ['slide', 1, 'Slide 2 of 3', '2/3'], ['slide', 2, 'Slide 3 of 3', '3/3']]);
    const reel = manualJobs({ platform: 'instagram', format: 'reel', media: [{ type: 'video', description: 'The reel' }], body: { scenes: [{ seconds: 4, visual: 'A dog at the door', voiceover: 'Diwali is loud.' }, { seconds: 5, visual: 'A quiet room', voiceover: 'Make a safe corner.' }] } }, { videoAspect: '9:16' });
    assert.deepEqual([reel[0].kind, reel[0].index, reel[0].ratio, reel[0].scenes.map((scene) => scene.voiceover)], ['video', 0, '9:16', ['Diwali is loud.', 'Make a safe corner.']]);
    const post = manualJobs({ format: 'post', title: 'Pets and Diwali', body: { hook: 'Diwali can feel loud for pets. Here is how to help.' }, media: [{ type: 'image', aspectRatio: '1:1' }] });
    assert.deepEqual([post[0].kind, post[0].heading, post[0].ratio], ['image', 'Diwali can feel loud for pets.', '1:1']);
    assert.deepEqual(manualJobs({ format: 'post', body: { caption: 'Words only' }, media: [] }), []);
  });

  test('a scene asks for a clip as long as its voice line takes, never shorter than the script planned', () => {
    // The user's Diwali Reel (2026-10-23): 3–4 s planned, but the lines take 4–5 s to say
    assert.equal(sceneSeconds({ seconds: 4, voiceover: 'Check the expiry date, coverage, exclusions and limits before you leave.' }), 5);
    assert.equal(sceneSeconds({ seconds: 3, voiceover: 'Before Diwali travel, check your motor policy.' }), 3);
    assert.equal(sceneSeconds({ seconds: 6, voiceover: 'Short line.' }), 6, 'the plan wins when it is longer');
    assert.equal(sceneSeconds({ visual: 'No words' }), null);
  });
});

describe('the Manual tab (memory stores, stubbed AI, headless Chrome)', () => {
  test('the prompts: the art director’s when it keeps to the rules, else code’s; the words to check; the voiceover', async () => {
    const row = await insert({ platform: 'instagram', format: 'carousel', body: { caption: 'Know your cover before you claim.', slides } });
    answer = {
      look: 'A bright Indian home in morning light, a golden retriever.',
      images: [
        { id: 'slide-1', prompt: 'A premium Instagram slide, portrait 4:5, a bright Indian living room in warm morning light. Exactly one golden retriever sits on a rug, big and close, looking at the viewer. In the upper left, a big, flat, heavy headline reading exactly "Know your cover" in deep green.' },
        { id: 'slide-2', prompt: 'A premium slide with a sticker reading "Get a quote" and a big headline reading exactly "Check waiting periods" over a sunny room with exactly one cat on a sofa, warm light, cosy and calm, photorealistic.' },
      ],
      scenes: [],
    };
    const updated = await writeManualPrompts(site, row.id, person);
    const { items, version } = updated.manualPrompts;
    assert.equal(version, 2, 'kept with the version it was written for');
    assert.equal(items.length, 3);
    assert.match(items[0].prompt, /^A premium Instagram slide, portrait 4:5[\s\S]*\nThese are the only words in the image, each spelled exactly: "Know your cover"\.[^\n]*\nAspect ratio 4:5 \(portrait, 1080×1350\)\.$/, 'the art director’s prompt, closed by code’s rules, one per line');
    assert.doesNotMatch(items[1].prompt, /Get a quote/, 'a prompt asking for words nobody approved is replaced by code’s template');
    assert.match(items[1].prompt, /"Check waiting periods"/);
    assert.deepEqual(items[0].words, ['Know your cover']);
    assert.match(items[0].prompt, /the lower third is quiet too, with every word and the main face above it, for a text card/, 'room for the slide’s own text, which the app adds on upload');

    const reel = await insert({ platform: 'instagram', format: 'reel', media: [{ type: 'video', description: 'The reel' }], body: { caption: 'x', scenes: [{ seconds: 4, visual: 'A dog at the door', voiceover: 'Diwali is loud.' }, { seconds: 5, visual: 'A dog in a quiet room', voiceover: 'Make a safe corner.' }] } });
    answer = { look: 'Warm festive home', images: [], scenes: [{ number: 1, prompt: 'A golden retriever peeks from behind a curtain as soft lights glow outside, warm, cosy, handheld camera.' }, { number: 2, prompt: 'Thick smoke fills the room.' }] };
    const video = (await writeManualPrompts(site, reel.id, person)).manualPrompts.items[0];
    assert.match(video.scenes[0].prompt, /^A golden retriever peeks .*Vertical 9:16 video clip, about 4 seconds, .*No text, captions, logos or watermarks\.$/);
    assert.doesNotMatch(video.scenes[1].prompt, /smoke/, 'a frightening clip prompt is replaced by the scene’s own description');
    assert.equal(video.voiceover, 'Diwali is loud.\nMake a safe corner.');

    const empty = await insert({ platform: 'linkedin', format: 'post', body: { caption: 'Words only' } });
    await assert.rejects(writeManualPrompts(site, empty.id, person), (err) => err.status === 409);
  });

  test('a video’s scenes take the person’s own clips: kept with their prompts, through a rewrite, and joined by the engine', { skip: !ffmpegFound && 'ffmpeg is not installed' }, async () => {
    // Scene numbers match the engine's plan: a Reel's scene is its own index; a long video's chapters follow its title scene
    assert.deepEqual(manualJobs({ format: 'video', platform: 'youtube', body: { hook: 'Hi', chapters: [{ heading: 'A', script: 'One' }, { heading: 'B', script: '' }, { heading: 'C', script: 'Three' }] } })[0].scenes.map((scene) => [scene.number, scene.planIndex]), [[1, 1], [2, 2]]);
    const reel = await insert({ platform: 'instagram', format: 'reel', media: [{ type: 'video', description: 'The reel' }], body: { caption: 'x', scenes: [{ seconds: 4, visual: 'A dog at the door', voiceover: 'Diwali is loud.' }, { seconds: 5, visual: 'A quiet room', voiceover: 'Make a safe corner.' }] } });
    await assert.rejects(uploadSceneClip(site, reel.id, 1, person, async () => ({})), (err) => err.status === 409, 'the prompts come first');
    answer = { look: 'Warm home', images: [], scenes: [{ number: 1, prompt: 'A dog by the door, warm light.' }, { number: 2, prompt: 'A quiet room, warm light.' }] };
    await writeManualPrompts(site, reel.id, person);
    await assert.rejects(makeManualVideo(site, reel.id, person), (err) => err.status === 409 && /at least one scene clip/.test(err.message));

    const file = path.join(dir, 'made-in-a-tool.mp4');
    await ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=blue:s=720x1280:d=3', '-pix_fmt', 'yuv420p', file]);
    const upload = () => storeUpload(createReadStream(file), { declaredType: 'video/mp4', name: 'scene1.mp4' });
    const withClip = await uploadSceneClip(site, reel.id, 1, person, upload);
    const clip = withClip.manualPrompts.items[0].scenes[0].clip;
    assert.deepEqual([Math.round(clip.seconds), clip.width, clip.height], [3, 720, 1280], 'measured by ffmpeg');
    assert.equal(withClip.media[0].url, undefined, 'not on the piece until the video is made');
    await assert.rejects(uploadSceneClip(site, reel.id, 2, person, () => storeBuffer(jpeg, { name: 'x.jpg', format: 'jpg' })), (err) => err.status === 400 && /video clip/.test(err.message));

    answer = { look: 'Warm home', images: [], scenes: [{ number: 1, prompt: 'A new take on scene one.' }, { number: 2, prompt: 'A new take on scene two.' }] };
    const rewritten = await writeManualPrompts(site, reel.id, person);
    assert.equal(rewritten.manualPrompts.items[0].scenes[0].clip.url, clip.url, 'writing the prompts again keeps the clip');
    assert.equal(rewritten.manualPrompts.setAside, undefined);

    // The piece is rewritten and scene 1 now shows something else: its old clip is set aside, and the tab says so
    await contentStore.items.update(site.id, reel.id, { body: { caption: 'x', scenes: [{ seconds: 4, visual: 'A family packing the car', voiceover: 'Before you travel, check your cover.' }, { seconds: 5, visual: 'A quiet room', voiceover: 'Make a safe corner.' }] } });
    const changed = await writeManualPrompts(site, reel.id, person);
    assert.equal(changed.manualPrompts.items[0].scenes[0].clip, undefined, 'a clip for a changed scene does not carry over');
    assert.equal(changed.manualPrompts.setAside, 1);

    // Put back on the unchanged script, the clip can be removed as usual
    await contentStore.items.update(site.id, reel.id, { body: { caption: 'x', scenes: [{ seconds: 4, visual: 'A dog at the door', voiceover: 'Diwali is loud.' }, { seconds: 5, visual: 'A quiet room', voiceover: 'Make a safe corner.' }] } });
    await writeManualPrompts(site, reel.id, person);
    await uploadSceneClip(site, reel.id, 1, person, upload);
    assert.equal((await removeSceneClip(site, reel.id, 1, person)).manualPrompts.items[0].scenes[0].clip, null);
  });

  test('a picture dragged in from another tab is fetched by its link, safely; a private one gets the copy-and-paste tip', async () => {
    await assert.rejects(storeFromLink('not a link'), (err) => err.status === 400 && /Copy image/.test(err.message));
    await assert.rejects(storeFromLink('blob:https://chatgpt.com/123'), (err) => err.status === 400 && /Ctrl\+V/.test(err.message));
    await assert.rejects(storeFromLink('http://127.0.0.1/secret.png'), (err) => err.status === 400 && /cannot be used/.test(err.message), 'never an internal address');
    const realFetch = globalThis.fetch;
    const png = await renderJpeg('<!doctype html><body style="margin:0;background:#fff"><script>document.body.dataset.ready="1"</script></body>', { width: 300, height: 300 });
    let answer = null;
    globalThis.fetch = async () => answer();
    try {
      answer = () => new Response('no', { status: 403 });
      await assert.rejects(storeFromLink('https://93.184.215.14/a.png'), (err) => /keeps its pictures private\. Right-click/.test(err.message));
      answer = () => new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } });
      await assert.rejects(storeFromLink('https://93.184.215.14/page'), (err) => /a page, not a picture/.test(err.message));
      answer = () => new Response(png, { status: 200, headers: { 'content-type': 'image/jpeg' } });
      const stored = await storeFromLink('https://93.184.215.14/made.jpg');
      assert.deepEqual([stored.kind, stored.width, stored.height], ['image', 300, 300]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test('an upload goes in its slot: a slide with the logo, contact strip and its own text added by code; a video in the video slot', async () => {
    const row = await insert({ platform: 'instagram', format: 'carousel', body: { caption: 'Cover', slides }, media: [{ type: 'image', description: 'The writer’s one picture idea' }] });
    const upload = () => storeBuffer(jpeg, { name: 'mine.jpg', format: 'jpg' });
    const updated = await manualUpload(site, row.id, 1, { brand: true }, person, upload);
    assert.deepEqual(updated.media.map((item) => item.type), ['slide', 'slide', 'slide'], 'laid out one slide per slot, as drawn slides are');
    const slide = updated.media[1];
    assert.deepEqual([slide.drawn.template, slide.drawn.branded, slide.width, slide.height], ['manual', true, 1080, 1350], 'branded at the slide’s own size');
    assert.equal(imageInfo(await readStored(slide.url)).width, 1080);
    assert.equal(updated.media[0].url, undefined, 'the other slides are untouched');

    const plain = await manualUpload(site, row.id, 2, { brand: false }, person, upload);
    assert.deepEqual([plain.media[2].drawn.branded, plain.media[2].width], [false, 900], 'without branding, the picture as it was made');

    const reel = await insert({ platform: 'instagram', format: 'reel', media: [{ type: 'thumbnail' }, { type: 'video', description: 'The reel' }], body: { caption: 'x', scenes: [{ seconds: 4, visual: 'A dog', voiceover: 'Hi.' }] } });
    const withVideo = await manualUpload(site, reel.id, 1, {}, person, async () => ({ kind: 'video', url: '/api/public/media/0123456789abcdef0123456789abcdef.mp4', format: 'mp4', width: 1080, height: 1920 }));
    assert.deepEqual([withVideo.media[1].kind, withVideo.media[1].type, withVideo.media[1].credit.source], ['video', 'video', 'Made by hand']);
    await assert.rejects(manualUpload(site, reel.id, 1, {}, person, upload), (err) => err.status === 400 && /finished video/.test(err.message), 'a picture is not the video');
    await assert.rejects(manualUpload(site, reel.id, 5, {}, person, upload), (err) => err.status === 400);
  });
});
