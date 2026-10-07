import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { getBrowser } from '../src/services/crawler/renderer.js';
import { cardHeadline, plannedMedia } from '../src/services/marketing/media/auto.js';
import { backgroundArgs, concatList, frameFilter, joinArgs, sceneArgs } from '../src/services/marketing/video/compose.js';
import { findFfmpeg } from '../src/services/marketing/video/ffmpeg.js';
import { _useVideoServices, _videosSettled, rankClips, startVideo, videoJob } from '../src/services/marketing/video/index.js';
import { captionChunks, LANDSCAPE, stockQueries, subjectFallbacks, VERTICAL, videoPlan } from '../src/services/marketing/video/plan.js';
import { chooseVoice, SAMPLE_RATE, splitScript, wavOf } from '../src/services/marketing/video/tts.js';
import { imageInfo, videoInfo } from '../src/services/marketing/publishing/media.js';
import { readStored } from '../src/services/marketing/publishing/uploads.js';
import { contentStore } from '../src/store/contentStore.js';

/** M8 video engine: a Reel, Short or YouTube video made from the approved script. */

const reel = (overrides = {}) => ({
  platform: 'instagram',
  format: 'reel',
  title: 'Is surgery covered?',
  body: {
    hook: 'Could your dog’s next surgery bill be covered?',
    scenes: [
      { seconds: 3, visual: 'A dog at the veterinarian clinic', voiceover: 'Could your dog’s next surgery bill be covered?', onScreenText: '' },
      { seconds: 5, visual: 'Close up of a vet examining a puppy', voiceover: 'Plans differ. Check what each plan pays for.', onScreenText: 'Check what it pays for' },
    ],
    caption: 'x',
    cta: 'Compare plans online',
    hashtags: [],
  },
  ...overrides,
});

describe('planning (pure)', () => {
  test('a Reel: one scene per scripted scene, the hook on screen first, footage searched from what is filmed', () => {
    const plan = videoPlan(reel(), { categories: ['Pet Insurance'] });
    assert.deepEqual(plan.frame, VERTICAL);
    assert.equal(plan.scenes.length, 2);
    assert.equal(plan.scenes[0].onScreen, 'Could your dog’s next surgery bill be covered?', 'the hook when the first scene has no line');
    assert.equal(plan.scenes[1].onScreen, 'Check what it pays for');
    // Fallbacks come from the category the piece is about, its own words first
    assert.deepEqual(plan.scenes[1].queries, ['vet examining puppy', 'examining puppy', 'vet examining', 'dog', 'puppy', 'pet insurance', 'vet']);
    assert.equal(plan.cta, 'Compare plans online');
  });

  test('a YouTube video: a title scene for the hook, then one scene per chapter, landscape', () => {
    const plan = videoPlan({ title: 'Claims', body: { titles: ['How pet claims work'], hook: 'Here is how.', chapters: [{ time: '0:00', heading: 'What to file', script: 'You file the bill.', broll: 'paperwork on a desk' }, { time: '1:00', heading: 'Empty', script: '', broll: '' }], cta: 'Subscribe' } });
    assert.deepEqual(plan.frame, LANDSCAPE);
    assert.deepEqual(plan.scenes.map((scene) => [scene.kind, scene.onScreen]), [['title', 'How pet claims work'], ['chapter', 'What to file']]);
    assert.throws(() => videoPlan({ body: { caption: 'just a post' } }), /no scenes or chapters/);
  });

  test('captions: a few words at a time, in order, covering the whole line', () => {
    const chunks = captionChunks('Could your dog’s next surgery bill be covered? Check what each plan pays for.', 6);
    assert.ok(chunks.every((chunk) => chunk.text.split(' ').length <= 5 && chunk.text.length <= 30));
    assert.equal(chunks[0].start, 0);
    assert.equal(chunks.at(-1).end, 6);
    assert.ok(chunks.every((chunk, index) => index === 0 || chunk.start === chunks[index - 1].end));
    assert.match(chunks.find((chunk) => /covered\?$/.test(chunk.text)).text, /covered\?$/, 'a sentence ends a chunk');
    assert.deepEqual(captionChunks('', 3), []);
  });

  test('footage searches drop filler and direction words; the writer\'s own words come first', () => {
    assert.deepEqual(stockQueries('Slow motion shot of a happy family playing with their dog', ['pet insurance']), ['happy family playing', 'family playing', 'happy family', 'pet insurance', 'happy']);
    assert.equal(stockQueries('Shoot a warm, natural vertical video of an Indian dog and owner at home', [])[0], 'indian dog owner');
    assert.equal(stockQueries('LinkedIn landscape image: show a healthy dog beside its owner', [])[0], 'healthy dog owner');
    assert.equal(stockQueries('anything', [], 'Dog owner sofa')[0], 'dog owner sofa');
    assert.deepEqual(stockQueries('', ['health']), ['health']);
  });

  test('category fallbacks come only from what the piece is about, the most-mentioned first', () => {
    const categories = ['Motor', 'Health', 'Pet'];
    assert.deepEqual(subjectFallbacks('Hereditary conditions: the dog detail. Your dog, your vet, a medical bill.', categories), ['dog', 'vet', 'pet', 'medical', 'health']);
    assert.deepEqual(subjectFallbacks('A dog article', ['Motor']), [], 'never another category\'s pictures');
  });

  test('clips whose tags name the searched words come first; then the video\'s shape', () => {
    const clips = [
      { id: '1', tags: 'dentist, chair, clinic', width: 1920, height: 1080, seconds: 20 },
      { id: '2', tags: 'dog, veterinarian, pet', width: 1920, height: 1080, seconds: 10 },
      { id: '3', tags: 'dog, veterinarian', width: 1080, height: 1920, seconds: 10 },
    ];
    assert.deepEqual(rankClips(clips, 'dog veterinarian', VERTICAL).map((clip) => clip.id), ['3', '2', '1']);
  });
});

describe('the voice (pure)', () => {
  const voices = [
    { name: 'en-IN-Standard-A', languageCodes: ['en-IN'], ssmlGender: 'FEMALE' },
    { name: 'en-IN-Neural2-B', languageCodes: ['en-IN'], ssmlGender: 'MALE' },
    { name: 'en-IN-Chirp3-HD-Aoede', languageCodes: ['en-IN'], ssmlGender: 'FEMALE' },
    { name: 'en-IN-Chirp3-HD-Charon', languageCodes: ['en-IN'], ssmlGender: 'MALE' },
    { name: 'hi-IN-Wavenet-A', languageCodes: ['hi-IN'], ssmlGender: 'FEMALE' },
  ];
  test('the most natural family for the language, in the gender asked for', () => {
    assert.equal(chooseVoice(voices, { language: 'en-IN', gender: 'FEMALE' }).name, 'en-IN-Chirp3-HD-Aoede');
    assert.equal(chooseVoice(voices, { language: 'en-IN', gender: 'MALE' }).name, 'en-IN-Chirp3-HD-Charon');
    assert.equal(chooseVoice(voices, { language: 'hi-IN', gender: 'MALE' }).name, 'hi-IN-Wavenet-A', 'the best there is, when the gender has none');
    assert.equal(chooseVoice(voices, { language: 'ta-IN' }), null);
  });
  test('a long script is split at sentence ends under the size limit; WAV length is exact', () => {
    const parts = splitScript('One sentence here. '.repeat(400), 1000);
    assert.ok(parts.length > 5 && parts.every((part) => Buffer.byteLength(part) <= 1000 && part.endsWith('.')));
    const wav = wavOf(Buffer.alloc(SAMPLE_RATE * 2));
    assert.equal(wav.length, 44 + SAMPLE_RATE * 2);
    assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  });
});

describe('ffmpeg commands (pure)', () => {
  test('a clip near the frame\'s shape is cropped; a landscape clip in a vertical frame sits over a blurred copy', () => {
    assert.doesNotMatch(frameFilter(0, { width: 1080, height: 1920 }, VERTICAL, 'f0'), /gblur/);
    assert.match(frameFilter(0, { width: 1920, height: 1080 }, VERTICAL, 'f0'), /split=2.*gblur.*overlay=\(W-w\)\/2:\(H-h\)\/2/);
  });
  test('a background loops each clip for its share; a scene draws captions only while they are said', () => {
    const bg = backgroundArgs({ clips: [{ file: 'a.mp4', width: 1920, height: 1080, seconds: 3 }, { file: 'b.mp4', width: 1080, height: 1920, seconds: 3 }], frame: VERTICAL, out: 'bg.mp4' });
    assert.deepEqual(bg.slice(0, 6), ['-stream_loop', '-1', '-t', '3.000', '-i', 'a.mp4']);
    assert.match(bg.join(' '), /concat=n=2:v=1:a=0/);
    const scene = sceneArgs({ background: 'bg.mp4', audio: null, overlays: ['o.png'], captions: [{ file: 'c.png', start: 0.5, end: 1.75 }], duration: 4, out: 's.mp4' });
    const graph = scene[scene.indexOf('-filter_complex') + 1];
    assert.match(scene.join(' '), /anullsrc=r=48000:cl=stereo/, 'silence when there is no voice');
    assert.match(graph, /\[0:v\]\[2:v\]overlay=0:0\[v1\]/);
    assert.match(graph, /\[v1\]\[3:v\]overlay=0:0:enable='between\(t,0\.50,1\.75\)'\[v2\]/);
    assert.deepEqual(scene.slice(scene.indexOf('-t', 12), scene.indexOf('-t', 12) + 2), ['-t', '4.000']);
    assert.equal(concatList(['C:\\work\\a.mp4', "it's.mp4"]), "file 'C:/work/a.mp4'\nfile 'it'\\''s.mp4'");
    assert.deepEqual(joinArgs({ list: 'l.txt', out: 'v.mp4' }).slice(-4), ['copy', '-movflags', '+faststart', 'v.mp4']);
  });
});

describe('the media agent (pure)', () => {
  test('what it makes for each kind of piece, and the headline it starts from', () => {
    assert.equal(plannedMedia(reel()), 'video');
    assert.equal(plannedMedia({ format: 'carousel', body: { slides: [{ heading: 'a' }, { heading: 'b' }] }, media: [] }), 'slides');
    assert.equal(plannedMedia({ format: 'post', body: {}, media: [{ type: 'image', description: 'cat' }] }), 'card');
    assert.equal(plannedMedia({ format: 'post', body: {}, media: [{ type: 'image', url: 'https://x/a.jpg' }] }), null, 'already has its picture');
    assert.equal(cardHeadline({ body: { caption: 'Is your cat’s next vet visit covered? Compare plans online.' } }), 'Is your cat’s next vet visit covered?');
  });
});

describe('making a video (ffmpeg + headless Chrome; stand-in voice, no footage)', async () => {
  const ffmpegFound = await findFfmpeg();
  const saved = { dir: config.media.dir, base: config.publicBaseUrl, key: config.media.pixabayApiKey };
  const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme', categories: ['Pet Insurance'] };
  let dir;
  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'rankscope-video-'));
    config.media.dir = dir;
    config.publicBaseUrl = 'https://app.example.com';
    config.media.pixabayApiKey = '';
    _useVideoServices({
      synthesize: async (text) => ({ wav: wavOf(Buffer.alloc(Math.round(text.length * 0.05 * SAMPLE_RATE) * 2)), seconds: text.length * 0.05, characters: text.length, voice: { name: 'test' } }),
      searchClips: async () => [],
    });
  });
  after(async () => {
    Object.assign(config.media, { dir: saved.dir, pixabayApiKey: saved.key });
    config.publicBaseUrl = saved.base;
    _useVideoServices({});
    await (await getBrowser()).close();
    await rm(dir, { recursive: true, force: true });
  });

  test('without a voice nothing is spoken and each scene stays up long enough to read; without captions none are drawn', { skip: !ffmpegFound && 'ffmpeg is not installed' }, async () => {
    let spoken = 0;
    _useVideoServices({ synthesize: async () => (spoken += 1, assert.fail('a silent video is never spoken')), searchClips: async () => [] });
    const media = [{ type: 'video', description: 'The Reel', aspectRatio: '9:16', altText: '' }];
    const insert = () => contentStore.items.insert({ siteId: site.id, ...reel(), body: { ...reel().body, media }, text: 'x', media, hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });

    const silent = await insert();
    await startVideo(site, silent.id, null, { voice: false });
    await _videosSettled();
    assert.equal(videoJob(silent.id).status, 'done', videoJob(silent.id).error ?? '');
    const quiet = (await contentStore.items.get(site.id, silent.id)).media[0];
    assert.deepEqual([quiet.drawn.voice, quiet.drawn.captions], [null, true]);
    // Scene 1: 3s planned, but 45 characters take ~3.8s to read; scene 2: 5s planned; plus the 2.5s end card
    assert.ok(quiet.seconds >= 3.8 + 5 + 2.5 - 0.1, `${quiet.seconds}s`);

    const bare = await insert();
    await startVideo(site, bare.id, null, { voice: false, captions: false });
    await _videosSettled();
    const plain = (await contentStore.items.get(site.id, bare.id)).media[0];
    assert.deepEqual([plain.drawn.voice, plain.drawn.captions], [null, false]);
    assert.equal(plain.seconds, 3 + 5 + 2.5, 'silent and uncaptioned, the script\'s own lengths');
    assert.equal(spoken, 0);
    _useVideoServices({
      synthesize: async (text) => ({ wav: wavOf(Buffer.alloc(Math.round(text.length * 0.05 * SAMPLE_RATE) * 2)), seconds: text.length * 0.05, characters: text.length, voice: { name: 'test' } }),
      searchClips: async () => [],
    });
  });

  test('a Reel is rendered, kept as an MP4 and attached to the piece\'s video slot; approval is asked again', { skip: !ffmpegFound && 'ffmpeg is not installed' }, async () => {
    const media = [{ type: 'video', description: 'The Reel', aspectRatio: '9:16', altText: '' }];
    const row = await contentStore.items.insert({ siteId: site.id, ...reel(), body: { ...reel().body, media }, text: 'x', media, hashtags: [], quality: { passed: true }, status: 'approved', approvalStatus: 'approved', version: 1 });
    const job = await startVideo(site, row.id, { type: 'user', id: 'u1', username: 'dev2' });
    assert.equal(job.status, 'queued');
    await _videosSettled();
    const done = videoJob(row.id);
    assert.equal(done.status, 'done', done.error ?? '');
    const piece = await contentStore.items.get(site.id, row.id);
    const video = piece.media[0];
    assert.deepEqual([video.kind, video.format, video.width, video.height, video.description], ['video', 'mp4', 1080, 1920, 'The Reel']);
    assert.ok(video.seconds > 4 && video.seconds < 10, `${video.seconds}s: the voice, the pause and the end card`);
    assert.equal(piece.status, 'pending_approval');
    assert.equal(videoInfo(await readStored(video.url))?.format, 'mp4');
    assert.deepEqual(await readdir(path.join(dir, '.work')), [], 'the working files are cleaned up');
    assert.equal(imageInfo(Buffer.alloc(0)), null);
  });
});
