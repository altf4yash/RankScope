import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { loadServiceAccount, serviceAccountEmail } from '../src/services/google/auth.js';
import { maskSecret, parseValue, settingByKey, SETTINGS } from '../src/services/settings/registry.js';
import { _resetAppliedSettings, listSettings, loadSettings, revealSetting, saveSettings } from '../src/services/settings/index.js';
import { _resetVaultKey } from '../src/services/vault/index.js';
import { _resetSettings, settingsStore } from '../src/store/settingsStore.js';

/** App settings: keys and limits saved in the database over server/.env (App settings screen). */

const admin = { type: 'user', id: 'u1', username: 'admin', name: 'Admin', role: 'admin' };

describe('the settings registry', () => {
  test('every key is a real place in config, and nothing that must stay in .env is listed', () => {
    for (const setting of SETTINGS) {
      const [head] = setting.key.split('.');
      assert.ok(head in config, `${setting.key} has a home in config`);
      assert.ok(setting.env, `${setting.key} names the .env variable it replaces`);
    }
    for (const kept of ['database.url', 'vault.key', 'identity.mode', 'publicBaseUrl', 'n8n.url']) assert.equal(settingByKey(kept), null, `${kept} stays in .env`);
  });

  test('what is typed is checked, with a message for the screen', () => {
    assert.equal(parseValue(settingByKey('crawler.maxPagesLimit'), '300'), 300);
    assert.throws(() => parseValue(settingByKey('crawler.maxPagesLimit'), '0'), /from 1 to 2000/);
    assert.throws(() => parseValue(settingByKey('crawler.concurrency'), '2.5'), /whole number/);
    assert.equal(parseValue(settingByKey('visibility.country'), ' in '), 'IN');
    assert.throws(() => parseValue(settingByKey('visibility.country'), 'India'), /two letters/);
    assert.equal(parseValue(settingByKey('ai.provider'), 'anthropic'), 'anthropic');
    assert.throws(() => parseValue(settingByKey('ai.provider'), 'llama'), /one of/);
    assert.throws(() => parseValue(settingByKey('ai.perplexity.apiKey'), 'pplx key with spaces'), /no spaces/);
    assert.equal(parseValue(settingByKey('revalidate.url'), 'https://site.example/revalidate/'), 'https://site.example/revalidate');
    assert.throws(() => parseValue(settingByKey('revalidate.url'), 'ftp://site.example'), /http/);
    assert.throws(() => parseValue(settingByKey('google.serviceAccountJson'), '{"type":"user"}'), /service-account key/);
    assert.throws(() => parseValue(settingByKey('google.serviceAccountJson'), 'not json'), /valid JSON/);
  });

  test('a secret is shown by its last four characters, a service account by its email', () => {
    assert.equal(maskSecret(settingByKey('ai.perplexity.apiKey'), 'pplx-0123456789abcdef'), 'ends in cdef');
    assert.equal(maskSecret(settingByKey('ai.perplexity.apiKey'), 'shortkey'), 'set');
    assert.equal(maskSecret(settingByKey('google.serviceAccountJson'), JSON.stringify({ client_email: 'bot@p.iam.gserviceaccount.com' })), 'bot@p.iam.gserviceaccount.com');
  });
});

describe('saving settings (memory store)', () => {
  const vaultKey = config.vault.key;
  const saved = { provider: config.ai.provider, perplexity: { ...config.ai.perplexity }, crawler: { ...config.crawler } };

  before(() => {
    config.vault.key = randomBytes(32).toString('base64');
    _resetVaultKey();
    _resetSettings();
  });
  after(() => {
    _resetAppliedSettings();
    config.vault.key = vaultKey;
    _resetVaultKey();
    Object.assign(config.ai, { provider: saved.provider, perplexity: saved.perplexity });
    Object.assign(config.crawler, saved.crawler);
  });

  test('a saved key is sealed in the store, used by config at once, and never shown back', async () => {
    const key = 'pplx-test-key-0123456789wxyz';
    const list = await saveSettings(admin, { 'ai.perplexity.apiKey': key, 'crawler.maxPagesLimit': '120' });
    assert.equal(config.ai.perplexity.apiKey, key);
    assert.equal(config.crawler.maxPagesLimit, 120);

    const rows = await settingsStore.list();
    const row = rows.find((entry) => entry.key === 'ai.perplexity.apiKey');
    assert.equal(row.secret, true);
    assert.equal(row.value.includes(key), false, 'sealed, not in clear');
    assert.equal(row.updatedBy, 'admin');

    const shown = list.settings.find((entry) => entry.key === 'ai.perplexity.apiKey');
    assert.equal(shown.source, 'saved');
    assert.equal(shown.value, null);
    assert.equal(shown.shown, 'ends in wxyz');
    assert.equal(JSON.stringify(list).includes(key), false, 'the key never leaves the server');
    assert.equal(list.settings.find((entry) => entry.key === 'crawler.maxPagesLimit').value, 120);
  });

  test('Edit reveals one value on request; the list still never carries it', async () => {
    assert.deepEqual(await revealSetting(admin, 'ai.perplexity.apiKey'), { key: 'ai.perplexity.apiKey', value: 'pplx-test-key-0123456789wxyz' });
    assert.equal((await revealSetting(admin, 'crawler.maxPagesLimit')).value, '120');
    await assert.rejects(revealSetting(admin, 'database.url'), /no setting/);
    assert.equal(JSON.stringify(await listSettings()).includes('pplx-test-key-0123456789wxyz'), false);
  });

  test('a bad value saves nothing, not even the good ones beside it', async () => {
    await assert.rejects(saveSettings(admin, { 'crawler.concurrency': '4', 'visibility.country': 'India' }), /two letters/);
    assert.notEqual(config.crawler.concurrency, 4);
    await assert.rejects(saveSettings(admin, { 'no.such.setting': 'x' }), /no setting/);
  });

  test('removing a saved value puts the .env value back', async () => {
    const before = (await listSettings()).settings.find((entry) => entry.key === 'crawler.maxPagesLimit');
    assert.equal(before.source, 'saved');
    await saveSettings(admin, { 'crawler.maxPagesLimit': null });
    assert.equal(config.crawler.maxPagesLimit, saved.crawler.maxPagesLimit);
    const after = (await listSettings()).settings.find((entry) => entry.key === 'crawler.maxPagesLimit');
    assert.notEqual(after.source, 'saved');
  });

  test('at startup saved values are applied; one that cannot be opened (VAULT_KEY changed) is skipped, not fatal', async () => {
    config.ai.perplexity.apiKey = 'from-env';
    const { applied } = await loadSettings();
    assert.equal(applied, 1);
    assert.equal(config.ai.perplexity.apiKey, 'pplx-test-key-0123456789wxyz');

    const current = config.vault.key;
    config.vault.key = randomBytes(32).toString('base64');
    _resetVaultKey();
    config.ai.perplexity.apiKey = 'from-env';
    assert.equal((await loadSettings()).applied, 0);
    assert.equal(config.ai.perplexity.apiKey, 'from-env', '.env still applies');
    config.vault.key = current;
    _resetVaultKey();
  });

  test('without VAULT_KEY a key cannot be saved; a limit still can', async () => {
    const current = config.vault.key;
    config.vault.key = '';
    _resetVaultKey();
    await assert.rejects(saveSettings(admin, { 'n8n.apiKey': 'n8n-api-key-0123456789' }), /VAULT_KEY/);
    await saveSettings(admin, { 'crawler.delayMs': '400' });
    assert.equal(config.crawler.delayMs, 400);
    config.vault.key = current;
    _resetVaultKey();
  });

  test('a pasted service account replaces GSC_KEY_FILE', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 1024 });
    const key = { type: 'service_account', client_email: 'agent@test.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
    const list = await saveSettings(admin, { 'google.serviceAccountJson': JSON.stringify(key) });
    assert.equal(loadServiceAccount().client_email, 'agent@test.iam.gserviceaccount.com');
    assert.equal(serviceAccountEmail(), 'agent@test.iam.gserviceaccount.com');
    const shown = list.settings.find((entry) => entry.key === 'google.serviceAccountJson');
    assert.equal(shown.shown, 'agent@test.iam.gserviceaccount.com');
    assert.equal(JSON.stringify(list).includes('PRIVATE KEY'), false);
    await saveSettings(admin, { 'google.serviceAccountJson': null });
    assert.equal(config.google.serviceAccountJson, '');
  });
});

describe('the App settings API outside app mode', () => {
  test('with the proxy login there are no roles to check, so it is not there at all', async () => {
    const http = await import('node:http');
    const { createApp } = await import('../src/app.js');
    const mode = config.identity.mode;
    config.identity.mode = 'basic';
    const server = http.createServer(createApp(null));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const base = `http://127.0.0.1:${server.address().port}/api/admin/settings`;
      assert.equal((await fetch(base)).status, 404);
      assert.equal((await fetch(base, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ changes: { 'crawler.delayMs': 100 } }) })).status, 404);
    } finally {
      config.identity.mode = mode;
      server.close();
    }
  });
});

describe('which AI does what', () => {
  test('the screen reports the choice the jobs make', async () => {
    const { aiRouting, nonSearchingProvider } = await import('../src/services/ai/aiClient.js');
    const saved = JSON.parse(JSON.stringify(config.ai));
    try {
      for (const name of ['perplexity', 'anthropic', 'openai', 'gemini']) config.ai[name].apiKey = '';
      config.ai.provider = 'perplexity';
      config.ai.perplexity.apiKey = 'pplx-key';
      // Only Perplexity: everything uses it, the careful jobs included (with the code's guards)
      let routing = aiRouting();
      assert.equal(routing.main.provider, 'perplexity');
      assert.equal(routing.search.ready, true);
      assert.deepEqual([routing.careful.provider, routing.careful.fallback], ['perplexity', true]);
      assert.equal(nonSearchingProvider(), null);

      // An Anthropic key: tools and the final check move to it; trends and visibility stay on Perplexity
      config.ai.anthropic.apiKey = 'anthropic-key';
      routing = aiRouting();
      assert.equal(routing.careful.provider, 'anthropic');
      assert.equal(nonSearchingProvider(), 'anthropic');
      assert.equal(routing.search.provider, 'perplexity');

      // A provider that does not search needs no detour
      config.ai.provider = 'anthropic';
      routing = aiRouting();
      assert.equal(routing.main.provider, 'anthropic');
      assert.deepEqual([routing.careful.provider, routing.careful.fallback], ['anthropic', false]);
      assert.equal(JSON.stringify(routing).includes('-key'), false, 'no key in what the screen gets');
    } finally {
      Object.assign(config.ai, saved);
    }
  });
});
