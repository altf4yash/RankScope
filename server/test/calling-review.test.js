import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { getProfile, saveProfile } from '../src/services/calling/index.js';
import { callsToReview, cleanFindings, decideSuggestion, listSuggestions, mergeProof, runReview, sameProblem } from '../src/services/calling/review.js';
import { _resetCalling, callingStore } from '../src/store/callingStore.js';
import { siteStore } from '../src/store/siteStore.js';

/** The call review agent: it reads answered calls and proposes fixes; code checks every finding; a person decides. */

const NOW = new Date('2026-10-19T12:00:00Z');
const VET = {
  id: 'vet-clinic-partnership',
  name: 'Vet clinic partnership',
  audience: 'Vet clinics',
  opening: 'We would like to partner with your clinic.',
  brief: 'We compare pet insurance plans from partner insurers. Ask for a short follow-up call with our team. Do not mention any fee.',
};
const transcript = [
  { role: 'agent', text: 'Hi Dr Yash, this is Sakina from TommyAndFurry.' },
  { role: 'customer', text: 'थोड़ा सा आप इसके बारे में बताइए।' },
  { role: 'agent', text: 'मैं आपको गलत जानकारी नहीं देना चाहती।' },
  { role: 'customer', text: 'वेट इंश्योरेंस क्या रहता है?' },
  { role: 'agent', text: 'पेट insurance आपके डॉग के इलाज का खर्च उठाता है।' },
];
const call = { id: 'call-1', name: 'Dr Yash', status: 'completed', createdAt: '2026-10-19T10:00:00Z', transcript, context: { purpose: VET.id } };

describe('calling review: which calls are read', () => {
  test('answered, not yet read, recent and with the person speaking', () => {
    const calls = [
      call,
      { ...call, id: 'read', reviewedAt: '2026-10-19T11:00:00Z' },
      { ...call, id: 'old', createdAt: '2026-09-01T10:00:00Z' },
      { ...call, id: 'missed', status: 'missed' },
      { ...call, id: 'silent', transcript: [{ role: 'agent', text: 'Hello?' }, { role: 'agent', text: 'Hello?' }, { role: 'agent', text: 'Bye.' }] },
    ];
    assert.deepEqual(callsToReview(calls, NOW).map((c) => c.id), ['call-1']);
    // Calls every hour: two days' worth (48) is more than one run reads
    const many = Array.from({ length: 48 }, (_, i) => ({ ...call, id: `c${i}`, createdAt: new Date(Date.parse('2026-10-17T12:00:00Z') + i * 3_600_000).toISOString() }));
    const picked = callsToReview(many, NOW).map((c) => c.id);
    assert.equal(picked.length, 40, 'up to 40 a run, 8 to an AI call');
    assert.deepEqual([picked[0], picked.at(-1)], ['c8', 'c47'], 'the newest, in the order they happened');
  });

  test('the same problem said twice is recognised', () => {
    assert.equal(sameProblem('Fallback line used when the brief had the answer', 'Used the fallback line although the brief had an answer'), true);
    assert.equal(sameProblem('Fallback line used when the brief had the answer', 'Spoke to the vet as a pet owner'), false);
  });
});

describe('calling review: every finding is checked by code', () => {
  const calls = new Map([['c1', call]]);
  const profile = { purposes: [VET] };
  const finding = (patch) => ({ kind: 'muktam', purposeId: '', title: 'Fallback line used when the brief had the answer', problem: 'Asked to explain more, it said the fallback line.', evidence: [{ call: 'c1', lines: [2, 3] }], newBrief: '', where: 'section B (purpose calls)', text: 'When asked to explain more, explain the brief again in simple words.', ...patch });

  test('evidence is copied from the stored transcript; a finding with no real line is dropped', () => {
    const [kept] = cleanFindings([finding({})], { calls, profile });
    assert.deepEqual(kept.evidence, [{ callId: 'call-1', name: 'Dr Yash', at: call.createdAt, lines: [{ n: 2, role: 'customer', text: transcript[1].text }, { n: 3, role: 'agent', text: transcript[2].text }] }]);
    assert.deepEqual(kept.change, { where: 'section B (purpose calls)', text: 'When asked to explain more, explain the brief again in simple words.', seen: 1 });
    assert.equal(cleanFindings([finding({ evidence: [{ call: 'c9', lines: [2] }] })], { calls, profile }).length, 0, 'a call it never saw');
    assert.equal(cleanFindings([finding({ evidence: [{ call: 'c1', lines: [40] }] })], { calls, profile }).length, 0, 'a line that does not exist');
  });

  test('a new brief must pass the purpose checks and may not add a figure', () => {
    const better = `${VET.brief} If they ask what pet insurance is, say it pays a pet owner's vet bills; speak of "your clients' pets".`;
    const [ok] = cleanFindings([finding({ kind: 'brief', purposeId: VET.id, newBrief: better })], { calls, profile });
    assert.deepEqual(ok.change, { before: VET.brief, after: better, seen: 1 });
    assert.equal(ok.target, VET.id);
    assert.equal(cleanFindings([finding({ kind: 'brief', purposeId: VET.id, newBrief: `${VET.brief} Clinics get 10% of each policy.` })], { calls, profile }).length, 0, 'an invented commission');
    assert.equal(cleanFindings([finding({ kind: 'brief', purposeId: 'gone', newBrief: better })], { calls, profile }).length, 0, 'a purpose that does not exist');
    assert.equal(cleanFindings([finding({ kind: 'brief', purposeId: VET.id, newBrief: VET.brief })], { calls, profile }).length, 0, 'no change at all');
  });

  test('still open: the new proof is added to the open one, which counts the calls', () => {
    const open = { id: 'open-1', kind: 'muktam', title: 'Used the fallback line although the brief had an answer', problem: '', status: 'open', evidence: [{ callId: 'old-1', lines: [] }, { callId: 'old-2', lines: [] }], change: { where: 'section B', text: 'Explain again.', seen: 2 } };
    const [merged] = cleanFindings([finding({})], { calls, profile, existing: [open] });
    assert.equal(merged.mergeInto, 'open-1');
    const patch = mergeProof(open, merged);
    assert.equal(patch.change.seen, 3, 'seen in 3 calls now');
    assert.equal(patch.change.text, 'Explain again.', "the open rule's own wording is kept");
    assert.equal(patch.evidence[0].callId, 'call-1', 'the newest proof first');
  });

  test('one problem raised as both a brief and a Muktam rule keeps only the brief, and a rule goes onto an open brief', () => {
    const better = `${VET.brief} If asked what pet insurance is, speak of "your clients' pets", not the vet's own.`;
    const both = [
      finding({ kind: 'muktam', title: 'Talks to the vet clinic as if a pet owner', problem: 'Explained cover as if the vet owned the dog.' }),
      finding({ kind: 'brief', purposeId: VET.id, newBrief: better, title: 'Talks to the vet clinic as if pet owner', problem: 'Explained cover as if the vet owned the dog.' }),
    ];
    assert.deepEqual(cleanFindings(both, { calls, profile }).map((item) => item.kind), ['brief']);
    const openBrief = { id: 'brief-1', kind: 'brief', target: VET.id, title: 'Talks to the vet clinic as if pet owner', problem: '', status: 'open', evidence: [], change: { before: VET.brief, after: better, seen: 1 } };
    const [onto] = cleanFindings([both[0]], { calls, profile, existing: [openBrief] });
    assert.equal(onto.mergeInto, 'brief-1');
    assert.equal(mergeProof(openBrief, onto).change.after, better, "the brief's own rewrite is kept");
  });

  test('dismissed: quiet for a week, then raised again only from calls made after the dismissal', () => {
    const dismissed = (decidedAt) => [{ kind: 'muktam', title: 'Used the fallback line although the brief had an answer', problem: '', status: 'dismissed', decidedAt }];
    // Dismissed yesterday: quiet, whatever the calls show
    assert.equal(cleanFindings([finding({})], { calls, profile, existing: dismissed('2026-10-18T09:00:00Z'), now: NOW }).length, 0);
    // Dismissed 9 days ago and still happening in a call since: it comes back, marked as dismissed before
    const [back] = cleanFindings([finding({})], { calls, profile, existing: dismissed('2026-10-10T09:00:00Z'), now: NOW });
    assert.equal(back.change.recurring.status, 'dismissed');
    // Dismissed 9 days ago, but the only proof is older than that: nothing
    const oldCall = { ...call, id: 'old', createdAt: '2026-10-05T10:00:00Z' };
    assert.equal(cleanFindings([finding({})], { calls: new Map([['c1', oldCall]]), profile, existing: dismissed('2026-10-10T09:00:00Z'), now: NOW }).length, 0);
  });

  test('fixed: raised again only when a call made after the fix shows it, with only that later proof', () => {
    const fixed = (decidedAt, status = 'done') => [{ kind: 'muktam', title: 'Used the fallback line although the brief had an answer', problem: '', status, decidedAt }];
    // The call (10:00) came before the fix (11:00): already fixed, nothing new
    assert.equal(cleanFindings([finding({})], { calls, profile, existing: fixed('2026-10-19T11:00:00Z') }).length, 0);
    // A call after the fix (fix at 09:00) shows it again: the fix did not work
    const [again] = cleanFindings([finding({})], { calls, profile, existing: fixed('2026-10-19T09:00:00Z') });
    assert.deepEqual(again.change.recurring, { since: '2026-10-19T09:00:00Z', title: 'Used the fallback line although the brief had an answer', status: 'done' });
    assert.equal(again.evidence.length, 1);
    // Only the proof from after the fix is kept
    const early = { ...call, id: 'call-0', createdAt: '2026-10-19T08:00:00Z' };
    const both = new Map([['c1', call], ['c2', early]]);
    const [later] = cleanFindings([finding({ evidence: [{ call: 'c1', lines: [3] }, { call: 'c2', lines: [3] }] })], { calls: both, profile, existing: fixed('2026-10-19T09:00:00Z') });
    assert.deepEqual(later.evidence.map((item) => item.callId), ['call-1']);
    // An accepted brief that did not hold comes back the same way
    const briefFix = [{ kind: 'brief', target: VET.id, title: 'Fallback line used when the brief had the answer', problem: 'Asked to explain more, it said the fallback line.', status: 'accepted', decidedAt: '2026-10-19T09:00:00Z' }];
    const better = `${VET.brief} If asked to explain, repeat the points simply.`;
    const [brief] = cleanFindings([finding({ kind: 'brief', purposeId: VET.id, newBrief: better })], { calls, profile, existing: briefFix });
    assert.equal(brief.change.recurring.status, 'accepted');
  });
});

describe('calling review: a person decides', () => {
  let site;
  const savedProvider = config.ai.provider;

  before(async () => {
    _resetCalling();
    // A test must never spend: the AI is pinned off
    config.ai.provider = 'none-in-tests';
    site = await siteStore.create({ domain: `review-${Date.now()}.example.com`, name: 'Acme', categories: [], competitors: [] });
    await saveProfile(site, { purposes: [VET] }, null);
  });

  after(() => {
    config.ai.provider = savedProvider;
  });

  test('without an AI provider a review is refused and nothing is spent', async () => {
    await assert.rejects(runReview(site), (error) => error.status === 503);
  });

  test('accepting a brief saves it into the purpose, once', async () => {
    const after = `${VET.brief} If they ask what pet insurance is, explain it simply.`;
    const suggestion = await callingStore.suggestions.insert({ siteId: site.id, kind: 'brief', target: VET.id, title: 'Explain pet insurance to the clinic', problem: 'p', evidence: [], change: { before: VET.brief, after }, status: 'open' });
    const decided = await decideSuggestion(site, suggestion.id, 'accept', { username: 'admin' });
    assert.equal(decided.status, 'accepted');
    assert.equal(decided.decidedBy, 'admin');
    assert.equal((await getProfile(site)).purposes[0].brief, after);
    await assert.rejects(decideSuggestion(site, suggestion.id, 'accept', null), (error) => error.status === 409, 'already accepted');
  });

  test('a brief edited since the suggestion is not overwritten', async () => {
    const stale = await callingStore.suggestions.insert({ siteId: site.id, kind: 'brief', target: VET.id, title: 'Older idea', problem: 'p', evidence: [], change: { before: VET.brief, after: `${VET.brief} More.` }, status: 'open' });
    await assert.rejects(decideSuggestion(site, stale.id, 'accept', null), (error) => error.status === 409 && /edited after/.test(error.message));
  });

  test('a Muktam rule is copied and marked done, never accepted; the list puts open ones first', async () => {
    const rule = await callingStore.suggestions.insert({ siteId: site.id, kind: 'muktam', target: null, title: 'Explain instead of the fallback line', problem: 'p', evidence: [], change: { where: 'section B', text: 'Explain the brief again.' }, status: 'open' });
    await assert.rejects(decideSuggestion(site, rule.id, 'accept', null), (error) => error.status === 400);
    const list = await listSuggestions(site);
    assert.equal(list[0].status, 'open');
    assert.equal((await decideSuggestion(site, rule.id, 'done', null)).status, 'done');
    await assert.rejects(decideSuggestion(site, rule.id, 'remove', null), (error) => error.status === 409 || error.status === 400);
  });
});
