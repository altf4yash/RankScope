import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, test } from 'node:test';
import { listEvents } from '../src/services/audit/index.js';
import { brandDigest, DIGEST_MAX_CHARS } from '../src/services/marketing/brand/context.js';
import { getBrand, saveFact, updateProfile } from '../src/services/marketing/brand/index.js';
import {
  completeness,
  emptyProfile,
  FACT_KEY,
  parseFactInput,
  parseOfferingInput,
  parsePersonaInput,
  parseProfilePatch,
} from '../src/services/marketing/brand/profile.js';
import { cleanSuggestion, markupSuggestion } from '../src/services/marketing/brand/suggest.js';

/** Marketing agent, phase 1: brand intelligence. */

const site = (overrides = {}) => ({
  id: randomUUID(),
  domain: 'example.com',
  name: 'Acme Cover',
  industry: 'Insurance broker',
  audience: 'Families in India',
  categories: ['Pet', 'Motor'],
  ...overrides,
});

const actor = { type: 'user', id: 'u1', username: 'dev2', name: 'dev2' };

describe('brand profile validation', () => {
  test('a patch keeps only the fields sent, normalised', () => {
    const patch = parseProfilePatch({
      summary: '  We compare insurance.  ',
      voice: { tone: 'Friendly', traits: 'warm, plain, warm', bannedTerms: ['guaranteed', 'Guaranteed'] },
      contentPreferences: { platforms: ['instagram', 'linkedin'], hashtags: '#petcare #PetCare dogs' },
    });
    assert.deepEqual(Object.keys(patch).sort(), ['contentPreferences', 'summary', 'voice']);
    assert.equal(patch.summary, 'We compare insurance.');
    assert.equal(patch.voice.tone, 'friendly');
    assert.deepEqual(patch.voice.traits, ['warm', 'plain']);
    assert.deepEqual(patch.voice.bannedTerms, ['guaranteed']);
    assert.deepEqual(patch.contentPreferences.hashtags, ['petcare', 'dogs']);
  });

  test('rejects what the agents could not use, naming the field', () => {
    assert.throws(() => parseProfilePatch({}), /Nothing to update/);
    assert.throws(() => parseProfilePatch({ voice: { tone: 'sarcastic' } }), /voice.tone/);
    assert.throws(() => parseProfilePatch({ contentPreferences: { platforms: ['myspace'] } }), /platforms/);
    assert.throws(() => parseProfilePatch({ objectives: [{ goal: 'More leads', priority: 'urgent' }] }), /priority/);
    assert.throws(() => parseProfilePatch({ summary: 'x'.repeat(4001) }), /at most 4000/);
  });

  test('objectives without a goal are dropped, the rest get a default priority', () => {
    const { objectives } = parseProfilePatch({ objectives: [{ goal: 'Grow pet leads', metric: 'leads' }, { goal: ' ' }] });
    assert.deepEqual(objectives, [{ goal: 'Grow pet leads', metric: 'leads', target: null, priority: 'medium' }]);
  });

  test("an offering's category must be one the site sells, stored as the site spells it", () => {
    assert.equal(parseOfferingInput({ name: 'Dog cover', category: 'pet' }, site()).category, 'Pet');
    assert.throws(() => parseOfferingInput({ name: 'Dog cover', category: 'Travel' }, site()), /not one of this site/);
    assert.throws(() => parseOfferingInput({ category: 'Pet' }, site()), /"name" is required/);
    assert.throws(() => parseOfferingInput({ name: 'x', url: 'javascript:alert(1)' }, site()), /http\(s\) URL/);
    // A partial update only carries what was sent
    assert.deepEqual(parseOfferingInput({ active: false }, site(), { partial: true }), { active: false });
  });

  test('persona channels are platforms the system knows', () => {
    assert.deepEqual(parsePersonaInput({ name: 'New pet parent', channels: 'Instagram, youtube' }).channels, ['instagram', 'youtube']);
    assert.throws(() => parsePersonaInput({ name: 'x', channels: ['fax'] }), /channels/);
  });

  test('a fact key uses the same grammar as a generator [[token]]', () => {
    assert.ok(FACT_KEY.test('licence-number'));
    const fact = parseFactInput('Licence-Number', { label: 'IRDAI licence', value: 'CB-123', verified: true });
    assert.equal(fact.key, 'licence-number');
    assert.equal(fact.verified, true);
    assert.throws(() => parseFactInput('licence number', { label: 'x', value: 'y' }), /lowercase letters/);
    assert.throws(() => parseFactInput('phone', { label: 'Phone' }), /"value" is required/);
  });
});

describe('brand completeness', () => {
  test('an empty brand is a checklist, not a failure', () => {
    const result = completeness({ site: site({ industry: null }) });
    assert.equal(result.score, 0);
    assert.equal(result.sections.length, result.total);
    assert.ok(result.sections.every((section) => section.hint));
  });

  test('counts what is filled in', () => {
    const profile = {
      ...emptyProfile('s'),
      summary: 'We compare insurance',
      positioning: 'Advice, not a call centre',
      voice: { ...emptyProfile().voice, tone: 'friendly', do: ['Say what is not covered'] },
      objectives: [{ goal: 'Leads', priority: 'high' }],
      contentPreferences: { ...emptyProfile().contentPreferences, platforms: ['instagram'] },
      compliance: { ...emptyProfile().compliance, regulator: 'IRDAI' },
    };
    const result = completeness({ site: site(), profile, offerings: [{}], personas: [{}], facts: [{}], competitors: 3 });
    assert.equal(result.score, 100);
  });
});

describe('brand digest', () => {
  const context = (brandOverrides = {}) => ({
    site: { domain: 'example.com', name: 'Acme Cover', industry: 'Insurance broker', audience: 'Families', categories: ['Pet'] },
    brand: {
      profile: {
        ...emptyProfile('s'),
        summary: 'We compare insurance.',
        voice: { ...emptyProfile().voice, tone: 'friendly', bannedTerms: ['guaranteed'] },
        compliance: { ...emptyProfile().compliance, regulator: 'IRDAI', disclaimers: ['Insurance is the subject matter of solicitation.'] },
        brandTerms: ['acme insurance'],
      },
      offerings: [{ name: 'Dog cover', category: 'Pet', description: 'Vet bills', benefits: ['Cashless'], active: true }],
      personas: [{ name: 'New pet parent', description: null, goals: ['Peace of mind'], pains: [], objections: [] }],
      facts: [
        { key: 'licence-number', label: 'Licence', value: 'CB-123', verifiedAt: '2026-10-01T00:00:00.000Z' },
        { key: 'phone', label: 'Phone', value: '000-UNCHECKED', verifiedAt: null },
      ],
      competitors: [{ domain: 'rival.example' }],
      ...brandOverrides,
    },
    focus: { category: 'Pet' },
    audit: { available: true, scores: { overall: 70, seo: 80, aeo: 60, geo: 70 } },
    search: { available: false, reason: 'no data' },
    visibility: { available: true, citedFor: 2, questions: 20, leaders: [{ domain: 'rival.example', cited: 9 }] },
    gaps: { available: true, top: [{ title: 'Pricing page' }] },
  });

  test('carries the voice, the compliance rules and the evidence', () => {
    const digest = brandDigest(context());
    assert.match(digest, /Banned terms \(never use\): guaranteed/);
    assert.match(digest, /Compliance \(mandatory\)/);
    assert.match(digest, /Insurance is the subject matter of solicitation/);
    assert.match(digest, /cited for 2 of 20/);
    assert.match(digest, /Also known as: acme insurance/);
    assert.match(digest, /Pricing page/);
  });

  test('never repeats a fact nobody has verified', () => {
    const digest = brandDigest(context());
    assert.match(digest, /Licence: CB-123/);
    assert.doesNotMatch(digest, /000-UNCHECKED/);
  });

  test('stays inside its size budget however much is entered', () => {
    const many = Array.from({ length: 40 }, (_v, i) => ({
      name: `Offering ${i}`,
      category: null,
      description: 'd'.repeat(600),
      benefits: ['b'.repeat(200), 'c'.repeat(200)],
      active: true,
    }));
    const digest = brandDigest(context({ offerings: many }));
    assert.ok(digest.length <= DIGEST_MAX_CHARS);
  });
});

describe('brand suggestion', () => {
  test('cleans a model answer down to what the profile accepts', () => {
    const out = cleanSuggestion(
      {
        summary: '  We   compare cover. ',
        voice: { tone: 'Witty', traits: ['warm', 'Warm', 'clear'], do: [], dont: [] },
        offerings: [{ name: 'Dog cover', category: 'PET', description: '', benefits: [] }, { name: '' }],
        personas: [{ name: 'New pet parent', description: 'x', goals: ['a'], pains: [] }],
        brandTerms: ['Acme Cover', 'acme insurance'],
      },
      site(),
    );
    assert.equal(out.summary, 'We compare cover.');
    assert.equal(out.voice.tone, null, 'an unknown tone is left for a person rather than guessed');
    assert.deepEqual(out.voice.traits, ['warm', 'clear']);
    assert.deepEqual(out.offerings.map((offering) => [offering.name, offering.category]), [['Dog cover', 'Pet']]);
    assert.deepEqual(out.brandTerms, ['acme insurance'], 'the main name is not an alternative name');
  });

  test('without a model, the page description and the site categories still suggest something', () => {
    const out = markupSuggestion({ description: 'Compare pet and motor insurance.' }, site());
    assert.equal(out.summary, 'Compare pet and motor insurance.');
    assert.deepEqual(out.offerings.map((offering) => offering.name), ['Pet', 'Motor']);
  });
});

describe('brand service', () => {
  test('every save bumps the version and audits exactly what changed', async () => {
    const s = site();
    const first = await updateProfile(s, { summary: 'One' }, actor);
    const second = await updateProfile(s, { voice: { tone: 'technical' } }, actor);
    assert.equal(first.version, 1);
    assert.equal(second.version, 2);
    assert.equal(second.summary, 'One', 'a field not sent is left alone');
    assert.equal(second.updatedBy, 'dev2');

    const events = await listEvents({ siteId: s.id });
    const latest = events.find((event) => event.details?.version === 2);
    assert.deepEqual(latest.details.changes.map((change) => change.field), ['voice']);
    assert.equal(latest.actorName, 'dev2');
  });

  test('changing a verified fact makes it unverified again', async () => {
    const s = site();
    const verified = await saveFact(s, 'licence-number', { label: 'Licence', value: 'CB-1', verified: true }, actor);
    assert.equal(verified.verifiedBy, 'dev2');
    const relabelled = await saveFact(s, 'licence-number', { label: 'IRDAI licence', value: 'CB-1' }, actor);
    assert.ok(relabelled.verifiedAt, 'a new label keeps the verification');
    const changed = await saveFact(s, 'licence-number', { label: 'IRDAI licence', value: 'CB-2' }, actor);
    assert.equal(changed.verifiedAt, null);
    assert.equal(changed.verifiedBy, null);
  });

  test('a brand that was never saved reads as an empty profile', async () => {
    const brand = await getBrand(site());
    assert.equal(brand.profile.version, 0);
    assert.deepEqual(brand.offerings, []);
    assert.ok(brand.completeness.total > 0);
  });
});
