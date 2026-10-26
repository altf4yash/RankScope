import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { _setClock, aiCallFor, callFromPanel, queueForPanel, remarkFor, remarkPending } from '../src/services/calling/index.js';
import { introLine, isOnlineSource, referenceName } from '../src/services/calling/intro.js';
import { automationStore } from '../src/store/automationStore.js';
import { _resetCalling, callingStore } from '../src/store/callingStore.js';
import { siteStore } from '../src/store/siteStore.js';

/** The panel's Enquiry page: who a lead came from in the greeting, "Call with the AI agent", and the queue. */

describe('the greeting names the lead source as a colleague would', () => {
  test('a person by first name; a place online as the website', () => {
    assert.equal(referenceName('Pritesh L Mehetre'), 'Pritesh');
    assert.equal(referenceName('Dr. anita rao'), 'Anita');
    assert.equal(referenceName('  '), null);
    assert.equal(referenceName('Website'), null);
    for (const online of ['Website', 'website form', 'Facebook ad', 'Google', 'Instagram', 'app']) assert.equal(isOnlineSource(online), true, online);
    assert.equal(isOnlineSource('Pritesh'), false);
    const cats = ['Pet insurance'];
    assert.equal(introLine({ source: 'upload', category: 'pet', siteCategories: cats, reference: 'Pritesh L Mehetre' }), 'Pritesh from our team mentioned you would like to know more about pet insurance.');
    assert.equal(introLine({ source: 'upload', category: 'pet', siteCategories: cats, reference: 'Website' }), 'You recently sent us an enquiry on our website about pet insurance.');
    assert.equal(introLine({ source: 'upload', category: 'pet', siteCategories: cats, reference: '' }), 'You recently sent us an enquiry about pet insurance.');
  });
});

describe('a lead never reached is reported to the panel as not connected', () => {
  test('the remark, the call record and Sync all cover it', () => {
    const missed = { id: 'c1', status: 'missed', enquiryRef: 'quotes:7', attemptCount: 3, attempts: [{ n: 1 }, { n: 2 }, { n: 3 }], followups: [] };
    assert.equal(remarkFor(missed), 'AI call: not connected (not answered after 3 tries).');
    assert.equal(aiCallFor(missed).outcome, 'not_connected');
    assert.equal(remarkPending(missed), true);
    assert.equal(remarkPending({ ...missed, followups: [{ channel: 'remark', status: 'sent' }] }), false);
    assert.equal(remarkPending({ ...missed, status: 'scheduled' }), false, 'a lead still being tried is not reported');
  });
});

describe('"Call with the AI agent" from the panel, and the queue', () => {
  const realFetch = globalThis.fetch;
  const saved = { ...config.calling };
  // Saturday 24 Oct 2026, 12:00 and 20:00 in India (calls are allowed 10:00–19:00, Monday to Saturday)
  const SAT_NOON = new Date('2026-10-24T06:30:00Z');
  const SAT_NIGHT = new Date('2026-10-24T14:30:00Z');
  let site;
  let placed;

  before(async () => {
    _resetCalling();
    Object.assign(config.calling, { smartfloToken: 'token-123456', smartfloApiKey: 'key-123456', agentToken: 'agent-token-123456', engine: 'realtime' });
    site = await siteStore.create({ domain: `calling-panel-${Date.now()}.example.com`, name: 'Acme', categories: ['Pet insurance'], competitors: [] });
    await automationStore.set(site.id, { schedules: { calling: 'continuous' } });
    placed = [];
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('tatateleservices')) {
        placed.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ success: true, ref_id: `REF${placed.length}` }), { status: 200 });
      }
      return realFetch(url, init);
    };
  });
  after(() => {
    globalThis.fetch = realFetch;
    _setClock();
    Object.assign(config.calling, saved);
  });

  test('outside calling hours it is booked for the next opening and says so; the queue shows it', async () => {
    _setClock(() => SAT_NIGHT);
    const booked = await callFromPanel(site, { source_table: 'quotes', source_id: 501, name: 'Veena', mobile: '9876500501', insurance_type: 'pet', source: 'upload', reference: 'Website', requested_by: 'Pritesh' });
    assert.equal(booked.placed, false);
    assert.match(booked.reason, /Outside calling hours/);
    assert.ok(booked.scheduledAt);
    assert.equal(placed.length, 0);
    const call = await callingStore.calls.get(site.id, booked.callId);
    assert.equal(call.source, 'panel');
    assert.equal(call.createdBy, 'Pritesh');
    assert.equal(call.context.reference, 'Website', 'the lead source travels for the greeting');

    const queue = await queueForPanel(site, 'quotes:501,quotes:999');
    assert.deepEqual(Object.keys(queue.calls), ['quotes:501']);
    assert.equal(queue.calls['quotes:501'].status, 'scheduled');
    assert.equal(queue.calls['quotes:501'].nextAttemptAt, booked.scheduledAt);
  });

  test('inside the hours the waiting call is rung now, not a second one', async () => {
    _setClock(() => SAT_NOON);
    const now = await callFromPanel(site, { source_table: 'quotes', source_id: 501, name: 'Veena', mobile: '9876500501', insurance_type: 'pet' });
    assert.equal(now.placed, true);
    assert.equal(placed.length, 1);
    assert.equal((await callingStore.calls.find({ siteId: site.id })).length, 1, 'the booked call was used');
    const again = await callFromPanel(site, { source_table: 'quotes', source_id: 501, name: 'Veena', mobile: '9876500501' });
    assert.equal(again.placed, false);
    assert.match(again.reason, /already on a call/);
  });

  test('a new enquiry inside the hours is called at once; the master switch still applies', async () => {
    _setClock(() => SAT_NOON);
    const fresh = await callFromPanel(site, { source_table: 'quotes', source_id: 502, name: 'Ronak', mobile: '9876500502', insurance_type: 'motor' });
    assert.equal(fresh.placed, true, 'a person chose this lead: the site\'s categories do not filter it');
    await automationStore.set(site.id, { schedules: { calling: 'off' } });
    const off = await callFromPanel(site, { source_table: 'quotes', source_id: 503, name: 'Megha', mobile: '9876500503' });
    assert.equal(off.placed, false);
    assert.match(off.reason, /switched off/);
    await assert.rejects(callFromPanel(site, { source_table: 'quotes', source_id: 504, name: 'No number' }), /phone number|mobile/);
  });
});
