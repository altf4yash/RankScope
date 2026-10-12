import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { validateInput } from '../src/services/marketing/tools/fields.js';
import { _toolById, listTools } from '../src/services/marketing/tools/index.js';
import { autoRunsFor, prefillTool, recommendTools } from '../src/services/marketing/tools/suggest.js';

/** The toolkit fills itself in from the app's own data and says which tools to run now. */

const NOW = Date.parse('2026-10-12T10:00:00Z');
const tools = listTools().map((entry) => _toolById(entry.id));

const signals = (over = {}) => ({
  now: NOW,
  brand: { name: 'Acme Lending', domain: 'acme.test', website: 'https://acme.test', summary: 'Small-business loans in a day.', audience: 'Shop owners', platforms: ['instagram', 'linkedin', 'blog'], languages: ['English'], topics: [], category: 'loans' },
  personas: [],
  offerings: [{ name: 'Working capital loan', description: 'Up to ₹10 lakh', url: 'https://acme.test/loans' }],
  facts: [{ key: 'phone', label: 'Phone', value: '+91 98765 43210', verifiedAt: '2026-10-01' }],
  queries: ['business loan online'],
  gaps: [],
  ideas: [],
  pieces: [],
  comments: [],
  leads: [],
  links: { total: 0, directories: 0 },
  followerTarget: null,
  colors: ['#112233'],
  runs: [],
  ...over,
});

describe('prefilling tools', () => {
  test('fills from the brand and only with values each field accepts', () => {
    for (const tool of tools) {
      const { values } = prefillTool(tool, signals());
      // Whatever the app fills in must pass the same validation a person's input does
      const merged = Object.fromEntries(tool.fields.map((field) => [field.key, values[field.key] ?? field.default ?? (field.required ? 'x' : null)]));
      if (tool.fields.some((field) => field.kind === 'platforms' && field.required)) merged.platforms ??= ['instagram'];
      assert.equal(validateInput(tool.fields, merged).error, undefined, `${tool.id}: ${validateInput(tool.fields, merged).error}`);
    }
  });

  test('keeps only the platforms the tools know and says where each value came from', () => {
    const { values, sources } = prefillTool(_toolById('socialseo'), signals());
    assert.deepEqual(values.platforms, ['instagram', 'linkedin']);
    assert.equal(values.keyword, 'business loan online');
    assert.match(sources.keyword, /Search Console/);
    assert.equal(values.website, 'https://acme.test');
  });

  test('a field the app cannot know is left for a person', () => {
    // Comment Drafter finds conversations itself now: nothing is missing
    assert.deepEqual(prefillTool(_toolById('comment'), signals()).missing, []);
    assert.deepEqual(prefillTool(_toolById('pr'), signals()).missing, ['news']);
  });

  test('a comment n8n sent in becomes the Reply Handler input, with the verified facts', () => {
    const { values, missing } = prefillTool(_toolById('reply'), signals({ comments: [{ id: 'c1', text: 'Is my loan approved?', platform: 'instagram', author: 'ravi', channel: 'Direct message', createdAt: '2026-10-12' }] }));
    assert.deepEqual(missing, []);
    assert.equal(values.message, 'Is my loan approved?');
    assert.equal(values.channel, 'Direct message');
    assert.match(values.facts, /Phone: \+91/);
  });
});

describe('recommending tools', () => {
  test('ranks new comments and leads first, and never repeats the same input', () => {
    const comments = [{ id: 'c1', text: 'Is my loan approved?', platform: 'instagram', channel: 'Public comment', createdAt: '2026-10-12' }];
    const leads = [{ id: 'l1', name: 'Priya', platform: 'instagram', lastMessage: 'What rate for 5 lakh?' }];
    const first = recommendTools(tools, signals({ comments, leads }));
    assert.deepEqual(first.slice(0, 2).map((entry) => entry.toolId), ['reply', 'qualify']);
    assert.ok(first.find((entry) => entry.toolId === 'personas'), 'no personas is recommended');

    const runs = [
      { toolId: 'reply', status: 'done', input: { message: 'Is my loan approved?' }, createdAt: '2026-10-12' },
      { toolId: 'qualify', status: 'done', input: { message: 'What rate for 5 lakh?' }, createdAt: '2026-10-12' },
    ];
    const after = recommendTools(tools, signals({ comments, leads, runs }));
    assert.ok(!after.some((entry) => ['reply', 'qualify'].includes(entry.toolId)));
  });

  test('a tool with a required field it cannot fill is never recommended', () => {
    const list = recommendTools(tools, signals());
    assert.ok(!list.some((entry) => entry.toolId === 'pr'), 'the news in a press release is only the person’s to give');
    assert.ok(list.every((entry) => entry.reason));
  });

  test('a periodic tool waits after it ran', () => {
    const runs = [{ toolId: 'socialseo', status: 'done', input: {}, createdAt: '2026-10-01T00:00:00Z' }];
    assert.ok(!recommendTools(tools, signals({ runs })).some((entry) => entry.toolId === 'socialseo'));
  });

  test('the scheduler runs at most three per tick', () => {
    assert.equal(autoRunsFor(recommendTools(tools, signals())).length, 3);
  });
});
