import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { getBrowser } from '../src/services/crawler/renderer.js';
import { drawCard, saveKit } from '../src/services/marketing/media/index.js';
import { renderJpeg } from '../src/services/marketing/media/render.js';
import { elevenMusic, elevenSpeak } from '../src/services/marketing/premium/eleven.js';
import { _falPollMs, aiPhoto, clipDuration, falImageSize, falPrompt } from '../src/services/marketing/premium/fal.js';
import { assertBudget, estimateVideo, premiumStatus, recordSpend } from '../src/services/marketing/premium/index.js';
import { musicArgs } from '../src/services/marketing/video/compose.js';
import { ffmpeg, findFfmpeg } from '../src/services/marketing/video/ffmpeg.js';
import { _useVideoServices, _videosSettled, startVideo, videoJob } from '../src/services/marketing/video/index.js';
import { SAMPLE_RATE, wavOf } from '../src/services/marketing/video/tts.js';
import { imageInfo } from '../src/services/marketing/publishing/media.js';
import { _resetBrandKits } from '../src/store/brandKitStore.js';
import { contentStore } from '../src/store/contentStore.js';
import { _resetMediaSpend, mediaSpendStore } from '../src/store/mediaSpendStore.js';

/** Premium media (paid): fal.ai photos and clips, ElevenLabs voice and music, each site's monthly budget. No test spends. */

const person = { type: 'user', id: 'u1', username: 'dev2' };
const saved = { ...config.media, base: config.publicBaseUrl, fetch: globalThis.fetch };
let dir;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'rankscope-premium-'));
  Object.assign(config.media, { dir, falApiKey: 'fal-test-key', elevenLabsApiKey: 'eleven-test-key' });
  config.publicBaseUrl = 'https://app.example.com';
  _falPollMs(1);
  _resetBrandKits();
  _resetMediaSpend();
});
after(async () => {
  Object.assign(config.media, saved);
  config.publicBaseUrl = saved.base;
  globalThis.fetch = saved.fetch;
  _falPollMs();
  _useVideoServices({});
  await (await getBrowser()).close();
  await rm(dir, { recursive: true, force: true });
});

describe('the providers (stubbed: nothing is spent)', () => {
  test('fal: queued, polled until done, the photo downloaded from fal\'s own host only; prompts forbid text', async () => {
    const jpeg = await renderJpeg('<!doctype html><body style="margin:0;background:#0a773c"><script>document.body.dataset.ready="1"</script></body>', { width: 64, height: 80 });
    const calls = [];
    let polls = 0;
    globalThis.fetch = async (url, init = {}) => {
      calls.push([String(url), init.method ?? 'GET', init.headers?.authorization ?? null]);
      if (String(url) === `https://queue.fal.run/${config.media.falImageModel}`) {
        const body = JSON.parse(init.body);
        assert.match(body.prompt, /^A happy, healthy dog at home\. Set in India, in a real place\. Only one dog in the picture, nobody else\..*No text/);
        assert.equal(body.image_size, 'portrait_4_3');
        return Response.json({ request_id: 'r1', status_url: 'https://queue.fal.run/x/requests/r1/status', response_url: 'https://queue.fal.run/x/requests/r1' });
      }
      if (String(url).endsWith('/status')) return Response.json({ status: (polls += 1) < 2 ? 'IN_PROGRESS' : 'COMPLETED' });
      if (String(url).endsWith('/requests/r1')) return Response.json({ images: [{ url: 'https://v3.fal.media/files/a.jpg' }] });
      if (String(url) === 'https://v3.fal.media/files/a.jpg') return new Response(jpeg);
      return new Response('{}', { status: 404 });
    };
    const bytes = await aiPhoto('A dog owner at home', { aspect: '4:5', setting: 'India' });
    assert.equal(imageInfo(bytes).format, 'jpg');
    assert.equal(calls[0][2], 'Key fal-test-key');
    assert.equal(polls, 2);

    globalThis.fetch = async (url) => (String(url).includes('queue.fal.run/') && !String(url).includes('requests') ? Response.json({ request_id: 'r2', status_url: 's', response_url: 'https://queue.fal.run/x/requests/r2' }) : String(url) === 's' ? Response.json({ status: 'COMPLETED' }) : Response.json({ images: [{ url: 'https://evil.example.com/a.jpg' }] }));
    await assert.rejects(aiPhoto('x'), /somewhere unexpected/);
    assert.deepEqual([falImageSize('9:16'), falImageSize('16:9'), falImageSize('1:1')], ['portrait_16_9', 'landscape_16_9', 'square_hd']);
    assert.deepEqual([clipDuration(3), clipDuration(5), clipDuration(9)], ['4s', '6s', '8s']);
    assert.match(falPrompt('Vet with a puppy', { video: true }), /Realistic, cinematic.*No text/);
  });

  test('ElevenLabs: the voice comes back as 24 kHz PCM like Google\'s; music is asked for as an instrumental', async () => {
    const asked = [];
    globalThis.fetch = async (url, init) => {
      asked.push([String(url), init.headers['xi-api-key'], JSON.parse(init.body)]);
      return new Response(String(url).includes('/v1/music') ? Buffer.from('ID3music') : Buffer.alloc(SAMPLE_RATE * 2));
    };
    const spoken = await elevenSpeak('Could your dog’s next surgery bill be covered?', 'abcdefghij1234567890');
    assert.equal(spoken.seconds, 1);
    assert.match(asked[0][0], /\/v1\/text-to-speech\/abcdefghij1234567890\?output_format=pcm_24000$/);
    assert.equal(asked[0][1], 'eleven-test-key');
    await elevenMusic('calm', 4);
    assert.deepEqual([asked[1][2].force_instrumental, asked[1][2].music_length_ms], [true, 10_000], 'at least 10 seconds, no vocals');
  });
});

describe('the budget', () => {
  const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme' };
  test('off until a budget is set; a cost that does not fit is refused; spend counts against the month', async () => {
    await assert.rejects(assertBudget(site, 0.04, 'An AI photo'), /set a monthly premium budget/);
    await saveKit(site, { premiumMonthlyUsd: 1 }, person);
    await assertBudget(site, 0.5, 'x');
    await recordSpend(site, { kind: 'clip', provider: 'fal', costUsd: 0.6 }, person);
    await assert.rejects(assertBudget(site, 0.5, 'This video\'s premium options'), /about \$0\.50, more than the \$0\.40 left/);
    const status = await premiumStatus(site);
    assert.deepEqual([status.budgetUsd, status.spentUsd, status.remainingUsd, status.fal, status.elevenlabs], [1, 0.6, 0.4, true, true]);
    assert.equal(estimateVideo({ hookSeconds: 4, musicSeconds: 30, voiceCharacters: 1000 }, { clipPerSecond: 0.15, musicPerMinute: 0.15, voicePerThousandChars: 0.15 }), 0.825);
  });
});

describe('premium media in a piece (headless Chrome + ffmpeg)', async () => {
  const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme' };
  const ffmpegFound = await findFfmpeg();

  test('an AI photo card: checked against the budget, made, recorded, and marked as AI', async () => {
    await saveKit(site, { premiumMonthlyUsd: 2 }, person);
    const jpeg = await renderJpeg('<!doctype html><body style="margin:0;background:#ef4526"><script>document.body.dataset.ready="1"</script></body>', { width: 800, height: 1000 });
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.startsWith('https://queue.fal.run/') && u.endsWith('/status')) return Response.json({ status: 'COMPLETED' });
      if (u.startsWith('https://queue.fal.run/') && u.includes('/requests/')) return Response.json({ images: [{ url: 'https://v3.fal.media/files/p.jpg' }] });
      if (u.startsWith('https://queue.fal.run/')) return Response.json({ request_id: 'r', status_url: `${u}/requests/r/status`, response_url: `${u}/requests/r` });
      return new Response(jpeg);
    };
    const media = [{ type: 'image', description: 'A family with their dog at the vet', aspectRatio: '4:5', altText: '' }];
    const row = await contentStore.items.insert({ siteId: site.id, platform: 'instagram', format: 'post', title: 'Vet', body: { caption: 'x', media }, text: 'x', media, hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });
    const updated = await drawCard(site, row.id, { template: 'photo', heading: 'Is the next vet visit covered?', photoSource: 'ai' }, person);
    const card = updated.media[0];
    assert.deepEqual([card.width, card.height, card.aiGenerated, card.credit.source, card.drawn.photo], [1080, 1350, true, 'AI', 'ai']);
    const spent = await mediaSpendStore.find({ siteId: site.id });
    assert.deepEqual(spent.map((entry) => [entry.kind, entry.provider, entry.contentId]), [['photo', 'fal', row.id]]);
  });

  test('a premium video: an AI opening clip and music mixed under the voice; both recorded', { skip: !ffmpegFound && 'ffmpeg is not installed' }, async () => {
    const tone = (seconds) => wavOf(Buffer.alloc(Math.round(seconds * SAMPLE_RATE) * 2));
    _useVideoServices({
      synthesize: async (text) => ({ wav: tone(text.length * 0.05), seconds: text.length * 0.05, characters: text.length, voice: { name: 'test' } }),
      searchClips: async () => [],
      aiClip: async (_description, file, { seconds }) => {
        await ffmpeg(['-f', 'lavfi', '-i', 'testsrc=size=1080x1920:rate=30', '-t', '4', '-pix_fmt', 'yuv420p', file]);
        return { file, seconds: Number.parseInt(clipDuration(seconds), 10) };
      },
      elevenMusic: async (_prompt, seconds) => tone(seconds),
    });
    const media = [{ type: 'video', description: 'The Reel', aspectRatio: '9:16', altText: '' }];
    const body = { hook: 'Is surgery covered?', scenes: [{ seconds: 3, visual: 'A family with their dog at the vet', voiceover: 'Is your dog’s surgery covered?', onScreenText: 'Is surgery covered?' }], cta: 'Compare plans', media };
    const row = await contentStore.items.insert({ siteId: site.id, platform: 'instagram', format: 'reel', title: 'Surgery', body, text: 'x', media, hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });

    // ElevenLabs chosen in the kit: asked for music with no library, fal (cheaper) would otherwise come first
    await saveKit(site, { premiumMonthlyUsd: 0.05, musicSource: 'elevenlabs' }, person);
    await assert.rejects(startVideo(site, row.id, person, { hook: true, music: true }), /more than the \$/, 'refused before anything runs');
    await saveKit(site, { premiumMonthlyUsd: 5 }, person);
    const job = await startVideo(site, row.id, person, { hook: true, music: true });
    assert.ok(job.estimateUsd > 0.5);
    await _videosSettled();
    assert.equal(videoJob(row.id).status, 'done', videoJob(row.id).error ?? '');
    const video = (await contentStore.items.get(site.id, row.id)).media[0];
    assert.deepEqual([video.drawn.premium.hook, video.drawn.premium.music, video.aiGenerated], [true, true, true]);
    const kinds = (await mediaSpendStore.find({ siteId: site.id, contentId: row.id })).map((entry) => entry.kind).sort();
    assert.deepEqual(kinds, ['clip', 'music']);
  });

  test('music sits under a voice and fuller without one; the picture is copied', () => {
    const voiced = musicArgs({ video: 'v.mp4', music: 'm.mp3', duration: 20, voiced: true, out: 'o.mp4' }).join(' ');
    assert.match(voiced, /volume=0\.12/);
    assert.match(voiced, /afade=t=out:st=18\.50:d=1\.5/);
    assert.match(voiced, /-c:v copy/);
    assert.match(musicArgs({ video: 'v.mp4', music: 'm.mp3', duration: 20, voiced: false, out: 'o.mp4' }).join(' '), /volume=0\.45/);
  });
});
