import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { getBrowser } from '../src/services/crawler/renderer.js';
import { cardHeadline, hasPlannedMedia, MAX_ATTEMPTS, mediaDue, plannedMedia } from '../src/services/marketing/media/auto.js';
import { voiceBlocker } from '../src/services/marketing/media/kit.js';
import { backgroundArgs, concatList, fitClipArgs, frameFilter, joinArgs, sceneArgs } from '../src/services/marketing/video/compose.js';
import { ffmpeg, findFfmpeg, stopSignal, VideoStopped } from '../src/services/marketing/video/ffmpeg.js';
import { _useVideoServices, _videosSettled, rankClips, startVideo, stopVideo, useVideoOption, videoJob } from '../src/services/marketing/video/index.js';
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
  test('a person’s own clip is fitted to its scene, never looped: slow motion up to 1.4×, then its last frame held; a long one is cut', () => {
    const short = fitClipArgs({ file: 'mine.mp4', length: 3, seconds: 4.5, out: 'out.mp4' });
    const filter = short[short.indexOf('-vf') + 1];
    assert.match(filter, /^setpts=1\.4000\*PTS,tpad=stop_mode=clone:stop_duration=0\.300,fps=30/);
    assert.ok(!short.includes('-stream_loop'), 'never looped');
    assert.equal(short[short.indexOf('-t') + 1], '4.500');
    const near = fitClipArgs({ file: 'mine.mp4', length: 4, seconds: 4.8, out: 'out.mp4' });
    assert.match(near[near.indexOf('-vf') + 1], /^setpts=1\.2000\*PTS,fps=30/, 'a little slower, nothing held');
    const long = fitClipArgs({ file: 'mine.mp4', length: 6, seconds: 4, out: 'out.mp4' });
    assert.match(long[long.indexOf('-vf') + 1], /^fps=30/, 'played as it is');
    assert.equal(long[long.indexOf('-t') + 1], '4.000', 'and cut at the scene’s end');
  });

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

  test('what is still missing: a video, slides or an empty picture slot', () => {
    assert.equal(hasPlannedMedia(reel({ media: [{ type: 'video' }] })), false);
    assert.equal(hasPlannedMedia(reel({ media: [{ type: 'video', kind: 'video', url: 'https://x/v.mp4' }] })), true);
    assert.equal(hasPlannedMedia({ format: 'carousel', body: { slides: [{ heading: 'a' }, { heading: 'b' }] }, media: [{ url: 'https://x/1.jpg' }] }), true);
    assert.equal(hasPlannedMedia({ format: 'post', body: {}, media: [{ type: 'image', description: 'cat' }] }), false);
  });

  test('the scheduler retries a piece the agent never finished, three times at most, never one it finished', () => {
    const now = Date.parse('2026-10-14T12:00:00Z');
    const ago = (minutes) => new Date(now - minutes * 60_000).toISOString();
    const waiting = (mediaAgent) => reel({ status: 'pending_approval', media: [{ type: 'video' }], mediaAgent });
    assert.equal(mediaDue(waiting(null), { now }), true, 'never tried (written before the agent, or lost to a restart)');
    assert.equal(mediaDue(waiting({ status: 'working', attempts: 1, at: ago(10) }), { now }), false, 'still making it');
    assert.equal(mediaDue(waiting({ status: 'working', attempts: 1, at: ago(50) }), { now }), true, 'a job lost mid-way');
    assert.equal(mediaDue(waiting({ status: 'working', attempts: 1, at: ago(10) }), { now, bootAt: now - 5 * 60_000 }), true, 'a job from before a restart');
    assert.equal(mediaDue(waiting({ status: 'failed', attempts: 1, at: ago(30) }), { now }), false, 'not again within the hour');
    assert.equal(mediaDue(waiting({ status: 'failed', attempts: 2, at: ago(70) }), { now }), true);
    assert.equal(mediaDue(waiting({ status: 'failed', attempts: MAX_ATTEMPTS, at: ago(70) }), { now }), false, 'left to a person');
    assert.equal(mediaDue(waiting({ status: 'done', attempts: 1, at: ago(70) }), { now }), false, 'a person removed what it made');
    assert.equal(mediaDue(waiting(null), { now, running: true }), false, 'a video is rendering');
    assert.equal(mediaDue({ ...waiting(null), status: 'approved' }, { now }), false, 'only pieces waiting for approval');
  });

  test('a voice that cannot speak says why: not set up, or paid with no budget', () => {
    const kit = (voice, premiumMonthlyUsd = 0) => ({ voice: { provider: voice }, premiumMonthlyUsd });
    assert.equal(voiceBlocker(kit('google'), { google: true }), null);
    assert.match(voiceBlocker(kit('google'), {}), /Google service account/);
    assert.match(voiceBlocker(kit('sarvam'), { google: true }), /Sarvam AI voice needs its API key/);
    assert.match(voiceBlocker(kit('sarvam'), { sarvam: true }), /premium budget is 0/);
    assert.equal(voiceBlocker(kit('elevenlabs', 5), { elevenlabs: true }), null);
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

  test('Stop: a running video ends at once as stopped and a queued one never starts; the piece is untouched', { skip: !ffmpegFound && 'ffmpeg is not installed' }, async () => {
    const media = [{ type: 'video', description: 'The Reel', aspectRatio: '9:16', altText: '' }];
    const insert = () => contentStore.items.insert({ siteId: site.id, ...reel(), body: { ...reel().body, media }, text: 'x', media, hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });
    const first = await insert();
    const second = await insert();
    // The person presses Stop while the first video looks for footage
    _useVideoServices({ searchClips: async () => (videoJob(first.id).status === 'running' && stopVideo(first.id), []) });
    await startVideo(site, first.id, null, { voice: false });
    await startVideo(site, second.id, null, { voice: false });
    assert.equal(videoJob(second.id).status, 'queued');
    assert.equal(stopVideo(second.id).step, 'Stopping');
    await _videosSettled();
    assert.deepEqual([videoJob(first.id).status, videoJob(first.id).error], ['stopped', null]);
    assert.equal(videoJob(second.id).status, 'stopped', 'the queued one never started');
    assert.ok(!(await contentStore.items.get(site.id, first.id)).media[0].url, 'nothing was put on the piece');
    assert.throws(() => stopVideo(first.id), /No video is being made/);
    _useVideoServices({
      synthesize: async (text) => ({ wav: wavOf(Buffer.alloc(Math.round(text.length * 0.05 * SAMPLE_RATE) * 2)), seconds: text.length * 0.05, characters: text.length, voice: { name: 'test' } }),
      searchClips: async () => [],
    });
  });

  test('a new video replaces the piece’s video, the old one is kept to switch back to, and a piece with two is made one', { skip: !ffmpegFound && 'ffmpeg is not installed' }, async () => {
    const old = { type: 'video', kind: 'video', url: '/api/public/media/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.mp4', format: 'mp4', seconds: 25, width: 1080, height: 1920, description: 'The Reel', aspectRatio: '9:16', drawn: { template: 'video' } };
    const extra = { ...old, url: '/api/public/media/bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.mp4', seconds: 27 };
    const media = [old, extra];
    const row = await contentStore.items.insert({ siteId: site.id, ...reel(), body: { ...reel().body, media }, text: 'x', media, hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });
    await startVideo(site, row.id, null, { voice: false, captions: false });
    await _videosSettled();
    assert.equal(videoJob(row.id).status, 'done', videoJob(row.id).error ?? '');
    let piece = await contentStore.items.get(site.id, row.id);
    assert.equal(piece.media.filter((item) => item.kind === 'video').length, 1, 'one video on the piece');
    assert.ok(![old.url, extra.url].includes(piece.media[0].url), 'the new one');
    assert.deepEqual(piece.videoOptions.map((option) => option.seconds), [25, 27], 'both earlier ones kept');

    // Back to the 27-second one: the new one becomes an option in its place
    const made = piece.media[0].url;
    piece = await useVideoOption(site, row.id, { optionId: piece.videoOptions[1].id }, null);
    assert.equal(piece.media[0].url, extra.url);
    assert.deepEqual(piece.videoOptions.map((option) => option.url), [made, old.url]);
    await assert.rejects(useVideoOption(site, row.id, { optionId: 'nope' }, null), /not one of the videos/);

    // A piece from before the fix, still carrying two: the second becomes its video, the first an option
    const two = await contentStore.items.insert({ siteId: site.id, ...reel(), body: { ...reel().body, media }, text: 'x', media, hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });
    const fixed = await useVideoOption(site, two.id, { mediaIndex: 1 }, null);
    assert.deepEqual([fixed.media.length, fixed.media[0].url, fixed.videoOptions[0].url], [1, extra.url, old.url]);
  });

  test('Stop kills the ffmpeg encode in progress',{ skip: !ffmpegFound && 'ffmpeg is not installed' }, async () => {
    const controller = new AbortController();
    const started = Date.now();
    // A 10-minute encode that would take a long while; stopped after 300 ms
    setTimeout(() => controller.abort(), 300);
    await assert.rejects(stopSignal.run(controller.signal, () => ffmpeg(['-f', 'lavfi', '-i', 'testsrc=s=1920x1080:d=600', '-c:v', 'libx264', '-preset', 'veryslow', path.join(dir, 'long.mp4')])), VideoStopped);
    assert.ok(Date.now() - started < 5000, `stopped in ${Date.now() - started} ms`);
  });

  test('a person’s own clip (the Manual tab) takes its scene: no stock search for it, the rest as usual, and the video says so', { skip: !ffmpegFound && 'ffmpeg is not installed' }, async () => {
    // A 2-second landscape test clip, as a person would make in a clip tool
    const clip = path.join(dir, 'my-scene.mp4');
    await ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=red:s=640x360:d=2', '-pix_fmt', 'yuv420p', clip]);
    const searched = [];
    _useVideoServices({ searchClips: async (query) => (searched.push(String(query)), []) });
    const media = [{ type: 'video', description: 'The Reel', aspectRatio: '9:16', altText: '' }];
    const row = await contentStore.items.insert({ siteId: site.id, ...reel(), body: { ...reel().body, media }, text: 'x', media, hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });
    await startVideo(site, row.id, null, { voice: false, captions: false, ownClips: { 0: { file: clip, width: 640, height: 360, seconds: 2 } } });
    await _videosSettled();
    assert.equal(videoJob(row.id).status, 'done', videoJob(row.id).error ?? '');
    const video = (await contentStore.items.get(site.id, row.id)).media[0];
    assert.equal(video.drawn.ownClips, 1);
    assert.ok(searched.length > 0, 'the second scene still looks for footage');
    assert.ok(!searched.some((query) => /clinic/i.test(query)), `the first scene is never searched for: ${searched.join(' | ')}`);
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

  test('a voice that is not set up is skipped: the video is captioned instead, and says why; asked for by name, it refuses', { skip: !ffmpegFound && 'ffmpeg is not installed' }, async () => {
    let spoken = 0;
    _useVideoServices({ synthesize: async () => (spoken += 1, assert.fail('nothing is spoken')), searchClips: async () => [], voiceReady: () => ({ google: false }) });
    const media = [{ type: 'video', description: 'The Reel', aspectRatio: '9:16', altText: '' }];
    const row = await contentStore.items.insert({ siteId: site.id, ...reel(), body: { ...reel().body, media }, text: 'x', media, hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });
    await assert.rejects(startVideo(site, row.id, null, { voice: true }), /No voiceover: the Google voice needs/);
    let finished = null;
    const job = await startVideo(site, row.id, null, { captions: false, onFinish: (done) => (finished = done) });
    assert.deepEqual([job.voice, job.captions], [false, true], 'captions on: a silent video without them says nothing');
    assert.match(job.voiceSkipped, /Google service account/);
    await _videosSettled();
    const video = (await contentStore.items.get(site.id, row.id)).media[0];
    assert.deepEqual([video.drawn.voice, video.drawn.captions], [null, true]);
    assert.match(video.drawn.voiceSkipped, /Google service account/);
    assert.equal(finished?.status, 'done', 'the media agent hears how it went');
    assert.equal(spoken, 0);
    _useVideoServices({
      synthesize: async (text) => ({ wav: wavOf(Buffer.alloc(Math.round(text.length * 0.05 * SAMPLE_RATE) * 2)), seconds: text.length * 0.05, characters: text.length, voice: { name: 'test' } }),
      searchClips: async () => [],
    });
  });
});
