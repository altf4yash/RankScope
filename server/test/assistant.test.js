import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { ask, assistantStatus, clearMessages, listMessages } from '../src/services/assistant/index.js';
import { chooseLookups, cleanAnswer, isAppPath, stepArgs, turnPrompt } from '../src/services/assistant/prompt.js';
import { missingFor, TOOL_IDS, toolValues } from '../src/services/assistant/actions.js';
import { listTools } from '../src/services/marketing/tools/index.js';
import { levelFor } from '../src/services/auth/policy.js';
import { _resetAssistant } from '../src/store/assistantStore.js';

/** M11, the assistant: code checks everything the model proposes before a person sees it. */

const fields = [
  { id: 'brand.positioning', label: 'Why customers choose it', value: '', limit: 40 },
  { id: 'brand.tone', label: 'Tone', value: '', options: ['Friendly', 'Formal'] },
];

describe('checking an answer', () => {
  test('fills only for fields the screen gave, cut to their limit, kept only as one of their options', () => {
    const out = cleanAnswer(
      {
        answer: 'Here you go [1][2].',
        fills: [
          { id: 'brand.positioning', value: 'Independent advice across many insurers, every time, for everyone', why: 'From the summary' },
          { id: 'brand.tone', value: 'friendly', why: '' },
          { id: 'brand.invented', value: 'x', why: '' },
          { id: 'brand.tone', value: 'Sarcastic', why: '' },
        ],
      },
      { fields, siteId: 's1' },
    );
    assert.equal(out.answer, 'Here you go.', 'citation markers removed');
    assert.equal(out.fills.length, 2);
    assert.ok(out.fills[0].value.length <= 40);
    assert.equal(out.fills[1].value, 'Friendly', 'matched to the option as written');
  });

  test('an update action for a field on the screen becomes a fill to apply (found live on the Brand screen)', () => {
    const out = cleanAnswer({ answer: 'x', actions: [{ type: 'update_brand', params: '{"field":"positioning","value":"Sharper"}', why: 'Clearer' }] }, { fields, siteId: '8693cde8-3007-4354-bcd1-ed61c41ae778' });
    assert.deepEqual(out.actions, []);
    assert.deepEqual(out.fills.map((fill) => [fill.id, fill.value]), [['brand.positioning', 'Sharper']]);
  });

  test('only known actions, only app links, questions kept with their example', () => {
    const out = cleanAnswer(
      {
        answer: 'x',
        actions: [{ type: 'save_fact', params: '{"label":"Phone","value":"98765"}', why: 'You told me' }, { type: 'publish_everything', params: '{}', why: '' }],
        links: [{ label: 'Facts', path: '/marketing/SITE/brand?tab=facts' }, { label: 'Evil', path: 'https://evil.example' }, { label: 'Script', path: 'javascript:alert(1)' }],
        questions: [{ question: 'What is your licence number?', example: 'CB 123/45', factLabel: 'Licence number' }],
      },
      { fields, siteId: '8693cde8-3007-4354-bcd1-ed61c41ae778' },
    );
    assert.deepEqual(out.actions.map((action) => action.type), ['save_fact']);
    assert.deepEqual(out.actions[0].params, { label: 'Phone', value: '98765' });
    assert.deepEqual(out.links, [{ label: 'Facts', path: '/marketing/8693cde8-3007-4354-bcd1-ed61c41ae778/brand?tab=facts' }]);
    assert.equal(out.questions[0].example, 'CB 123/45');
  });

  test('a tool step’s arguments are read safely; the prompt carries the fields and forces an answer at the end', () => {
    assert.deepEqual(stepArgs({ args: '{"days": 90}' }), { days: 90 });
    assert.deepEqual(stepArgs({ args: 'not json' }), {});
    const prompt = turnPrompt({ siteId: 's1', screen: { title: 'Brand', path: '/marketing/s1/brand' }, fields, message: 'help', digest: 'D', final: true });
    assert.match(prompt, /brand\.tone \| Tone .*one of: Friendly, Formal/);
    assert.match(prompt, /answer now/);
  });
});

describe('grounding and guard rails (found live)', () => {
  test('the data a question needs is fetched first, by its words and the screen', () => {
    assert.deepEqual(chooseLookups('How did we do in Google last month?', { path: '/search/x' }), ['search_performance']);
    assert.ok(chooseLookups('What is our licence number?', {}).includes('brand'));
  });

  test('only real screens and real tools: the model linked to /audit and ran "directory_listings"', () => {
    assert.equal(isAppPath('/marketing/8693cde8-3007-4354-bcd1-ed61c41ae778/audit'), false);
    assert.equal(isAppPath('/marketing/8693cde8-3007-4354-bcd1-ed61c41ae778/brand?tab=facts'), true);
    assert.equal(isAppPath('/docs'), true);
    assert.equal(isAppPath('/docs/search-performance'), true);
    assert.equal(isAppPath('/docs/a/b'), false);
    const out = cleanAnswer({ answer: 'x', actions: [{ type: 'run_tool', params: '{"toolId":"directory_listings"}', why: '' }, { type: 'run_tool', params: '{"toolId":"directory"}', why: '' }], links: [{ label: 'Tool', path: '/marketing/s1/tools?tool=directory_listings' }] }, { siteId: 's1', toolIds: TOOL_IDS });
    assert.deepEqual(out.actions.map((action) => action.params.toolId), ['directory']);
    assert.deepEqual(out.links, []);
  });

  test('a fact field takes only a value the business gave, never a plausible one', () => {
    const fields = [
      { id: 'fact.value', label: 'Value', value: '', fact: true },
      { id: 'fact.label', label: 'What it is', value: '' },
    ];
    const step = { answer: 'x', fills: [{ id: 'fact.value', value: '+91 98765 43210', why: '' }, { id: 'fact.label', value: 'Support phone', why: '' }] };
    // Invented: the label stays (it is wording), the number goes
    assert.deepEqual(cleanAnswer(step, { fields, known: 'Facts: none' }).fills.map((fill) => fill.id), ['fact.label']);
    // The person typed it, spaced differently: it stays
    assert.deepEqual(cleanAnswer(step, { fields, known: 'our support line is 9876543210 (+91)' }).fills.map((fill) => fill.id), ['fact.label']);
    assert.deepEqual(cleanAnswer(step, { fields, known: 'call +91-98765-43210 any time' }).fills.map((fill) => fill.id), ['fact.value', 'fact.label']);
    assert.match(turnPrompt({ siteId: 's', fields, message: 'q' }), /fact\.value \|.*FACT: fill only/);
  });

  // The brand form's objectives, as ProfileForm declares them
  const OBJECTIVES = {
    id: 'brand.objectives',
    label: 'Objectives (one per line: goal | metric | target | priority)',
    value: '',
    columns: [
      { name: 'goal' },
      {
        name: 'metric',
        options: ['awareness', 'traffic', 'leads', 'engagement', 'conversions', 'retention', 'authority'],
        match: {
          leads: ['lead', 'enquir', 'quote'],
          conversions: ['purchase', 'sale'],
          traffic: ['traffic', 'click', 'ranking', 'rank', 'search'],
          awareness: ['reach', 'follower'],
          engagement: ['engag', 'content', 'publish'],
          authority: ['citation', 'cite', 'backlink'],
        },
      },
      { name: 'target', fact: true },
      { name: 'priority', options: ['high', 'medium', 'low'], fallback: 'medium' },
    ],
  };

  test('objectives sent as plain sentences still get a metric and a priority (found live: every metric blank)', () => {
    const value = [
      'Increase qualified enquiries and online purchases for pet insurance, especially dog insurance.',
      'Improve rankings for “compare dog insurance,” “dog insurance quote” and specialist commercial-insurance searches.',
      '- Improve clicks from pages ranking positions 8–20.',
      'Earn AI citations for insurance comparison, pet-insurance coverage, exclusions, documents and claims questions.',
      'Publish clear comparison content covering coverage, exclusions, insurer differences and claims steps.',
    ].join('\n');
    const [fill] = cleanAnswer({ answer: 'x', fills: [{ id: 'brand.objectives', value, why: 'Adds the missing objectives.' }] }, { fields: [OBJECTIVES] }).fills;
    const rows = fill.value.split('\n').map((line) => line.split(' | '));
    assert.deepEqual(rows.map((row) => row[1]), ['leads', 'traffic', 'traffic', 'authority', 'engagement']);
    assert.ok(rows.every((row) => row.length === 4 && row[2] === '' && row[3] === 'medium'));
    assert.equal(rows[2][0], 'Improve clicks from pages ranking positions 8–20.');
    assert.equal(fill.label, OBJECTIVES.label);
    assert.match(fill.why, /target is yours to set/);
    // The card lays it out as rows
    assert.deepEqual(fill.table.columns.map((column) => column.kind), ['text', 'choice', 'fact', 'choice']);
    assert.deepEqual(fill.table.rows[0], ['Increase qualified enquiries and online purchases for pet insurance, especially dog insurance.', 'leads', '', 'medium']);
  });

  test('an objective keeps what the model chose when it is a real choice, but not a target nobody gave', () => {
    const value = 'More leads | Leads | 30 per month | HIGH\nMore traffic | site visits | 500 visits | urgent';
    const [fill] = cleanAnswer({ answer: 'x', fills: [{ id: 'brand.objectives', value, why: '' }] }, { fields: [OBJECTIVES], known: 'we want 500 visits a month' }).fills;
    assert.equal(fill.value, 'More leads | leads |  | high\nMore traffic | traffic | 500 visits | medium');
  });

  test('a tool run gets its values under the tool’s own field names (found live: "tool.news" dropped the news)', () => {
    const pr = listTools().find((tool) => tool.id === 'pr');
    const sent = { 'tool.date': '', 'tool.kind': 'Launch', 'tool.news': 'TommyAndFurry launches online dog-insurance comparison.', 'tool.outlets': 'all of these', 'tool.discover': 'Yes, find outlets that cover it', 'tool.nonsense': 'x' };
    const values = toolValues(pr.fields, sent);
    assert.deepEqual(values, { kind: 'Launch', news: 'TommyAndFurry launches online dog-insurance comparison.', outlets: 'All of these', discover: 'Yes, find outlets that cover it' });
    assert.deepEqual(missingFor(pr.fields, values), []);
    assert.deepEqual(missingFor(pr.fields, { kind: 'Launch' }), ['What is the news?']);
    // A choice that is not one of the field's options is left out, and a label works as a key
    assert.deepEqual(toolValues(pr.fields, { 'Type of story': 'Rocket launch party', 'What is the news?': 'News' }), { news: 'News' });
  });

  test('the assistant’s tool ids are the toolkit’s', () => {
    assert.deepEqual([...TOOL_IDS].sort(), listTools().map((tool) => tool.id).sort());
  });
});

describe('who may ask, and what it costs', () => {
  const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme' };
  before(() => {
    _resetAssistant();
    config.ai.provider = 'none-in-tests';
  });

  test('asking is a viewer’s; confirming an action is an editor’s', () => {
    assert.equal(levelFor('POST', '/api/sites/abc/assistant/ask'), 'read');
    assert.equal(levelFor('DELETE', '/api/sites/abc/assistant'), 'read');
    assert.equal(levelFor('POST', '/api/sites/abc/assistant/act'), 'write');
  });

  test('with no AI provider it says so and stores nothing', async () => {
    const status = await assistantStatus(site);
    assert.equal(status.ready, false);
    await assert.rejects(ask(site, { username: 'asha' }, { message: 'hello' }), /No AI provider/);
    assert.deepEqual(await listMessages(site, { username: 'asha' }), []);
    assert.deepEqual(await clearMessages(site, { username: 'asha' }), { removed: 0 });
  });
});
