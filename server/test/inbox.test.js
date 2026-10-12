import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { ingestComments, ingestHookComment, listInbox, markReplied, sendBlocker, sendReply } from '../src/services/marketing/inbox/index.js';
import { commentFromPayload, readComment, tidyReply } from '../src/services/marketing/inbox/rules.js';
import { _resetInbox } from '../src/store/inboxStore.js';

/** The Inbox: comments read for risk by code, drafted by the agent, posted only after a person approves. */

describe('reading a comment', () => {
  test('risk comes from words: legal and abuse are high, a complaint medium, spam set aside', () => {
    assert.equal(readComment('I will send a legal notice and go to consumer court').risk, 'high');
    assert.equal(readComment('You idiots never answer').risk, 'high');
    assert.equal(readComment('Worst service, my claim was rejected').risk, 'medium');
    assert.deepEqual(readComment('How much is the premium for a 2 year old dog?').flags.sort(), ['lead', 'question']);
    assert.equal(readComment('Follow me for crypto tips t.me/x').spam, true);
    assert.equal(readComment('Is crypto covered? How much?').spam, false, 'a question is never spam');
  });

  test('a reply loses links the brand did not give and is kept short', () => {
    assert.equal(tidyReply('See https://acme.in/claims and https://other.com/x for more.', { allowed: ['acme.in'] }), 'See https://acme.in/claims and for more.');
    assert.ok(tidyReply('One. '.repeat(200), { max: 100 }).length <= 100);
  });

  test('a pushed comment of any shape becomes an Inbox row', () => {
    const row = commentFromPayload({ platform: 'Instagram', comment_id: 'c9', username: 'ravi', text: 'Hi!', type: 'dm' });
    assert.deepEqual([row.platform, row.externalId, row.author, row.message, row.channel], ['instagram', 'c9', 'ravi', 'Hi!', 'message']);
  });
});

describe('the Inbox (memory stores)', () => {
  const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme' };
  before(() => {
    _resetInbox();
    config.ai.provider = 'none-in-tests';
  });

  test('collecting twice adds a comment once; spam is dismissed at once', async () => {
    const comments = [
      { platform: 'facebook', id: 'fb1', postId: 'p1', author: 'Asha', text: 'Do you cover cats?' },
      { platform: 'instagram', id: 'ig1', author: 'bot', text: 'Follow me for crypto t.me/x' },
    ];
    assert.equal(await ingestComments(site, comments), 2);
    assert.equal(await ingestComments(site, comments), 0);
    const { items, counts } = await listInbox(site);
    assert.equal(items.length, 2);
    assert.deepEqual([counts.new, counts.dismissed], [1, 1]);
  });

  test('a hook comment without an id is not doubled when the workflow retries', async () => {
    const payload = { platform: 'youtube', author: 'Raj', text: 'Great video', at: '2026-10-12T10:00:00Z' };
    assert.equal(await ingestHookComment(site, payload), 1);
    assert.equal(await ingestHookComment(site, payload), 0);
  });

  test('nothing is posted without a connected workflow that can reply; it can still be marked replied', async () => {
    assert.match(sendBlocker(null), /not connected/);
    assert.match(sendBlocker({ status: 'connected', settings: { n8n: { features: ['metrics'] } } }), /rebuild/);
    assert.equal(sendBlocker({ status: 'connected', settings: { n8n: { features: ['metrics', 'replies'] } } }), null);
    const { items } = await listInbox(site, { status: 'new' });
    const asha = items.find((row) => row.author === 'Asha');
    await assert.rejects(sendReply(site, asha.id, { text: 'Yes, we do.' }, { username: 'admin' }), /cannot be posted from here/);
    const done = await markReplied(site, asha.id, { username: 'admin' });
    assert.equal(done.status, 'replied');
    assert.equal(done.sentBy, 'admin');
  });
});
