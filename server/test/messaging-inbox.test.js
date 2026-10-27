import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { whatsappTextBody } from '../src/integrations/msg91/client.js';
import { levelFor } from '../src/services/auth/policy.js';
import { introLine } from '../src/services/calling/intro.js';
import { _setWriter } from '../src/services/messaging/drafts.js';
import { checkReply, DEFAULT_HOLDING_REPLY, mentionsTime, readIntent, windowState, withDisclaimers } from '../src/services/messaging/inbox.js';
import {
  draftReply,
  getConversation,
  listConversations,
  listMessages,
  receiveWebhook,
  saveMessaging,
  sendReply,
  setConversation,
  webhookAddress,
  _clearTemplateCache,
  _settled,
} from '../src/services/messaging/index.js';
import { _resetVaultKey } from '../src/services/vault/index.js';
import { _resetCalling, callingStore } from '../src/store/callingStore.js';
import { _resetMessaging, messagingStore } from '../src/store/messagingStore.js';
import { siteStore } from '../src/store/siteStore.js';

/** Messaging MS3: the inbox. Replies become conversations; the agent drafts, code checks, a person sends. */

describe('inbox rules', () => {
  test('what a message asks for is read by code', () => {
    assert.equal(readIntent('Please call me tomorrow'), 'callback');
    assert.equal(readIntent('call karo'), 'callback');
    assert.equal(readIntent('मुझे कॉल करें'), 'callback');
    assert.equal(readIntent('Can I talk to a person?'), 'human');
    assert.equal(readIntent('ok thanks 🙏'), 'thanks');
    assert.equal(readIntent('Hi'), 'greeting');
    assert.equal(readIntent('What does the policy cover for surgery?'), 'question');
    assert.equal(readIntent(''), 'media');
  });

  test('a "call me" that names its own time is not booked for the earliest slot', () => {
    assert.equal(mentionsTime('Please call me after 5'), true);
    assert.equal(mentionsTime('call me tomorrow morning'), true);
    assert.equal(mentionsTime('kal shaam call karo'), true);
    assert.equal(mentionsTime('call me at 4:30 pm'), true);
    assert.equal(mentionsTime('please call me'), false);
    assert.equal(mentionsTime('call me on 9812345678'), false, 'a phone number is not a time');
  });

  test('the reply window is 24 hours from the customer\'s last message', () => {
    const now = new Date('2026-10-28T12:00:00Z');
    assert.equal(windowState('2026-10-28T02:00:00Z', now).open, true);
    assert.equal(windowState('2026-10-28T02:00:00Z', now).minutesLeft, 14 * 60);
    assert.equal(windowState('2026-10-27T11:59:00Z', now).open, false);
    assert.equal(windowState(null, now).open, false);
  });

  test('code checks a reply: banned claims block it, new figures, names and outside links warn', () => {
    const compliance = { bannedClaims: ['guaranteed claim approval'], disclaimers: ['Insurance is the subject matter of solicitation.'] };
    const blocked = checkReply('We offer guaranteed claim approval on every plan.', { compliance });
    assert.equal(blocked[0].code, 'banned-claim');
    assert.equal(blocked[0].level, 'block');
    const warned = checkReply('Cover starts at ₹450 a month with Bajaj, see https://other.example.org', { allowed: 'Plans for dogs and cats.', compliance, siteDomain: 'new.acme.in' });
    assert.deepEqual(warned.map((check) => check.code).sort(), ['disclaimer', 'new-figure', 'new-name', 'outside-link']);
    assert.deepEqual(checkReply('Cover starts at ₹450 a month.', { allowed: 'Premiums start at ₹450 a month.', siteDomain: 'acme.in' }), []);
    assert.equal(checkReply('See https://www.acme.in/plans', { siteDomain: 'new.acme.in' }).length, 0, 'the brand\'s own site is fine');
    assert.equal(checkReply('', {})[0].level, 'block');
  });

  test('a reply that states money carries the disclaimers, added by code, once', () => {
    const lines = ['Insurance is the subject matter of solicitation.'];
    assert.equal(withDisclaimers('From ₹450 a month.', lines), 'From ₹450 a month.\n\nInsurance is the subject matter of solicitation.');
    assert.equal(withDisclaimers('We cover dogs and cats.', lines), 'We cover dogs and cats.');
    const once = withDisclaimers('From ₹450 a month.', lines);
    assert.equal(withDisclaimers(once, lines), once);
  });

  test('a free reply goes as text to the customer, through the session endpoint\'s fields', () => {
    assert.deepEqual(whatsappTextBody({ integratedNumber: '917758832655', to: '919812345678', text: 'Hello' }), {
      integrated_number: '917758832655',
      recipient_number: '919812345678',
      content_type: 'text',
      text: 'Hello',
    });
  });

  test('sending a reply and booking a call need approve; drafting needs write', () => {
    const base = '/api/sites/s1/messaging/conversations/919812345678';
    assert.equal(levelFor('POST', `${base}/reply`), 'approve');
    assert.equal(levelFor('POST', `${base}/callback`), 'approve');
    assert.equal(levelFor('POST', `${base}/draft`), 'write');
    assert.equal(levelFor('GET', base), 'read');
  });

  test('a call booked from WhatsApp opens by saying so', () => {
    assert.equal(introLine({ source: 'whatsapp', category: '' }), 'You asked us on WhatsApp to give you a call.');
  });
});

describe('the inbox against a stand-in MSG91', () => {
  const realFetch = globalThis.fetch;
  const saved = { vault: config.vault.key, provider: config.ai.provider };
  const seen = [];
  const prompts = [];
  let site;
  let token;
  const NUMBER = '919812345678';

  before(async () => {
    _resetMessaging();
    _resetCalling();
    _clearTemplateCache();
    config.vault.key = randomBytes(32).toString('base64');
    config.ai.provider = 'none-in-tests';
    _resetVaultKey();
    globalThis.fetch = async (url, init) => {
      if (!String(url).includes('msg91.com')) return realFetch(url, init);
      seen.push({ url: String(url), body: init.body ? JSON.parse(init.body) : null });
      return new Response(JSON.stringify({ status: 'success', hasError: false, data: { request_id: `req-${seen.length}` } }), { status: 200 });
    };
    _setWriter(async ({ prompt }) => {
      prompts.push(prompt);
      return { data: { reply: 'Our plans cover surgery up to ₹2 lakh [1].', answered: true, usedSources: ['k1'] }, costUsd: 0.001 };
    });
    site = await siteStore.create({ domain: `inbox-${Date.now()}.example.com`, name: 'Acme', categories: ['Pet insurance'], competitors: [] });
    await saveMessaging(site, { authkey: 'AbCdEf1234567890xyz', whatsappNumber: '917758832655' }, { type: 'user', username: 'tester' });
    token = (await webhookAddress(site)).path.split('/').pop();
    await callingStore.knowledge.insert({ id: 'k1', siteId: site.id, source: 'page', url: 'https://acme.example.com/surgery', title: 'Surgery cover', text: 'Our plans cover surgery up to ₹2 lakh for dogs and cats.', enabled: true });
  });

  after(() => {
    globalThis.fetch = realFetch;
    config.vault.key = saved.vault;
    config.ai.provider = saved.provider;
    _resetVaultKey();
    _setWriter(null);
  });

  test('a message becomes a conversation, unread, with a preview; the agent does not draft until asked', async () => {
    await receiveWebhook(site, token, { customerNumber: NUMBER, direction: 0, text: 'Does the plan cover surgery for my dog?' });
    await _settled();
    const { conversations, counts } = await listConversations(site);
    assert.equal(conversations.length, 1);
    assert.equal(conversations[0].unread, 1);
    assert.equal(conversations[0].lastIntent, 'question');
    assert.match(conversations[0].lastPreview, /surgery/);
    assert.equal(conversations[0].window.open, true);
    assert.equal(conversations[0].hasDraft, false, 'autoDraft is off by default');
    assert.equal(counts.needsReply, 1);
  });

  test('a draft is written from the knowledge, checked, and given its sources; the footnote marker is gone', async () => {
    const reply = await draftReply(site, NUMBER, { actor: { type: 'user', username: 'tester' } });
    assert.equal(reply.status, 'draft');
    assert.equal(reply.body, 'Our plans cover surgery up to ₹2 lakh.');
    assert.deepEqual(reply.sources.map((source) => source.id), ['k1']);
    assert.deepEqual(reply.checks, [], 'the figure is in the passage it used');
    assert.match(prompts.at(-1), /Surgery cover/);
    assert.equal((await getConversation(site, NUMBER)).draft.id, reply.id);
  });

  test('a question the knowledge cannot answer gets the holding reply, without asking the model', async () => {
    await receiveWebhook(site, token, { customerNumber: NUMBER, direction: 0, text: 'Which bank account details should I wire money to?' });
    await _settled();
    const before = prompts.length;
    const reply = await draftReply(site, NUMBER, { actor: { type: 'user', username: 'tester' } });
    assert.equal(reply.body, DEFAULT_HOLDING_REPLY);
    assert.equal(prompts.length, before, 'no model call');
    const drafts = await messagingStore.replies.find({ siteId: site.id, number: NUMBER });
    assert.equal(drafts.filter((row) => row.status === 'draft').length, 1, 'the older draft was replaced');
  });

  test('an edited reply with a new figure needs a person to confirm it; then it goes as text and is recorded', async () => {
    const { draft } = await getConversation(site, NUMBER);
    seen.length = 0;
    const first = await sendReply(site, NUMBER, { replyId: draft.id, text: 'Please call 1800 000 111 for bank details.' }, { type: 'user', username: 'tester' });
    assert.equal(first.status, 'needs-ack');
    assert.equal(seen.length, 0, 'nothing sent');
    assert.ok(first.checks.some((check) => check.code === 'new-figure'));

    const sent = await sendReply(site, NUMBER, { replyId: draft.id, text: 'Please call 1800 000 111 for bank details.', acknowledge: true }, { type: 'user', username: 'tester' });
    assert.equal(sent.status, 'sent');
    assert.equal(seen.length, 1);
    assert.equal(seen[0].body.content_type, 'text');
    assert.equal(seen[0].body.recipient_number, NUMBER);
    assert.equal(sent.reply.status, 'sent');
    assert.equal(sent.reply.edited, true);
    await assert.rejects(sendReply(site, NUMBER, { replyId: draft.id, acknowledge: true }, null), /already sent/);

    const { contact, messages } = await getConversation(site, NUMBER);
    assert.equal(contact.unread, 0);
    assert.equal(contact.lastDirection, 'outbound');
    assert.equal(messages.at(-1).purpose, 'reply');
  });

  test('after 24 hours only a template can go', async () => {
    const [contact] = await messagingStore.contacts.find({ siteId: site.id, number: NUMBER });
    await messagingStore.contacts.update(site.id, contact.id, { lastInboundAt: new Date(Date.now() - 25 * 3600_000).toISOString() });
    await assert.rejects(sendReply(site, NUMBER, { text: 'Hello again', acknowledge: true }, null), /24-hour reply window closed/);
    await messagingStore.contacts.update(site.id, contact.id, { lastInboundAt: new Date().toISOString() });
  });

  test('"call me" books a call with the AI calling agent under calling\'s rules, and says so in the conversation', async () => {
    await receiveWebhook(site, token, { customerNumber: NUMBER, direction: 0, text: 'please call me' });
    await _settled();
    const { messages } = await getConversation(site, NUMBER);
    const note = messages.find((message) => message.direction === 'note' && message.purpose === 'callback');
    assert.ok(note, 'a note in the conversation');
    // Calling is off for this test site, so calling's own switch decides: no call, and the note says why
    assert.match(note.body, /no call was booked: AI calling is off/);
    const calls = await callingStore.calls.find({ siteId: site.id });
    assert.equal(calls[0].source, 'whatsapp');
    assert.equal(calls[0].status, 'skipped');
    assert.equal(calls[0].context.source, 'whatsapp');
    const list = await listMessages(site);
    assert.equal(list.messages.some((message) => message.direction === 'note'), false, 'notes stay out of the Messages tab');

    // "after 5" is their own time: no call is booked, a person books it
    await receiveWebhook(site, token, { customerNumber: '919812345673', direction: 0, text: 'call me after 5 please' });
    await _settled();
    assert.equal((await callingStore.calls.find({ siteId: site.id })).length, 1, 'still only the first one');
    const own = await getConversation(site, '919812345673');
    assert.match(own.messages.find((message) => message.direction === 'note').body, /time of their own \("call me after 5 please"\)/);
  });

  test('with automatic drafts on, a draft waits for each new message; "thanks" gets none', async () => {
    await saveMessaging(site, { autoDraft: true }, null);
    await receiveWebhook(site, token, { customerNumber: '919812345679', direction: 0, text: 'Does it cover surgery?' });
    await _settled();
    const { conversations } = await listConversations(site);
    assert.equal(conversations.find((row) => row.number === '919812345679').hasDraft, true);
    await receiveWebhook(site, token, { customerNumber: '919812345670', direction: 0, text: 'ok thanks' });
    await _settled();
    assert.equal((await listConversations(site)).conversations.find((row) => row.number === '919812345670').hasDraft, false);
  });

  test('a conversation is marked done, and a new message opens it again', async () => {
    await setConversation(site, NUMBER, { conversation: 'done' }, { type: 'user', username: 'tester' });
    assert.equal((await listConversations(site, { status: 'done' })).conversations.length, 1);
    await receiveWebhook(site, token, { customerNumber: NUMBER, direction: 0, text: 'One more question' });
    await _settled();
    assert.equal((await listConversations(site, { status: 'done' })).conversations.length, 0);
  });
});
