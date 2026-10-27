import assert from 'node:assert/strict';
import { after, afterEach, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { createApp } from '../src/app.js';
import { levelFor } from '../src/services/auth/policy.js';
import { checkTranscript } from '../src/services/calling/checks.js';
import {
  _setClock,
  _settled,
  addKnowledge,
  callingStatus,
  cancelCall,
  getCall,
  receiveEnquiry,
  receiveResult,
  receiveSmartflo,
  runCalling,
  saveProfile,
  startSession,
  lookup,
} from '../src/services/calling/index.js';
import { chunkText, knowledgeForCall, passagesFromFacts, passagesFromPages, searchPassages, tokenize } from '../src/services/calling/knowledge.js';
import { greeting, realtimeInstructions } from '../src/services/calling/prompt.js';
import {
  afterHangup,
  categoryLabel,
  decideEnquiry,
  DEFAULT_PROFILE,
  dueCalls,
  followupMessages,
  nextOpening,
  normalizePhone,
  parseEnquiry,
  parseProfile,
  parseSmartfloEvent,
  staleDialing,
  withinHours,
} from '../src/services/calling/rules.js';
import { callRequest, compactId, placeCall } from '../src/services/calling/smartflo.js';
import { automationStore } from '../src/store/automationStore.js';
import { _resetCalling, callingStore } from '../src/store/callingStore.js';
import { siteStore } from '../src/store/siteStore.js';
import { utcToZoned } from '../src/services/marketing/publishing/time.js';

/** The AI calling agent: who is called and when, what follows a missed call, and what the agent may say. */

const IST = 'Asia/Kolkata';
const local = (iso) => utcToZoned(iso, IST);
// 2026-10-10 is a Saturday, 2026-10-11 a Sunday, 2026-10-12 a Monday
const SAT_NOON = new Date('2026-10-10T06:30:00Z'); // 12:00 IST
const SAT_EVENING = new Date('2026-10-10T14:00:00Z'); // 19:30 IST

const saved = { calling: { ...config.calling }, openai: config.ai.openai.apiKey };
const realFetch = globalThis.fetch;

describe('calling: numbers and hours', () => {
  test('an Indian mobile reduces to 10 digits; anything else is refused', () => {
    assert.equal(normalizePhone('+91 98765-43210'), '9876543210');
    assert.equal(normalizePhone('09876543210'), '9876543210');
    assert.equal(normalizePhone('919876543210'), '9876543210');
    assert.equal(normalizePhone('12345'), null);
    assert.equal(normalizePhone('0221234567'), null); // a landline is not called
  });

  test('calls only inside the hours and days; outside, the next opening', () => {
    assert.equal(withinHours(DEFAULT_PROFILE, SAT_NOON), true);
    assert.equal(withinHours(DEFAULT_PROFILE, SAT_EVENING), false);
    // Saturday evening → Sunday is off → Monday 10:00
    assert.deepEqual(local(nextOpening(DEFAULT_PROFILE, SAT_EVENING)), { date: '2026-10-12', time: '10:00' });
    // Before opening the same day
    assert.deepEqual(local(nextOpening(DEFAULT_PROFILE, new Date('2026-10-12T02:00:00Z'))), { date: '2026-10-12', time: '10:00' });
    assert.equal(nextOpening(DEFAULT_PROFILE, SAT_NOON), SAT_NOON.toISOString());
  });

  test('settings are checked, and only what was sent changes', () => {
    assert.match(parseProfile({ hours: { start: '08:00', end: '19:00' } }).error, /09:00 and 21:00/);
    assert.match(parseProfile({ hours: { start: '18:00', end: '10:00' } }).error, /end after/);
    assert.match(parseProfile({ days: [] }).error, /at least one/);
    assert.match(parseProfile({ maxAttempts: 9 }).error, /1 to 5/);
    assert.match(parseProfile({ fallbackLine: 'no' }).error, /full sentence/);
    assert.match(parseProfile({ followups: { smsTemplateId: 'ab-12' } }).error, /letters and numbers/);
    const { profile } = parseProfile({ maxAttempts: 2, categories: ['Health', 'motor'] });
    assert.equal(profile.maxAttempts, 2);
    assert.deepEqual(profile.categories, ['health', 'motor']);
    assert.equal(profile.retryMinutes, DEFAULT_PROFILE.retryMinutes);
  });
});

describe('calling: what a new enquiry leads to', () => {
  const enquiry = { phone: '9876543210', category: 'health' };

  test('a bad number, calling off, or a category not called: recorded, not called', () => {
    assert.equal(decideEnquiry({ profile: DEFAULT_PROFILE, enabled: true, enquiry: { phone: '12' }, now: SAT_NOON }).action, 'skip');
    assert.match(decideEnquiry({ profile: DEFAULT_PROFILE, enabled: false, enquiry, now: SAT_NOON }).reason, /off/);
    const onlyMotor = { ...DEFAULT_PROFILE, categories: ['motor'] };
    assert.match(decideEnquiry({ profile: onlyMotor, enabled: true, enquiry, now: SAT_NOON }).reason, /not called/);
  });

  test('the same number is not called twice within the window', () => {
    const recent = [{ id: 'c1', phone: '9876543210', status: 'completed', createdAt: '2026-10-10T05:00:00Z' }];
    assert.deepEqual(decideEnquiry({ profile: DEFAULT_PROFILE, enabled: true, enquiry, recent, now: SAT_NOON }), { action: 'duplicate', existingId: 'c1' });
    const old = [{ id: 'c0', phone: '9876543210', status: 'completed', createdAt: '2026-10-01T05:00:00Z' }];
    assert.equal(decideEnquiry({ profile: DEFAULT_PROFILE, enabled: true, enquiry, recent: old, now: SAT_NOON }).action, 'call');
  });

  test('inside the hours: call now; outside: schedule for the opening', () => {
    assert.equal(decideEnquiry({ profile: DEFAULT_PROFILE, enabled: true, enquiry, now: SAT_NOON }).action, 'call');
    const later = decideEnquiry({ profile: DEFAULT_PROFILE, enabled: true, enquiry, now: SAT_EVENING });
    assert.equal(later.action, 'schedule');
    assert.deepEqual(local(later.at), { date: '2026-10-12', time: '10:00' });
  });

  test('enquiries arrive with the panel\'s own field names', () => {
    const { enquiry: parsed } = parseEnquiry({ source_table: 'health_insurance_quotes', source_id: 42, customer_name: 'Asha', mobile: '98765 43210', insurance_type: 'Health', message: 'For my parents' });
    assert.deepEqual(parsed, { enquiryRef: 'health_insurance_quotes:42', name: 'Asha', phone: '98765 43210', category: 'health', message: 'For my parents', context: { source: 'form' } });
    assert.match(parseEnquiry({ name: 'No phone' }).error, /phone/);
  });

  test('a category key reads as the site\'s own label', () => {
    assert.equal(categoryLabel('health', ['Health insurance', 'Motor insurance']), 'Health insurance');
    assert.equal(categoryLabel('export_credit', []), 'export credit');
    assert.equal(categoryLabel('', ['x']), '');
  });
});

describe('calling: after Smartflo reports', () => {
  test('webhook fields are read however the template names them; unfilled $variables are ignored', () => {
    const answered = parseSmartfloEvent({ ref_id: 'R1', call_status: 'Answered', customer_number: '919876543210', billsec: '42', recording_url: '$recording_url' });
    assert.equal(answered.status, 'answered');
    assert.equal(answered.phone, '9876543210');
    assert.equal(answered.durationSeconds, 42);
    assert.equal(answered.recordingUrl, null);
    assert.equal(parseSmartfloEvent({ status: 'missed' }).status, 'missed');
    assert.equal(parseSmartfloEvent({ status: 'NOANSWER' }).status, 'missed');
    assert.equal(parseSmartfloEvent({ status: 'weird' }).status, null);
  });

  const call = { status: 'dialing', attemptCount: 1, maxAttempts: 3, attempts: [{ n: 1, refId: 'R1', status: null }] };

  test('a first missed call is retried later and gets one follow-up', () => {
    const { patch, followup } = afterHangup(call, { refId: 'R1', status: 'missed' }, DEFAULT_PROFILE, SAT_NOON);
    assert.equal(patch.status, 'scheduled');
    assert.equal(followup, true);
    assert.deepEqual(local(patch.nextAttemptAt), { date: '2026-10-10', time: '14:00' }); // 120 minutes later
    assert.equal(patch.attempts[0].status, 'missed');
  });

  test('a second miss is retried without another follow-up; the last one ends missed', () => {
    const second = { ...call, attemptCount: 2, attempts: [{ n: 1, refId: 'R1', status: 'missed' }, { n: 2, refId: 'R2', status: null }] };
    const retried = afterHangup(second, { refId: 'R2', status: 'missed' }, DEFAULT_PROFILE, SAT_NOON);
    assert.equal(retried.followup, false);
    assert.equal(retried.patch.status, 'scheduled');
    const last = afterHangup({ ...second, attemptCount: 3, maxAttempts: 3 }, { refId: 'R2', status: 'missed' }, DEFAULT_PROFILE, SAT_NOON);
    assert.equal(last.patch.status, 'missed');
    assert.match(last.patch.reason, /3 attempt/);
  });

  test('a retry that would land after hours moves to the next opening', () => {
    const { patch } = afterHangup(call, { refId: 'R1', status: 'missed' }, DEFAULT_PROFILE, new Date('2026-10-10T12:30:00Z')); // 18:00 IST
    assert.deepEqual(local(patch.nextAttemptAt), { date: '2026-10-12', time: '10:00' });
  });

  test('an answered call is completed', () => {
    const { patch, followup } = afterHangup(call, { refId: 'R1', status: 'answered', durationSeconds: 80 }, DEFAULT_PROFILE, SAT_NOON);
    assert.equal(patch.status, 'completed');
    assert.equal(followup, false);
  });

  test('due and stale calls', () => {
    const rows = [
      { id: 'a', status: 'scheduled', nextAttemptAt: '2026-10-10T06:00:00Z' },
      { id: 'b', status: 'scheduled', nextAttemptAt: '2026-10-10T09:00:00Z' },
      { id: 'c', status: 'dialing', updatedAt: '2026-10-10T05:00:00Z' },
      { id: 'd', status: 'dialing', updatedAt: '2026-10-10T06:25:00Z' },
    ];
    assert.deepEqual(dueCalls(rows, SAT_NOON).map((row) => row.id), ['a']);
    assert.deepEqual(staleDialing(rows, SAT_NOON).map((row) => row.id), ['c']);
  });

  test('follow-ups come from the profile, never invented; a channel not set up says why', () => {
    const off = followupMessages({ call: { phone: '9876543210', name: 'Asha' }, profile: DEFAULT_PROFILE, brandName: 'Acme', categoryLabel: 'Health' });
    assert.match(off.whatsapp.skip, /off/, 'off by default');
    assert.match(off.sms.skip, /off/);
    const on = { ...DEFAULT_PROFILE.followups, whatsapp: true, sms: true };
    const none = followupMessages({ call: { phone: '9876543210', name: 'Asha' }, profile: { ...DEFAULT_PROFILE, followups: on }, brandName: 'Acme', categoryLabel: 'Health' });
    assert.match(none.whatsapp.skip, /template/);
    assert.match(none.sms.skip, /DLT/);
    const set = followupMessages({
      call: { phone: '9876543210', name: 'Asha' },
      profile: { ...DEFAULT_PROFILE, followups: { ...on, whatsappTemplate: 'missed_call', smsText: 'Hi {name}, {brand} tried to call you about {category}.', smsTemplateId: '1107161234567890' } },
      brandName: 'Acme',
      categoryLabel: 'Health insurance',
    });
    assert.deepEqual(set.whatsapp, { template: 'missed_call', language: 'en', params: ['Asha', 'Acme', 'Health insurance'] });
    assert.equal(set.sms.text, 'Hi Asha, Acme tried to call you about Health insurance.');
    // Variables are positional: an enquiry with no category still sends three values
    const bare = followupMessages({ call: { phone: '9876543210' }, profile: { ...DEFAULT_PROFILE, followups: { ...on, whatsappTemplate: 'missed_call' } }, brandName: 'Acme', categoryLabel: '' });
    assert.deepEqual(bare.whatsapp.params, ['there', 'Acme', 'recent']);
  });
});

describe('calling: the knowledge base', () => {
  const page = (url, text, extra = {}) => ({ url, status: 200, meta: { title: url }, headings: { items: [] }, content: { text }, indexability: { indexable: true }, ...extra });
  const footer = 'Call us any time on our helpline. We are open every day of the week for questions.';

  test('passages are whole sentences, menus repeated on every page are dropped', () => {
    const chunks = chunkText('One sentence here that is long enough to count. '.repeat(30), 300);
    assert.ok(chunks.length > 1);
    assert.ok(chunks.every((chunk) => chunk.endsWith('.')));
    const pages = Array.from({ length: 6 }, (_, i) => page(`https://x.test/${i}`, `${footer} Page ${i} explains plan number ${i} in plain words, with every condition that applies to it.`));
    const passages = passagesFromPages(pages);
    assert.ok(passages.every((passage) => !passage.text.startsWith(footer) || passage.text.includes('Page')));
    assert.equal(passagesFromPages(pages, { excludedUrls: ['https://x.test/0'] }).some((passage) => passage.url === 'https://x.test/0'), false);
  });

  test('a heading with its answer is a passage; an error page is not used', () => {
    const passages = passagesFromPages([
      page('https://x.test/faq', '', { headings: { items: [{ level: 2, text: 'Is a health check needed?', answer: 'No health check is needed for people under 45 years of age.' }] } }),
      { url: 'https://x.test/broken', status: 500, error: 'down' },
    ]);
    assert.equal(passages.length, 1);
    assert.match(passages[0].text, /^Is a health check needed\?: No health check/);
  });

  test('only verified facts become passages', () => {
    const facts = passagesFromFacts([{ key: 'licence', label: 'Licence', value: 'IRDAI 123', verifiedAt: '2026-10-01' }, { key: 'phone', label: 'Phone', value: '1800', verifiedAt: null }]);
    assert.deepEqual(facts.map((fact) => fact.text), ['Licence: IRDAI 123']);
  });

  const passages = [
    { id: '1', source: 'crawl', url: 'https://x.test/health', title: 'Health cover', text: 'Our health plan covers hospitalisation, day care procedures and ambulance charges up to the sum insured.' },
    { id: '2', source: 'crawl', url: 'https://x.test/motor', title: 'Car cover', text: 'Car insurance covers own damage and third-party liability. Zero depreciation is an add-on.' },
    { id: '3', source: 'fact', url: null, title: 'Claims', text: 'Claims: call the claims desk within 48 hours of admission.' },
    { id: '4', source: 'crawl', url: 'https://x.test/off', title: 'Off', text: 'Ambulance charges are paid in full for every member.', enabled: false },
  ];

  test('search finds the passage that answers; nothing relevant means found = false', () => {
    const hit = searchPassages(passages, 'Does it cover ambulance charges?', { category: 'health' });
    assert.equal(hit.found, true);
    assert.equal(hit.results[0].id, '1');
    assert.ok(!hit.results.some((result) => result.id === '4'), 'a switched-off passage is never found');
    assert.equal(searchPassages(passages, 'What is the weather tomorrow?').found, false);
    assert.deepEqual(tokenize('The plans, and THE covers'), ['plan', 'cover']);
  });

  test('a call carries facts first, then its category, within the budget', () => {
    const chosen = knowledgeForCall(passages, { category: 'motor', budgetChars: 200 });
    assert.equal(chosen[0].id, '3');
    assert.equal(chosen[1].id, '2');
    assert.ok(chosen.reduce((sum, passage) => sum + passage.text.length, 0) <= 200);
  });
});

describe('calling: checking what the agent said', () => {
  const knowledgeText = 'The plan covers ambulance charges up to ₹2,000. Claims within 48 hours.';

  test('a figure that is not in the knowledge is flagged; one the customer said is not', () => {
    const flags = checkTranscript({
      knowledgeText,
      transcript: [
        { role: 'customer', text: 'My father is 62.' },
        { role: 'agent', text: 'At 62 the ambulance cover is ₹2,000 and the premium is ₹9,500 a year.' },
      ],
    });
    assert.deepEqual(flags.map((flag) => flag.code), ['figure-not-in-knowledge']);
    assert.match(flags[0].detail, /9,500/);
  });

  test('a company the knowledge never names, and a claim to be human, are flagged', () => {
    const flags = checkTranscript({
      knowledgeText,
      transcript: [
        { role: 'customer', text: 'are you a robot?' },
        { role: 'agent', text: "No, I'm a real person. Honestly Starshine Assurance is cheaper." },
      ],
    });
    const codes = flags.map((flag) => flag.code);
    assert.ok(codes.includes('claimed-human'));
    assert.ok(codes.includes('name-not-in-knowledge'));
  });
});

describe('calling: what the agent is told', () => {
  test('the greeting says it is an AI assistant, and names only what we know', () => {
    assert.equal(greeting({ brandName: 'Acme', agentName: '', customerName: 'Asha', categoryLabel: 'Health insurance' }), "Hello Asha, I'm calling from Acme. You sent us an enquiry about Health insurance. Is now a good time to talk for two minutes?");
    assert.equal(greeting({ brandName: 'Acme', agentName: 'Sakina', customerName: 'Asha', introLine: 'I saw you started a health insurance quote on our website.' }), 'Hello Asha, this is Sakina from Acme. I saw you started a health insurance quote on our website. Is now a good time to talk for two minutes?');
    assert.doesNotMatch(greeting({ brandName: 'Acme' }), /about/);
  });

  test('the realtime instructions carry the fallback line word for word and the numbered knowledge', () => {
    const text = realtimeInstructions({ brandName: 'Acme', fallbackLine: DEFAULT_PROFILE.fallbackLine, passages: [{ title: 'Claims', text: 'Call within 48 hours.' }] });
    assert.ok(text.includes(DEFAULT_PROFILE.fallbackLine));
    assert.ok(text.includes('[1] Claims — Call within 48 hours.'));
    assert.match(text, /AI assistant/);
  });
});

describe('calling: Smartflo', () => {
  before(() => {
    Object.assign(config.calling, { smartfloToken: 'token-123456', smartfloApiKey: 'key-123456', callerId: '1600123456' });
  });
  after(() => Object.assign(config.calling, saved.calling));

  test('the request names our call in alphanumeric custom fields', () => {
    const body = callRequest({ phone: '9876543210', callId: 'ab-12-cd', siteId: 's-1', ringSeconds: 30, maxCallSeconds: 300 });
    assert.deepEqual(body.custom_identifier, { rscall: 'ab12cd', rssite: 's1' });
    assert.equal(body.caller_id, '1600123456');
    assert.equal(body.async, 1);
    assert.equal(compactId('a-b_c'), 'abc');
  });

  const reply = (status, json) => async () => new Response(JSON.stringify(json), { status });

  test('queued, refused, and the failures that might have dialled anyway', async () => {
    assert.deepEqual(await placeCall({ phone: '9876543210', callId: 'x' }, { fetchImpl: reply(200, { success: true, ref_id: 'R9' }) }), { ok: true, refId: 'R9' });
    const refused = await placeCall({ phone: '9876543210', callId: 'x' }, { fetchImpl: reply(400, { customer_number: ['The customer number must be between 10 and 12 digits.'] }) });
    assert.equal(refused.ok, false);
    assert.equal(refused.ambiguous, false);
    assert.match(refused.error, /10 and 12 digits/);
    assert.equal((await placeCall({ phone: '1', callId: 'x' }, { fetchImpl: reply(502, {}) })).ambiguous, true);
    const timeout = await placeCall({ phone: '1', callId: 'x' }, { fetchImpl: async () => { throw new Error('timeout'); } });
    assert.equal(timeout.ambiguous, true);
  });
});

describe('calling: end to end on the in-memory store', () => {
  let site;
  let placed;

  before(async () => {
    _resetCalling();
    Object.assign(config.calling, { smartfloToken: 'token-123456', smartfloApiKey: 'key-123456', agentToken: 'agent-token-123456', engine: 'realtime' });
    config.ai.openai.apiKey = 'sk-test-123456';
    site = await siteStore.create({ domain: `calling-${Date.now()}.example.com`, name: 'Acme', categories: ['Health insurance'], competitors: [] });
    await automationStore.set(site.id, { schedules: { calling: 'continuous' } });
    placed = [];
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('tatateleservices')) {
        placed.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ success: true, ref_id: `REF${placed.length}` }), { status: 200 });
      }
      return realFetch(url, init);
    };
    _setClock(() => SAT_NOON);
  });

  after(() => {
    globalThis.fetch = realFetch;
    _setClock();
    Object.assign(config.calling, saved.calling);
    config.ai.openai.apiKey = saved.openai;
  });

  afterEach(() => _setClock(() => SAT_NOON));

  test('an enquiry inside the hours is called at once; the same number again is not', async () => {
    const result = await receiveEnquiry(site, { source_table: 'health_insurance_quotes', source_id: 7, name: 'Asha', mobile: '9876543210', insurance_type: 'health' });
    assert.equal(result.action, 'call');
    assert.equal(result.placed, true);
    assert.equal(placed[0].customer_number, '9876543210');
    const call = await getCall(site, result.callId);
    assert.equal(call.status, 'dialing');
    assert.equal(call.attempts[0].refId, 'REF1');
    assert.equal((await receiveEnquiry(site, { mobile: '+91 98765 43210' })).action, 'duplicate');
  });

  test('a missed call is retried later and its follow-up says why nothing went (n8n not connected)', async () => {
    const [call] = await callingStore.calls.find({ siteId: site.id, phone: '9876543210' });
    const event = await receiveSmartflo(site, { ref_id: 'REF1', call_status: 'missed', customer_number: '9876543210' });
    assert.equal(event.status, 'scheduled');
    assert.equal(event.followup, true);
    const after1 = await getCall(site, call.id);
    assert.ok(after1.followups.every((entry) => entry.status === 'skipped'));
    await _settled(); // the line it freed was offered to the next call (none due yet)
    // Two hours later the scheduler dials the retry
    _setClock(() => new Date(SAT_NOON.getTime() + 121 * 60_000));
    assert.match(await runCalling(site), /placed 1 of 1/);
    assert.equal((await getCall(site, call.id)).attemptCount, 2);
  });

  test('the voice agent gets the realtime instructions with the knowledge, and its report is checked', async () => {
    await addKnowledge(site, { title: 'Ambulance', text: 'The health plan pays ambulance charges up to ₹2,000 per claim.' }, { username: 'tester' });
    const session = await startSession(site, { customerNumber: '919876543210', direction: 'outbound' });
    assert.equal(session.engine, 'realtime');
    assert.match(session.instructions, /₹2,000/);
    assert.match(session.greeting, /Asha/);
    assert.equal((await getCall(site, session.callId)).status, 'in_progress');

    const result = await receiveResult(site, {
      callId: session.callId,
      outcome: 'callback',
      summary: 'Wants cover for parents; call back at 5 pm.',
      language: 'Hinglish',
      transcript: [
        { role: 'customer', text: 'Does it cover ambulance?' },
        { role: 'agent', text: 'Yes, up to ₹2,000. The premium is ₹7,000.' },
      ],
    });
    assert.equal(result.flags, 1);
    const call = await getCall(site, session.callId);
    assert.equal(call.status, 'completed');
    assert.equal(call.outcome, 'callback');
    assert.equal(call.followups.at(-1).channel, 'remark');
  });

  test('outside the hours an enquiry waits; a person can cancel it', async () => {
    _setClock(() => SAT_EVENING);
    const result = await receiveEnquiry(site, { name: 'Ravi', mobile: '9123456780', category: 'health' });
    assert.equal(result.action, 'schedule');
    const cancelled = await cancelCall(site, result.callId, { name: 'Tester' });
    assert.equal(cancelled.status, 'cancelled');
  });

  test('with calling off, an enquiry is recorded as skipped and nobody is called', async () => {
    await automationStore.set(site.id, { schedules: { calling: 'off' } });
    const before = placed.length;
    const result = await receiveEnquiry(site, { name: 'Off', mobile: '9000000001' });
    assert.equal(result.action, 'skip');
    assert.equal(placed.length, before);
    await automationStore.set(site.id, { schedules: { calling: 'continuous' } });
  });

  test('settings, status and the test lookup', async () => {
    await assert.rejects(saveProfile(site, { maxAttempts: 0 }, null), /1 to 5/);
    assert.equal((await saveProfile(site, { maxAttempts: 2 }, null)).maxAttempts, 2);
    const status = await callingStatus(site);
    assert.equal(status.smartflo, true);
    assert.equal(status.engine, 'realtime');
    assert.match(status.hooks.enquiry, /\/api\/hooks\/calling\/.+\/enquiry$/);
    assert.ok(status.n8n);
    assert.equal((await lookup(site, { query: 'ambulance charges' })).found, true);
  });
});

describe('calling: access', () => {
  test('settings are a manager\'s, real calls an approver\'s, knowledge an editor\'s', () => {
    assert.equal(levelFor('PUT', '/api/sites/abc/calling/profile'), 'manage');
    assert.equal(levelFor('POST', '/api/sites/abc/calling/test'), 'approve');
    assert.equal(levelFor('POST', '/api/sites/abc/calling/calls/x/call-now'), 'approve');
    assert.equal(levelFor('POST', '/api/sites/abc/calling/knowledge'), 'write');
    assert.equal(levelFor('GET', '/api/sites/abc/calling'), 'read');
    assert.equal(levelFor('GET', '/api/sites/abc/calling/backend-settings'), 'manage', 'the n8n secret is a calling manager\'s');
  });

  test('the voice hook refuses a missing or wrong token', async () => {
    const before = config.calling.agentToken;
    config.calling.agentToken = 'agent-token-123456';
    const server = createApp(null).listen(0);
    try {
      const base = `http://127.0.0.1:${server.address().port}/api/hooks/voice/nope/session`;
      assert.equal((await realFetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401);
      assert.equal((await realFetch(base, { method: 'POST', headers: { 'content-type': 'application/json', 'x-rankscope-agent-token': 'wrong-token-000000' }, body: '{}' })).status, 401);
    } finally {
      server.close();
      config.calling.agentToken = before;
    }
  });
});
