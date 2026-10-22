import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { _disarmAll, actOnCallback, advisorAlert, advisorSlot, consentProof, dial, localWords, runCallbacks, whatsappConsent } from '../src/services/calling/advisor.js';
import { getCall, readableRefusal, receiveMuktam, saveProfile } from '../src/services/calling/index.js';
import { parseMuktamResult } from '../src/services/calling/muktam.js';
import { parseAdvisors, parseProfile } from '../src/services/calling/rules.js';
import { connectWithToken } from '../src/services/marketing/publishing/connections.js';
import { _resetVaultKey } from '../src/services/vault/index.js';
import { _resetCalling, callingStore } from '../src/store/callingStore.js';
import { publishingStore } from '../src/store/publishingStore.js';
import { siteStore } from '../src/store/siteStore.js';

/** After the agent's call: the advisor's alert, the agreed callback (reminded, then connected) and WhatsApp consent. */

const ASHOK = { name: 'Ashok Kumar', phone: '8470067555', email: 'ashok@example.com' };
const TRANSCRIPT = [
  { role: 'agent', text: 'Hi Dr Yash, this is Sakina from TommyAndFurry.' },
  { role: 'customer', text: 'Haan, boliye.' },
  { role: 'agent', text: 'Can TommyAndFurry send you the details on WhatsApp?' },
  { role: 'customer', text: 'Haan, bhej dijiye.' },
  { role: 'agent', text: 'Our advisor will call you back. What time suits you?' },
  { role: 'customer', text: 'Kal shaam 6 baje.' },
];

describe('advisors and consent: pure parts', () => {
  test('advisors need a name and a mobile; an email is optional but must look right', () => {
    const ok = parseAdvisors([{ ...ASHOK, phone: '+91 84700 67555' }]);
    assert.deepEqual(ok.advisors, [{ id: 'ashok-kumar', name: 'Ashok Kumar', phone: '8470067555', email: 'ashok@example.com' }]);
    assert.match(parseAdvisors([{ name: 'Ashok', phone: '12345' }]).error, /10-digit Indian mobile/);
    assert.match(parseAdvisors([{ name: 'Ashok', phone: '8470067555', email: 'not-an-email' }]).error, /email/);
    assert.match(parseProfile({ advisorAlerts: { whatsappTemplate: 'Call Alert' } }).error, /template name/);
    assert.equal(parseProfile({ advisorAlerts: { whatsappTemplate: 'call_alert', reminderTemplate: 'call_reminder' } }).profile.advisorAlerts.reminderTemplate, 'call_reminder');
  });

  test('Muktam\'s consent variable is read in English or Hindi; anything else is no answer', () => {
    assert.equal(parseMuktamResult({ whatsapp_consent: 'Yes' }).whatsappConsent, 'yes');
    assert.equal(parseMuktamResult({ whatsapp_consent: 'haan' }).whatsappConsent, 'yes');
    assert.equal(parseMuktamResult({ whatsapp_consent: 'nahin' }).whatsappConsent, 'no');
    assert.equal(parseMuktamResult({ whatsapp_consent: '{{gathered_context.whatsapp_consent}}' }).whatsappConsent, null);
    // Muktam's extraction writes "NA" for what the call did not cover: that is no answer, not a "no"
    assert.equal(parseMuktamResult({ whatsapp_consent: 'NA' }).whatsappConsent, null);
    const notCovered = parseMuktamResult({ outcome: 'NA', summary: 'N/A', callback_time: 'NA', insurance_type: 'none', duration: '40' });
    assert.deepEqual([notCovered.outcome, notCovered.summary, notCovered.callbackTime, notCovered.category], [null, null, null, null]);
    assert.equal(parseMuktamResult({ callback_time: 'Tomorrow 11 am' }).callbackTime, 'Tomorrow 11 am');
  });

  test('consent counts only with the lines where WhatsApp was asked and answered', () => {
    assert.deepEqual(consentProof(TRANSCRIPT), [
      { n: 3, role: 'agent', text: 'Can TommyAndFurry send you the details on WhatsApp?' },
      { n: 4, role: 'customer', text: 'Haan, bhej dijiye.' },
    ]);
    assert.equal(whatsappConsent({ said: 'yes', transcript: TRANSCRIPT }).given, true);
    const noProof = whatsappConsent({ said: 'yes', transcript: TRANSCRIPT.filter((turn) => !/WhatsApp/.test(turn.text)) });
    assert.equal(noProof.given, false, 'a yes with no WhatsApp question on the call is not consent');
    assert.equal(whatsappConsent({ said: 'no', transcript: TRANSCRIPT }).given, false);
    assert.equal(whatsappConsent({ said: null, transcript: TRANSCRIPT }), null);
  });

  test('a callback is moved into the hours an advisor may call; the alert is single-line for WhatsApp', () => {
    const late = '2026-10-22T17:30:00Z'; // 23:00 IST, after 21:00
    const slot = advisorSlot({ days: [0, 1, 2, 3, 4, 5, 6] }, late);
    assert.equal(localWords(slot.at), 'Fri, 23 Oct, 9:00 am');
    assert.match(slot.moved, /outside calling hours/);
    assert.equal(advisorSlot({ days: [0, 1, 2, 3, 4, 5, 6] }, '2026-10-22T08:30:00Z').moved, null, '14:00 IST is fine');

    const message = advisorAlert({ call: { name: 'Dr Yash', phone: '9665187273', outcome: 'callback', summary: 'Wants the\nclinic partnership\tdetails.' }, topic: 'Vet clinic partnership', callback: { dueAt: '2026-10-23T12:30:00Z', said: 'kal shaam 6 baje' } });
    assert.equal(message.whatsappParams.length, 6);
    assert.ok(message.whatsappParams.every((param) => !/[\n\t]/.test(param)), 'Meta refuses new lines in a template parameter');
    assert.equal(message.whatsappParams[1], '+91 96651 87273');
    assert.match(message.subject, /^Wants a callback: Dr Yash, Vet clinic partnership, callback Fri, 23 Oct, 6:00 pm$/);
    assert.match(message.text, /your phone rings first/);
  });
});

describe('refusals in words', () => {
  test('a refusal n8n passed on as escaped JSON is shown as its message', () => {
    const raw = 'Panel: 422 - "{\\"status\\":false,\\"message\\":\\"source_id and remark are required.\\"}"';
    assert.equal(readableRefusal(raw), 'Panel refused it (422): source_id and remark are required.');
    assert.equal(readableRefusal('Panel: 502 - {"message":"The email was not sent: SES refused"}'), 'Panel refused it (502): The email was not sent: SES refused');
    assert.equal(readableRefusal('No panel remark address in the Calling settings node.'), 'No panel remark address in the Calling settings node.');
  });
});

describe('after the call, through a stand-in n8n', () => {
  const SECRET = 'n8n-secret-0123456789-abcdefghij';
  const saved = { url: config.n8n.url, vault: config.vault.key, calling: { ...config.calling }, ai: config.ai.provider };
  const realFetch = globalThis.fetch;
  const seen = [];
  let server;
  let site;

  before(async () => {
    _resetCalling();
    config.ai.provider = 'none-in-tests';
    config.vault.key = randomBytes(32).toString('base64');
    _resetVaultKey();
    Object.assign(config.calling, { engine: 'muktam', muktamApiKey: 'key-123456', muktamAgentId: '5e454ef4-7c94-4124-8b84-b1d750ba4dfc' });
    server = http.createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      if (req.headers['x-rankscope-secret'] !== SECRET) return res.writeHead(403).end();
      const body = JSON.parse(raw);
      seen.push(body);
      const out = body.type === 'followup' ? { ok: true, sent: { whatsapp: true } } : body.action === 'advisor-call' ? { status: true, data: { ref_id: 'sf-123' } } : { ok: true };
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    config.n8n.url = `http://127.0.0.1:${server.address().port}`;
    globalThis.fetch = async (url, init) => (String(url).startsWith('https://agents.muktam.online/') ? new Response(TRANSCRIPT.map((t) => `[2026-10-22T10:00:00Z] ${t.role === 'agent' ? 'assistant' : 'user'}: ${t.text}`).join('\n'), { status: 200 }) : realFetch(url, init));
    site = await siteStore.create({ domain: `advisor-${Date.now()}.example.com`, name: 'Acme', categories: ['Pet insurance'], competitors: [] });
    const connection = await connectWithToken(site, 'n8n', { webhookPath: '/webhook/rankscope-publish', secret: SECRET, accounts: [{ platform: 'facebook', name: 'Page', targetId: '111' }] }, { type: 'user', username: 'tester' });
    const row = await publishingStore.connections.get(site.id, connection.id);
    await publishingStore.connections.update(site.id, connection.id, { settings: { ...row.settings, n8n: { managed: true, features: ['calling'] } } });
    await saveProfile(site, { advisors: [ASHOK], advisorAlerts: { whatsappTemplate: 'call_alert', reminderTemplate: 'call_reminder' }, followups: { detailsTemplate: 'call_details' } }, null);
  });

  after(() => {
    _disarmAll();
    globalThis.fetch = realFetch;
    config.n8n.url = saved.url;
    config.vault.key = saved.vault;
    config.ai.provider = saved.ai;
    Object.assign(config.calling, saved.calling);
    _resetVaultKey();
    server.close();
  });

  test('an answered call that wants a callback alerts the advisor, keeps the consent and sends the details', async () => {
    const call = await callingStore.calls.insert({ siteId: site.id, source: 'n8n', direction: 'outbound', name: 'Dr Yash', phone: '9665187273', category: 'pet', enquiryRef: 'quotes:1441', status: 'dialing', engine: 'muktam', attempts: [{ n: 1, refId: '5001' }], context: {} });
    seen.length = 0;
    await receiveMuktam(site, { call_id: call.id, run_id: '5001', outcome: 'callback', summary: 'Wants a call about pet insurance.', callback_time: 'kal shaam 6 baje', whatsapp_consent: 'yes', duration: '95', transcript_url: 'https://agents.muktam.online/t/5001' });
    const row = await getCall(site, call.id);
    assert.equal(row.context.whatsappConsent.given, true);
    assert.equal(row.context.whatsappConsent.proof[1].text, 'Haan, bhej dijiye.');

    const alert = seen.find((body) => body.type === 'followup' && body.phone === ASHOK.phone);
    assert.equal(alert.whatsapp.template, 'call_alert');
    assert.equal(alert.whatsapp.params[0], 'Dr Yash');
    const email = seen.find((body) => body.type === 'panel' && body.action === 'notify');
    assert.equal(email.to.email, ASHOK.email);
    assert.match(email.text, /time not clear \("kal shaam 6 baje"\): please call/, 'no AI here, so the time stays unclear and the advisor is asked to call');
    const result = seen.find((body) => body.type === 'result');
    assert.equal(result.call.enquiryRef, 'quotes:1441');
    assert.deepEqual(
      [result.aiCall.call_id, result.aiCall.outcome, result.aiCall.callback_time, result.aiCall.duration_seconds],
      [call.id, 'callback', 'kal shaam 6 baje', 95],
      'the panel gets the call itself beside the remark',
    );
    const details = seen.find((body) => body.type === 'followup' && body.phone === '9665187273');
    assert.equal(details.whatsapp.template, 'call_details');

    const channels = row.followups.map((entry) => `${entry.channel}:${entry.status}`);
    assert.deepEqual(channels, ['remark:sent', 'advisor-whatsapp:sent', 'advisor-email:sent', 'details-whatsapp:sent']);
    const [callback] = await callingStore.callbacks.find({ siteId: site.id, callId: call.id });
    assert.equal(callback.status, 'unclear');
    assert.equal(callback.advisor.phone, ASHOK.phone);
  });

  test('a not-interested call alerts nobody and schedules nothing', async () => {
    const call = await callingStore.calls.insert({ siteId: site.id, source: 'n8n', direction: 'outbound', name: 'Ravi', phone: '9123456780', status: 'dialing', engine: 'muktam', attempts: [{ n: 1, refId: '5002' }], context: {} });
    seen.length = 0;
    await receiveMuktam(site, { call_id: call.id, run_id: '5002', outcome: 'not_interested', summary: 'Not interested.', callback_time: 'next week', duration: '30' });
    assert.equal(seen.filter((body) => body.phone === ASHOK.phone || body.action === 'notify').length, 0);
    assert.equal((await callingStore.callbacks.find({ siteId: site.id, callId: call.id })).length, 0);
  });

  test('with WhatsApp through the panel, every template goes to its provider (MSG91) by the panel step', async () => {
    await saveProfile(site, { advisorAlerts: { whatsappVia: 'panel' } }, null);
    const call = await callingStore.calls.insert({ siteId: site.id, source: 'n8n', direction: 'outbound', name: 'Dr Yash', phone: '9665187273', category: 'pet', status: 'dialing', engine: 'muktam', attempts: [{ n: 1, refId: '5003' }], context: {} });
    seen.length = 0;
    try {
      await receiveMuktam(site, { call_id: call.id, run_id: '5003', outcome: 'interested', summary: 'Wants the plans.', whatsapp_consent: 'yes', duration: '80', transcript_url: 'https://agents.muktam.online/t/5003' });
      assert.equal(seen.filter((body) => body.type === 'followup').length, 0, 'nothing goes to the Meta step');
      const sends = seen.filter((body) => body.type === 'panel' && body.action === 'whatsapp');
      assert.deepEqual(sends.map((body) => [body.to, body.template]), [[ASHOK.phone, 'call_alert'], ['9665187273', 'call_details']]);
      assert.equal(sends[0].params.length, 6);
      assert.equal(sends[0].language, 'en');
      const row = await getCall(site, call.id);
      assert.deepEqual(row.followups.map((entry) => `${entry.channel}:${entry.status}`), ['remark:skipped', 'advisor-whatsapp:sent', 'advisor-email:sent', 'details-whatsapp:sent']);
      assert.match(parseProfile({ advisorAlerts: { whatsappVia: 'sms' } }).error, /n8n or through your panel/);
    } finally {
      await saveProfile(site, { advisorAlerts: { whatsappVia: 'n8n' } }, null);
    }
  });

  test('at the time, the advisor is connected to the customer and the enquiry gets a remark', async () => {
    const due = new Date(Date.now() + 60_000).toISOString();
    const callback = await callingStore.callbacks.insert({ siteId: site.id, callId: 'call-x', enquiryRef: 'quotes:1441', name: 'Dr Yash', phone: '9665187273', topic: 'Pet insurance', said: 'in a minute', dueAt: due, advisor: { id: 'ashok-kumar', ...ASHOK }, status: 'scheduled', attempts: [] });
    seen.length = 0;
    const done = await dial(site, callback.id);
    assert.equal(done.status, 'placed');
    assert.equal(done.attempts[0].refId, 'sf-123');
    const asked = seen.find((body) => body.action === 'advisor-call');
    assert.deepEqual([asked.agent_number, asked.destination_number], [ASHOK.phone, '9665187273']);
    assert.match(seen.find((body) => body.type === 'result').remark, /Advisor callback placed: Ashok Kumar/);
    assert.equal(await dial(site, callback.id), null, 'never dialled twice');
  });

  test('a callback whose time passed long ago is closed as missed and the advisor is asked to call', async () => {
    const callback = await callingStore.callbacks.insert({ siteId: site.id, callId: 'call-y', enquiryRef: 'quotes:7', name: 'Meera', phone: '9000000001', topic: 'Pet insurance', said: 'morning', dueAt: new Date(Date.now() - 2 * 3_600_000).toISOString(), advisor: { id: 'ashok-kumar', ...ASHOK }, status: 'scheduled', attempts: [] });
    seen.length = 0;
    const result = await runCallbacks(site);
    assert.equal(result.missed, 1);
    assert.equal((await callingStore.callbacks.get(site.id, callback.id)).status, 'missed');
    assert.match(seen.find((body) => body.action === 'notify').text, /could not be placed in time/);
  });

  test('a waiting callback can be cancelled, then not cancelled twice', async () => {
    const callback = await callingStore.callbacks.insert({ siteId: site.id, callId: 'call-z', name: 'Dev', phone: '9000000002', said: 'tomorrow', dueAt: new Date(Date.now() + 86_400_000).toISOString(), advisor: { id: 'ashok-kumar', ...ASHOK }, status: 'scheduled', attempts: [] });
    assert.equal((await actOnCallback(site, callback.id, 'cancel', { username: 'admin' })).status, 'cancelled');
    await assert.rejects(actOnCallback(site, callback.id, 'cancel', null), (error) => error.status === 409);
  });
});
