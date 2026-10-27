import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { levelFor } from '../src/services/auth/policy.js';
import { taskById } from '../src/services/automation/schedule.js';
import {
  batchSize,
  buildAudience,
  campaignHash,
  estimateCost,
  paramsFor,
  parseList,
  variableMapProblem,
  withinSendingHours,
} from '../src/services/messaging/campaignRules.js';
import { approveCampaign, cancelCampaign, createCampaign, getCampaign, listRecipients, pauseCampaign, previewCampaign, resumeCampaign, runCampaigns, updateCampaign } from '../src/services/messaging/campaigns.js';
import { saveMessaging, setOptOut, _clearTemplateCache } from '../src/services/messaging/index.js';
import { approveJourney, cleanSteps, cleanTrigger, createJourney, eventsToEnrol, listJourneys, pauseJourney, runJourneys, stopReason, updateJourney } from '../src/services/messaging/journeys.js';
import { decideFinding, findingsFrom, getLearning, measure, runMessagingLearning } from '../src/services/messaging/learning.js';
import { _resetVaultKey } from '../src/services/vault/index.js';
import { _resetCalling, callingStore } from '../src/store/callingStore.js';
import { _resetMessaging, messagingStore } from '../src/store/messagingStore.js';
import { siteStore } from '../src/store/siteStore.js';

/** Messaging MS5–MS7: bulk campaigns, journeys and the learning loop. Code decides who, when and how many. */

// 12:00 in India: inside the sending hours whatever time the tests run
const NOON_IST = new Date('2026-10-28T06:30:00Z');
const NIGHT_IST = new Date('2026-10-28T17:30:00Z');

describe('campaign rules', () => {
  test('a list is read as CSV with a header, or one number a line', () => {
    const { rows, columns } = parseList('Name,Phone,City\n"Kumar, Rahul",98123 45678,Pune\nAsha,+91 9812345679,Delhi');
    assert.deepEqual(columns, ['name', 'phone', 'city']);
    assert.deepEqual([rows[0].name, rows[0].phone, rows[0].city], ['Kumar, Rahul', '98123 45678', 'Pune']);
    assert.deepEqual(parseList('9812345678\n9812345679').rows.map((row) => row.phone), ['9812345678', '9812345679']);
  });

  test('the audience has each number once, without opted-out or invalid numbers, and says why each was left out', () => {
    const { recipients, excluded } = buildAudience(
      [{ phone: '9812345678', name: 'Rahul' }, { phone: '+91 98123 45678', name: 'Rahul again' }, { phone: '12345' }, { phone: '9812345679', name: 'Asha' }],
      { optedOut: new Set(['919812345679']) },
    );
    assert.deepEqual(recipients.map((row) => row.number), ['919812345678']);
    assert.deepEqual(excluded, { invalid: 1, duplicate: 1, optedOut: 1 });
  });

  test('each person\'s values: first name or "there", a column, fixed text; a missing one leaves them out', () => {
    const map = [{ source: 'name' }, { source: 'column', value: 'city' }, { source: 'text', value: 'pet insurance' }];
    assert.deepEqual(paramsFor({ name: 'Rahul Kumar', fields: { city: 'Pune' } }, map).params, ['Rahul', 'Pune', 'pet insurance']);
    assert.equal(paramsFor({ name: '', fields: { city: 'Pune' } }, map).params[0], 'there');
    assert.equal(paramsFor({ name: 'Asha', fields: {} }, map).missing, 2);
    assert.match(variableMapProblem([{ source: 'name' }], 2), /2 variables/);
    assert.equal(variableMapProblem(map, 3), null);
  });

  test('sending hours, batch size and cost are code\'s', () => {
    assert.equal(withinSendingHours(NOON_IST), true);
    assert.equal(withinSendingHours(NIGHT_IST), false, '23:00 in India');
    assert.equal(batchSize({ sentToday: 0, dailyLimit: 1000 }), 60);
    assert.equal(batchSize({ sentToday: 980, dailyLimit: 1000 }), 20);
    assert.equal(batchSize({ sentToday: 1000, dailyLimit: 1000 }), 0);
    assert.deepEqual(estimateCost({ channel: 'whatsapp', category: 'MARKETING', recipients: 1500 }, { dailyLimit: 1000 }), { perMessage: 0.88, costInr: 1320, days: 2 });
    assert.equal(estimateCost({ channel: 'whatsapp', category: 'UTILITY', recipients: 100 }).costInr, 11.5);
  });

  test('the approval is bound to what was approved', () => {
    const base = { channel: 'whatsapp', templateName: 'call_details', variableMap: [{ source: 'name' }], audience: { source: 'list', list: '9812345678' }, consentNote: 'They asked on our site.' };
    assert.equal(campaignHash(base), campaignHash({ ...base }));
    assert.notEqual(campaignHash(base), campaignHash({ ...base, audience: { source: 'list', list: '9812345679' } }));
  });

  test('approving needs approve; the sending task starts off, the learning task (free) starts daily', () => {
    assert.equal(levelFor('POST', '/api/sites/s1/messaging/campaigns/c1/approve'), 'approve');
    assert.equal(levelFor('POST', '/api/sites/s1/messaging/journeys/j1/resume'), 'approve');
    assert.equal(levelFor('POST', '/api/sites/s1/messaging/campaigns/c1/pause'), 'write');
    assert.equal(levelFor('POST', '/api/sites/s1/messaging/learning/f1/accept'), 'manage');
    assert.equal(taskById('campaigns').recommended, 'off');
    assert.equal(taskById('messaginglearn').recommended, 'daily');
  });
});

describe('journey and learning rules', () => {
  test('triggers and steps are checked', () => {
    assert.match(cleanTrigger({ type: 'outcome' }).error, /which call outcomes/);
    assert.deepEqual(cleanTrigger({ type: 'enquiry', sources: ['form', 'nonsense'] }).trigger, { type: 'enquiry', sources: ['form'] });
    assert.match(cleanSteps([]).error, /at least one step/);
    assert.match(cleanSteps([{ templateName: 'a' }, { templateName: 'b', delayHours: 2 }]).error, /at least 12 hours/);
    assert.equal(cleanSteps(Array.from({ length: 6 }, (_, i) => ({ templateName: 't', delayHours: i ? 24 : 0 }))).error, 'At most 5 steps: more reads as spam.');
  });

  test('only events after the journey was switched on bring people in, each number once', () => {
    const since = '2026-10-27T00:00:00Z';
    const calls = [
      { phone: '9812345678', name: 'Old', status: 'missed', createdAt: '2026-10-20T10:00:00Z', updatedAt: '2026-10-20T11:00:00Z' },
      { phone: '9812345679', name: 'New', status: 'missed', createdAt: '2026-10-27T10:00:00Z', updatedAt: '2026-10-27T11:00:00Z' },
      { phone: '9812345679', name: 'New again', status: 'missed', createdAt: '2026-10-27T12:00:00Z', updatedAt: '2026-10-27T13:00:00Z' },
      { phone: '9812345670', name: 'Answered', status: 'completed', outcome: 'interested', createdAt: '2026-10-27T10:00:00Z', updatedAt: '2026-10-27T11:00:00Z' },
      { phone: '9812345671', source: 'test', status: 'missed', createdAt: '2026-10-27T10:00:00Z' },
    ];
    assert.deepEqual(eventsToEnrol({ type: 'missed' }, calls, { since }).map((row) => row.name), ['New']);
    assert.deepEqual(eventsToEnrol({ type: 'outcome', outcomes: ['interested'] }, calls, { since }).map((row) => row.name), ['Answered']);
  });

  test('a journey stops on a reply, a call where they spoke with us or said no, or an opt-out', () => {
    const enrolment = { createdAt: '2026-10-27T10:00:00Z' };
    assert.equal(stopReason(enrolment, {}), null);
    assert.equal(stopReason(enrolment, { optedOut: true }), 'opted out');
    assert.equal(stopReason(enrolment, { inbound: [{ createdAt: '2026-10-27T12:00:00Z' }] }), 'replied');
    assert.equal(stopReason(enrolment, { inbound: [{ createdAt: '2026-10-26T12:00:00Z' }] }), null, 'a message from before does not count');
    assert.equal(stopReason(enrolment, { calls: [{ status: 'completed', outcome: 'callback', updatedAt: '2026-10-28T10:00:00Z' }] }), 'spoke with us');
    assert.equal(stopReason(enrolment, { calls: [{ status: 'completed', outcome: 'not_interested', updatedAt: '2026-10-28T10:00:00Z' }] }), 'said no on a call');
  });

  test('the learning loop measures replies within 48 hours, by template and by hour, and proposes only on a clear gap', () => {
    const outbound = [];
    const inbound = [];
    const at = (hourIst, i) => new Date(Date.UTC(2026, 9, 1 + (i % 25), hourIst - 5, 30)).toISOString();
    for (let i = 0; i < 40; i += 1) {
      // "good" at 10:00 IST: half reply; "weak" at 18:00 IST: none reply
      outbound.push({ direction: 'outbound', channel: 'whatsapp', template: 'good', status: 'read', number: `9190000${String(i).padStart(5, '0')}`, createdAt: at(10, i), purpose: 'campaign' });
      if (i % 2 === 0) inbound.push({ number: `9190000${String(i).padStart(5, '0')}`, createdAt: new Date(new Date(at(10, i)).getTime() + 3600_000).toISOString() });
      outbound.push({ direction: 'outbound', channel: 'whatsapp', template: 'weak', status: 'delivered', number: `9180000${String(i).padStart(5, '0')}`, createdAt: at(18, i), purpose: 'campaign' });
    }
    outbound.push({ direction: 'outbound', channel: 'whatsapp', template: 'advisor_call_alert', status: 'read', number: '919999999999', createdAt: at(12, 1), purpose: 'advisor-alert' });
    const stats = measure(outbound, inbound);
    assert.equal(stats.overall.sent, 80, 'advisor alerts are left out');
    assert.equal(stats.templates['whatsapp:good'].replyRate, 0.5);
    assert.equal(stats.blocks['10'].sent, 40);
    const found = findingsFrom(stats);
    const weak = found.find((finding) => finding.subject === 'weak');
    assert.equal(weak.proposal.action, 'draft-template');
    const hours = found.find((finding) => finding.kind === 'hours');
    assert.deepEqual(hours.proposal, { action: 'set-hours', value: { from: 10, to: 12 } });
    assert.deepEqual(findingsFrom(measure(outbound.slice(0, 10), inbound)), [], 'too few messages: nothing to say');
  });
});

describe('campaigns, journeys and learning against a stand-in MSG91', () => {
  const realFetch = globalThis.fetch;
  const saved = { vault: config.vault.key, provider: config.ai.provider };
  const seen = [];
  let site;

  before(async () => {
    _resetMessaging();
    _resetCalling();
    _clearTemplateCache();
    config.vault.key = randomBytes(32).toString('base64');
    config.ai.provider = 'none-in-tests';
    _resetVaultKey();
    globalThis.fetch = async (url, init) => {
      if (!String(url).includes('msg91.com')) return realFetch(url, init);
      if (String(url).includes('get-template-client')) {
        return new Response(JSON.stringify({ data: [{ name: 'call_details', language: 'en', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'BODY', text: 'Hi {{1}}, details about {{2}} from Acme.' }] }] }), { status: 200 });
      }
      seen.push(init.body ? JSON.parse(init.body) : null);
      return new Response(JSON.stringify({ status: 'success', hasError: false, data: { request_id: `req-${seen.length}` } }), { status: 200 });
    };
    site = await siteStore.create({ domain: `campaigns-${Date.now()}.example.com`, name: 'Acme', categories: [], competitors: [] });
    await saveMessaging(site, { authkey: 'AbCdEf1234567890xyz', whatsappNumber: '917758832655' }, null);
  });

  after(() => {
    globalThis.fetch = realFetch;
    config.vault.key = saved.vault;
    config.ai.provider = saved.provider;
    _resetVaultKey();
  });

  const tester = { type: 'user', username: 'tester' };
  let campaignId;

  test('a campaign is made from an approved template; previewing shows who and what it costs', async () => {
    await assert.rejects(createCampaign(site, { name: 'X', templateName: 'not_there', audience: { source: 'list', list: '9812345678' } }, tester), /not an approved WhatsApp template/);
    await setOptOut(site, '9812345672', true, tester);
    const campaign = await createCampaign(
      site,
      { name: 'Plan details', templateName: 'call_details', variableMap: [{ source: 'name' }, { source: 'text', value: 'our pet plans' }], audience: { source: 'list', list: 'name,phone\nRahul Kumar,9812345670\nAsha,9812345671\nOpted,9812345672\nRahul dup,9812345670' }, consentNote: 'They asked for details on our website.' },
      tester,
    );
    campaignId = campaign.id;
    assert.equal(campaign.variableCount, 2);
    const { estimate, sample } = await previewCampaign(site, campaignId);
    assert.equal(estimate.recipients, 2);
    assert.deepEqual(estimate.excluded, { invalid: 0, duplicate: 1, optedOut: 1, missingValue: 0 });
    assert.equal(estimate.costInr, 0.23);
    assert.deepEqual(sample[0].params, ['Rahul', 'our pet plans']);
  });

  test('approving needs the consent confirmed, freezes the audience, and nothing goes outside sending hours', async () => {
    await assert.rejects(approveCampaign(site, campaignId, {}, tester), /consent/);
    const approved = await approveCampaign(site, campaignId, { consentConfirmed: true }, tester);
    assert.equal(approved.status, 'sending');
    assert.equal((await messagingStore.recipients.find({ siteId: site.id, campaignId })).length, 2);
    await assert.rejects(updateCampaign(site, campaignId, { name: 'Changed' }, tester), /has started/);
    const night = await runCampaigns(site, { now: NIGHT_IST });
    assert.match(night.skip, /outside sending hours/);
    assert.equal(seen.length, 0);
  });

  test('the scheduler sends each person once, and the report counts what happened', async () => {
    const result = await runCampaigns(site, { now: NOON_IST });
    assert.match(result, /"Plan details": 2 sent/);
    assert.equal(seen.length, 2);
    assert.deepEqual(seen.map((body) => body.payload.template.to_and_components[0].to[0]).sort(), ['919812345670', '919812345671']);
    assert.deepEqual(seen[0].payload.template.to_and_components[0].components.body_2, { type: 'text', value: 'our pet plans' });
    // Run again: nobody gets it twice, and the campaign finishes
    await runCampaigns(site, { now: NOON_IST });
    assert.equal(seen.length, 2);
    const { campaign, counts, report } = await getCampaign(site, campaignId);
    assert.equal(campaign.status, 'done');
    assert.deepEqual(counts, { sent: 2 });
    assert.equal(report.sent, 2);
    assert.equal(report.costInr, 0.23);
    const { recipients } = await listRecipients(site, campaignId);
    assert.match(recipients[0].number, /^9198xxxxxx\d\d$/, 'numbers are masked');
  });

  test('pausing, resuming and cancelling: a cancelled campaign skips who was left', async () => {
    const campaign = await createCampaign(site, { name: 'Second', templateName: 'call_details', variableMap: [{ source: 'name' }, { source: 'text', value: 'plans' }], audience: { source: 'list', list: '9812345673\n9812345674' }, consentNote: 'Customers who asked.' }, tester);
    await approveCampaign(site, campaign.id, { consentConfirmed: true }, tester);
    await pauseCampaign(site, campaign.id, tester);
    assert.match((await runCampaigns(site, { now: NOON_IST })).skip, /no campaign is sending/);
    await resumeCampaign(site, campaign.id, tester);
    await cancelCampaign(site, campaign.id, tester);
    const { counts } = await getCampaign(site, campaign.id);
    assert.deepEqual(counts, { skipped: 2 });
  });

  test('a journey brings in new missed calls, sends its steps on time and stops when the person replies', async () => {
    const journey = await createJourney(
      site,
      {
        name: 'After a missed call',
        trigger: { type: 'missed' },
        steps: [
          { delayHours: 0, templateName: 'call_details', variableMap: [{ source: 'name' }, { source: 'text', value: 'your enquiry' }] },
          { delayHours: 24, templateName: 'call_details', variableMap: [{ source: 'name' }, { source: 'text', value: 'our plans' }] },
        ],
        consentNote: 'They sent an enquiry.',
      },
      tester,
    );
    await callingStore.calls.insert({ siteId: site.id, phone: '9812345675', name: 'Before', status: 'missed', attempts: [] });
    await approveJourney(site, journey.id, { consentConfirmed: true }, tester);
    // Calls after the journey was switched on
    await new Promise((resolve) => setTimeout(resolve, 5));
    await callingStore.calls.insert({ siteId: site.id, phone: '9812345676', name: 'Meera Shah', status: 'missed', attempts: [] });
    await callingStore.calls.insert({ siteId: site.id, phone: '9812345677', name: 'Ravi', status: 'missed', attempts: [] });

    seen.length = 0;
    const first = await runJourneys(site, { now: new Date(Date.now() + 60_000) });
    assert.match(first, /2 joined/);
    assert.match(first, /2 steps sent/);
    assert.equal(seen.length, 2);
    assert.deepEqual(seen.find((body) => body.payload.template.to_and_components[0].to[0] === '919812345676').payload.template.to_and_components[0].components.body_1, { type: 'text', value: 'Meera' });

    // Ravi replies; a day later only Meera gets step 2
    await messagingStore.messages.insert({ siteId: site.id, channel: 'whatsapp', direction: 'inbound', number: '919812345677', body: 'ok', status: 'received' });
    seen.length = 0;
    const later = new Date(Date.now() + 25 * 3600_000);
    const NOON_LATER = new Date(Date.UTC(later.getUTCFullYear(), later.getUTCMonth(), later.getUTCDate(), 6, 30));
    const second = await runJourneys(site, { now: NOON_LATER > later ? NOON_LATER : new Date(NOON_LATER.getTime() + 24 * 3600_000) });
    assert.match(second, /1 step sent, 1 stopped/);
    assert.equal(seen.length, 1);
    const { journeys } = await listJourneys(site);
    assert.deepEqual(journeys[0].counts, { done: 1, stopped: 1 });
    assert.deepEqual(journeys[0].stops, { replied: 1 });

    await pauseJourney(site, journey.id, tester);
    const edited = await updateJourney(site, journey.id, { name: 'Renamed' }, tester);
    assert.equal(edited.status, 'draft', 'a change needs approving again');
  });

  test('learning: too few messages is a skip; with enough, a proposal changes the sending hours when accepted', async () => {
    assert.match((await runMessagingLearning(site)).skip, /fewer than 30/);
    for (let i = 0; i < 40; i += 1) {
      const number = `9197000${String(i).padStart(5, '0')}`;
      const morning = new Date(Date.UTC(2026, 9, 1 + (i % 25), 5, 0)).toISOString();
      const evening = new Date(Date.UTC(2026, 9, 1 + (i % 25), 13, 0)).toISOString();
      await messagingStore.messages.insert({ siteId: site.id, channel: 'whatsapp', direction: 'outbound', template: 'call_details', status: 'read', number, purpose: 'campaign', createdAt: morning });
      if (i % 2 === 0) await messagingStore.messages.insert({ siteId: site.id, channel: 'whatsapp', direction: 'inbound', number, status: 'received', createdAt: new Date(new Date(morning).getTime() + 3600_000).toISOString() });
      await messagingStore.messages.insert({ siteId: site.id, channel: 'whatsapp', direction: 'outbound', template: 'call_details', status: 'delivered', number: `9196000${String(i).padStart(5, '0')}`, purpose: 'campaign', createdAt: evening });
    }
    const result = await runMessagingLearning(site);
    assert.match(result.text, /finding/);
    const { open } = await getLearning(site);
    const hours = open.find((finding) => finding.kind === 'hours');
    assert.equal(hours.proposal.action, 'set-hours');
    await decideFinding(site, hours.id, { accept: true }, tester);
    const [row] = await messagingStore.settings.find({ siteId: site.id });
    assert.deepEqual(row.settings.sendingHours, hours.proposal.value);
    // Run again: the decided proposal is not asked again
    await runMessagingLearning(site);
    assert.equal((await getLearning(site)).open.filter((finding) => finding.kind === 'hours').length, 0);
  });
});
