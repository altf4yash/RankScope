import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { _setClock, getCall, receiveEnquiry, saveProfile } from '../src/services/calling/index.js';
import { agentNameFor, callLanguage, pinCode, regionFor } from '../src/services/calling/locale.js';
import { parseEnquiry, parseProfile } from '../src/services/calling/rules.js';
import { automationStore } from '../src/store/automationStore.js';
import { _resetCalling } from '../src/store/callingStore.js';
import { siteStore } from '../src/store/siteStore.js';

/** Who calls: the voice opposite the customer's, the name for that voice and language, the language from the PIN code. */

const MARATHI = { enabled: true, languages: ['mr'], metroPrefixes: [] };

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
    assert.equal(callLanguage({ pincode: '415001', settings: { enabled: false, languages: ['mr'] } }).code, 'en');
    assert.equal(callLanguage({ pincode: null, settings: MARATHI, fallback: 'hi' }).code, 'hi');
  });

  test('a switched-on regional language is used where it is spoken; a metro is English', () => {
    const satara = callLanguage({ pincode: '415001', settings: MARATHI });
    assert.deepEqual([satara.code, satara.label], ['mr', 'Marathi']);
    assert.match(satara.why, /415001.*Maharashtra.*Marathi/);
    const mumbai = callLanguage({ pincode: '400053', settings: MARATHI, fallback: 'hi' });
    assert.equal(mumbai.code, 'en');
    assert.match(mumbai.why, /Mumbai \(metro\)/);
    assert.equal(callLanguage({ pincode: '411001', settings: MARATHI }).code, 'en', 'Pune is a metro too');
  });

  test('a language that is not switched on, or a place with none, keeps the starting language and says why', () => {
    const rajkot = callLanguage({ pincode: '360001', settings: MARATHI, fallback: 'hi' });
    assert.equal(rajkot.code, 'hi');
    assert.match(rajkot.why, /Gujarati is not switched on/);
    assert.equal(callLanguage({ pincode: '682001', settings: { ...MARATHI, languages: ['mr', 'hi'] } }).code, 'en', 'Kerala has no language we can speak, so the start');
  });

  test("a site's own metro list replaces the built-in one", () => {
    const own = { ...MARATHI, metroPrefixes: ['415'] };
    assert.equal(callLanguage({ pincode: '415001', settings: own }).code, 'en');
    assert.equal(callLanguage({ pincode: '400053', settings: own }).code, 'mr', 'Mumbai is not a metro on this list');
  });
});

describe("the agent's name", () => {
  const names = { female: { default: 'Sakina', mr: 'Mansi' }, male: { default: 'Sameer' } };

  test('the name for the voice and language, else that voice\'s default, else the old single name', () => {
    assert.equal(agentNameFor({ names, voice: 'female', language: 'mr' }), 'Mansi');
    assert.equal(agentNameFor({ names, voice: 'female', language: 'hi' }), 'Sakina');
    assert.equal(agentNameFor({ names, voice: 'male', language: 'mr' }), 'Sameer');
    assert.equal(agentNameFor({ names: {}, voice: 'female', language: 'en', fallback: 'Asha' }), 'Asha');
  });

  test('settings: names are letters in any script; metro prefixes are three digits', () => {
    const { profile } = parseProfile({ agentNames: { female: { default: 'Sakina', mr: 'मानसी' }, male: { default: 'Sameer' } } });
    assert.equal(profile.agentNames.female.mr, 'मानसी');
    assert.equal(profile.agentName, 'Sakina', 'the older single name follows the default female one');
    assert.match(parseProfile({ agentNames: { female: { default: 'Agent 007' } } }).error, /letters and spaces/);
    assert.match(parseProfile({ localLanguage: { enabled: true, metroPrefixes: '4000' } }).error, /first three digits/);
    assert.deepEqual(parseProfile({ localLanguage: { enabled: true, languages: ['mr', 'en', 'xx'] } }).profile.localLanguage.languages, ['mr'], 'English is never "regional"');
  });

  test('an enquiry keeps its PIN code from any of the usual field names', () => {
    assert.equal(parseEnquiry({ mobile: '9876543210', pin_code: '415001' }).enquiry.context.pincode, '415001');
    assert.equal(parseEnquiry({ mobile: '9876543210', pincode: 'none' }).enquiry.context.pincode, undefined);
  });
});

describe('who calls, end to end through Muktam', () => {
  const FEMALE_AGENT = '5e454ef4-7c94-4124-8b84-b1d750ba4dfc';
  const MALE_AGENT = '7a1c2b3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
  const saved = { ...config.calling };
  const realFetch = globalThis.fetch;
  const placed = [];
  let site;

  before(async () => {
    _resetCalling();
    Object.assign(config.calling, { engine: 'muktam', muktamApiKey: 'key-123456', muktamAgentId: FEMALE_AGENT, muktamAgentIdMale: MALE_AGENT, muktamLanguage: 'en', smartfloToken: '', smartfloApiKey: '' });
    site = await siteStore.create({ domain: `persona-${Date.now()}.example.com`, name: 'Acme', categories: ['Health insurance'], competitors: [] });
    await automationStore.set(site.id, { schedules: { calling: 'continuous' } });
    await saveProfile(site, { agentNames: { female: { default: 'Sakina', mr: 'Mansi' }, male: { default: 'Sameer', mr: 'Mandar' } }, localLanguage: MARATHI }, null);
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
    Object.assign(config.calling, saved);
  });

  test('a man in Satara hears the female voice, in Marathi, named for Marathi', async () => {
    const result = await receiveEnquiry(site, { source_table: 'quotes', source_id: 11, name: 'Mr. Ravi Patil', mobile: '9876500011', insurance_type: 'health', pincode: '415001' });
    assert.equal(result.placed, true);
    const sent = placed.at(-1);
    assert.match(sent.url, new RegExp(`${FEMALE_AGENT}$`));
    assert.deepEqual([sent.body.language, sent.body.initial_context.call_language, sent.body.initial_context.agent_name], ['mr', 'Marathi', 'Mansi']);
    const call = await getCall(site, result.callId);
    assert.deepEqual([call.context.voice, call.context.language, call.context.agentName], ['female', 'mr', 'Mansi']);
    assert.match(call.context.languageWhy, /Maharashtra/);
  });

  test('a woman in Mumbai hears the male voice, in English, with his default name', async () => {
    const result = await receiveEnquiry(site, { source_table: 'quotes', source_id: 12, name: 'Mrs. Priya Shah', mobile: '9876500012', insurance_type: 'health', pincode: '400053' });
    const sent = placed.at(-1);
    assert.match(sent.url, new RegExp(`${MALE_AGENT}$`));
    assert.deepEqual([sent.body.language, sent.body.initial_context.agent_name], ['en', 'Sameer']);
    assert.match((await getCall(site, result.callId)).context.languageWhy, /metro/);
  });
});
