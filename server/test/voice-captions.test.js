import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { cleanKit, defaultKit } from '../src/services/marketing/media/kit.js';
import { voicePrice } from '../src/services/marketing/premium/index.js';
import { pcmOfWav, sarvamSpeak, sarvamSpeaker } from '../src/services/marketing/premium/sarvam.js';
import { kineticCaptionHtml } from '../src/services/marketing/video/overlays.js';
import { captionChunks, kineticFrames } from '../src/services/marketing/video/plan.js';
import { SAMPLE_RATE, wavOf } from '../src/services/marketing/video/tts.js';

/** Kinetic captions and the Sarvam voice. Sarvam is stubbed: no test spends. */

const assets = { fonts: { heading: 'data:font/woff2;base64,', body: 'data:font/woff2;base64,' }, logo: null };

describe('kinetic captions (pure)', () => {
  test('each word of a chunk gets its own moment, in order, filling the chunk exactly', () => {
    const chunks = captionChunks('Is your dog covered for surgery? Check the waiting period first.', 6, { maxWords: 4, maxChars: 26 });
    const frames = kineticFrames(chunks);
    const words = chunks.flatMap((chunk) => chunk.text.split(' '));
    assert.equal(frames.length, words.length, 'one frame per word');
    assert.deepEqual(frames.map((frame) => frame.words[frame.active]), words);
    for (const [index, frame] of frames.entries()) {
      assert.ok(frame.end > frame.start, `frame ${index} has time`);
      if (index) assert.equal(frame.start, frames[index - 1].end, 'no gap and no overlap');
    }
    assert.equal(frames[0].start, 0);
    assert.equal(frames.at(-1).end, chunks.at(-1).end, 'the last word ends with the line');
    // Longer words are on screen longer
    const first = kineticFrames([{ text: 'a veterinarian', start: 0, end: 2 }]);
    assert.ok(first[1].end - first[1].start > first[0].end - first[0].start);
  });

  test('the spoken word is highlighted in the accent colour; words are escaped, never markup', () => {
    const kit = defaultKit();
    const html = kineticCaptionHtml({ kit, frame: { width: 1080, height: 1920 }, assets, words: ['Pet', '<b>care</b>', 'matters'], active: 1 });
    assert.ok(html.includes('&lt;b&gt;care&lt;/b&gt;'));
    assert.ok(!html.includes('<b>care</b>'));
    assert.match(html, new RegExp(`background:${kit.colors.accent}[^>]*>&lt;b&gt;care`), 'the active word sits on the accent colour');
    assert.equal(html.split(`background:${kit.colors.accent}`).length - 1, 1, 'only one word is highlighted');
  });

  test('the brand kit keeps the caption style and the Sarvam voice it is given, and refuses others', () => {
    const kit = cleanKit({ videoCaptionStyle: 'box', voice: { provider: 'sarvam', sarvamSpeaker: 'Kabir', language: 'mr-IN' } }, defaultKit());
    assert.deepEqual([kit.videoCaptionStyle, kit.voice.provider, kit.voice.sarvamSpeaker, kit.voice.language], ['box', 'sarvam', 'kabir', 'mr-IN']);
    assert.equal(cleanKit({}, defaultKit()).videoCaptionStyle, 'kinetic', 'word by word by default');
    assert.throws(() => cleanKit({ videoCaptionStyle: 'karaoke' }, defaultKit()), /word-by-word or boxed/);
    assert.throws(() => cleanKit({ voice: { sarvamSpeaker: 'nobody' } }, defaultKit()), /Sarvam voice/);
  });
});

describe('the Sarvam voice (stubbed: nothing is spent)', () => {
  const saved = { key: config.media.sarvamApiKey, fetch: globalThis.fetch };
  const calls = [];
  let reply;
  before(() => {
    config.media.sarvamApiKey = 'sarvam-test-key-123';
    globalThis.fetch = async (url, options) => {
      calls.push({ url: String(url), headers: options.headers, body: JSON.parse(options.body) });
      return reply(JSON.parse(options.body));
    };
  });
  after(() => {
    config.media.sarvamApiKey = saved.key;
    globalThis.fetch = saved.fetch;
  });

  const half = (seconds) => wavOf(Buffer.alloc(Math.round(seconds * SAMPLE_RATE) * 2)).toString('base64');

  test('the speaker follows the kit: the one chosen, else the default for the gender', () => {
    assert.equal(sarvamSpeaker({ gender: 'FEMALE' }), 'priya');
    assert.equal(sarvamSpeaker({ gender: 'MALE' }), 'shubh');
    assert.equal(sarvamSpeaker({ gender: 'MALE', sarvamSpeaker: 'kabir' }), 'kabir');
    assert.equal(voicePrice('sarvam'), 0.04);
    assert.equal(voicePrice('google'), 0, 'Google\'s voice is free');
  });

  test('a scene is spoken in parts Sarvam accepts, joined into one 24 kHz WAV of the right length', async () => {
    calls.length = 0;
    reply = () => Response.json({ request_id: 'r1', audios: [half(1.5)] });
    const long = `${'This sentence is about pet insurance in India. '.repeat(60)}`.trim();
    const spoken = await sarvamSpeak(long, { language: 'hi-IN', gender: 'MALE', sarvamSpeaker: '' });
    assert.ok(calls.length >= 2, 'over 2,500 characters is said in parts');
    assert.ok(calls.every((call) => call.body.text.length <= 2500));
    assert.equal(calls[0].url, 'https://api.sarvam.ai/text-to-speech');
    assert.equal(calls[0].headers['api-subscription-key'], 'sarvam-test-key-123');
    assert.deepEqual([calls[0].body.model, calls[0].body.target_language_code, calls[0].body.speaker, calls[0].body.speech_sample_rate], ['bulbul:v3', 'hi-IN', 'shubh', 24000]);
    assert.equal(spoken.seconds, 1.5 * calls.length);
    assert.equal(spoken.voice.provider, 'sarvam');
    // A language Bulbul does not speak is said in Indian English
    await sarvamSpeak('Hello there.', { language: 'en-US' });
    assert.equal(calls.at(-1).body.target_language_code, 'en-IN');
  });

  test('a refused key and used-up credits are said in words', async () => {
    reply = () => new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), { status: 403 });
    await assert.rejects(sarvamSpeak('Hello.', {}), /refused the API key/);
    reply = () => new Response(JSON.stringify({ error: { message: 'Insufficient credits' } }), { status: 429 });
    await assert.rejects(sarvamSpeak('Hello.', {}), (err) => err.status === 402 && /credits/.test(err.message));
  });

  test('audio in another format is refused rather than played at the wrong speed', () => {
    const wav = wavOf(Buffer.alloc(100));
    assert.equal(pcmOfWav(wav).length, 100);
    const other = Buffer.from(wav);
    other.writeUInt32LE(22050, 24);
    assert.throws(() => pcmOfWav(other), /24 kHz/);
    assert.throws(() => pcmOfWav(Buffer.from('not audio at all')), /not a WAV/);
  });
});
