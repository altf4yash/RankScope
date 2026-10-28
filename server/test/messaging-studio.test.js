import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { levelFor } from '../src/services/auth/policy.js';
import { saveMessaging, _clearTemplateCache } from '../src/services/messaging/index.js';
import { _setTemplateWriter, addTemplate, draftTemplate, linkSmsToMsg91, listStudio, removeTemplate, submitTemplate, updateTemplate } from '../src/services/messaging/studio.js';
import {
  checkSmsTemplate,
  checkWhatsappTemplate,
  isDltTemplateId,
  namesBrand,
  readTemplateStatus,
  smsVariableCount,
  toMsg91SmsText,
  toTemplateName,
  whatsappTemplateRequest,
} from '../src/services/messaging/templates.js';
import { _resetVaultKey } from '../src/services/vault/index.js';
import { _resetMessaging } from '../src/store/messagingStore.js';
import { siteStore } from '../src/store/siteStore.js';

/** Messaging MS4: the template studio. The agent drafts, code checks Meta's and DLT's rules, a manager submits. */

const codes = (checks) => checks.map((check) => check.code).sort();

describe('template rules', () => {
  const good = { name: 'callback_booked', category: 'UTILITY', body: 'Hi {{1}}, your call with TommyAndFurry about {{2}} is booked. Reply here if the time no longer suits you.', samples: ['Rahul', 'pet insurance'], footer: 'TommyAndFurry' };

  test('a well-formed WhatsApp template passes', () => {
    assert.deepEqual(checkWhatsappTemplate(good, { siteDomain: 'new.tommyandfurry.com', brandName: 'TommyAndFurry' }), []);
  });

  test('Meta\'s refusals are caught before submitting', () => {
    const edge = checkWhatsappTemplate({ ...good, body: '{{1}}, your plan is ready {{2}}' }, {});
    assert.ok(codes(edge).includes('variable-edge'));
    assert.ok(codes(checkWhatsappTemplate({ ...good, body: 'Hi {{1}} {{2}}, welcome to our plans today.' })).includes('variable-adjacent'));
    assert.ok(codes(checkWhatsappTemplate({ ...good, body: 'Hi {{1}}, about {{3}}: we will call.' })).includes('variable-order'));
    assert.ok(codes(checkWhatsappTemplate({ ...good, samples: ['Rahul'] })).includes('sample'));
    assert.ok(codes(checkWhatsappTemplate({ ...good, name: 'Callback Booked' })).includes('name'));
    assert.ok(codes(checkWhatsappTemplate({ ...good, body: 'x'.repeat(1100) })).includes('body-length'));
  });

  test('promotional words in a Utility template warn that Meta will make it Marketing', () => {
    const promo = checkWhatsappTemplate({ ...good, body: 'Hi {{1}}, get 20% off pet insurance with TommyAndFurry this week only, {{2}}. Ask us now.' }, { brandName: 'TommyAndFurry' });
    assert.ok(codes(promo).includes('promotional'));
    assert.equal(promo.find((check) => check.code === 'promotional').level, 'warn');
  });

  test('buttons: text length, https links on the brand\'s site, call numbers with a country code', () => {
    const checks = checkWhatsappTemplate(
      { ...good, buttons: [{ type: 'URL', text: 'See plans', url: 'https://other.example.org/x' }, { type: 'PHONE_NUMBER', text: 'Call us', phone: '8470067555' }, { type: 'QUICK_REPLY', text: 'A very long quick reply text here' }] },
      { siteDomain: 'tommyandfurry.com' },
    );
    assert.deepEqual(codes(checks), ['button-domain', 'button-phone', 'button-text']);
  });

  test('SMS: brand name required, links and numbers only from the CTA whitelist, {#var#} only', () => {
    const cta = { brandName: 'TommyAndFurry', ctaUrls: ['https://tommyandfurry.com'], ctaNumbers: ['8470067555'] };
    const ok = { name: 'missed_call_followup', body: 'Hi {#var#}, we tried to call you about your {#var#} enquiry. Call us on 8470067555 or visit https://tommyandfurry.com - TommyAndFurry' };
    assert.deepEqual(checkSmsTemplate(ok, cta).filter((check) => check.level === 'block'), []);
    const bad = checkSmsTemplate({ name: 'x', body: 'Hi {{1}}, call 9876543210 or see https://bit.ly/abc' }, cta);
    assert.deepEqual(codes(bad).filter((code) => code !== 'parts'), ['brand', 'cta-number', 'cta-url', 'placeholder']);
    assert.ok(codes(checkSmsTemplate({ name: 'x', body: 'नमस्ते {#var#} - TommyAndFurry' }, cta)).includes('unicode'));
    // As SmartPing approved them: the variables tagged {#alp#} (alphanumeric)
    const tagged = { name: 'missed_call_followup', body: 'Hi {#alp#}, we tried to call you about your {#alp#} enquiry. Call us on 8470067555 or visit https://tommyandfurry.com - TommyAndFurry' };
    assert.deepEqual(checkSmsTemplate(tagged, cta).filter((check) => check.level === 'block'), []);
    assert.equal(smsVariableCount(tagged.body), 2);
    assert.equal(smsVariableCount('Your code {#num#} for {#alp#} - Acme'), 2);
    // The site is "TommyAndFurry Insurance" on tommyandfurry.com: the brand as written in the text counts
    const named = { ...cta, brandName: ['TommyAndFurry Insurance', 'tommyandfurry'] };
    assert.equal(checkSmsTemplate(tagged, named).some((check) => check.code === 'brand'), false);
    assert.equal(namesBrand('Hi there - Tommy And Furry', ['TommyAndFurry Insurance', 'tommyandfurry']), true);
    assert.equal(namesBrand('Hi there - Acme', ['TommyAndFurry Insurance', 'tommyandfurry']), false);
  });

  test('the MSG91 request carries the body with its sample values and the buttons', () => {
    const request = whatsappTemplateRequest({ ...good, buttons: [{ type: 'QUICK_REPLY', text: 'Call me' }] }, { integratedNumber: '917758832655' });
    assert.equal(request.template_name, 'callback_booked');
    assert.equal(request.category, 'UTILITY');
    const body = request.components.find((part) => part.type === 'BODY');
    assert.deepEqual(body.example.body_text, [['Rahul', 'pet insurance']]);
    assert.deepEqual(request.components.find((part) => part.type === 'BUTTONS').buttons, [{ type: 'QUICK_REPLY', text: 'Call me' }]);
    assert.equal(request.components.find((part) => part.type === 'FOOTER').text, 'TommyAndFurry');
  });

  test('names, statuses and DLT IDs', () => {
    assert.equal(toTemplateName('Callback booked – reminder!'), 'callback_booked_reminder');
    assert.equal(readTemplateStatus('APPROVED'), 'approved');
    assert.equal(readTemplateStatus('rejected'), 'rejected');
    assert.equal(readTemplateStatus('PENDING'), 'submitted');
    assert.equal(isDltTemplateId('1707176123456789012'), true);
    assert.equal(isDltTemplateId('17071761234'), false);
  });

  test('submitting needs manage; drafting and editing need write', () => {
    assert.equal(levelFor('POST', '/api/sites/s1/messaging/studio/t1/submit'), 'manage');
    assert.equal(levelFor('POST', '/api/sites/s1/messaging/studio/draft'), 'write');
    assert.equal(levelFor('PUT', '/api/sites/s1/messaging/studio/t1'), 'write');
  });
});

describe('the template studio against a stand-in MSG91', () => {
  const realFetch = globalThis.fetch;
  const saved = { vault: config.vault.key, provider: config.ai.provider };
  const seen = [];
  let remote = [];
  let site;

  before(async () => {
    _resetMessaging();
    _clearTemplateCache();
    config.vault.key = randomBytes(32).toString('base64');
    config.ai.provider = 'none-in-tests';
    _resetVaultKey();
    globalThis.fetch = async (url, init) => {
      if (!String(url).includes('msg91.com')) return realFetch(url, init);
      seen.push({ url: String(url), method: init?.method ?? 'GET', body: init?.body instanceof FormData ? Object.fromEntries(init.body) : init?.body ? JSON.parse(init.body) : null });
      if (String(url).includes('get-template-client')) return new Response(JSON.stringify({ data: remote }), { status: 200 });
      return new Response(JSON.stringify({ status: 'success', hasError: false, data: { message: 'Template creation in process.', template_id: 'tpl-1' } }), { status: 200 });
    };
    _setTemplateWriter(async () => ({
      data: {
        name: 'Callback booked',
        body: 'Hi {{1}}, your call with Acme about {{2}} is booked. Reply here if the time no longer suits you.',
        footer: 'Acme',
        buttons: [{ type: 'QUICK_REPLY', text: 'Change the time' }],
        variables: [{ meaning: "customer's first name", sample: 'Rahul' }, { meaning: 'what the enquiry was about', sample: 'pet insurance' }],
      },
    }));
    site = await siteStore.create({ domain: `studio-${Date.now()}.example.com`, name: 'Acme', categories: [], competitors: [] });
    await saveMessaging(site, { authkey: 'AbCdEf1234567890xyz', whatsappNumber: '917758832655', ctaUrls: 'https://acme.example.com', ctaNumbers: '8470067555' }, null);
  });

  after(() => {
    globalThis.fetch = realFetch;
    config.vault.key = saved.vault;
    config.ai.provider = saved.provider;
    _resetVaultKey();
    _setTemplateWriter(null);
  });

  let templateId;

  test('the agent drafts a WhatsApp template; code names it and checks it', async () => {
    const template = await draftTemplate(site, { channel: 'whatsapp', purpose: 'Tell a customer their callback is booked', category: 'utility' }, null);
    templateId = template.id;
    assert.equal(template.name, 'callback_booked');
    assert.equal(template.status, 'draft');
    assert.deepEqual(template.samples, ['Rahul', 'pet insurance']);
    assert.deepEqual(template.checks, []);
    await assert.rejects(draftTemplate(site, { channel: 'whatsapp', purpose: 'short' }, null), /Say what the template is for/);
  });

  test('submitting sends it to MSG91 for Meta\'s review; approval is read back from MSG91\'s list', async () => {
    seen.length = 0;
    const submitted = await submitTemplate(site, templateId, { type: 'user', username: 'tester' });
    assert.equal(submitted.status, 'submitted');
    assert.equal(submitted.providerId, 'tpl-1');
    const post = seen.find((call) => call.method === 'POST');
    assert.match(post.url, /client-panel-template/);
    assert.equal(post.body.template_name, 'callback_booked');
    await assert.rejects(updateTemplate(site, templateId, { body: 'Hi {{1}}, changed. Thanks, Acme {{2}} team here.' }, null), /cannot change/);

    remote = [{ name: 'callback_booked', language: 'en', status: 'APPROVED', components: [{ type: 'BODY', text: 'Hi {{1}}…' }] }, { name: 'call_details', language: 'en', status: 'APPROVED', components: [] }];
    const { templates, fromMsg91 } = await listStudio(site);
    assert.equal(templates.find((row) => row.id === templateId).status, 'approved');
    assert.deepEqual(fromMsg91.map((row) => row.name), ['call_details'], 'MSG91\'s own templates are listed too');
  });

  test('a template whose name MSG91 already has is renamed when drafted, and refused when submitted', async () => {
    const again = await draftTemplate(site, { channel: 'whatsapp', purpose: 'Tell a customer their callback is booked' }, null);
    assert.equal(again.name, 'callback_booked_2');
    await updateTemplate(site, again.id, { name: 'call_details' }, null);
    await assert.rejects(submitTemplate(site, again.id, null), /already has a template named "call_details"/);
  });

  test('a rejected template edited goes back to draft under a new name', async () => {
    remote = [{ name: 'callback_booked', language: 'en', status: 'REJECTED', rejected_reason: 'INVALID_FORMAT' }];
    _clearTemplateCache();
    const { templates } = await listStudio(site);
    assert.equal(templates.find((row) => row.id === templateId).rejectedReason, 'INVALID_FORMAT');
    const fixed = await updateTemplate(site, templateId, { body: 'Hi {{1}}, your call with Acme about {{2}} is booked for today. Reply here to change it.' }, null);
    assert.equal(fixed.status, 'draft');
    assert.equal(fixed.name, 'callback_booked_v2');
  });

  test('an approved SMS template is added to MSG91 by itself once the sender is set, with ##var## for each DLT variable', async () => {
    // No sender yet: it is saved, and says why it is not in MSG91
    const waiting = await addTemplate(site, { channel: 'sms', name: 'early_note', body: 'Hi {#alp#}, about your {#alp#} enquiry - Acme', dltTemplateId: '1707176123456789001' }, null);
    assert.equal(waiting.msg91TemplateId ?? null, null);
    assert.match(waiting.msg91Note, /SMS sender ID/);

    await saveMessaging(site, { smsSender: 'ACMEIN' }, null);
    seen.length = 0;
    const linked = await addTemplate(site, { channel: 'sms', name: 'linked_note', body: 'Hi {#alp#}, about your {#alp#} enquiry - Acme', dltTemplateId: '1707176123456789002' }, null);
    assert.equal(linked.msg91TemplateId, 'tpl-1');
    const request = seen.find((call) => call.url.includes('/sms/addTemplate'));
    assert.deepEqual(request.body, { template: 'Hi ##var1##, about your ##var2## enquiry - Acme', sender_id: 'ACMEIN', template_name: 'linked_note', dlt_template_id: '1707176123456789002', smsType: 'NORMAL' });

    // The one saved before the sender was set goes by its button
    assert.equal((await linkSmsToMsg91(site, waiting.id, null)).msg91TemplateId, 'tpl-1');
    assert.equal(toMsg91SmsText('As {#var#} on {#num#}: {#alp#}.'), 'As ##var1## on ##var2##: ##var3##.');
  });

  test('SMS: added by hand with its DLT ID, or drafted, registered on DLT and given its IDs', async () => {
    const existing = await addTemplate(site, { channel: 'sms', name: 'missed_call_followup', body: 'Hi {#var#}, we tried to call you about your {#var#} enquiry. Call us on 8470067555 - Acme', dltTemplateId: '1707176123456789012' }, null);
    assert.equal(existing.status, 'approved');
    await assert.rejects(addTemplate(site, { channel: 'sms', body: 'Hi {#var#} - Acme', dltTemplateId: '123' }, null), /19-digit/);

    const draft = await addTemplate(site, { channel: 'sms', name: 'renewal', body: 'Hi {#var#}, your {#var#} policy renews soon. Call 9876543210 - Acme' }, null);
    assert.ok(draft.checks.some((check) => check.code === 'cta-number'));
    await assert.rejects(submitTemplate(site, draft.id, null), /not on your CTA whitelist/);
    await updateTemplate(site, draft.id, { body: 'Hi {#var#}, your {#var#} policy renews soon. Call 8470067555 - Acme' }, null);
    assert.equal((await submitTemplate(site, draft.id, null)).status, 'registered');
    const approved = await updateTemplate(site, draft.id, { dltTemplateId: '1707176123456789099', msg91TemplateId: '6650abc123' }, null);
    assert.equal(approved.status, 'approved');
    assert.equal(approved.msg91TemplateId, '6650abc123');
    assert.equal((await removeTemplate(site, draft.id, null)).removed, true);
  });
});
