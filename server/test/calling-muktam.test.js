import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { createApp } from '../src/app.js';
import { _setClock, callingStatus, getCall, receiveEnquiry, receiveMuktam } from '../src/services/calling/index.js';
import { flagsFromTags, MUKTAM_PAYLOAD, muktamRequest, parseMuktamResult, placeMuktamCall } from '../src/services/calling/muktam.js';
import { automationStore } from '../src/store/automationStore.js';
import { _resetCalling } from '../src/store/callingStore.js';
import { siteStore } from '../src/store/siteStore.js';

/** The Muktam engine: Muktam dials and talks, RankScope decides when and records what came back. */

const AGENT = '5e454ef4-7c94-4124-8b84-b1d750ba4dfc';
const SAT_NOON = new Date('2026-10-10T06:30:00Z'); // 12:00 IST on a Saturday, inside the default hours
const realFetch = globalThis.fetch;
const reply = (status, body) => async () => new Response(JSON.stringify(body), { status });
const saved = { ...config.calling };

describe('calling: Muktam, pure parts', () => {
  before(() => Object.assign(config.calling, { muktamApiKey: 'key-123456', muktamAgentId: AGENT }));
  after(() => Object.assign(config.calling, saved));

  test('the request carries the Indian number and the context the agent and its webhook read', () => {
    assert.deepEqual(muktamRequest({ phone: '9876543210', callId: 'c1', name: 'Asha', category: 'Health insurance' }), {
      phone_number: '+919876543210',
      initial_context: { call_id: 'c1', customer_name: 'Asha', insurance_type: 'Health insurance' },
    });
    assert.equal(muktamRequest({ phone: '+91 98765 43210', callId: 'c2' }).phone_number, '+919876543210');
  });

  test("a call is placed with the agent's id and the key; refusals and ambiguous failures are told apart", async () => {
    let seen = null;
    const ok = await placeMuktamCall({ phone: '9876543210', callId: 'c1' }, {
      fetchImpl: async (url, init) => {
        seen = { url, init };
        return new Response(JSON.stringify({ status: 'initiated', workflow_run_id: 32285, workflow_run_name: 'WR-API-1202' }), { status: 200 });
      },
    });
    assert.deepEqual(ok, { ok: true, refId: '32285' });
    assert.equal(seen.url, `https://base-api.muktam.online/api/v1/public/agent/${AGENT}`);
    assert.equal(seen.init.headers['x-api-key'], 'key-123456');

    const refused = await placeMuktamCall({ phone: '1', callId: 'x' }, { fetchImpl: reply(401, { detail: 'Invalid API key' }) });
    assert.equal(refused.ambiguous, false);
    assert.match(refused.error, /Invalid API key.*Settings → AI calling/);
    assert.equal((await placeMuktamCall({ phone: '1', callId: 'x' }, { fetchImpl: reply(502, {}) })).ambiguous, true);
    assert.equal((await placeMuktamCall({ phone: '1', callId: 'x' }, { fetchImpl: async () => { throw new Error('timeout'); } })).ambiguous, true);

    config.calling.muktamApiKey = '';
    assert.match((await placeMuktamCall({ phone: '1', callId: 'x' })).error, /not set up/);
    config.calling.muktamApiKey = 'key-123456';
  });

  test("the webhook's strings become one shape; an empty variable is not a value; nothing said is unanswered", () => {
    const answered = parseMuktamResult({
      call_id: 'c1', run_id: '32285', outcome: 'Callback requested', insurance_type: 'Health', callback_time: 'kal shaam 6 baje',
      summary: 'Family floater for 4, start next week.', qa_tags: 'DEAD_AIR, ASSISTANT_GAVE_PRICE', qa_score: '7.5', duration: '94.2',
      recording_url: 'https://cdn.muktam.online/r.mp3', transcript_url: 'https://agents.muktam.online/t/1',
    });
    assert.equal(answered.outcome, 'callback');
    assert.equal(answered.category, 'health');
    assert.equal(answered.durationSeconds, 94);
    assert.equal(answered.qaScore, 7.5);
    assert.deepEqual(answered.tags, ['DEAD_AIR', 'ASSISTANT_GAVE_PRICE']);
    assert.equal(answered.answered, true);

    const unanswered = parseMuktamResult({ call_id: 'c2', run_id: '9', outcome: '{{gathered_context.outcome}}', summary: '', duration: '0' });
    assert.equal(unanswered.outcome, null);
    assert.equal(unanswered.answered, false);
    assert.equal(parseMuktamResult({ outcome: 'no_conversation', duration: '' }).answered, false);
  });

  test('only the rule-breaking QA tags become checks', () => {
    const flags = flagsFromTags(['DEAD_AIR', 'ASSISTANT_GAVE_PRICE', 'ASSISTANT_ASKED_SENSITIVE_DATA']);
    assert.deepEqual(flags.map((flag) => flag.code), ['assistant-gave-price', 'assistant-asked-sensitive-data']);
    assert.ok(flags.every((flag) => flag.turn === null && /Muktam/.test(flag.detail)));
  });

  test('the payload to paste in the Webhook node reads back the call id we send', () => {
    assert.equal(MUKTAM_PAYLOAD.call_id, '{{initial_context.call_id}}');
    assert.ok(Object.values(MUKTAM_PAYLOAD).every((value) => /^\{\{[a-z_.0-9]+\}\}$/.test(value)));
  });
});

describe('calling: Muktam end to end on the in-memory store', () => {
  let site;
  const placed = [];

  before(async () => {
    _resetCalling();
    Object.assign(config.calling, { engine: 'muktam', muktamApiKey: 'key-123456', muktamAgentId: AGENT, smartfloToken: '', smartfloApiKey: '' });
    site = await siteStore.create({ domain: `muktam-${Date.now()}.example.com`, name: 'Acme', categories: ['Health insurance'], competitors: [] });
    await automationStore.set(site.id, { schedules: { calling: 'continuous' } });
    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith('https://base-api.muktam.online/')) {
        placed.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ status: 'initiated', workflow_run_id: 1000 + placed.length }), { status: 200 });
      }
      return realFetch(url, init);
    };
    _setClock(() => SAT_NOON);
  });

  after(() => {
    globalThis.fetch = realFetch;
    _setClock();
    Object.assign(config.calling, saved);
  });

  test('an enquiry is dialled through Muktam with its name, insurance type and our call id', async () => {
    const result = await receiveEnquiry(site, { source_table: 'health_insurance_quotes', source_id: 7, name: 'Asha', mobile: '9876543210', insurance_type: 'health' });
    assert.equal(result.placed, true);
    assert.equal(placed[0].phone_number, '+919876543210');
    assert.deepEqual(placed[0].initial_context, { call_id: result.callId, customer_name: 'Asha', insurance_type: 'Health insurance' });
    const call = await getCall(site, result.callId);
    assert.equal(call.engine, 'muktam');
    assert.equal(call.attempts[0].refId, '1001');
  });

  test('an answered call is closed with the outcome, summary, checks and callback time, and its remark is attempted', async () => {
    const [call] = placed.map((body) => body.initial_context.call_id);
    const result = await receiveMuktam(site, {
      call_id: call, run_id: '1001', outcome: 'callback', summary: 'Family floater; start next week.', callback_time: 'kal shaam 6 baje',
      qa_tags: 'ASSISTANT_GAVE_PRICE', duration: '120', transcript_url: 'https://agents.muktam.online/t/1001',
    });
    assert.equal(result.matched, true);
    const row = await getCall(site, call);
    assert.equal(row.status, 'completed');
    assert.equal(row.outcome, 'callback');
    assert.equal(row.durationSeconds, 120);
    assert.equal(row.flags[0].code, 'assistant-gave-price');
    assert.equal(row.attempts[0].callbackTime, 'kal shaam 6 baje');
    assert.equal(row.attempts[0].transcriptUrl, 'https://agents.muktam.online/t/1001');
    // n8n is not connected in this test, so the remark is recorded as skipped, with the reason
    assert.equal(row.followups.at(-1).channel, 'remark');
    assert.equal(row.followups.at(-1).status, 'skipped');
    // A second report of the same call changes nothing
    assert.match((await receiveMuktam(site, { call_id: call, outcome: 'interested' })).ignored, /already completed/);
  });

  test('a call nobody answered is retried later, found by Muktam\'s run id alone', async () => {
    const result = await receiveEnquiry(site, { name: 'Ravi', mobile: '9123456780', insurance_type: 'motor' });
    const report = await receiveMuktam(site, { run_id: '1002', outcome: '{{gathered_context.outcome}}', duration: '0' });
    assert.equal(report.callId, result.callId);
    assert.equal(report.status, 'scheduled');
    assert.ok((await getCall(site, result.callId)).nextAttemptAt);
  });

  test('the status asks only for what Muktam needs, and the result hook checks the site secret', async () => {
    const status = await callingStatus(site);
    assert.equal(status.engine, 'muktam');
    assert.equal(status.canDial, true);
    assert.ok(!status.missing.some((line) => /Smartflo|voice agent|knowledge base/i.test(line)));
    assert.match(status.hooks.muktam, /\/api\/hooks\/calling\/.+\/muktam$/);

    const server = createApp(null).listen(0);
    try {
      const url = `http://127.0.0.1:${server.address().port}/api/hooks/calling/${site.id}/muktam`;
      const res = await realFetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-rankscope-secret': 'wrong' }, body: '{}' });
      assert.equal(res.status, 401);
    } finally {
      server.close();
    }
  });
});
