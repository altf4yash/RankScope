import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { getBrowser } from '../src/services/crawler/renderer.js';
import { getKit, keepUploaded, saveKit, uploadMusic } from '../src/services/marketing/media/index.js';
import { cleanKit, defaultKit } from '../src/services/marketing/media/kit.js';
import { audioInfo } from '../src/services/marketing/publishing/media.js';
import { findFfmpeg } from '../src/services/marketing/video/ffmpeg.js';
import { _useVideoServices, _videosSettled, startVideo, videoJob } from '../src/services/marketing/video/index.js';
import { moodFor, musicSourceFor, pickTrack } from '../src/services/marketing/video/music.js';
import { SAMPLE_RATE, wavOf } from '../src/services/marketing/video/tts.js';
import { _resetBrandKits } from '../src/store/brandKitStore.js';
import { contentStore } from '../src/store/contentStore.js';
import { _resetMediaSpend, mediaSpendStore } from '../src/store/mediaSpendStore.js';

/** The free music library for videos: licensed tracks a site uploads once, picked by the script's mood. */

const person = { type: 'user', id: 'u1', username: 'dev2' };
const saved = { ...config.media, base: config.publicBaseUrl };
const tone = (seconds) => wavOf(Buffer.alloc(Math.round(seconds * SAMPLE_RATE) * 2));
const track = (id, mood) => ({ url: `https://app.example.com/api/public/media/${id.repeat(32).slice(0, 32)}.mp3`, name: `Track ${id}`, mood, seconds: 60, source: '', licenceUrl: '' });
let dir;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'rankscope-music-'));
  Object.assign(config.media, { dir, elevenLabsApiKey: '' });
  config.publicBaseUrl = 'https://app.example.com';
  _resetBrandKits();
  _resetMediaSpend();
});
after(async () => {
  Object.assign(config.media, saved);
  config.publicBaseUrl = saved.base;
  _useVideoServices({});
  await (await getBrowser()).close();
  await rm(dir, { recursive: true, force: true });
});

describe('choosing the music (pure)', () => {
  test("a script's mood is read from its words; warm when nothing stands out", () => {
    assert.equal(moodFor('3 quick tips to save on your pet plan this Diwali'), 'upbeat');
    assert.equal(moodFor('Why claims get rejected: the exclusions and the IRDAI rules'), 'serious');
    assert.equal(moodFor('Worried about your senior dog? Breathe: care can be planned'), 'calm');
    assert.equal(moodFor('Could your dog’s next surgery bill be covered?'), 'warm');
  });

  test('a track in the mood, the same one for the same piece, any track when none has the mood', () => {
    const tracks = [track('a', 'warm'), track('b', 'warm'), track('c', 'upbeat')];
    assert.equal(pickTrack(tracks, { mood: 'upbeat', key: 'piece-1' }).name, 'Track c');
    assert.equal(pickTrack(tracks, { mood: 'warm', key: 'piece-1' }), pickTrack(tracks, { mood: 'warm', key: 'piece-1' }));
    const spread = new Set(['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map((key) => pickTrack(tracks, { mood: 'warm', key }).name));
    assert.equal(spread.size, 2, 'different pieces get different warm tracks');
    assert.ok(pickTrack(tracks, { mood: 'serious', key: 'x' }));
    assert.equal(pickTrack([], { mood: 'warm' }), null);
  });

  test('the source: the kit default, the free library first when asked, ElevenLabs only when it can be used', () => {
    const library = { musicSource: 'library', music: [track('a', 'warm')] };
    assert.equal(musicSourceFor(library, undefined), 'library');
    assert.equal(musicSourceFor({ musicSource: 'library', music: [] }, undefined), null, 'no tracks yet: no music, no error');
    assert.equal(musicSourceFor({ musicSource: 'none', music: [track('a', 'warm')] }, true), 'library', 'ticked on a video');
    assert.equal(musicSourceFor({ musicSource: 'elevenlabs', music: [track('a', 'warm')] }, true, { eleven: true }), 'elevenlabs');
    assert.equal(musicSourceFor({ musicSource: 'elevenlabs', music: [track('a', 'warm')] }, true, { eleven: false }), 'library');
    assert.equal(musicSourceFor({ musicSource: 'none', music: [] }, true), 'missing');
    assert.equal(musicSourceFor(library, false), null);
  });

  test('audio is known by its bytes; an MP4 video is not taken for an M4A', () => {
    assert.equal(audioInfo(Buffer.from('ID3\x04\x00')).format, 'mp3');
    assert.equal(audioInfo(Buffer.from([0xff, 0xfb, 0x90, 0x00])).format, 'mp3');
    assert.equal(audioInfo(tone(0.1)).format, 'wav');
    assert.equal(audioInfo(Buffer.from('OggS\x00')).format, 'ogg');
    assert.equal(audioInfo(Buffer.concat([Buffer.from([0, 0, 0, 32]), Buffer.from('ftypM4A ')])).format, 'm4a');
    assert.equal(audioInfo(Buffer.concat([Buffer.from([0, 0, 0, 32]), Buffer.from('ftypisom')])), null);
    assert.equal(audioInfo(Buffer.from([0xff, 0xd8, 0xff])), null, 'a JPEG');
  });

  test('the kit keeps only our own audio files, and a saved list can only edit or remove uploaded tracks', () => {
    const kit = cleanKit({ music: [track('a', 'calm'), { url: 'https://evil.example.com/a.mp3', name: 'x' }, { ...track('b', 'nope') }] });
    assert.deepEqual(kit.music.map((entry) => [entry.name, entry.mood]), [['Track a', 'calm'], ['Track b', 'warm']]);
    assert.throws(() => cleanKit({ music: [{ ...track('a', 'warm'), licenceUrl: 'not a link' }] }), /licence link must be a web address/);
    const current = [track('a', 'warm'), track('b', 'warm')];
    const kept = keepUploaded([{ ...track('a', 'warm'), name: 'Renamed', mood: 'calm', seconds: 999 }, track('z', 'warm')], current);
    assert.deepEqual(kept.map((entry) => [entry.name, entry.mood, entry.seconds]), [['Renamed', 'calm', 60]], 'b removed, z never uploaded, the length is ours');
    assert.equal(cleanKit({}, { ...defaultKit(), videoMusic: true }).musicSource, 'elevenlabs', 'a kit with ElevenLabs music keeps it');
  });
});

describe('the library in use', async () => {
  const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme' };
  const ffmpegFound = await findFfmpeg();

  test('a track is uploaded, measured, and kept; a picture is refused; a typed address cannot be added', async () => {
    const { kit } = await uploadMusic(site, Readable.from([tone(2.5)]), { declaredType: 'audio/wav', name: 'Gentle Morning.wav', mood: 'calm', source: 'Pixabay Music' }, person);
    assert.equal(kit.music.length, 1);
    assert.deepEqual([kit.music[0].name, kit.music[0].mood, kit.music[0].source], ['Gentle Morning', 'calm', 'Pixabay Music']);
    assert.match(kit.music[0].url, /\/api\/public\/media\/[0-9a-f]{32}\.wav$/);
    if (ffmpegFound) assert.equal(Math.round(kit.music[0].seconds * 10) / 10, 2.5);
    await assert.rejects(uploadMusic(site, Readable.from([Buffer.from([0xff, 0xd8, 0xff, 0xe0])]), { declaredType: 'audio/mpeg', name: 'x.mp3' }, person), /not an MP3, M4A, WAV or OGG/);
    await assert.rejects(uploadMusic(site, Readable.from([tone(1)]), { declaredType: 'image/png', name: 'x.png' }, person), /Upload an audio file/);

    await saveKit(site, { music: [...kit.music, track('e', 'warm')] }, person);
    assert.equal((await getKit(site)).kit.music.length, 1, 'only uploaded tracks are kept');
  });

  test('a Reel gets a library track mixed under the voice, free, with its licence recorded', { skip: !ffmpegFound && 'ffmpeg is not installed' }, async () => {
    _useVideoServices({
      synthesize: async (text) => ({ wav: tone(text.length * 0.04), seconds: text.length * 0.04, characters: text.length, voice: { name: 'test' } }),
      searchClips: async () => [],
    });
    const { kit } = await getKit(site);
    await saveKit(site, { musicSource: 'library', music: kit.music.map((entry) => ({ ...entry, licenceUrl: 'https://pixabay.com/service/license-summary/' })) }, person);
    const media = [{ type: 'video', description: 'The Reel', aspectRatio: '9:16', altText: '' }];
    const body = { hook: 'Worried about surgery?', scenes: [{ seconds: 3, visual: 'A calm owner with her dog', voiceover: 'Worried about surgery? Breathe.', onScreenText: 'Breathe' }], cta: 'Compare plans', media };
    const row = await contentStore.items.insert({ siteId: site.id, platform: 'instagram', format: 'reel', title: 'Calm', body, text: 'x', media, hashtags: [], quality: { passed: true }, status: 'pending_approval', approvalStatus: 'pending', version: 1 });

    const job = await startVideo(site, row.id, person);
    assert.deepEqual([job.music, job.musicSource, job.estimateUsd], [true, 'library', 0], 'the kit default, free');
    await _videosSettled();
    assert.equal(videoJob(row.id).status, 'done', videoJob(row.id).error ?? '');
    const video = (await contentStore.items.get(site.id, row.id)).media[0];
    assert.deepEqual([video.drawn.music.source, video.drawn.music.name, video.drawn.music.licenceUrl], ['library', 'Gentle Morning', 'https://pixabay.com/service/license-summary/']);
    assert.equal(video.drawn.premium, undefined, 'nothing paid');
    assert.equal((await mediaSpendStore.find({ siteId: site.id, contentId: row.id })).length, 0);

    // Asked for music with no library and no ElevenLabs: said in words, before anything runs
    const other = { id: randomUUID(), domain: 'b.in', name: 'B' };
    const piece = await contentStore.items.insert({ ...row, id: undefined, siteId: other.id });
    await assert.rejects(startVideo(other, piece.id, person, { music: true }), /needs tracks in the music library/);
  });
});
