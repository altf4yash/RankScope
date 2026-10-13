import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, test } from 'node:test';
import { handleCall } from '../src/call.js';
import { addUsage, costUsd, emptyUsage } from '../src/cost.js';
import { rankscopeClient } from '../src/rankscope.js';
import { sessionUpdate } from '../src/realtime.js';
import { CHUNK_BYTES, FrameBuffer, FRAME_BYTES, parseMessage, readStart, uuidFromCompact } from '../src/smartflo.js';
import { Transcript } from '../src/transcript.js';

/** The voice agent: Smartflo's stream, the realtime engine, and what goes back to RankScope. */

describe('Smartflo stream', () => {
  test('a start message names the customer, and our own ids come back as UUIDs', () => {
    const start = readStart({
      event: 'start',
      streamSid: 'MZ1',
      start: { callSid: 'CA1', from: '1600123456', to: '9876543210', direction: 'outbound', customParameters: { rscall: 'ab12cd34ef56ab12cd34ef56ab12cd34', rssite: 'zz' } },
    });
    assert.equal(start.customerNumber, '9876543210');
    assert.equal(start.callId, 'ab12cd34-ef56-ab12-cd34-ef56ab12cd34');
    assert.equal(start.siteId, 'zz');
    assert.equal(readStart({ start: { from: '9876543210', to: '1600', direction: 'inbound' } }).customerNumber, '9876543210');
    assert.equal(uuidFromCompact(null), null);
    assert.equal(parseMessage('not json'), null);
  });

  test('audio goes out in whole 20 ms frames, the last one padded with silence', () => {
    const buffer = new FrameBuffer();
    buffer.push(Buffer.alloc(CHUNK_BYTES + 100, 1));
    assert.deepEqual(buffer.take().map((chunk) => chunk.length), [CHUNK_BYTES]);
    const [last] = buffer.flush();
    assert.equal(last.length, FRAME_BYTES);
    assert.equal(last[99], 1);
    assert.equal(last[100], 0xff);
    assert.equal(buffer.size, 0);
  });
});

describe('transcript and cost', () => {
  test('turns keep the order they were spoken in, whatever order their text arrives', () => {
    const transcript = new Transcript();
    transcript.reserve('a1', 'agent');
    transcript.reserve('c1', 'customer');
    transcript.fill('a1', 'agent', 'Hello, this is the AI assistant.');
    transcript.reserve('a2', 'agent');
    transcript.fill('a2', 'agent', 'Sure.');
    transcript.fill('c1', 'customer', 'Haan, boliye.');
    assert.deepEqual(transcript.toJSON().map((turn) => turn.text), ['Hello, this is the AI assistant.', 'Haan, boliye.', 'Sure.']);
    assert.equal(transcript.customerSpoke, true);
  });

  test('usage adds up, cached audio is charged at the cached price', () => {
    const usage = addUsage(emptyUsage(), { input_token_details: { audio_tokens: 1000, text_tokens: 2000, cached_tokens: 500, cached_tokens_details: { audio_tokens: 200, text_tokens: 300 } }, output_token_details: { audio_tokens: 1200, text_tokens: 50 } });
    assert.deepEqual(usage, { audioIn: 800, textIn: 1700, cachedIn: 500, audioOut: 1200, textOut: 50 });
    // 800×32 + 1700×4 + 500×0.4 + 1200×64 + 50×24, per million
    assert.equal(costUsd('gpt-realtime-2.1', usage), 0.1106);
  });
});

describe('realtime session', () => {
  test('µ-law both ways, interruptions allowed, the tool rules added to the instructions', () => {
    const update = sessionUpdate({ model: 'gpt-realtime-2.1', instructions: 'RULES', voice: 'marin' });
    assert.equal(update.session.audio.input.format.type, 'audio/pcmu');
    assert.equal(update.session.audio.output.format.type, 'audio/pcmu');
    assert.equal(update.session.audio.input.turn_detection.interrupt_response, true);
    assert.match(update.session.instructions, /^RULES[\s\S]*record_outcome/);
    assert.deepEqual(update.session.tools.map((tool) => tool.name), ['record_outcome', 'end_call']);
  });
});

describe('RankScope client', () => {
  test('sends the token, and a call naming another site goes to that site\'s hooks', async () => {
    const seen = [];
    const client = rankscopeClient({
      baseUrl: 'https://rs.example/api/hooks/voice/site-a',
      token: 'tok',
      fetchImpl: async (url, init) => {
        seen.push({ url, token: init.headers['x-rankscope-agent-token'] });
        return new Response('{"ok":true}', { status: 200 });
      },
    });
    await client.session({});
    await client.result({}, 'site-b');
    assert.deepEqual(seen, [
      { url: 'https://rs.example/api/hooks/voice/site-a/session', token: 'tok' },
      { url: 'https://rs.example/api/hooks/voice/site-b/result', token: 'tok' },
    ]);
  });
});

/** A WebSocket stand-in: `send` records, `emit('message', …)` delivers. */
class FakeSocket extends EventEmitter {
  constructor() {
    super();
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

const tick = () => new Promise((resolve) => setImmediate(resolve));

describe('a whole call on the realtime engine, without a network', () => {
  test('greeting, barge-in, outcome, goodbye, hang-up and the report', async () => {
    let now = 1_000_000;
    const clock = { now: () => now };
    const smartflo = new FakeSocket();
    const engine = new FakeSocket();
    const reports = [];
    const rankscope = {
      session: async (body) => {
        assert.equal(body.customerNumber, '9876543210');
        return { callId: 'call-1', engine: 'realtime', model: 'gpt-realtime-2.1', greeting: 'Hello Asha, this is the AI assistant from Acme.', instructions: 'RULES', maxCallSeconds: 300 };
      },
      result: async (body) => reports.push(body),
    };
    const quiet = { info() {}, warn() {}, error() {} };
    const { state } = handleCall(smartflo, { rankscope, connect: () => engine, openaiKey: 'sk', log: quiet, clock });
    const fromEngine = (event) => engine.emit('message', Buffer.from(JSON.stringify(event)));

    smartflo.emit('message', JSON.stringify({ event: 'start', streamSid: 'MZ1', start: { from: '1600', to: '9876543210', direction: 'outbound' } }));
    await tick();
    engine.emit('open');
    assert.equal(engine.sent[0].type, 'session.update');

    // Audio before the session is ready is dropped
    smartflo.emit('message', JSON.stringify({ event: 'media', media: { payload: 'AAAA' } }));
    assert.equal(engine.sent.length, 1);

    fromEngine({ type: 'session.updated' });
    assert.match(engine.sent.at(-1).response.instructions, /Hello Asha/);

    // The greeting plays, then the person talks over it
    fromEngine({ type: 'response.output_audio.delta', item_id: 'a1', delta: Buffer.alloc(1600, 7).toString('base64') });
    assert.equal(smartflo.sent.filter((message) => message.event === 'media').length, 2);
    now += 150;
    fromEngine({ type: 'input_audio_buffer.speech_started', item_id: 'c1' });
    assert.equal(smartflo.sent.at(-1).event, 'clear');
    assert.deepEqual(engine.sent.at(-1), { type: 'conversation.item.truncate', item_id: 'a1', content_index: 0, audio_end_ms: 150 });
    fromEngine({ type: 'response.output_audio_transcript.done', item_id: 'a1', transcript: 'Hello Asha, this is' });
    fromEngine({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'c1', transcript: 'Haan, bataiye.' });

    // Media now flows to the engine
    smartflo.emit('message', JSON.stringify({ event: 'media', media: { payload: 'AAAA' } }));
    assert.deepEqual(engine.sent.at(-1), { type: 'input_audio_buffer.append', audio: 'AAAA' });

    // The agent records the outcome, says goodbye and ends the call
    fromEngine({ type: 'response.function_call_arguments.done', name: 'record_outcome', call_id: 'f1', arguments: JSON.stringify({ outcome: 'callback', summary: 'Wants a call at 5 pm.', language: 'Hinglish', callbackAt: '5 pm today' }) });
    fromEngine({ type: 'response.output_audio_transcript.done', item_id: 'a2', transcript: 'Thank you, goodbye.' });
    fromEngine({ type: 'response.function_call_arguments.done', name: 'end_call', call_id: 'f2', arguments: '{}' });
    fromEngine({ type: 'response.done', response: { usage: { input_token_details: { audio_tokens: 100 }, output_token_details: { audio_tokens: 100 } } } });
    assert.deepEqual(smartflo.sent.at(-1), { event: 'mark', streamSid: 'MZ1', mark: { name: 'end' } });
    now += 30_000;
    smartflo.emit('message', JSON.stringify({ event: 'mark', mark: { name: 'end' } }));
    await tick();

    assert.equal(smartflo.readyState, 3, 'hung up after the goodbye played');
    assert.equal(state.finished, true);
    assert.equal(reports.length, 1);
    const [report] = reports;
    assert.equal(report.callId, 'call-1');
    assert.equal(report.engine, 'realtime');
    assert.equal(report.outcome, 'callback');
    assert.equal(report.summary, 'Wants a call at 5 pm. Call back: 5 pm today.');
    assert.equal(report.durationSeconds, 30);
    assert.deepEqual(report.transcript.map((turn) => turn.role), ['agent', 'customer', 'agent']);
    assert.ok(report.costUsd > 0);
  });

  test('no session from RankScope: the call ends without the agent saying anything', async () => {
    const smartflo = new FakeSocket();
    let opened = false;
    handleCall(smartflo, {
      rankscope: { session: async () => { throw new Error('401'); }, result: async () => {} },
      connect: () => { opened = true; return new FakeSocket(); },
      openaiKey: 'sk',
      log: { info() {}, warn() {}, error() {} },
    });
    smartflo.emit('message', JSON.stringify({ event: 'start', streamSid: 'MZ2', start: { to: '9876543210' } }));
    await tick();
    assert.equal(opened, false);
    assert.equal(smartflo.readyState, 3);
  });
});
