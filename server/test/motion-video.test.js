import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import * as cheerio from 'cheerio';
import { config } from '../src/config/index.js';
import { getBrowser } from '../src/services/crawler/renderer.js';
import { assetsFor, getKit, saveKit } from '../src/services/marketing/media/index.js';
import { cleanKit, defaultKit } from '../src/services/marketing/media/kit.js';
import { ffmpeg, findFfmpeg, mediaSeconds } from '../src/services/marketing/video/ffmpeg.js';
import { hyperframesBin, hyperframesEnv, progressOf } from '../src/services/marketing/video/hyperframes.js';
import { _useVideoServices, _videosSettled, startVideo, videoJob } from '../src/services/marketing/video/index.js';
import { fillParts, MOTION_END_SECONDS, motionHtml, videoStyleFor } from '../src/services/marketing/video/motion.js';
import { captionChunks, LANDSCAPE, VERTICAL } from '../src/services/marketing/video/plan.js';
import { SAMPLE_RATE, wavOf } from '../src/services/marketing/video/tts.js';
import { mediaFile } from '../src/services/marketing/publishing/uploads.js';
import { _resetBrandKits } from '../src/store/brandKitStore.js';
import { contentStore } from '../src/store/contentStore.js';

/** The Motion video style (HyperFrames). The render is stubbed in the engine tests: it takes minutes for real. */

const person = { type: 'user', id: 'u1', username: 'dev2' };
const kit = { ...defaultKit({ domain: 'acme.in' }), colors: { primary: '#0a773c', accent: '#d82813', dark: '#111827', light: '#f5f7fb' }, phone: '+91 98765 43210' };

describe('Motion (pure)', () => {
  test('Motion only for a vertical video when the kit chose it; long landscape videos stay standard', () => {
    assert.equal(videoStyleFor({ videoStyle: 'motion' }, VERTICAL), 'motion');
    assert.equal(videoStyleFor({ videoStyle: 'motion' }, LANDSCAPE), 'standard');
    assert.equal(videoStyleFor({ videoStyle: 'standard' }, VERTICAL), 'standard');
    assert.equal(videoStyleFor({}, VERTICAL), 'standard');
    assert.equal(cleanKit({ videoStyle: 'motion' }).videoStyle, 'motion');
    assert.equal(cleanKit({}).videoStyle, 'standard');
    assert.throws(() => cleanKit({ videoStyle: 'cinematic' }), /standard or the motion video style/);
  });

  test('a scene’s footage fills it: clips in turn, again from the start when they run out', () => {
    const parts = fillParts([{ src: 'a.mp4', length: 4, landscape: true }, { src: 'b.mp4', length: 3 }], 12);
    assert.deepEqual(parts.map((part) => [part.src, part.seconds]), [['a.mp4', 4], ['b.mp4', 3], ['a.mp4', 4], ['b.mp4', 1]]);
    assert.equal(parts[0].landscape, true);
    assert.deepEqual(fillParts([{ src: 'c.mp4', length: 0 }], 5).map((part) => part.seconds), [5], 'a clip with no known length fills the scene');
    assert.deepEqual(fillParts([], 5), []);
  });

  test('the composition: every video and voice a top-level clip with its own id, captions word by word, the end card, one timeline', async () => {
    const assets = await assetsFor(kit);
    const scenes = [
      { start: 0, duration: 4, media: { kind: 'video', parts: [{ src: 'assets/s0-0.mp4', seconds: 4, landscape: true }] }, onScreen: 'Third-party: others’ losses', chunks: captionChunks('Covers your liability to others.', 3.6, { maxWords: 4, maxChars: 26 }), voice: 'assets/voice-0.wav' },
      { start: 4, duration: 3, media: { kind: 'image', src: 'assets/s1.jpg', motion: 'pan-left' }, onScreen: 'Compare plans', chunks: [], voice: null },
      { start: 7, duration: 2, media: { kind: 'backdrop' }, onScreen: '', chunks: [], voice: null },
    ];
    const html = motionHtml({ frame: VERTICAL, kit, assets, scenes, end: { start: 9, duration: MOTION_END_SECONDS, cta: 'Compare plans online' } });
    const $ = cheerio.load(html);
    assert.equal($('#root').attr('data-duration'), String(9 + MOTION_END_SECONDS));
    // Found in the trial: a video inside a timed scene shows the wrong frames; one without an id renders frozen
    assert.equal($('section video, section audio').length, 0);
    const media = $('#root > video, #root > audio');
    assert.equal(media.length, 3, 'a landscape clip is two videos (framed over its blurred copy) plus one voice');
    const ids = media.map((_, el) => $(el).attr('id')).get();
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(media.get().every((el) => $(el).attr('data-start') && $(el).attr('data-duration')));
    assert.equal($('#s0 .marker .hw').map((_, el) => $(el).text()).get().join(' '), 'others’ losses', 'the marked words sit on the marker');
    assert.equal($('.caption .cw .t').map((_, el) => $(el).text()).get().join(' '), 'Covers your liability to others.');
    assert.match($('#end h2').text(), /Compare plans online/);
    assert.match($('#end .foot').text(), /\+91 98765 43210/);
    assert.match(html, /window\.__timelines\['main'\] = tl;/);
    assert.match(html, /<script src="assets\/gsap\.min\.js"><\/script>/, 'GSAP from the project folder, never a CDN');
    assert.doesNotMatch(html, /https?:\/\//, 'nothing is fetched from the network');
    assert.doesNotMatch(html, /#s0 \.marker'.*#s1 \.marker'/s);
    assert.doesNotMatch(html, /'#s1 \.marker'/, 'no marker animation where the headline has no marker');
  });

  test('HyperFrames runs with its usage reporting and update checks off, on our ffmpeg; its progress lines are read', () => {
    const env = hyperframesEnv({ PATH: 'x' }, { ffmpeg: 'C:/tools/ffmpeg/bin/ffmpeg.exe', chrome: 'C:/chrome/chrome.exe' });
    assert.deepEqual([env.HYPERFRAMES_NO_TELEMETRY, env.DO_NOT_TRACK, env.HYPERFRAMES_NO_UPDATE_CHECK], ['1', '1', '1']);
    // Found live: HyperFrames also looks for ffmpeg on PATH, and winget's ffmpeg is not on it
    assert.equal(env.PATH, ['C:/tools/ffmpeg/bin', 'x'].join(path.delimiter));
    const windows = hyperframesEnv({ Path: 'y' }, { ffmpeg: 'C:/tools/ffmpeg/bin/ffmpeg.exe', chrome: null });
    assert.deepEqual([windows.Path, windows.PATH], [['C:/tools/ffmpeg/bin', 'y'].join(path.delimiter), undefined], 'Windows spells it Path: the same key is extended, not a second one added');
    assert.equal(hyperframesEnv({ PATH: 'z' }, { ffmpeg: 'ffmpeg', chrome: null }).PATH, 'z', 'an ffmpeg already on PATH leaves it alone');
    assert.equal(env.HYPERFRAMES_FFPROBE_PATH, path.join('C:/tools/ffmpeg/bin', 'ffprobe.exe'));
    assert.equal(env.HYPERFRAMES_BROWSER_PATH, 'C:/chrome/chrome.exe');
    // Found live: a bare "ffmpeg" given as a path made HyperFrames refuse ("FFprobe not found"); unset, it searches PATH
    const onPath = hyperframesEnv({}, { ffmpeg: 'ffmpeg', chrome: null });
    assert.deepEqual([onPath.HYPERFRAMES_FFMPEG_PATH, onPath.HYPERFRAMES_FFPROBE_PATH], [undefined, undefined]);
    assert.equal(progressOf('@hf-progress {"code":"encode","done":180,"total":360,"pct":45}'), 45);
    assert.equal(progressOf('  ██████  90%  Encoding frame 360/360'), null);
    assert.equal(progressOf('@hf-progress {broken'), null);
    assert.ok(hyperframesBin()?.endsWith(path.join('bin', 'hyperframes.mjs')), 'installed with the server');
  });
});

describe('Motion in the video engine (ffmpeg; the render stubbed)', async () => {
  const ffmpegFound = await findFfmpeg();
  const saved = { dir: config.media.dir, key: config.media.pixabayApiKey };
  const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme', categories: ['Pet Insurance'] };
  const tone = (seconds) => wavOf(Buffer.alloc(Math.round(seconds * SAMPLE_RATE) * 2));
  let dir;

  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'rankscope-motion-'));
    config.media.dir = dir;
    config.media.pixabayApiKey = '';
    _resetBrandKits();
  });
  after(async () => {
    Object.assign(config.media, { dir: saved.dir, pixabayApiKey: saved.key });
    _useVideoServices({});
    await (await getBrowser()).close();
    await rm(dir, { recursive: true, force: true });
  });

  const piece = () => {
    const media = [{ type: 'video', description: 'The Reel', aspectRatio: '9:16', altText: '' }];
    const body = { hook: 'Is surgery covered?', scenes: [{ seconds: 3, visual: 'A dog at the vet', voiceover: 'Is your dog’s surgery covered?', onScreenText: 'Is *surgery* covered?' }], cta: 'Compare plans', media };
    return contentStore.items.insert({ siteId: site.id, platform: 'instagram', format: 'reel', title: 'Surgery', body, text: 'x', media, hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });
  };

  test('the kit chose Motion: the scenes go to HyperFrames as a project, and a silent render gets a sound track', { skip: !ffmpegFound && 'ffmpeg is not installed' }, async () => {
    const projects = [];
    _useVideoServices({
      synthesize: async (text) => ({ wav: tone(1.2), seconds: 1.2, characters: text.length, voice: { name: 'test' } }),
      searchClips: async () => [],
      // A stand-in render: checks the project, then writes a short silent video as HyperFrames would without a voice
      renderMotion: async (project, out) => {
        const html = await readFile(path.join(project, 'index.html'), 'utf8');
        await access(path.join(project, 'assets', 'gsap.min.js'));
        await access(path.join(project, 'assets', 'voice-0.wav'));
        projects.push(html);
        const seconds = Number(cheerio.load(html)('#root').attr('data-duration'));
        await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=size=1080x1920:rate=30', '-t', String(seconds), '-pix_fmt', 'yuv420p', out]);
        return out;
      },
    });
    await saveKit(site, { videoStyle: 'motion' }, person);
    const row = await piece();
    const job = await startVideo(site, row.id, person);
    await _videosSettled();
    assert.equal(videoJob(row.id).status, 'done', videoJob(row.id).error ?? '');
    assert.equal(projects.length, 1);
    assert.match(projects[0], /class="marker"/, 'the starred word is on the marker');
    const video = (await contentStore.items.get(site.id, row.id)).media[0];
    assert.equal(video.drawn.style, 'motion');
    assert.equal(video.drawn.styleFallback, undefined);
    const stored = await mediaSeconds(await mediaFile(String(video.url).split('/').pop()));
    assert.equal(stored.audio, true, 'a sound track was added for the music mix and the platforms');
    assert.equal(Math.round(stored.seconds), Math.round(1.6 + MOTION_END_SECONDS));
    assert.ok(job.id);
  });

  test('a Motion render that fails: the same scenes are made in the standard style, and the reason is kept', { skip: !ffmpegFound && 'ffmpeg is not installed' }, async () => {
    _useVideoServices({
      synthesize: async (text) => ({ wav: tone(1.2), seconds: 1.2, characters: text.length, voice: { name: 'test' } }),
      searchClips: async () => [],
      renderMotion: async () => {
        throw new Error('HyperFrames stopped (1): Chrome crashed');
      },
    });
    await saveKit(site, { videoStyle: 'motion' }, person);
    const row = await piece();
    await startVideo(site, row.id, person);
    await _videosSettled();
    const job = videoJob(row.id);
    assert.equal(job.status, 'done', job.error ?? '');
    assert.deepEqual([job.style, job.styleFallback], ['standard', 'HyperFrames stopped (1): Chrome crashed']);
    const video = (await contentStore.items.get(site.id, row.id)).media[0];
    assert.deepEqual([video.drawn.style, video.drawn.styleFallback], ['standard', 'HyperFrames stopped (1): Chrome crashed']);
    assert.equal((await getKit(site)).kit.videoStyle, 'motion', 'the kit keeps its choice; the next video tries Motion again');
  });
});
