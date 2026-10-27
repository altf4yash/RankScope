import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { _setClock, getCall, receiveEnquiry, saveProfile, suggestAgentGroups, voiceAgentOptions } from '../src/services/calling/index.js';
import { callLanguage, pinCode, regionFor } from '../src/services/calling/locale.js';
import { _clearGroupCache, _rememberGroup, _rememberSuggestion, DEFAULT_GROUPS, hasMaleVoice, parseGroupList, parsePersonas, personaGroups, pickPersona, suggestGroups } from '../src/services/calling/persona.js';
import { parseEnquiry, parseProfile } from '../src/services/calling/rules.js';
import { automationStore } from '../src/store/automationStore.js';
import { _resetCalling } from '../src/store/callingStore.js';
import { siteStore } from '../src/store/siteStore.js';

/** Who calls: the voice opposite the customer's, the name for that voice and language, the language from the PIN code. */

const MARATHI = { enabled: true, exclude: [], metroPrefixes: [] };

describe('where a customer is, from their PIN code', () => {
  test('a PIN code is six digits whatever was typed around it', () => {
    assert.equal(pinCode('415 001'), '415001');
    assert.equal(pinCode('PIN: 400053'), '400053');
    assert.equal(pinCode('41500'), null);
    assert.equal(pinCode('015001'), null, 'no PIN code starts with 0');
  });

  test('the region follows India Post\'s prefixes, the longest prefix winning', () => {
    assert.equal(regionFor('415001'), 'Maharashtra'); // Satara
    assert.equal(regionFor('403001'), 'Goa');
    assert.equal(regionFor('110001'), 'Delhi');
    assert.equal(regionFor('160017'), 'Chandigarh');
    assert.equal(regionFor('605001'), 'Puducherry');
    assert.equal(regionFor('600001'), 'Tamil Nadu');
    assert.equal(regionFor('500001'), 'Telangana');
    assert.equal(regionFor('520001'), 'Andhra Pradesh');
    assert.equal(regionFor('737101'), 'Sikkim');
    assert.equal(regionFor('999999'), null);
  });
});

describe('the language a call opens in', () => {
  test('off, or with no PIN code, it is the starting language', () => {
    assert.equal(callLanguage({ pincode: '415001', settings: { enabled: false } }).code, 'en');
    assert.equal(callLanguage({ pincode: null, settings: MARATHI, fallback: 'hi' }).code, 'hi');
  });

  test('switched on, every region gets its own language automatically; a metro is English', () => {
    const satara = callLanguage({ pincode: '415001', settings: MARATHI });
    assert.deepEqual([satara.code, satara.label], ['mr', 'Marathi']);
    assert.match(satara.why, /415001.*Maharashtra.*Marathi/);
    const mumbai = callLanguage({ pincode: '400053', settings: MARATHI, fallback: 'hi' });
    assert.equal(mumbai.code, 'en');
    assert.match(mumbai.why, /Mumbai \(metro\)/);
    assert.equal(callLanguage({ pincode: '411001', settings: MARATHI }).code, 'en', 'Pune is a metro too');
  });

  test('a language left out, or a place with none, keeps the starting language and says why', () => {
    assert.equal(callLanguage({ pincode: '360001', settings: MARATHI }).code, 'gu', 'Gujarati with nothing ticked');
    const rajkot = callLanguage({ pincode: '360001', settings: { ...MARATHI, exclude: ['gu'] }, fallback: 'hi' });
    assert.equal(rajkot.code, 'hi');
    assert.match(rajkot.why, /Gujarati is left out/);
    assert.equal(callLanguage({ pincode: '682001', settings: MARATHI }).code, 'en', 'Kerala has no language we can speak, so the start');
  });

  test("a site's own metro list replaces the built-in one", () => {
    const own = { ...MARATHI, metroPrefixes: ['415'] };
    assert.equal(callLanguage({ pincode: '415001', settings: own }).code, 'en');
    assert.equal(callLanguage({ pincode: '400053', settings: own }).code, 'mr', 'Mumbai is not a metro on this list');
  });
});

// The business's eight names: four female and four male voices, each with its own Muktam agent, and the groups each suits
const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const PERSONAS = [
  { name: 'Sakina', voice: 'female', groups: 'Muslim', agentId: id(1) },
  { name: 'Mansi', voice: 'female', groups: 'Hindu', agentId: id(2) },
  { name: 'Simran', voice: 'female', groups: 'Sikh', agentId: id(3) },
  { name: 'Rozi', voice: 'female', groups: '', agentId: id(4) },
  { name: 'Sameer', voice: 'male', groups: 'Hindu, Muslim', agentId: id(5) },
  { name: 'Honey', voice: 'male', groups: 'Sikh', agentId: id(6) },
  { name: 'Joseph', voice: 'male', groups: 'Christian', agentId: id(7) },
  { name: 'Raj', voice: 'male', groups: '', agentId: id(8) },
];

describe("the agent's name and voice", () => {
  const { personas } = parsePersonas(PERSONAS);

  test('names are saved with their voice, groups and own agent; bad entries are refused in words', () => {
    assert.equal(personas.length, 8);
    assert.deepEqual(personas[4].groups, ['Hindu', 'Muslim']);
    assert.equal(personas[0].agentId, id(1));
    assert.match(parsePersonas([{ name: 'Agent 007', voice: 'female' }]).error, /letters and spaces/);
    assert.match(parsePersonas([{ name: 'Sakina', voice: 'female', agentId: 'not-an-id' }]).error, /API endpoint/);
    assert.deepEqual(personaGroups(personas), ['Muslim', 'Hindu', 'Sikh', 'Christian']);
  });

  test("the name for the voice and the customer's group, else that voice's name for everyone else", () => {
    assert.equal(pickPersona({ personas, voice: 'female', group: 'Muslim' }).name, 'Sakina');
    assert.equal(pickPersona({ personas, voice: 'female', group: 'hindu' }).name, 'Mansi', 'groups match whatever the case');
    assert.equal(pickPersona({ personas, voice: 'male', group: 'Muslim' }).name, 'Sameer');
    assert.equal(pickPersona({ personas, voice: 'male', group: 'Sikh' }).agentId, id(6));
    assert.equal(pickPersona({ personas, voice: 'female', group: 'unknown' }).name, 'Rozi');
    assert.equal(pickPersona({ personas, voice: 'male', group: 'Parsi' }).name, 'Raj', 'a group no name is for gets the everyone-else name');
    assert.equal(pickPersona({ personas: [], voice: 'female', group: 'Hindu' }), null);
  });

  test('a name ticked "for everyone else" is the fallback, even with groups of its own', () => {
    const { personas: ticked } = parsePersonas([
      { name: 'Mansi', voice: 'female', groups: 'Hindu' },
      { name: 'Rozi', voice: 'female', groups: 'Christian', everyone: true },
    ]);
    assert.equal(pickPersona({ personas: ticked, voice: 'female', group: 'unknown' }).name, 'Rozi');
    assert.equal(pickPersona({ personas: ticked, voice: 'female', group: 'Christian' }).name, 'Rozi');
    assert.equal(pickPersona({ personas: ticked, voice: 'female', group: 'Hindu' }).name, 'Mansi');
  });

  test('the group list: short labels, no repeats; empty means the built-in four', () => {
    assert.deepEqual(parseGroupList('Hindu, hindu , Muslim,, Jain'), ['Hindu', 'Muslim', 'Jain']);
    assert.deepEqual(parseGroupList([]), []);
    assert.deepEqual(DEFAULT_GROUPS, ['Hindu', 'Muslim', 'Sikh', 'Christian']);
    assert.deepEqual(parseProfile({ agentGroups: 'Hindu, Muslim, Jain' }).profile.agentGroups, ['Hindu', 'Muslim', 'Jain']);
  });

  test("an agent name's groups are suggested from the list; a neutral name gets none", async () => {
    const site = { id: 'site-suggest' };
    _rememberSuggestion('Sameer', DEFAULT_GROUPS, { groups: ['Hindu', 'Muslim'], neutral: false });
    _rememberSuggestion('Raj', DEFAULT_GROUPS, { groups: [], neutral: true });
    assert.deepEqual((await suggestGroups(site, 'Sameer', DEFAULT_GROUPS)).groups, ['Hindu', 'Muslim']);
    assert.equal((await suggestGroups(site, 'Raj', DEFAULT_GROUPS)).neutral, true);
    const provider = config.ai.provider;
    config.ai.provider = 'none-in-tests';
    try {
      assert.deepEqual(await suggestGroups(site, 'Unheard', DEFAULT_GROUPS), { name: 'Unheard', groups: [], neutral: false }, 'no AI: nothing suggested, nothing spent');
      await assert.rejects(suggestAgentGroups({ id: 'site-none' }, { names: [] }), (error) => error.status === 400);
    } finally {
      config.ai.provider = provider;
    }
  });

  test('a male voice exists with the main male agent or a male name with its own agent', () => {
    assert.equal(hasMaleVoice([], ''), false);
    assert.equal(hasMaleVoice([], id(9)), true);
    assert.equal(hasMaleVoice(personas, ''), true);
    assert.equal(hasMaleVoice([{ name: 'Raj', voice: 'male', groups: [], agentId: '' }], ''), false, 'a male name without an agent has no male voice to call with');
  });

  test('settings: the list is checked, and the old single name follows the female everyone-else name', () => {
    const { profile } = parseProfile({ agentPersonas: PERSONAS });
    assert.equal(profile.agentPersonas.length, 8);
    assert.equal(profile.agentName, 'Rozi');
    assert.match(parseProfile({ agentPersonas: [{ name: 'X1' }] }).error, /letters and spaces/);
  });

  test('an enquiry keeps its PIN code from any of the usual field names', () => {
    assert.equal(parseEnquiry({ mobile: '9876543210', pin_code: '415001' }).enquiry.context.pincode, '415001');
    assert.equal(parseEnquiry({ mobile: '9876543210', pincode: 'none' }).enquiry.context.pincode, undefined);
  });
});

describe("the voice agent's options come from Settings, not its .env", () => {
  test("the speaker follows the call's voice; the rest is read from Settings → AI calling", () => {
    const saved = { ...config.calling };
    Object.assign(config.calling, { voiceFemale: 'ritu', voiceMale: 'rahul', sttMode: 'translate', highVad: 'on', usdInr: 90 });
    try {
      assert.equal(voiceAgentOptions('female').speaker, 'ritu');
      assert.equal(voiceAgentOptions('male').speaker, 'rahul');
      assert.equal(voiceAgentOptions('female').highVad, true);
      assert.equal(voiceAgentOptions('female').usdInr, 90);
    } finally {
      Object.assign(config.calling, saved);
    }
  });
});

describe('who calls, end to end through Muktam', () => {
  const saved = { ...config.calling };
  const savedAi = config.ai.provider;
  const realFetch = globalThis.fetch;
  const placed = [];
  let site;

  before(async () => {
    _resetCalling();
    _clearGroupCache();
    // No test may spend: the group guesses are given below, as the model would have answered
    config.ai.provider = 'none-in-tests';
    Object.assign(config.calling, { engine: 'muktam', muktamApiKey: 'key-123456', muktamAgentId: id(4), muktamAgentIdMale: '', muktamLanguage: 'en', smartfloToken: '', smartfloApiKey: '' });
    site = await siteStore.create({ domain: `persona-${Date.now()}.example.com`, name: 'Acme', categories: ['Health insurance'], competitors: [] });
    await automationStore.set(site.id, { schedules: { calling: 'continuous' } });
    await saveProfile(site, { agentPersonas: PERSONAS, localLanguage: MARATHI }, null);
    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith('https://base-api.muktam.online/')) {
        placed.push({ url: String(url), body: JSON.parse(init.body) });
        return new Response(JSON.stringify({ status: 'initiated', workflow_run_id: 2000 + placed.length }), { status: 200 });
      }
      return realFetch(url, init);
    };
    _setClock(() => new Date('2026-10-10T06:30:00Z')); // 12:00 IST on a Saturday
  });

  after(() => {
    globalThis.fetch = realFetch;
    _setClock();
    config.ai.provider = savedAi;
    Object.assign(config.calling, saved);
  });

  test('a man in Satara hears the female voice his name suits, in Marathi, from that name\'s own agent', async () => {
    _rememberGroup('Ravi Patil', ['Muslim', 'Hindu', 'Sikh'], 'Hindu');
    const result = await receiveEnquiry(site, { source_table: 'quotes', source_id: 11, name: 'Mr. Ravi Patil', mobile: '9876500011', insurance_type: 'health', pincode: '415001' });
    assert.equal(result.placed, true);
    const sent = placed.at(-1);
    assert.match(sent.url, new RegExp(`${id(2)}$`), "Mansi's own agent (her voice)");
    assert.deepEqual([sent.body.language, sent.body.initial_context.call_language, sent.body.initial_context.agent_name], ['mr', 'Marathi', 'Mansi']);
    const call = await getCall(site, result.callId);
    assert.deepEqual([call.context.voice, call.context.language, call.context.agentName], ['female', 'mr', 'Mansi']);
    assert.match(call.context.languageWhy, /Maharashtra/);
    assert.ok(!JSON.stringify(call.context).includes('Hindu'), 'the guessed group is never kept on the call');
  });

  test('a woman in Mumbai hears the male voice her name suits, in English', async () => {
    _rememberGroup('Harpreet Kaur', ['Hindu', 'Muslim', 'Sikh', 'Christian'], 'Sikh');
    const result = await receiveEnquiry(site, { source_table: 'quotes', source_id: 12, name: 'Mrs. Harpreet Kaur', mobile: '9876500012', insurance_type: 'health', pincode: '400053' });
    const sent = placed.at(-1);
    assert.match(sent.url, new RegExp(`${id(6)}$`));
    assert.deepEqual([sent.body.language, sent.body.initial_context.agent_name], ['en', 'Honey']);
    assert.match((await getCall(site, result.callId)).context.languageWhy, /metro/);
  });

  test('a name that could be anyone gets the everyone-else name for the voice', async () => {
    const result = await receiveEnquiry(site, { source_table: 'quotes', source_id: 13, name: 'Mr. Kiran', mobile: '9876500013', insurance_type: 'health' });
    const sent = placed.at(-1);
    assert.match(sent.url, new RegExp(`${id(4)}$`));
    assert.equal(sent.body.initial_context.agent_name, 'Rozi');
    assert.equal((await getCall(site, result.callId)).context.agentName, 'Rozi');
  });
});
