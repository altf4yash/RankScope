import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { createApp } from '../src/app.js';
import { starterWorkflow } from '../src/integrations/n8n/workflow.js';
import { backendSettings, enquiryGone, remarkFor, remarkPending, saveProfile, sendFollowups, syncCall, syncPending } from '../src/services/calling/index.js';
import { auditStore } from '../src/store/auditStore.js';
import { connectWithToken } from '../src/services/marketing/publishing/connections.js';
import { _resetVaultKey } from '../src/services/vault/index.js';
import { callingStore } from '../src/store/callingStore.js';
import { publishingStore } from '../src/store/publishingStore.js';
import { siteStore } from '../src/store/siteStore.js';

/** The AI calling agent's n8n step: enquiries in, missed-call follow-ups and panel remarks out. */

describe('calling: the n8n workflow step', () => {
  const workflow = starterWorkflow({ siteName: 'Acme', siteId: 's1', platforms: ['facebook'], appUrl: 'http://localhost:5000' });
  const byName = (name) => workflow.nodes.find((entry) => entry.name === name);

  /** Evaluates an n8n `={{ … }}` expression with `$()` stubbed. A JSON body is read before it is stringified. */
  const evaluate = (expression, { body = {}, settings = {} } = {}) => {
    const code = expression
      .replace(/^=\{\{\s*/, '')
      .replace(/\s*\}\}$/, '')
      .replace(/^JSON\.stringify\(([\s\S]*)\)$/, '$1');
    const data = (name) => (name === 'RankScope sends a post' ? { body } : name === 'Your account IDs' ? { graphVersion: 'v26.0' } : name === 'Calling settings' ? settings : {});
    const $ = (name) => ({ first: () => ({ json: data(name) }) });
    return new Function('$', `return (${code});`)($);
  };

  test('every connection points at a node, and the calling step sits before the reply step', () => {
    const names = new Set(workflow.nodes.map((entry) => entry.name));
    for (const [from, { main }] of Object.entries(workflow.connections)) {
      assert.ok(names.has(from), `${from} exists`);
      for (const output of main) for (const link of output) assert.ok(names.has(link.node), `${from} → ${link.node}`);
    }
    assert.equal(workflow.connections['Is it a metrics run?'].main[1][0].node, 'Is it AI calling?');
    assert.equal(workflow.connections['Is it AI calling?'].main[1][0].node, 'Is it a reply?');
    assert.ok(byName('Calling settings').parameters.assignments.assignments.every((row) => row.value.startsWith('PASTE_')), 'no business address is built in');
  });

  test("an enquiry goes to RankScope without the envelope, with the workflow's own secret", () => {
    const forward = byName('Calling: pass the enquiry to RankScope');
    assert.equal(evaluate(forward.parameters.url), 'http://localhost:5000/api/hooks/calling/s1/enquiry');
    assert.equal(forward.parameters.genericAuthType, 'httpHeaderAuth');
    const body = evaluate(forward.parameters.jsonBody, { body: { version: 1, event: 'calling', type: 'enquiry', mobile: '9876543210', name: 'Asha' } });
    assert.deepEqual(body, { mobile: '9876543210', name: 'Asha' });
  });

  test('the WhatsApp is the named template with its variables, to the Indian number', () => {
    const whatsapp = byName('Calling: send the WhatsApp');
    const body = evaluate(whatsapp.parameters.jsonBody, { body: { phone: '9876543210', whatsapp: { template: 'missed_call', language: 'en', params: ['Asha', 'Acme', 'Health'] } } });
    assert.equal(body.to, '919876543210');
    assert.equal(body.template.name, 'missed_call');
    assert.deepEqual(body.template.components[0].parameters.map((entry) => entry.text), ['Asha', 'Acme', 'Health']);
    assert.equal(evaluate(whatsapp.parameters.url, { settings: { whatsappPhoneNumberId: '1234' } }), 'https://graph.facebook.com/v26.0/1234/messages');
  });

  test('a step still set to PASTE_ is skipped, and the answer says which channel and why', () => {
    const code = byName('Calling: what was sent').parameters.jsCode;
    const run = ({ body, settings, steps = {} }) => {
      const $ = (name) => {
        const data = name === 'RankScope sends a post' ? { body } : name === 'Calling settings' ? settings : steps[name];
        return { isExecuted: name in steps, first: () => ({ json: data }) };
      };
      return new Function('$', code)($)[0].json;
    };
    const body = { whatsapp: { template: 't' }, sms: { text: 'x', templateId: '1' } };
    const partly = run({ body, settings: { whatsappPhoneNumberId: '1234', smsUrl: 'PASTE_YOUR_SMS_PROVIDER_URL' }, steps: { 'Calling: send the WhatsApp': { messages: [{ id: 'wamid' }] } } });
    assert.deepEqual(partly.sent, { whatsapp: true, sms: false });
    assert.equal(partly.ok, true);
    assert.match(partly.errors[0], /^sms: no SMS provider/);
    const refused = run({ body: { whatsapp: { template: 't' } }, settings: { whatsappPhoneNumberId: '1234' }, steps: { 'Calling: send the WhatsApp': { error: { message: 'Template not approved' } } } });
    assert.equal(refused.ok, false);
    assert.match(refused.error, /whatsapp: Template not approved/);
  });

  test("the remark goes to the enquiry's own row, with the workflow's own secret", () => {
    const remark = byName('Calling: add the remark in the panel');
    assert.equal(remark.parameters.genericAuthType, 'httpHeaderAuth');
    const body = evaluate(remark.parameters.jsonBody, { body: { call: { enquiryRef: 'health_insurance_quotes:42' }, remark: 'AI call: callback.' } });
    assert.deepEqual(body, { source_id: '42', source_table: 'health_insurance_quotes', remark: 'AI call: callback.', ai_call: null });
    // The call's details ride with the remark, so the panel can show the AI call and its recording
    const aiCall = { call_id: 'c1', outcome: 'callback', recording_url: 'https://agents.muktam.online/r/1.mp3' };
    const withCall = evaluate(remark.parameters.jsonBody, { body: { call: { enquiryRef: 'quotes:7' }, remark: 'AI call.', aiCall } });
    assert.deepEqual(withCall.ai_call, aiCall);
  });
});

describe('calling: follow-ups through a stand-in n8n', () => {
  const SECRET = 'n8n-secret-0123456789-abcdefghij';
  const saved = { url: config.n8n.url, vault: config.vault.key };
  const seen = [];
  let server;
  let site;

  before(async () => {
    config.vault.key = randomBytes(32).toString('base64');
    _resetVaultKey();
    server = http.createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      if (req.headers['x-rankscope-secret'] !== SECRET) return res.writeHead(403).end();
      const body = JSON.parse(raw);
      seen.push(body);
      // The panel answers 404 for an enquiry it no longer has, and n8n passes that on as it reports it
      const deleted = body.type === 'result' && body.call?.enquiryRef === 'quotes:404';
      const out = body.event === 'ping'
        ? { ok: true }
        : deleted
          ? { ok: false, error: 'Panel: 404 - "{\\"status\\":false,\\"message\\":\\"Enquiry not found.\\"}"' }
          : { ok: true, sent: { whatsapp: true, sms: false }, errors: ['sms: no SMS provider address in "Calling settings"'] };
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    config.n8n.url = `http://127.0.0.1:${server.address().port}`;
    site = await siteStore.create({ domain: `followups-${Date.now()}.example.com`, name: 'Acme', categories: ['Health insurance'], competitors: [] });
    const connection = await connectWithToken(site, 'n8n', { webhookPath: '/webhook/rankscope-publish', secret: SECRET, accounts: [{ platform: 'facebook', name: 'Page', targetId: '111' }] }, { type: 'user', username: 'tester' });
    const row = await publishingStore.connections.get(site.id, connection.id);
    await publishingStore.connections.update(site.id, connection.id, { settings: { ...row.settings, n8n: { managed: true, features: ['calling'] } } });
    await saveProfile(site, { followups: { whatsapp: true, sms: true, whatsappTemplate: 'missed_call', smsText: 'Hi {name}', smsTemplateId: '1107161234567890' } }, null);
  });

  after(() => {
    config.n8n.url = saved.url;
    config.vault.key = saved.vault;
    _resetVaultKey();
    server.close();
  });

  test('each channel is recorded as n8n reports it', async () => {
    const call = await callingStore.calls.insert({ siteId: site.id, source: 'n8n', direction: 'outbound', name: 'Asha', phone: '9876543210', category: 'health', status: 'missed', attempts: [] });
    const updated = await sendFollowups(site, call);
    const asked = seen.at(-1);
    assert.equal(asked.event, 'calling');
    assert.equal(asked.type, 'followup');
    assert.deepEqual(asked.whatsapp, { template: 'missed_call', language: 'en', params: ['Asha', 'Acme', 'Health insurance'] });
    assert.deepEqual(asked.sms, { text: 'Hi Asha', templateId: '1107161234567890' });
    const byChannel = Object.fromEntries(updated.followups.map((entry) => [entry.channel, entry]));
    assert.equal(byChannel.whatsapp.status, 'sent');
    assert.equal(byChannel.sms.status, 'failed');
    assert.match(byChannel.sms.error, /SMS provider/);
  });

  test("the panel backend's .env values: n8n's public address, the site's secret and the purposes address, each reveal audited", async () => {
    const editorUrl = config.n8n.editorUrl;
    const publicBaseUrl = config.publicBaseUrl;
    config.n8n.editorUrl = 'https://n8n.example.com';
    config.publicBaseUrl = 'https://seo-ai.example.com';
    try {
      const shown = await backendSettings(site, { type: 'user', username: 'admin' });
      assert.deepEqual(shown, {
        url: 'https://n8n.example.com/webhook/rankscope-publish',
        path: '/webhook/rankscope-publish',
        secret: SECRET,
        purposesUrl: `https://seo-ai.example.com/api/hooks/calling/${site.id}/purposes`,
      });
      config.publicBaseUrl = 'http://localhost:5173';
      assert.equal((await backendSettings(site, null)).purposesUrl, null, 'a local address is not one the backend can reach');
      const events = await auditStore.list({ siteId: site.id });
      const reveal = events.find((event) => event.action === 'calling.backend-settings.reveal');
      assert.ok(reveal, 'the reveal is in the audit trail');
      assert.ok(!JSON.stringify(reveal).includes(SECRET), 'never the secret itself');
      config.n8n.editorUrl = 'http://localhost:5678';
      assert.equal((await backendSettings(site, null)).url, null, "n8n's address on this server is not the backend's");
    } finally {
      config.n8n.editorUrl = editorUrl;
      config.publicBaseUrl = publicBaseUrl;
    }
    const bare = await siteStore.create({ domain: `bare-${Date.now()}.example.com`, name: 'Bare', categories: [], competitors: [] });
    await assert.rejects(backendSettings(bare, null), (error) => error.status === 409 && /not connected/.test(error.message));
  });

  test("the upload dialog's call purposes are read with the site's secret, without their briefs", async () => {
    await saveProfile(site, { purposes: [{ name: 'Vet clinic partnership', audience: 'Veterinary clinics', brief: 'Offer clinics a referral partnership: we insure their clients\' pets, they get a co-branded leaflet.' }] }, null);
    const server = createApp(null).listen(0);
    try {
      const url = `http://127.0.0.1:${server.address().port}/api/hooks/calling/${site.id}/purposes`;
      const ok = await fetch(url, { headers: { 'x-rankscope-secret': SECRET } });
      assert.equal(ok.status, 200);
      assert.deepEqual(await ok.json(), { purposes: [{ id: 'vet-clinic-partnership', name: 'Vet clinic partnership', audience: 'Veterinary clinics' }] });
      assert.equal((await fetch(url, { headers: { 'x-rankscope-secret': 'wrong' } })).status, 401);
    } finally {
      server.close();
    }
  });

  test('Sync sends a remark that never reached the panel, once, and says what it did', async () => {
    const call = await callingStore.calls.insert({
      siteId: site.id, source: 'n8n', direction: 'outbound', name: 'Dr Rao', phone: '9876500011', category: 'vet clinic partnership',
      enquiryRef: 'quotes:1441', status: 'completed', outcome: 'callback', summary: 'Wants a follow-up call.', engine: 'muktam',
      context: { purposeName: 'Vet clinic partnership' }, attempts: [{ n: 1, callbackTime: 'Wednesday 2pm' }],
      followups: [{ channel: 'remark', status: 'failed', error: 'No panel remark address in the Calling settings node of the n8n workflow.' }],
    });
    assert.equal(remarkPending(call), true);
    assert.equal(remarkFor(call), 'AI call (muktam): callback. Wants a follow-up call. Purpose: Vet clinic partnership. Callback: Wednesday 2pm.');

    const first = await syncCall(site, call.id, { username: 'tester' });
    assert.deepEqual(first.done, ['Remark sent to the panel.']);
    assert.equal(seen.at(-1).type, 'result');
    assert.equal(seen.at(-1).call.enquiryRef, 'quotes:1441');
    assert.equal(first.call.followups.at(-1).status, 'sent');
    assert.equal(remarkPending(first.call), false);

    const before = seen.length;
    const second = await syncCall(site, call.id, null);
    assert.deepEqual(second.done, ['Nothing to sync: this call is up to date.']);
    assert.equal(seen.length, before, 'a remark that arrived is never sent twice');
  });

  test("Sync on the page sends every recent pending remark; a test call or one still ringing has none", async () => {
    const base = { siteId: site.id, source: 'n8n', direction: 'outbound', phone: '9876500012', status: 'completed', outcome: 'interested', summary: 'Wants a quote.', attempts: [] };
    await callingStore.calls.insert({ ...base, name: 'A', enquiryRef: 'quotes:1', followups: [{ channel: 'remark', status: 'skipped', error: 'n8n was not connected' }] });
    await callingStore.calls.insert({ ...base, name: 'B', enquiryRef: 'quotes:2', followups: [] });
    await callingStore.calls.insert({ ...base, name: 'Test', enquiryRef: null, source: 'test', followups: [] });
    await callingStore.calls.insert({ ...base, name: 'Ringing', enquiryRef: 'quotes:3', status: 'dialing', followups: [] });
    const result = await syncPending(site, { username: 'tester' });
    assert.equal(result.pending, 2);
    assert.equal(result.sent, 2);
    assert.equal(result.left, 0);
    assert.equal((await syncPending(site, null)).pending, 0, 'nothing left the second time');
  });

  test('an enquiry the panel no longer has stops waiting, named once instead of refused at every Sync', async () => {
    assert.equal(enquiryGone('Panel refused it (404): Enquiry not found.'), true);
    assert.equal(enquiryGone('Panel refused it (422): source_id and remark are required.'), false);
    assert.equal(enquiryGone('Panel refused it (500): not found the database'), false);

    const call = await callingStore.calls.insert({
      siteId: site.id, source: 'n8n', direction: 'outbound', name: 'Veena', phone: '9876500013', category: 'pet', enquiryRef: 'quotes:404',
      status: 'completed', outcome: 'interested', summary: 'Wants a quote.', attempts: [], followups: [],
    });
    const result = await syncPending(site, { username: 'tester' });
    assert.deepEqual(result.gone, ['Veena']);
    assert.equal(result.left, 0, 'not counted as waiting');
    const saved = await callingStore.calls.get(site.id, call.id);
    assert.equal(saved.followups.at(-1).status, 'gone');
    assert.match(saved.followups.at(-1).error, /no longer in the panel/);
    assert.equal(remarkPending(saved), false);
    const before = seen.length;
    assert.equal((await syncPending(site, null)).pending, 0, 'not sent again');
    assert.equal(seen.length, before);
  });
});

describe('calling: Sync when n8n is not set up', () => {
  test('stops at the first remark and says why, instead of failing twenty times', async () => {
    const site = await siteStore.create({ domain: `nosync-${Date.now()}.example.com`, name: 'Acme', categories: [], competitors: [] });
    const base = { siteId: site.id, source: 'n8n', direction: 'outbound', phone: '9876500013', status: 'completed', outcome: 'interested', attempts: [], followups: [] };
    for (const n of [1, 2, 3]) await callingStore.calls.insert({ ...base, name: `N${n}`, enquiryRef: `quotes:${n}` });
    const result = await syncPending(site, null);
    assert.equal(result.pending, 3);
    assert.equal(result.sent, 0);
    assert.equal(result.failed, 1, 'one try is enough to know');
    assert.equal(result.left, 3);
    assert.match(result.reason, /n8n/i);
  });
});
