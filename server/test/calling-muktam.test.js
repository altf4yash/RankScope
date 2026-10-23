import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { createApp } from '../src/app.js';
import { _setClock, _settled, callingStatus, dialQueued, getCall, receiveEnquiry, receiveMuktam, refreshMuktamCall, saveProfile } from '../src/services/calling/index.js';
import {
  fetchMuktamTranscript,
  flagsFromTags,
  languageOf,
  missingFields,
  MUKTAM_PAYLOAD,
  muktamRequest,
  parseMuktamResult,
  parseMuktamTranscript,
  placeMuktamCall,
} from '../src/services/calling/muktam.js';
import { _clearGenderCache, firstName, genderFromSalutation, guessGender } from '../src/services/calling/gender.js';
import { introLine } from '../src/services/calling/intro.js';
import { callBrief, decideEnquiry, freeLines, parseEnquiry, parsePurposes } from '../src/services/calling/rules.js';
import { automationStore } from '../src/store/automationStore.js';
import { _resetCalling } from '../src/store/callingStore.js';
import { siteStore } from '../src/store/siteStore.js';

/** The Muktam engine: Muktam dials and talks, RankScope decides when and records what came back. */

const AGENT = '5e454ef4-7c94-4124-8b84-b1d750ba4dfc';
const SAT_NOON = new Date('2026-10-10T06:30:00Z'); // 12:00 IST on a Saturday, inside the default hours
const realFetch = globalThis.fetch;
const reply = (status, body) => async () => new Response(JSON.stringify(body), { status });
const saved = { ...config.calling };
const savedAi = config.ai.provider;
const savedPrivate = config.crawler.allowPrivateUrls;

/** Muktam's transcript download, as it looked on a real call (a long turn wraps onto a second line). */
const TRANSCRIPT = [
  '[2026-10-15T12:06:16.060+00:00] assistant: नमस्ते Yash जी, मैं TommyAndFurry से बोल रही हूँ।',
  '[2026-10-15T12:06:29.521+00:00] user: हाँ, हाँ। बताइए, मुझे।',
  '[2026-10-15T12:06:40.622+00:00] user: उह, हेल्थ का तो नहीं, आप मुझे मोटर का बता सकते हैं?',
  '[2026-10-15T12:06:45.029+00:00] assistant: जी बिलकुल motor insurance के बारे में',
  'आप जान सकते हैं।',
].join('\n');

// No test spends on AI, and none resolves Muktam's hosts in DNS
before(() => {
  config.ai.provider = 'none-in-tests';
  config.crawler.allowPrivateUrls = true;
});
after(() => {
  config.ai.provider = savedAi;
  config.crawler.allowPrivateUrls = savedPrivate;
});

describe('calling: Muktam, pure parts', () => {
  before(() => Object.assign(config.calling, { muktamApiKey: 'key-123456', muktamAgentId: AGENT }));
  after(() => Object.assign(config.calling, saved));

  test("Muktam's transcript becomes our turns; a wrapped line continues its turn; JSON is read too", () => {
    const turns = parseMuktamTranscript(TRANSCRIPT);
    assert.deepEqual(turns.map((turn) => turn.role), ['agent', 'customer', 'customer', 'agent']);
    assert.equal(turns[3].text, 'जी बिलकुल motor insurance के बारे में आप जान सकते हैं।');
    assert.deepEqual(parseMuktamTranscript(JSON.stringify({ messages: [{ role: 'assistant', content: 'Hello' }, { role: 'user', content: 'Hi' }] })), [
      { role: 'agent', text: 'Hello' },
      { role: 'customer', text: 'Hi' },
    ]);
    assert.deepEqual(parseMuktamTranscript(''), []);
  });

  test("the language is the script the customer spoke in, not the agent's English words", () => {
    assert.equal(languageOf(parseMuktamTranscript(TRANSCRIPT)), 'Hindi');
    assert.equal(languageOf([{ role: 'agent', text: 'नमस्ते' }, { role: 'customer', text: 'Yes, tell me about motor cover' }]), 'English');
    assert.equal(languageOf([{ role: 'customer', text: 'வணக்கம்' }]), 'Tamil');
    assert.equal(languageOf([]), null);
  });

  test('the fields Muktam sent empty, or as their own placeholder, are named', () => {
    const missing = missingFields({ call_id: 'c1', outcome: '{{gathered_context.outcome}}', summary: ' ', duration: '113' });
    assert.ok(missing.includes('outcome') && missing.includes('summary'));
    assert.ok(!missing.includes('call_id') && !missing.includes('duration'));
  });

  test('the transcript is downloaded over https only, and the key goes to Muktam alone, never past a redirect', async () => {
    const seen = [];
    const fetchImpl = async (url, init) => {
      seen.push({ url, key: init.headers['x-api-key'] ?? null });
      if (url.startsWith('https://agents.muktam.online/')) return new Response('', { status: 302, headers: { location: 'https://files.example-cdn.com/t.txt' } });
      return new Response(TRANSCRIPT, { status: 200 });
    };
    const result = await fetchMuktamTranscript('https://agents.muktam.online/t/1', { fetchImpl });
    assert.equal(result.ok, true);
    assert.equal(result.transcript.length, 4);
    assert.deepEqual(seen, [
      { url: 'https://agents.muktam.online/t/1', key: 'key-123456' },
      { url: 'https://files.example-cdn.com/t.txt', key: null },
    ]);
    assert.match((await fetchMuktamTranscript('http://agents.muktam.online/t/1', { fetchImpl })).error, /not https/);
    assert.match((await fetchMuktamTranscript('https://x.example.com/t', { fetchImpl: reply(403, {}) })).error, /403.*expired/);
  });

  test('the request carries the Indian number and the context the agent and its webhook read', () => {
    assert.deepEqual(muktamRequest({ phone: '9876543210', callId: 'c1', name: 'Asha', category: 'Health insurance', introLine: 'You recently asked us to call you.' }), {
      phone_number: '+919876543210',
      language: 'en',
      initial_context: { call_id: 'c1', customer_name: 'Asha', agent_name: '', call_language: 'English', insurance_type: 'Health insurance', intro_line: 'You recently asked us to call you.', call_brief: '' },
    });
    assert.equal(muktamRequest({ phone: '+91 98765 43210', callId: 'c2' }).phone_number, '+919876543210');
    config.calling.muktamLanguage = 'hi';
    assert.equal(muktamRequest({ phone: '9876543210', callId: 'c3' }).language, 'hi', 'the setting decides');
    // The call's own language (from the PIN code) wins over the setting, with the name for that voice
    const local = muktamRequest({ phone: '9876543210', callId: 'c4', language: 'mr', agentName: 'Mansi' });
    assert.deepEqual([local.language, local.initial_context.call_language, local.initial_context.agent_name], ['mr', 'Marathi', 'Mansi']);
    assert.equal(muktamRequest({ phone: '9876543210', callId: 'c5', language: 'xx' }).language, 'hi', 'an unknown code falls back to the setting');
    config.calling.muktamLanguage = 'en';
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

  test('the scheduler can run the calling task with Muktam alone (no Smartflo keys)', async () => {
    const { availableIntegrations } = await import('../src/services/automation/index.js');
    const before = { engine: config.calling.engine, token: config.calling.smartfloToken, key: config.calling.smartfloApiKey };
    Object.assign(config.calling, { engine: 'muktam', smartfloToken: '', smartfloApiKey: '' });
    assert.equal(availableIntegrations().calling, true, 'scheduled calls and retries must not wait for Smartflo');
    config.calling.muktamApiKey = '';
    assert.equal(availableIntegrations().calling, false, 'Muktam without its key cannot dial');
    config.calling.muktamApiKey = 'key-123456';
    config.calling.engine = 'pipeline';
    assert.equal(availableIntegrations().calling, false, 'our own agent still needs Smartflo');
    Object.assign(config.calling, { engine: before.engine, smartfloToken: before.token, smartfloApiKey: before.key });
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
      if (String(url).startsWith('https://agents.muktam.online/t/')) return new Response(TRANSCRIPT, { status: 200 });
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
    assert.deepEqual(placed[0].initial_context, { call_id: result.callId, customer_name: 'Asha', agent_name: '', call_language: 'English', insurance_type: 'Health insurance', intro_line: 'You recently sent us an enquiry about health insurance.', call_brief: '' });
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
    // The transcript is kept here (Muktam's link can expire), and its language read from it
    assert.equal(row.transcript.length, 4);
    assert.equal(row.language, 'Hindi');
    assert.deepEqual(row.attempts[0].writtenByRankScope, []);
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

  test('with no summary from Muktam (and no AI here) the gap is named, and reading it again keeps what was set', async () => {
    const result = await receiveEnquiry(site, { name: 'Meera', mobile: '9000000001', insurance_type: 'health' });
    await receiveMuktam(site, { call_id: result.callId, run_id: '1003', outcome: '{{gathered_context.outcome}}', summary: '', duration: '113', transcript_url: 'https://agents.muktam.online/t/1003' });
    const row = await getCall(site, result.callId);
    assert.equal(row.status, 'completed');
    assert.equal(row.summary, null);
    assert.ok(row.attempts[0].missing.includes('summary') && row.attempts[0].missing.includes('outcome'));
    assert.equal(row.transcript.length, 4);

    const again = await refreshMuktamCall(site, result.callId, { username: 'tester' });
    assert.equal(again.transcript.length, 4);
    assert.equal(again.language, 'Hindi');
    assert.equal(again.status, 'completed');
    // A call still dialling cannot be read again
    const other = await receiveEnquiry(site, { name: 'Dev', mobile: '9000000002', insurance_type: 'health' });
    await assert.rejects(() => refreshMuktamCall(site, other.callId, null), /finished Muktam call/);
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

describe('calling: how a call opens (intro line and voice)', () => {
  test('the intro line follows where the enquiry came from, in English, with the product from the site', () => {
    const cats = ['Health insurance', 'Pet insurance'];
    assert.equal(introLine({ source: 'website-journey', category: 'health', siteCategories: cats }), 'I saw you started a health insurance quote on our website.');
    assert.equal(introLine({ source: 'website-request', category: 'pet', siteCategories: cats }), 'You recently asked us to call you about pet insurance.');
    assert.equal(introLine({ source: 'website-request' }), 'You recently asked us to call you.');
    assert.equal(introLine({ source: 'form', category: 'health', siteCategories: cats }), 'You recently sent us an enquiry about health insurance.');
    assert.equal(introLine({ source: 'upload', category: 'health', siteCategories: cats, reference: 'Pritesh' }), 'Pritesh from our team mentioned you would like to know more about health insurance.');
    assert.equal(introLine({ source: 'upload' }), 'You recently sent us an enquiry.', 'no advisor name, no reference line');
    // Any business: a category the site names itself
    assert.equal(introLine({ source: 'website-request', category: 'loans', siteCategories: ['Loans'] }), 'You recently asked us to call you about loans.');
  });

  test('a salutation decides the voice; a name alone is guessed, and without AI it is unknown', async () => {
    assert.equal(genderFromSalutation('Mrs.'), 'female');
    assert.equal(genderFromSalutation('Shri'), 'male');
    assert.equal(genderFromSalutation('Dr'), null);
    assert.equal(firstName('Mr. Ravi Kumar'), 'ravi');
    _clearGenderCache();
    assert.equal(await guessGender({ id: 's' }, 'Ms Priya Shah'), 'female');
    assert.equal(await guessGender({ id: 's' }, 'Priya Shah'), 'unknown', 'AI is off in tests');
  });

  test('the enquiry carries its source and journey step into the call', () => {
    const { enquiry } = parseEnquiry({ mobile: '9000000003', name: 'Ravi', insurance_type: 'health', source: 'website-journey', journey: 'health', step: 'members', salutation: 'Mr' });
    assert.deepEqual(enquiry.context, { source: 'website-journey', journey: 'health', step: 'members', salutation: 'Mr' });
    assert.equal(parseEnquiry({ mobile: '9000000003', source: 'something-else' }).enquiry.context.source, 'form');
  });
});

describe('calling: Muktam picks the voice per call', () => {
  const MALE_AGENT = '1a2b3c4d-1111-2222-3333-444455556666';
  const urls = [];
  let site;

  before(async () => {
    _resetCalling();
    Object.assign(config.calling, { engine: 'muktam', muktamApiKey: 'key-123456', muktamAgentId: AGENT, muktamAgentIdMale: MALE_AGENT, smartfloToken: '', smartfloApiKey: '' });
    site = await siteStore.create({ domain: `voice-${Date.now()}.example.com`, name: 'Acme', categories: ['Health insurance'], competitors: [] });
    await automationStore.set(site.id, { schedules: { calling: 'continuous' } });
    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith('https://base-api.muktam.online/')) {
        urls.push({ url: String(url), body: JSON.parse(init.body) });
        return new Response(JSON.stringify({ status: 'initiated', workflow_run_id: 2000 + urls.length }), { status: 200 });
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

  test('a woman gets the male-voice agent, a man or an unsure name the main one; the choice is kept on the call', async () => {
    const woman = await receiveEnquiry(site, { name: 'Ms Priya Shah', mobile: '9000000011', insurance_type: 'health', source: 'website-journey' });
    const unsure = await receiveEnquiry(site, { name: 'Kiran', mobile: '9000000012', insurance_type: 'health', source: 'website-request' });
    assert.ok(urls[0].url.endsWith(`/agent/${MALE_AGENT}`));
    assert.equal(urls[0].body.initial_context.intro_line, 'I saw you started a health insurance quote on our website.');
    assert.ok(urls[1].url.endsWith(`/agent/${AGENT}`));
    const row = await getCall(site, woman.callId);
    assert.equal(row.context.voice, 'male');
    assert.equal(row.context.gender, 'female');
    assert.equal((await getCall(site, unsure.callId)).context.voice, 'female');
  });

  test('without a male-voice agent everyone gets the main agent, and no name is guessed', async () => {
    config.calling.muktamAgentIdMale = '';
    const before = urls.length;
    const result = await receiveEnquiry(site, { name: 'Mrs Sunita Rao', mobile: '9000000013', insurance_type: 'health' });
    assert.ok(urls[before].url.endsWith(`/agent/${AGENT}`));
    assert.equal((await getCall(site, result.callId)).context.gender, 'unknown');
    config.calling.muktamAgentIdMale = MALE_AGENT;
  });
});

describe('calling: uploaded and agent leads wait for a free line', () => {
  const placedCalls = [];
  let site;

  before(async () => {
    _resetCalling();
    Object.assign(config.calling, { engine: 'muktam', muktamApiKey: 'key-123456', muktamAgentId: AGENT, muktamAgentIdMale: '', callsAtOnce: 2, smartfloToken: '', smartfloApiKey: '' });
    site = await siteStore.create({ domain: `lines-${Date.now()}.example.com`, name: 'Acme', categories: ['Term insurance', 'Health insurance'], competitors: [] });
    await automationStore.set(site.id, { schedules: { calling: 'continuous' } });
    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith('https://base-api.muktam.online/')) {
        placedCalls.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ status: 'initiated', workflow_run_id: 3000 + placedCalls.length }), { status: 200 });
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

  test('free lines count what is ringing or talking', () => {
    assert.equal(freeLines([{ status: 'dialing' }, { status: 'in_progress' }, { status: 'scheduled' }], 2), 0);
    assert.equal(freeLines([{ status: 'completed' }], 2), 2);
    assert.equal(freeLines([], 0), 1, 'never fewer than one line');
  });

  test('an uploaded list rings two at a time, each introduced with the uploader\'s name', async () => {
    const results = [];
    for (const [i, name] of ['Ravi', 'Asha', 'Dev', 'Meera'].entries()) {
      results.push(await receiveEnquiry(site, { name, mobile: `900000002${i}`, insurance_type: 'term', source: 'upload', reference: 'Pritesh' }));
    }
    assert.deepEqual(results.map((r) => r.action), ['queued', 'queued', 'queued', 'queued']);
    assert.equal(placedCalls.length, 2, 'only two lines');
    assert.equal(placedCalls[0].initial_context.intro_line, 'Pritesh from our team mentioned you would like to know more about term insurance.');
    const waiting = await getCall(site, results[2].callId);
    assert.equal(waiting.status, 'scheduled');
  });

  test('when a call ends, the next one in line starts', async () => {
    const first = placedCalls[0].initial_context.call_id;
    await receiveMuktam(site, { call_id: first, run_id: '3001', outcome: 'interested', summary: 'Wants a term plan.', duration: '90' });
    await _settled();
    assert.equal(placedCalls.length, 3);
  });

  test('a website enquiry is called at once, even with every line busy', async () => {
    const before = placedCalls.length;
    const result = await receiveEnquiry(site, { name: 'Web', mobile: '9000000099', insurance_type: 'health', source: 'website-request' });
    assert.equal(result.action, 'call');
    assert.equal(placedCalls.length, before + 1);
  });

  test('nothing waiting is dialled outside calling hours', async () => {
    _setClock(() => new Date('2026-10-10T15:00:00Z')); // 20:30 IST, after the default 19:00
    const { placed } = await dialQueued(site);
    assert.equal(placed, 0);
    _setClock(() => SAT_NOON);
  });
});

describe('calling: call purposes (a list called for something other than an enquiry)', () => {
  const sent = [];
  let site;
  const VET = {
    name: 'Vet clinic partnership',
    audience: 'Owners and doctors of veterinary clinics',
    opening: 'I am calling to see if your clinic would like to partner with us on pet insurance.',
    brief: 'We offer clinics a referral partnership: we insure their clients\' pets and share a co-branded leaflet. Ask for a 15-minute meeting with our partnerships team.',
  };

  before(async () => {
    _resetCalling();
    Object.assign(config.calling, { engine: 'muktam', muktamApiKey: 'key-123456', muktamAgentId: AGENT, muktamAgentIdMale: '', callsAtOnce: 2, smartfloToken: '', smartfloApiKey: '' });
    site = await siteStore.create({ domain: `purposes-${Date.now()}.example.com`, name: 'Acme', categories: ['Health insurance'], competitors: [] });
    await automationStore.set(site.id, { schedules: { calling: 'continuous' } });
    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith('https://base-api.muktam.online/')) {
        sent.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ status: 'initiated', workflow_run_id: 4000 + sent.length }), { status: 200 });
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

  test('purposes are checked when saved, keep their id, and the brief says this is not an enquiry', () => {
    const ok = parsePurposes([VET, { ...VET, id: 'kept-id', name: 'Groomers' }]);
    assert.deepEqual(ok.purposes.map((purpose) => purpose.id), ['vet-clinic-partnership', 'kept-id']);
    assert.match(parsePurposes([{ name: 'Vets', brief: 'too short' }]).error, /what the agent should say/);
    assert.match(parsePurposes([{ name: 'x', brief: VET.brief }]).error, /needs a name/);
    assert.match(parsePurposes([VET, VET]).error, /same name/);
    assert.match(parsePurposes(Array.from({ length: 21 }, (_, i) => ({ ...VET, name: `Vets ${i}` }))).error, /At most 20/);
    const brief = callBrief(ok.purposes[0]);
    assert.match(brief, /^This call is about: Vet clinic partnership\. It is not a reply to an insurance enquiry\./);
    assert.match(brief, /You are calling: Owners and doctors/);
    assert.equal(callBrief(null), '');
  });

  test('a purpose call opens with its own line, and the categories do not stop it', () => {
    assert.equal(introLine({ source: 'upload', reference: 'Pritesh', purpose: VET }), VET.opening);
    assert.equal(introLine({ source: 'upload', purpose: { name: 'Groomer partnership' } }), "I'm calling about groomer partnership.");
    const decision = decideEnquiry({ profile: { categories: ['health'] }, enabled: true, enquiry: { phone: '9876500001', category: 'vet clinic partnership' }, now: SAT_NOON, purpose: VET });
    assert.equal(decision.action, 'call');
  });

  test('an uploaded list for a purpose reaches Muktam with the brief and the opening line', async () => {
    await saveProfile(site, { categories: ['health'], purposes: [VET] }, null);
    const result = await receiveEnquiry(site, { name: 'Dr Rao', mobile: '9876500002', insurance_type: 'Vet clinic partnership', source: 'upload', reference: 'Pritesh', purpose: 'vet-clinic-partnership' });
    assert.equal(result.action, 'queued');
    const body = sent.at(-1);
    assert.equal(body.initial_context.intro_line, VET.opening);
    assert.match(body.initial_context.call_brief, /Vet clinic partnership[\s\S]*15-minute meeting/);
    const call = await getCall(site, result.callId);
    assert.equal(call.context.purpose, 'vet-clinic-partnership');
    assert.equal(call.context.purposeName, 'Vet clinic partnership');
  });

  test('a lead for a purpose that is no longer saved is recorded but not called', async () => {
    const before = sent.length;
    const result = await receiveEnquiry(site, { name: 'Dr Sen', mobile: '9876500003', source: 'upload', purpose: 'old-campaign' });
    assert.equal(result.action, 'skip');
    assert.match(result.reason, /"old-campaign" is not saved any more/);
    assert.equal(sent.length, before);
  });

  test('an enquiry without a purpose is unchanged: no brief, the usual opening', async () => {
    const result = await receiveEnquiry(site, { name: 'Asha', mobile: '9876500004', insurance_type: 'health' });
    assert.equal(result.placed, true);
    assert.equal(sent.at(-1).initial_context.call_brief, '');
    assert.equal(sent.at(-1).initial_context.intro_line, 'You recently sent us an enquiry about health insurance.');
  });
});

describe('calling: "Write with AI" for a call purpose', () => {
  test('figures the draft adds are listed, and [placeholders] are found', async () => {
    const { clipAtSentence, placeholdersIn, unbracket, unsupportedFigures } = await import('../src/services/calling/purposeDraft.js');
    // A draft is always savable: a [gap] the model left anyway loses its brackets and is listed instead
    const fixed = unbracket('Ask for a short call to discuss [what the partnership would involve for the clinic] with our team.');
    assert.equal(fixed.text, 'Ask for a short call to discuss what the partnership would involve for the clinic with our team.');
    assert.deepEqual(fixed.gaps, ['what the partnership would involve for the clinic']);
    assert.equal(parsePurposes([{ name: 'Vet clinic partnership', brief: fixed.text }]).error, undefined, 'the draft saves as it is');
    assert.deepEqual(unsupportedFigures('A 15-minute meeting; 10% off; since 2019.', 'Founded 2019. Clinics get 1,500 leaflets.'), ['15', '10']);
    assert.deepEqual(unsupportedFigures('Make these points:\n1. We compare plans.\n2) Ask for 20 minutes.', ''), ['20'], 'list numbering is not a figure');
    assert.equal(clipAtSentence('First sentence here. Second one is longer and runs on', 30), 'First sentence here.', 'cut at a sentence, never mid-word');
    assert.equal(clipAtSentence('Short.', 30), 'Short.');
    assert.deepEqual(unsupportedFigures('1,500 leaflets', 'We print 1500 leaflets'), [], 'the same number written differently');
    assert.deepEqual(placeholdersIn('We offer [what clinics get per referral]. Ask for [the next step].'), ['[what clinics get per referral]', '[the next step]']);
  });

  test('a purpose with an unfilled placeholder is not saved: the agent would read it out', () => {
    const result = parsePurposes([{ name: 'Vet clinic partnership', brief: 'We offer clinics [what they get for each referral]. Ask for a short meeting with our team.' }]);
    assert.match(result.error, /fill in \[what they get for each referral\] before saving/);
  });

  test('who is called: what the person typed wins; else the draft\'s, on one line, within the limit', async () => {
    const { draftAudience } = await import('../src/services/calling/purposeDraft.js');
    assert.equal(draftAudience('Clinic owners', 'Owners and doctors of veterinary clinics'), 'Clinic owners');
    assert.equal(draftAudience('', 'Owners and doctors of\n veterinary clinics.'), 'Owners and doctors of veterinary clinics');
    assert.ok(draftAudience('', 'word '.repeat(60)).length <= 120);
    assert.equal(draftAudience('', ''), '');
  });

  test('without a name, or without an AI provider, nothing is drafted and nothing is spent', async () => {
    const { draftPurpose } = await import('../src/services/calling/purposeDraft.js');
    const site = { id: 'site-x', name: 'Acme', domain: 'acme.example.com', categories: [] };
    await assert.rejects(draftPurpose(site, { name: 'x' }), (error) => error.status === 400 && /name first/.test(error.message));
    const provider = config.ai.provider;
    config.ai.provider = 'none-in-tests';
    try {
      await assert.rejects(draftPurpose(site, { name: 'Vet clinic partnership' }), (error) => error.status === 503 && /No AI provider/.test(error.message));
    } finally {
      config.ai.provider = provider;
    }
  });
});
