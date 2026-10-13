import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { ACTIONS, actionCatalogue, HIDDEN_TASKS, pieceToRemove, runAction } from '../src/services/assistant/actions.js';
import { chooseLookups, cleanAnswer, reportDays } from '../src/services/assistant/prompt.js';
import { runAssistantTool } from '../src/services/assistant/tools.js';
import { buildAgentReport } from '../src/services/report/index.js';
import { automationStore } from '../src/store/automationStore.js';
import { contentStore } from '../src/store/contentStore.js';
import { planningStore } from '../src/store/planningStore.js';

/** The assistant's actions added for the demo: plan, accept, write, delete, automation, and the report for any period. */

const site = { id: randomUUID(), domain: 'scout-actions.example.com', name: 'Scout Co', categories: [] };
const admin = { type: 'user', username: 'boss', name: 'Boss', role: 'admin' };
const editor = { type: 'user', username: 'ed', name: 'Ed', role: 'editor' };

describe('Coffee (the assistant): the report for any period', () => {
  test('the question says the period: the last 24 hours, the month, else the week', () => {
    assert.equal(reportDays('What did you do in the last 24 hours?'), 1);
    assert.equal(reportDays('anything today?'), 1);
    assert.equal(reportDays('How did this month go?'), 30);
    assert.equal(reportDays('Give me the report'), 7);
    assert.ok(chooseLookups('Any alerts or notifications for me?').includes('agent_report'));
    assert.ok(chooseLookups('what do I have to do today').includes('agent_report'));
  });

  test('the agent report takes any period from 1 to 90 days', async () => {
    assert.equal((await buildAgentReport(site, { days: 1 })).days, 1);
    assert.equal((await buildAgentReport(site, { days: 500 })).days, 90);
    assert.equal((await buildAgentReport(site, { days: 'x' })).days, 7);
    assert.equal((await runAssistantTool(site, 'agent_report', { days: 1 })).days, 1);
  });
});

describe('Coffee (the assistant): what the cards say', () => {
  test('a delete is marked destructive, automation needs an admin, the rest an editor', () => {
    const answer = cleanAnswer(
      {
        answer: 'Done',
        actions: [
          { type: 'remove_content', params: JSON.stringify({ contentId: 'c1', title: 'Old page' }), why: '' },
          { type: 'set_automation', params: JSON.stringify({ taskId: 'gsc', frequency: 'daily' }), why: '' },
          { type: 'plan_week', params: '{}', why: '' },
        ],
      },
      { fields: [], siteId: site.id, toolIds: [], known: '' },
    );
    assert.deepEqual(
      answer.actions.map((action) => [action.type, action.destructive, action.needs]),
      [
        ['remove_content', true, 'write'],
        ['set_automation', false, 'admin'],
        ['plan_week', false, 'write'],
      ],
    );
    for (const name of ['plan_week', 'accept_plan', 'write_content', 'remove_content', 'set_automation']) assert.ok(actionCatalogue().includes(name), name);
  });
});

describe('Coffee (the assistant): deleting a piece never guesses', () => {
  before(async () => {
    const base = { siteId: site.id, format: 'post', body: {}, text: 'x', media: [], hashtags: [], quality: { passed: true }, status: 'draft', version: 1 };
    await contentStore.items.insert({ ...base, platform: 'website', format: 'page', title: 'Compare Dog Insurance Plans Before You Buy' });
    await contentStore.items.insert({ ...base, platform: 'instagram', title: 'What does dog insurance cover in India?' });
    await contentStore.items.insert({ ...base, platform: 'linkedin', title: 'What does dog insurance cover in India?' });
  });

  test('found by its title, even typed loosely', async () => {
    const piece = await pieceToRemove(site, { title: 'compare dog insurance plans before you buy' });
    assert.equal(piece.platform, 'website');
  });

  test('two pieces with that title: it asks which, naming both', async () => {
    await assert.rejects(pieceToRemove(site, { title: 'What does dog insurance cover in India?' }), /2 pieces match(?=[\s\S]*instagram)(?=[\s\S]*linkedin)/);
    assert.equal((await pieceToRemove(site, { title: 'What does dog insurance cover in India?', platform: 'linkedin' })).platform, 'linkedin');
  });

  test('nothing by that name is refused, and a confirmed delete removes the piece', async () => {
    await assert.rejects(pieceToRemove(site, { title: 'No such thing' }), /No content piece/);
    const result = await runAction(site, 'remove_content', { title: 'Compare Dog Insurance Plans Before You Buy' }, editor);
    assert.match(result.message, /Deleted "Compare Dog Insurance Plans Before You Buy"/);
    await assert.rejects(pieceToRemove(site, { title: 'Compare Dog Insurance Plans Before You Buy' }), /No content piece/);
  });
});

describe('Coffee (the assistant): automation and plans', () => {
  const mode = config.identity.mode;
  before(() => {
    config.identity.mode = 'app';
  });
  after(() => {
    config.identity.mode = mode;
  });

  test('only an admin changes what runs on its own; a frequency the task does not have is refused', async () => {
    await assert.rejects(runAction(site, 'set_automation', { taskId: 'crawl', frequency: 'daily' }, editor), /cannot do that/);
    await runAction(site, 'set_automation', { taskId: 'crawl', frequency: 'daily' }, admin);
    assert.equal((await automationStore.get(site.id)).schedules.crawl, 'daily');
    await assert.rejects(runAction(site, 'set_automation', { taskId: 'crawl', frequency: 'continuous' }, admin), /can be off, daily, weekly, monthly/);
    await runAction(site, 'set_automation', { paused: true }, admin);
    assert.equal((await automationStore.get(site.id)).paused, true);
  });

  test('a hidden feature\'s task is neither listed nor changed', async () => {
    assert.ok(HIDDEN_TASKS.includes('calling'));
    await assert.rejects(runAction(site, 'set_automation', { taskId: 'calling', frequency: 'continuous' }, admin), /no task/);
    const listed = await runAssistantTool(site, 'automation', {});
    assert.ok(!listed.tasks.some((task) => task.id === 'calling'));
  });

  test('the soonest draft plan is the one accepted; with none, it says to plan first', async () => {
    const other = { id: randomUUID(), domain: 'plans.example.com', name: 'Plans', categories: [] };
    await assert.rejects(runAction(other, 'accept_plan', {}, editor), /no draft plan/);
    const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    await planningStore.plans.insert({ siteId: other.id, status: 'draft', periodStart: day(14), periodEnd: day(20), weeks: 1 });
    const soon = await planningStore.plans.insert({ siteId: other.id, status: 'draft', periodStart: day(7), periodEnd: day(13), weeks: 1 });
    const result = await runAction(other, 'accept_plan', {}, editor);
    assert.match(result.message, new RegExp(day(7)));
    assert.equal((await planningStore.plans.get(other.id, soon.id)).status, 'accepted');
    // Writing needs an accepted plan with posts; this one has none, so nothing is queued
    assert.ok(ACTIONS.write_content);
  });
});

describe('Coffee (the assistant): a card is done once, and stays done', () => {
  test('an answered question and a confirmed action are kept on the answer they came from', async () => {
    const { act } = await import('../src/services/assistant/index.js');
    const { assistantStore } = await import('../src/store/assistantStore.js');
    const other = { id: randomUUID(), domain: 'done.example.com', name: 'Done Co', categories: [] };
    const answer = await assistantStore.insert({ siteId: other.id, userName: 'ed', role: 'assistant', content: 'What is your main domain?', data: { questions: [{ question: 'Main domain?', factLabel: 'Main domain' }] } });
    await act(other, editor, { type: 'save_fact', params: { label: 'Main domain', value: 'tommyandfurry.com' }, messageId: answer.id, ref: 'question:0' });
    const saved = await assistantStore.get(other.id, answer.id);
    assert.equal(saved.data.done['question:0'].value, 'tommyandfurry.com');
    assert.equal(saved.data.questions.length, 1, 'the rest of the answer is untouched');

    // Someone else's answer, or a made-up reference, is never marked
    const theirs = await assistantStore.insert({ siteId: other.id, userName: 'someone-else', role: 'assistant', content: 'x', data: {} });
    await act(other, editor, { type: 'save_fact', params: { label: 'Phone', value: '1800' }, messageId: theirs.id, ref: 'question:0' });
    await act(other, editor, { type: 'save_fact', params: { label: 'Phone', value: '1800' }, messageId: answer.id, ref: 'anything' });
    assert.deepEqual((await assistantStore.get(other.id, theirs.id)).data, {});
    assert.deepEqual(Object.keys((await assistantStore.get(other.id, answer.id)).data.done), ['question:0']);
  });
});

describe('Coffee (the assistant): filling the brand', () => {
  test('only what is empty is filled, nothing written is overwritten, and invalid choices are dropped', async () => {
    const { brandFill, brandFillSummary } = await import('../src/services/assistant/actions.js');
    const brand = {
      profile: {
        summary: 'Our own summary',
        positioning: null,
        voice: { tone: null, traits: [], do: ['Be plain'], dont: [], preferredTerms: [], bannedTerms: [], emoji: null, languages: [] },
        objectives: [],
        contentPreferences: { market: 'IN', timezone: null, platforms: [], formats: [], postsPerWeek: null, ctas: [], hashtags: [], topicsToPrioritize: [], topicsToAvoid: [] },
        compliance: { regulator: null, disclaimers: [], bannedClaims: [], reviewNotes: null },
        brandTerms: [],
      },
      offerings: [{ name: 'Health insurance' }],
      personas: [],
    };
    const params = {
      summary: 'A new summary',
      positioning: 'Independent advice',
      voice: { tone: 'friendly', do: ['Something else'], emoji: 'lots', languages: 'English; Hindi' },
      objectives: [{ goal: 'More enquiries', metric: 'leads', target: '500', priority: 'urgent' }],
      contentPreferences: { platforms: ['instagram', 'tiktok'], postsPerWeek: '4' },
      compliance: { regulator: 'IRDAI', disclaimers: ['Insurance is the subject matter of solicitation.'] },
      offerings: [{ name: 'health  insurance' }, { name: 'Pet insurance', category: 'Not a category', benefits: 'Vet bills; Surgery' }],
      personas: [{ name: 'Pet parents', channels: ['instagram', 'snapchat'], pains: 'Vet costs' }],
    };
    const { patch, offerings, personas } = brandFill(brand, params, { categories: ['Health insurance'] });
    assert.equal(patch.summary, undefined, 'a written summary is kept');
    assert.equal(patch.positioning, 'Independent advice');
    assert.equal(patch.voice.tone, 'friendly');
    assert.deepEqual(patch.voice.do, ['Be plain'], 'a list someone filled is kept');
    assert.equal(patch.voice.emoji, null, 'an emoji policy that is not a choice is dropped');
    assert.deepEqual(patch.voice.languages, ['English', 'Hindi']);
    assert.deepEqual(patch.objectives, [{ goal: 'More enquiries', metric: 'leads', target: null, priority: 'medium' }], 'never a target, an unknown priority becomes medium');
    assert.deepEqual(patch.contentPreferences.platforms, ['instagram']);
    assert.equal(patch.contentPreferences.postsPerWeek, 4);
    assert.equal(patch.compliance.regulator, 'IRDAI');
    assert.deepEqual(offerings.map((offering) => [offering.name, offering.category, offering.benefits]), [['Pet insurance', null, ['Vet bills', 'Surgery']]], 'a duplicate is skipped, an unknown category left empty');
    assert.deepEqual(personas[0].channels, ['instagram']);
    assert.match(brandFillSummary(params), /positioning, voice, objectives, channels, compliance, 2 offerings, 1 persona/);
  });

  test('a confirmed fill saves through the brand service, and a second one adds nothing', async () => {
    const other = { id: randomUUID(), domain: 'fill.example.com', name: 'Fill Co', categories: [] };
    const params = { positioning: 'Plain advice, many insurers', offerings: [{ name: 'Car insurance', description: 'Cover for cars' }], personas: [{ name: 'First-time car owners' }] };
    const first = await runAction(other, 'fill_brand', params, editor);
    assert.match(first.message, /positioning, 1 offering, 1 persona/);
    const again = await runAction(other, 'fill_brand', params, editor);
    assert.match(again.message, /Nothing to add/);
  });
});

describe('Coffee (the assistant): "fill the brand" is handled by code', () => {
  test('the request is recognised on any Brand tab, and metrics are read however they are written', async () => {
    const { isBrandFillRequest, describeBrandFill } = await import('../src/services/assistant/brandFill.js');
    const { metricNamed } = await import('../src/services/assistant/actions.js');
    assert.equal(isBrandFillRequest('Fill Brand tab', { path: '/marketing/x/brand' }), true);
    assert.equal(isBrandFillRequest("what's remaining on Brand tab to fill", {}), true);
    assert.equal(isBrandFillRequest('fill everything here', { path: '/marketing/x/brand' }), true);
    assert.equal(isBrandFillRequest('What is our brand voice?', { path: '/marketing/x/brand' }), false);
    assert.equal(isBrandFillRequest('fill in the tool', { path: '/marketing/x/tools' }), false);
    assert.equal(metricNamed('Qualified leads'), 'leads');
    assert.equal(metricNamed('Website traffic'), 'traffic');
    assert.equal(metricNamed('Happiness'), null);
    const text = describeBrandFill({ offerings: [{ name: 'Motor insurance' }, { name: 'Health insurance' }], personas: [{ name: 'Pet parents' }], objectives: [{ goal: 'More enquiries' }] });
    assert.match(text, /Products and services:\*\* Motor insurance, Health insurance/);
    assert.match(text, /targets are yours to set/);
    assert.match(describeBrandFill(null), /no empty fields/);
    const sections = [{ id: 'basics', label: 'Business basics', done: true }, { id: 'offerings', label: 'Products and services', done: false }, { id: 'competitors', label: 'Competitors', done: false }];
    const withStatus = describeBrandFill({ offerings: [{ name: 'Car insurance' }], voice: { emoji: 'sparing', languages: ['English'] } }, sections);
    assert.ok(withStatus.includes('**Already filled (1 of 3):** Business basics'));
    assert.ok(withStatus.includes('**Still to fill:** Products and services, Competitors'));
    assert.ok(withStatus.includes('**Brand voice:** emoji, languages'));
    assert.match(withStatus, /Yours to do:[\s\S]*Competitors screen/);
  });
});

describe('Coffee (the assistant): a drafted number is a fact', () => {
  test('text with a number nobody verified is left out; a verified one is kept; claims to avoid keep theirs', async () => {
    const { brandFill } = await import('../src/services/assistant/actions.js');
    const empty = { voice: {}, contentPreferences: {}, compliance: { regulator: null, disclaimers: [], bannedClaims: [] }, objectives: [] };
    const params = { compliance: { regulator: 'IRDAI', disclaimers: ['We are a direct broker, Licence No. 1135.', 'Insurance is the subject matter of solicitation.'], bannedClaims: ['100% claim settlement'] }, positioning: 'Trusted by 50,000 families' };
    const without = brandFill({ profile: empty, facts: [] }, params, {});
    assert.deepEqual(without.patch.compliance.disclaimers, ['Insurance is the subject matter of solicitation.']);
    assert.deepEqual(without.patch.compliance.bannedClaims, ['100% claim settlement']);
    assert.equal(without.patch.positioning, undefined, 'an unverified count is not a positioning');
    const withFact = brandFill({ profile: empty, facts: [{ key: 'licence', value: 'IRDAI licence 1135', verifiedAt: '2026-10-01' }] }, params, {});
    assert.equal(withFact.patch.compliance.disclaimers.length, 2);
  });
});

describe('Coffee (the assistant): facts the website already states', () => {
  test('email, phone, licence and company number are read with exact patterns; the footer value wins', async () => {
    const { findFacts } = await import('../src/services/assistant/siteFacts.js');
    const footer = 'Call +91 84700 67555 · info@tommyandfurry.com · IRDAI Licence No. 1135 · CIN U66290PN2025PTC241215 · © 2026';
    const pages = [
      { url: 'https://x.test/', text: `Welcome. ${footer}` },
      { url: 'https://x.test/about', text: `Founded in 2025. ${footer}` },
      { url: 'https://x.test/blog', text: 'An article quoting 1800 123 4567 and press@other.com once.' },
    ];
    const facts = Object.fromEntries(findFacts(pages).map((fact) => [fact.key, fact]));
    assert.equal(facts.email.value, 'info@tommyandfurry.com');
    assert.equal(facts.email.count, 2);
    assert.equal(facts.phone.value, '+91 84700 67555');
    assert.equal(facts['licence-number'].value, '1135');
    assert.equal(facts.cin.value, 'U66290PN2025PTC241215');
    assert.equal(facts.phone.url, 'https://x.test/');
    assert.deepEqual(findFacts([{ url: 'https://x.test/', text: 'Nothing here but the year 2026.' }]), []);
    // Any business, anywhere: nothing about the patterns is specific to one site or country
    const uk = Object.fromEntries(findFacts([{ url: 'https://uk.test/', text: 'Call us on +44 20 7946 0958 or write to hello@shop.co.uk. Company registration number 01234567.' }]).map((fact) => [fact.key, fact.value]));
    assert.equal(uk.phone, '+44 20 7946 0958');
    assert.equal(uk.email, 'hello@shop.co.uk');
    assert.equal(uk['licence-number'], '01234567');
    assert.equal(Object.fromEntries(findFacts([{ url: 'https://us.test/', text: 'Questions? (415) 555-0123' }]).map((fact) => [fact.key, fact.value])).phone, '(415) 555-0123');
  });

  test('found facts are offered filled in, to confirm, and the answer names them', async () => {
    const { factQuestion, describeBrandFill } = await import('../src/services/assistant/brandFill.js');
    const fact = { key: 'licence-number', label: 'Licence / registration number', value: '1135', url: 'https://x.test/' };
    assert.deepEqual(factQuestion(fact), { question: 'Licence / registration number: found on your website. Is this right?', example: '', factLabel: 'Licence / registration number', factKey: 'licence-number', value: '1135', source: 'https://x.test/' });
    assert.match(describeBrandFill({ offerings: [{ name: 'A' }] }, [], [fact]), /Found on your website, confirm below:\*\* Licence \/ registration number \(1135\)/);
  });
});

describe('Coffee (the assistant): a fill keeps to the profile\'s limits', () => {
  test('an entry over its limit is cut at a word, never refusing the whole save', async () => {
    const { brandFill, clipText } = await import('../src/services/assistant/actions.js');
    assert.equal(clipText('Compare plans from many insurers before you buy', 20), 'Compare plans from');
    assert.equal(clipText('short', 20), 'short');
    const long = 'Explain how motor, health, life, pet, personal, property and business insurance differ, with what each covers and excludes, in plain words';
    const empty = { voice: { traits: [] }, contentPreferences: { topicsToPrioritize: [], hashtags: [] }, compliance: {}, objectives: [] };
    const { patch } = brandFill({ profile: empty, facts: [] }, { contentPreferences: { topicsToPrioritize: [long, long, 'Claims'] }, voice: { traits: Array.from({ length: 12 }, (_, i) => `trait ${i}`) } }, {});
    assert.ok(patch.contentPreferences.topicsToPrioritize.every((topic) => topic.length <= 120));
    assert.deepEqual(patch.contentPreferences.topicsToPrioritize.length, 2, 'a duplicate after cutting is dropped');
    assert.equal(patch.voice.traits.length, 8);
  });

  test('a fill with over-long drafts saves through the real profile rules', async () => {
    const other = { id: randomUUID(), domain: 'limits.example.com', name: 'Limits Co', categories: [] };
    const long = 'x '.repeat(300).trim();
    const result = await runAction(other, 'fill_brand', { contentPreferences: { topicsToPrioritize: [long] }, voice: { preferredTerms: [long] }, personas: [{ name: long, pains: [long] }] }, editor);
    assert.match(result.message, /Added to the brand/);
  });
});
