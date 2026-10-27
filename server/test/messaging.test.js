import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { readTemplates, refusalOf, requestIdOf, smsFlowBody, whatsappTemplateBody } from '../src/integrations/msg91/client.js';
import { moduleFor } from '../src/services/auth/access.js';
import { levelFor } from '../src/services/auth/policy.js';
import { viaMessaging } from '../src/services/calling/advisor.js';
import { saveProfile, sendFollowups } from '../src/services/calling/index.js';
import { parseProfile } from '../src/services/calling/rules.js';
import { _resetCalling, callingStore } from '../src/store/callingStore.js';
import { getMessaging, listMessages, receiveWebhook, saveMessaging, sendSms, sendWhatsapp, setOptOut, webhookAddress, _clearTemplateCache } from '../src/services/messaging/index.js';
import { cleanSettings, nextStatus, optChange, readStatus, readWebhook, templateValues, toMsisdn } from '../src/services/messaging/rules.js';
import { _resetVaultKey } from '../src/services/vault/index.js';
import { _resetMessaging, messagingStore } from '../src/store/messagingStore.js';
import { siteStore } from '../src/store/siteStore.js';

/** Messaging through MSG91: the rules, the request shapes, and sends, reports and opt-outs against a stand-in MSG91. */

describe('messaging rules', () => {
  test('numbers become 91 + 10 digits; anything else is refused, never read as another country', () => {
    assert.equal(toMsisdn('9812345678'), '919812345678');
    assert.equal(toMsisdn('+91 98123-45678'), '919812345678');
    assert.equal(toMsisdn('09812345678'), '919812345678');
    assert.equal(toMsisdn('919812345678'), '919812345678');
    assert.equal(toMsisdn('12345'), null);
    assert.equal(toMsisdn('5665187273'), null, 'Indian mobiles start 6–9');
    assert.equal(toMsisdn('981234567812'), null, 'a 12-digit number that is not 91… is not ours to guess');
  });

  test('settings are checked: an Indian WhatsApp number, a 6-letter DLT sender, a language code', () => {
    assert.equal(cleanSettings({ whatsappNumber: '7758832655', smsSender: 'novatf' }).settings.whatsappNumber, '917758832655');
    assert.equal(cleanSettings({ smsSender: 'novatf' }).settings.smsSender, 'NOVATF');
    assert.match(cleanSettings({ whatsappNumber: '15558942257' }).error, /Indian mobile/);
    assert.match(cleanSettings({ smsSender: 'NOVA' }).error, /6-letter/);
    assert.match(cleanSettings({ whatsappLanguage: 'English' }).error, /language/);
    assert.deepEqual(cleanSettings({ optOutWords: 'STOP, बंद करें' }).settings.optOutWords, ['STOP', 'बंद करें']);
  });

  test('template values are single lines and never empty', () => {
    assert.deepEqual(templateValues(['Rahul\nKumar', '  ', null]), ['Rahul Kumar', '-', '-']);
  });

  test('STOP opts out and START opts back in; a sentence with "stop" in it does not', () => {
    assert.equal(optChange('stop'), 'out');
    assert.equal(optChange(' STOP. '), 'out');
    assert.equal(optChange('बंद करें'), 'out');
    assert.equal(optChange('Start'), 'in');
    assert.equal(optChange('please stop calling me at work, WhatsApp is fine'), null);
  });

  test('a report never moves a message backwards; a failure after delivery is ignored', () => {
    assert.equal(readStatus('DELIVERED'), 'delivered');
    assert.equal(readStatus('Read'), 'read');
    assert.equal(readStatus('failed'), 'failed');
    assert.equal(nextStatus('sent', 'read'), 'read');
    assert.equal(nextStatus('read', 'delivered'), null);
    assert.equal(nextStatus('sent', 'failed'), 'failed');
    assert.equal(nextStatus('delivered', 'failed'), null);
    assert.equal(nextStatus('unknown', 'delivered'), 'delivered', 'a timed-out send that MSG91 reports delivered was sent after all');
  });

  test('webhook bodies are read whatever MSG91 names the fields', () => {
    const [report] = readWebhook({ customerNumber: '919812345678', status: 'delivered', requestId: 'abc123', direction: 1 });
    assert.deepEqual([report.direction, report.number, report.status, report.requestId], ['outbound', '919812345678', 'delivered', 'abc123']);
    const [reply] = readWebhook([{ customerNumber: '919812345678', direction: '0', text: 'STOP' }]);
    assert.deepEqual([reply.direction, reply.status, reply.text], ['inbound', 'received', 'STOP']);
    const [nested] = readWebhook({ data: [{ from: '919812345678', direction: 'inbound', content: { text: 'Hi' } }] });
    assert.equal(nested.text, 'Hi');
  });
});

describe('MSG91 request shapes', () => {
  test('a template send names its values body_1, body_2… for one number', () => {
    const body = whatsappTemplateBody({ integratedNumber: '917758832655', to: '919812345678', template: 'call_details', params: ['Rahul', 'pet insurance plans'] });
    assert.equal(body.integrated_number, '917758832655');
    assert.equal(body.content_type, 'template');
    const template = body.payload.template;
    assert.equal(template.name, 'call_details');
    assert.deepEqual(template.language, { code: 'en', policy: 'deterministic' });
    assert.deepEqual(template.to_and_components, [{ to: ['919812345678'], components: { body_1: { type: 'text', value: 'Rahul' }, body_2: { type: 'text', value: 'pet insurance plans' } } }]);
  });

  test('an SMS goes to one recipient with its template variables', () => {
    assert.deepEqual(smsFlowBody({ templateId: '617276f196b8972dfc6b319b', to: '919812345678', variables: { var1: 'Rahul' } }), {
      template_id: '617276f196b8972dfc6b319b',
      short_url: '0',
      recipients: [{ mobiles: '919812345678', var1: 'Rahul' }],
    });
  });

  test('MSG91\'s reference and refusals are found in its different answer shapes', () => {
    assert.equal(requestIdOf({ status: 'success', hasError: false, data: { request_id: 'r-1' } }), 'r-1');
    assert.equal(requestIdOf({ type: 'success', message: '3567696a6b4b373831313838' }), '3567696a6b4b373831313838');
    assert.equal(refusalOf({ status: 'success', hasError: false }), null);
    assert.match(refusalOf({ hasError: true, errors: ['Template not found'] }), /Template not found/);
    assert.match(refusalOf({ type: 'error', message: 'Invalid authkey' }), /Invalid authkey/);
  });

  test('templates are read with their body, variable count and status', () => {
    const templates = readTemplates({
      data: [{ name: 'call_details', namespace: 'ns-1', languages: [{ language: 'en', status: 'APPROVED', code: [{ type: 'BODY', text: 'Hi {{1}}, details about {{2}}.' }, { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Visit website', url: 'https://tommyandfurry.com' }] }] }] }],
    });
    assert.deepEqual(templates, [{ name: 'call_details', language: 'en', status: 'APPROVED', category: null, body: 'Hi {{1}}, details about {{2}}.', variables: 2, namespace: 'ns-1', reason: null, buttons: [{ type: 'URL', text: 'Visit website', url: 'https://tommyandfurry.com', phone: null }] }]);
  });
});

describe('access', () => {
  test('messaging paths are the Messaging module; the key is a manager\'s, a test send an approver\'s', () => {
    assert.equal(moduleFor('/api/sites/abc/messaging/settings'), 'messaging');
    assert.equal(levelFor('PUT', '/api/sites/abc/messaging/settings'), 'manage');
    assert.equal(levelFor('GET', '/api/sites/abc/messaging/webhook'), 'manage');
    assert.equal(levelFor('POST', '/api/sites/abc/messaging/test'), 'approve');
    assert.equal(levelFor('GET', '/api/sites/abc/messaging/messages'), 'read');
    assert.equal(levelFor('POST', '/api/sites/abc/messaging/opt-outs'), 'write');
  });

  test('the calling agent may route WhatsApp through MSG91, and take an MSG91 SMS template ID', () => {
    assert.equal(parseProfile({ advisorAlerts: { whatsappVia: 'msg91' } }).profile.advisorAlerts.whatsappVia, 'msg91');
    assert.equal(parseProfile({ followups: { smsTemplateId: '617276f196b8972dfc6b319b' } }).profile.followups.smsTemplateId, '617276f196b8972dfc6b319b');
    assert.match(parseProfile({ advisorAlerts: { whatsappVia: 'carrier-pigeon' } }).error, /MSG91/);
  });
});

describe('sending through a stand-in MSG91', () => {
  const AUTHKEY = 'abcDEF1234567890abcdef12';
  const saved = { vault: config.vault.key };
  const realFetch = globalThis.fetch;
  const seen = [];
  let answer = () => new Response(JSON.stringify({ status: 'success', hasError: false, data: { request_id: `req-${seen.length}` } }), { status: 200 });
  let site;

  before(async () => {
    _resetMessaging();
    _clearTemplateCache();
    config.vault.key = randomBytes(32).toString('base64');
    _resetVaultKey();
    globalThis.fetch = async (url, init) => {
      if (!String(url).includes('msg91.com')) return realFetch(url, init);
      seen.push({ url: String(url), headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
      return answer(url);
    };
    site = await siteStore.create({ domain: `messaging-${Date.now()}.example.com`, name: 'Acme', categories: ['Pet insurance'], competitors: [] });
  });

  after(() => {
    globalThis.fetch = realFetch;
    config.vault.key = saved.vault;
    _resetVaultKey();
  });

  test('nothing sends until the AuthKey and number are saved; the key is sealed and never shown', async () => {
    await assert.rejects(sendWhatsapp(site, { to: '9812345678', template: 'call_details', params: ['Rahul', 'plans'] }), /not set up/);
    const view = await saveMessaging(site, { authkey: AUTHKEY, whatsappNumber: '917758832655', smsSender: 'NOVATF' }, { type: 'user', username: 'tester' });
    assert.equal(view.hasAuthKey, true);
    assert.equal(view.ready.whatsapp, true);
    assert.equal(JSON.stringify(view).includes(AUTHKEY), false, 'the screen never gets the key');
    const [row] = await messagingStore.settings.find({ siteId: site.id });
    assert.equal(row.secret.includes(AUTHKEY), false, 'stored sealed');
    assert.match((await webhookAddress(site)).path, new RegExp(`^/api/hooks/msg91/${site.id}/[0-9a-f]{48}$`));
    const again = await getMessaging(site);
    assert.equal(again.settings.smsSender, 'NOVATF');
  });

  test('a WhatsApp template goes with the key in the header and is recorded as sent with MSG91\'s reference', async () => {
    seen.length = 0;
    const result = await sendWhatsapp(site, { to: '9812345678', template: 'call_details', params: ['Rahul', 'pet insurance plans'], purpose: 'test', actor: { type: 'user', username: 'tester' } });
    assert.equal(result.status, 'sent');
    assert.equal(seen.length, 1);
    assert.equal(seen[0].headers.authkey, AUTHKEY);
    assert.deepEqual(seen[0].body.payload.template.to_and_components[0].to, ['919812345678']);
    assert.equal(result.message.requestId, 'req-1');
    assert.equal(result.message.purpose, 'test');
  });

  test('delivery reports move the message forward; an unknown token is refused', async () => {
    const { path } = await webhookAddress(site);
    const token = path.split('/').pop();
    await assert.rejects(receiveWebhook(site, 'wrong-token', { requestId: 'req-1', status: 'read' }), /Not authorised/);
    await receiveWebhook(site, token, { requestId: 'req-1', customerNumber: '919812345678', status: 'delivered' });
    await receiveWebhook(site, token, { requestId: 'req-1', customerNumber: '919812345678', status: 'read' });
    await receiveWebhook(site, token, { requestId: 'req-1', customerNumber: '919812345678', status: 'sent' });
    const { messages } = await listMessages(site, { direction: 'outbound' });
    assert.equal(messages[0].status, 'read');
    assert.equal(messages[0].reports.length, 3);
  });

  test('a reply of STOP opts the number out: the next send is blocked without calling MSG91', async () => {
    const token = (await webhookAddress(site)).path.split('/').pop();
    await receiveWebhook(site, token, { customerNumber: '919812345678', direction: 0, text: 'STOP' });
    seen.length = 0;
    const result = await sendWhatsapp(site, { to: '9812345678', template: 'call_details', params: ['Rahul', 'plans'] });
    assert.equal(result.status, 'blocked');
    assert.equal(seen.length, 0);
    await receiveWebhook(site, token, { customerNumber: '919812345678', direction: 0, text: 'START' });
    assert.equal((await sendWhatsapp(site, { to: '9812345678', template: 'call_details', params: ['Rahul', 'plans'] })).status, 'sent');
    const inbound = await listMessages(site, { direction: 'inbound' });
    assert.deepEqual(inbound.messages.map((message) => message.body).sort(), ['START', 'STOP']);
  });

  test('a refusal is "failed" with MSG91\'s words; a timeout is "unknown" and not retried', async () => {
    answer = () => new Response(JSON.stringify({ hasError: true, errors: ['Template call_detail not found'] }), { status: 200 });
    const refused = await sendWhatsapp(site, { to: '9812345678', template: 'call_detail', params: ['Rahul'] });
    assert.equal(refused.status, 'failed');
    assert.match(refused.message.error, /not found/);
    answer = () => {
      const err = new Error('timed out');
      err.name = 'TimeoutError';
      throw err;
    };
    seen.length = 0;
    const timedOut = await sendWhatsapp(site, { to: '9812345678', template: 'call_details', params: ['Rahul', 'plans'] });
    assert.equal(timedOut.status, 'unknown');
    assert.equal(seen.length, 1, 'tried once, never again');
    answer = () => new Response(JSON.stringify({ type: 'success', message: '3567696a6b4b373831313838' }), { status: 200 });
  });

  test('an SMS goes through the MSG91 template with its variables', async () => {
    seen.length = 0;
    const result = await sendSms(site, { to: '9812345678', templateId: '617276f196b8972dfc6b319b', variables: { var1: 'Rahul', var2: 'pet insurance' } });
    assert.equal(result.status, 'sent');
    assert.deepEqual(seen[0].body.recipients, [{ mobiles: '919812345678', var1: 'Rahul', var2: 'pet insurance' }]);
    assert.equal(result.message.requestId, '3567696a6b4b373831313838');
  });

  test('the calling agent\'s route reports sent, skipped (opted out) and skipped (not set up) in its own words', async () => {
    answer = () => new Response(JSON.stringify({ status: 'success', hasError: false, data: { request_id: 'req-call' } }), { status: 200 });
    const sent = await viaMessaging(site, { phone: '9876543210', template: 'missed_call_followup', params: ['Rahul', 'Acme', 'pet'], call: { id: 'call-1' }, purpose: 'missed-call' });
    assert.equal(sent.status, 'sent');
    const [row] = await messagingStore.messages.find({ siteId: site.id, requestId: 'req-call' });
    assert.deepEqual([row.ref, row.purpose], ['calling_call:call-1', 'missed-call']);

    await setOptOut(site, '9876543210', true, { type: 'user', username: 'tester', name: 'Tester' });
    const blocked = await viaMessaging(site, { phone: '9876543210', template: 'missed_call_followup', params: ['Rahul'] });
    assert.equal(blocked.status, 'skipped');
    assert.match(blocked.error, /opted out/);

    const other = await siteStore.create({ domain: `messaging-none-${Date.now()}.example.com`, name: 'None', categories: [], competitors: [] });
    const none = await viaMessaging(other, { phone: '9876543210', template: 'missed_call_followup', params: ['Rahul'] });
    assert.equal(none.status, 'skipped');
    assert.match(none.error, /not set up/);
  });

  test('a missed call\'s WhatsApp and SMS go through MSG91 when that is the calling route, and n8n is not asked', async () => {
    _resetCalling();
    answer = () => new Response(JSON.stringify({ status: 'success', hasError: false, data: { request_id: `req-missed-${seen.length}` } }), { status: 200 });
    await saveProfile(site, {
      advisorAlerts: { whatsappVia: 'msg91' },
      followups: { whatsapp: true, whatsappTemplate: 'missed_call_followup', sms: true, smsText: 'Hi {name}', smsTemplateId: '617276f196b8972dfc6b319b' },
    }, null);
    const call = await callingStore.calls.insert({ siteId: site.id, source: 'n8n', direction: 'outbound', name: 'Priya', phone: '9123456780', category: 'pet', status: 'missed', attempts: [] });
    seen.length = 0;
    const updated = await sendFollowups(site, call);
    const byChannel = Object.fromEntries(updated.followups.map((entry) => [entry.channel, entry.status]));
    assert.deepEqual(byChannel, { whatsapp: 'sent', sms: 'sent' });
    assert.deepEqual(seen.map((request) => request.url).sort(), ['https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/', 'https://control.msg91.com/api/v5/flow/']);
    const whatsapp = seen.find((request) => request.url.includes('whatsapp'));
    assert.deepEqual(Object.values(whatsapp.body.payload.template.to_and_components[0].components).map((part) => part.value), ['Priya', 'Acme', 'Pet insurance']);
    const sms = seen.find((request) => request.url.includes('flow'));
    assert.deepEqual(sms.body.recipients, [{ mobiles: '919123456780', var1: 'Priya', var2: 'Pet insurance' }]);
  });
});
