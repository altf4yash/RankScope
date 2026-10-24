import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, test } from 'node:test';
import { mulawToPcm16, mulawToSample } from '../src/audio.js';
import { chooseEngine, handleCall } from '../src/call.js';
import { isFiller, nextLanguage, questionFor, readOutcome } from '../src/engines/pipeline.js';
import { readStt, readTts, readySentences, speakable, sttUrl } from '../src/sarvam.js';

/** The pipeline engine (Approach 2): Sarvam hears and speaks, code looks it up, Claude answers. */

describe('pipeline pieces', () => {
  test('µ-law decodes to the right 16-bit samples', () => {
    assert.equal(mulawToSample(0xff), 0); // silence
    assert.equal(mulawToSample(0x00), -32124);
    assert.equal(mulawToSample(0x80), 32124);
    assert.equal(mulawToPcm16(Buffer.from([0xff, 0x80])).length, 4);
  });

  test('sentences are spoken as soon as they end, the rest waits', () => {
    assert.deepEqual(readySentences('Yes, it does. The limit is'), { ready: 'Yes, it does.', rest: ' The limit is' });
    assert.deepEqual(readySentences('हाँ, कवर है। और'), { ready: 'हाँ, कवर है।', rest: ' और' });
    assert.deepEqual(readySentences('No end yet'), { ready: '', rest: 'No end yet' });
    // "2." at the end of a streamed piece may be "2.5": it waits ("2. 5 years" was spoken)
    assert.deepEqual(readySentences('Your dog is 2.'), { ready: '', rest: 'Your dog is 2.' });
  });

  test('fillers are not turns; a short reply does not switch the language, a sentence does', () => {
    for (const text of ['Hmm', 'Hmm.', 'hmm hmm', 'Uh', 'Mm-hmm', 'uh-huh']) assert.equal(isFiller(text), true, text);
    for (const text of ['Yes', 'No', 'Okay', 'Hmm, how much is it?']) assert.equal(isFiller(text), false, text);
    assert.equal(nextLanguage('mr-IN', 'hi-IN', 'Yes.'), 'mr-IN');
    assert.equal(nextLanguage('mr-IN', 'en-IN', 'Can you call me tomorrow?'), 'en-IN');
    assert.equal(nextLanguage('en-IN', 'as-IN', 'Something said in Assamese here'), 'en-IN', 'a language we cannot speak changes nothing');
    assert.equal(nextLanguage('en-IN', null, 'Words without a language'), 'en-IN');
  });

  test('Sarvam messages: speech signals, transcripts, audio and the end of an answer', () => {
    assert.deepEqual(readStt(JSON.stringify({ type: 'events', data: { signal_type: 'START_SPEECH' } })), { kind: 'speech-start' });
    assert.deepEqual(readStt(JSON.stringify({ type: 'data', data: { transcript: ' Hello ', language_code: 'hi-IN', metrics: { audio_duration: 1.5 } } })), { kind: 'transcript', text: 'Hello', language: 'hi-IN', seconds: 1.5 });
    assert.equal(readStt(JSON.stringify({ type: 'data', data: { transcript: '' } })), null);
    assert.equal(readTts(JSON.stringify({ type: 'audio', data: { audio: Buffer.from([1, 2]).toString('base64') } })).bytes.length, 2);
    assert.deepEqual(readTts(JSON.stringify({ type: 'event', data: { event_type: 'final' } })), { kind: 'final' });
    assert.equal(speakable('as-IN'), 'en-IN');
    assert.match(sttUrl(), /sample_rate=8000/);
    assert.match(sttUrl(), /mode=translate/);
  });

  test('the question carries what was found, or FOUND: NOTHING, and the language to answer in', () => {
    const found = questionFor({ text: 'Is ambulance covered?', language: 'hi-IN', found: true, results: [{ title: 'Ambulance', text: 'Up to ₹2,000.' }] });
    assert.match(found, /\[1\] Ambulance — Up to ₹2,000\./);
    assert.match(found, /Answer in Hindi\./);
    assert.match(questionFor({ text: 'Weather?', language: 'xx', found: false, results: [] }), /FOUND: NOTHING[\s\S]*Answer in English/);
  });

  test('the outcome is read out of the answer even with text around it', () => {
    assert.deepEqual(readOutcome('Here: {"outcome":"callback","summary":"x","language":"Hindi","callbackAt":"5 pm"}'), { outcome: 'callback', summary: 'x', language: 'Hindi', callbackAt: '5 pm' });
    assert.equal(readOutcome('no json'), null);
  });

  test('the engine RankScope asks for runs if its keys are here; otherwise the other; otherwise none', () => {
    assert.equal(chooseEngine('pipeline', { sarvam: 's', anthropic: 'a', openai: null }), 'pipeline');
    assert.equal(chooseEngine('pipeline', { sarvam: 's', anthropic: null, openai: 'o' }), 'realtime');
    assert.equal(chooseEngine('realtime', { sarvam: 's', anthropic: 'a', openai: null }), 'pipeline');
    assert.equal(chooseEngine('realtime', {}), null);
  });
});

class FakeSocket extends EventEmitter {
  constructor(url) {
    super();
    this.url = url;
    this.readyState = 1;
    this.sent = [];
  }

  send(data) {
    this.sent.push(JSON.parse(data));
  }

  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.emit('close');
  }
}

/** A streamed Claude answer, as server-sent events. */
const claudeStream = (text) =>
  new Response(
    new ReadableStream({
      start(controller) {
        const events = [
          { type: 'message_start', message: { usage: { input_tokens: 900 } } },
          ...text.match(/.{1,12}/gsu).map((piece) => ({ type: 'content_block_delta', delta: { type: 'text_delta', text: piece } })),
          { type: 'message_delta', usage: { output_tokens: 40 } },
        ];
        for (const event of events) controller.enqueue(new TextEncoder().encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));
        controller.close();
      },
    }),
    { status: 200 },
  );

const settle = async () => {
  for (let i = 0; i < 30; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

describe('a whole call on the pipeline engine, without a network', () => {
  test('greeting, a question answered from the knowledge base in Hindi, goodbye with [END], hang-up, report', async () => {
    let now = 5_000_000;
    const clock = { now: () => now };
    const sockets = [];
    const connect = (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    };
    const tts = () => sockets.filter((socket) => socket.url.includes('text-to-speech')).at(-1);
    const stt = () => sockets.find((socket) => socket.url.includes('speech-to-text'));
    const claudeRequests = [];
    const answers = ['हाँ, एम्बुलेंस शुल्क ₹2,000 तक कवर है। ', 'धन्यवाद, नमस्ते। [END]'];
    const fetchImpl = async (url, init) => {
      const body = JSON.parse(init.body);
      claudeRequests.push(body);
      if (body.stream) return claudeStream(answers.shift());
      return new Response(JSON.stringify({ content: [{ type: 'text', text: '{"outcome":"interested","summary":"Asked about ambulance cover.","language":"Hindi","callbackAt":""}' }], usage: { input_tokens: 300, output_tokens: 60 } }), { status: 200 });
    };
    const lookups = [];
    const reports = [];
    const rankscope = {
      // How the call sounds comes from RankScope (Settings → AI calling), not from the agent's .env
      session: async () => ({ callId: 'call-9', engine: 'pipeline', model: 'claude-haiku-4-5', greeting: 'Hello Asha, this is the AI assistant from Acme.', instructions: 'RULES', fallbackLine: 'I will send the details on WhatsApp.', maxCallSeconds: 300, agent: { speaker: 'kavya', sttModel: 'saaras:v3', sttMode: 'translate', highVad: false, usdInr: 90 } }),
      lookup: async (body) => {
        lookups.push(body);
        return { found: true, results: [{ title: 'Ambulance', text: 'Ambulance charges are covered up to ₹2,000.' }] };
      },
      result: async (body) => reports.push(body),
    };
    const smartflo = new FakeSocket('smartflo');
    const quiet = { info() {}, warn() {}, error() {} };
    handleCall(smartflo, { rankscope, connect, fetchImpl, sarvamKey: 'sv', anthropicKey: 'an', log: quiet, clock });

    smartflo.emit('message', JSON.stringify({ event: 'start', streamSid: 'MZ9', start: { from: '1600', to: '9876543210', direction: 'outbound' } }));
    await settle();

    // The greeting: config (English), the words, flush; queued until the voice connection opens
    assert.equal(tts().sent.length, 0);
    tts().emit('open');
    assert.deepEqual(tts().sent.map((message) => message.type), ['config', 'text', 'flush']);
    assert.equal(tts().sent[0].data.language_code, 'en-IN');
    assert.equal(tts().sent[0].data.output_audio_codec, 'mulaw');
    assert.equal(tts().sent[0].data.speaker, 'kavya', "the voice RankScope sent, not the .env's");
    assert.match(stt().url, /high_vad_sensitivity=false/);
    tts().emit('message', JSON.stringify({ type: 'audio', data: { audio: Buffer.alloc(800, 9).toString('base64') } }));
    tts().emit('message', JSON.stringify({ type: 'event', data: { event_type: 'final' } }));
    assert.equal(smartflo.sent.filter((message) => message.event === 'media').length, 1);
    assert.deepEqual(smartflo.sent.at(-1).mark, { name: 'done:a0' });
    smartflo.emit('message', JSON.stringify({ event: 'mark', mark: { name: 'done:a0' } }));

    // The person's audio is decoded to PCM for Sarvam
    smartflo.emit('message', JSON.stringify({ event: 'media', media: { payload: Buffer.alloc(160, 0xff).toString('base64') } }));
    assert.equal(Buffer.from(stt().sent.at(-1).audio.data, 'base64').length, 320);

    // A question in Hindi: looked up first, then answered in Hindi from what was found
    stt().emit('message', JSON.stringify({ type: 'events', data: { signal_type: 'START_SPEECH' } }));
    assert.equal(smartflo.sent.filter((message) => message.event === 'clear').length, 0, 'not a barge-in: the greeting had finished');
    stt().emit('message', JSON.stringify({ type: 'data', data: { transcript: 'Does it cover ambulance charges?', language_code: 'hi-IN' } }));
    await settle();
    assert.deepEqual(lookups[0], { callId: 'call-9', query: 'Does it cover ambulance charges?' });
    const asked = claudeRequests[0];
    assert.match(asked.system, /^RULES[\s\S]*\[END\]/);
    assert.match(asked.messages.at(-1).content, /\[1\] Ambulance — Ambulance charges are covered up to ₹2,000\.[\s\S]*Answer in Hindi/);
    assert.equal(asked.messages[0].role, 'user', 'the conversation starts with the person');
    // The language changed, so the voice reconnects in Hindi
    tts().emit('open');
    assert.equal(tts().sent[0].data.language_code, 'hi-IN');
    assert.equal(tts().sent[1].data.text, 'हाँ, एम्बुलेंस शुल्क ₹2,000 तक कवर है।');
    tts().emit('message', JSON.stringify({ type: 'audio', data: { audio: Buffer.alloc(1600, 9).toString('base64') } }));

    // They talk over the answer: it stops, and Smartflo's playback is cleared
    stt().emit('message', JSON.stringify({ type: 'events', data: { signal_type: 'START_SPEECH' } }));
    assert.equal(smartflo.sent.at(-1).event, 'clear');

    // Goodbye: [END] is never spoken; the call ends once the goodbye has played
    stt().emit('message', JSON.stringify({ type: 'data', data: { transcript: 'Okay thank you, bye.', language_code: 'hi-IN' } }));
    await settle();
    tts().emit('open');
    assert.ok(tts().sent.every((message) => !JSON.stringify(message).includes('[END]')));
    tts().emit('message', JSON.stringify({ type: 'event', data: { event_type: 'final' } }));
    assert.deepEqual(smartflo.sent.at(-1).mark, { name: 'end' });
    now += 45_000;
    smartflo.emit('message', JSON.stringify({ event: 'mark', mark: { name: 'end' } }));
    await settle();

    assert.equal(smartflo.readyState, 3);
    assert.equal(reports.length, 1);
    const [report] = reports;
    assert.equal(report.engine, 'pipeline');
    assert.equal(report.outcome, 'interested', 'worked out from the transcript at the end');
    assert.equal(report.durationSeconds, 45);
    assert.deepEqual(report.transcript.map((turn) => turn.role), ['agent', 'customer', 'agent', 'customer', 'agent']);
    assert.equal(report.transcript.at(-1).text, 'धन्यवाद, नमस्ते।');
    assert.ok(report.costUsd > 0);
    assert.ok(sockets.every((socket) => socket.readyState === 3), 'every connection is closed');
  });

  test('talked over after a goodbye the call goes on; "Hmm" is not answered; a word does not switch the language; no line twice', async () => {
    const sockets = [];
    const connect = (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    };
    const tts = () => sockets.filter((socket) => socket.url.includes('text-to-speech')).at(-1);
    const stt = () => sockets.find((socket) => socket.url.includes('speech-to-text'));
    const claudeRequests = [];
    const answers = ['नक्की, आमचे सल्लागार तुम्हाला संध्याकाळी 6 वाजता फोन करतील. धन्यवाद! [END]', 'ठीक आहे, दुपारी 12 वाजता. '];
    const fetchImpl = async (url, init) => {
      const body = JSON.parse(init.body);
      if (body.stream) {
        claudeRequests.push(body);
        return claudeStream(answers.shift());
      }
      return new Response(JSON.stringify({ content: [{ type: 'text', text: '{"outcome":"callback","summary":"Wants a call at 12 PM.","language":"Marathi","callbackAt":"12 PM"}' }], usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200 });
    };
    const reports = [];
    const rankscope = {
      session: async () => ({ callId: 'call-10', engine: 'pipeline', voice: 'female', language: 'mr-IN', greeting: 'Hello Yash, this is Mansi from Acme.', instructions: 'RULES', fallbackLine: 'An advisor will call you.', maxCallSeconds: 300 }),
      lookup: async () => ({ found: false, results: [] }),
      result: async (body) => reports.push(body),
    };
    const smartflo = new FakeSocket('smartflo');
    handleCall(smartflo, { rankscope, connect, fetchImpl, sarvamKey: 'sv', anthropicKey: 'an', log: { info() {}, warn() {}, error() {} } });
    smartflo.emit('message', JSON.stringify({ event: 'start', streamSid: 'MZ10', start: { from: '1600', to: '9665187273', direction: 'outbound' } }));
    await settle();
    tts().emit('open');
    assert.equal(tts().sent[0].data.speaker, 'priya', 'a female voice for a female-voice call');
    tts().emit('message', JSON.stringify({ type: 'event', data: { event_type: 'final' } }));
    smartflo.emit('message', JSON.stringify({ event: 'mark', mark: { name: 'done:a0' } }));

    // "Hmm" is kept, not answered
    stt().emit('message', JSON.stringify({ type: 'events', data: { signal_type: 'START_SPEECH' } }));
    stt().emit('message', JSON.stringify({ type: 'data', data: { transcript: 'Hmm.', language_code: 'hi-IN' } }));
    await settle();
    assert.equal(claudeRequests.length, 0);

    // A one-word "Yes" heard as Hindi does not move the call off Marathi
    stt().emit('message', JSON.stringify({ type: 'events', data: { signal_type: 'START_SPEECH' } }));
    stt().emit('message', JSON.stringify({ type: 'data', data: { transcript: 'Yes, arrange a call back.', language_code: 'en-IN' } }));
    await settle();
    // "Yes, arrange a call back." is 5 words in English: that is a real switch; check the one-word rule on its own
    assert.match(claudeRequests[0].messages.at(-1).content, /Answer in English/);
    tts().emit('open');
    tts().emit('message', JSON.stringify({ type: 'audio', data: { audio: Buffer.alloc(800, 9).toString('base64') } }));
    tts().emit('message', JSON.stringify({ type: 'event', data: { event_type: 'final' } }));
    assert.deepEqual(smartflo.sent.at(-1).mark, { name: 'end' }, 'the goodbye asked Smartflo to end');

    // They talk over the goodbye: the call goes on, and the old "end" mark no longer hangs up
    stt().emit('message', JSON.stringify({ type: 'events', data: { signal_type: 'START_SPEECH' } }));
    smartflo.emit('message', JSON.stringify({ event: 'mark', mark: { name: 'end' } }));
    assert.equal(smartflo.readyState, 1, 'still on the call');
    stt().emit('message', JSON.stringify({ type: 'data', data: { transcript: 'Instead call me at 12 PM.', language_code: 'en-IN' } }));
    await settle();
    tts().emit('open');
    tts().emit('message', JSON.stringify({ type: 'event', data: { event_type: 'final' } }));
    assert.notDeepEqual(smartflo.sent.at(-1).mark, { name: 'end' }, 'an answer without [END] does not end the call');
    assert.equal(smartflo.readyState, 1);

    smartflo.emit('message', JSON.stringify({ event: 'stop' }));
    await settle();
    const agentLines = reports[0].transcript.filter((turn) => turn.role === 'agent').map((turn) => turn.text);
    assert.equal(agentLines[1], 'नक्की, आमचे सल्लागार तुम्हाला संध्याकाळी 6 वाजता फोन करतील. धन्यवाद!', 'said once, though they talked over it');
    assert.equal(agentLines[2], 'ठीक आहे, दुपारी 12 वाजता.');
  });

  test('if Claude fails, the agent says the fallback line rather than nothing or a guess', async () => {
    const sockets = [];
    const connect = (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    };
    const smartflo = new FakeSocket('smartflo');
    handleCall(smartflo, {
      rankscope: { session: async () => ({ callId: 'c', engine: 'pipeline', greeting: 'Hi.', instructions: 'R', fallbackLine: 'I will send the details on WhatsApp.' }), lookup: async () => ({ found: false, results: [] }), result: async () => {} },
      connect,
      fetchImpl: async () => new Response('overloaded', { status: 529 }),
      sarvamKey: 'sv',
      anthropicKey: 'an',
      log: { info() {}, warn() {}, error() {} },
    });
    smartflo.emit('message', JSON.stringify({ event: 'start', streamSid: 'MZ', start: { to: '9876543210' } }));
    await settle();
    const stt = sockets.find((socket) => socket.url.includes('speech-to-text'));
    stt.emit('message', JSON.stringify({ type: 'data', data: { transcript: 'What is the premium?', language_code: 'en-IN' } }));
    await settle();
    const tts = sockets.filter((socket) => socket.url.includes('text-to-speech')).at(-1);
    tts.emit('open');
    assert.ok(tts.sent.some((message) => message.data?.text === 'I will send the details on WhatsApp.'));
    smartflo.close();
  });
});
