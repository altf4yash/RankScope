import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { createApp } from '../src/app.js';
import { config } from '../src/config/index.js';
import { _resetLoginLimiter } from '../src/middleware/auth.js';
import { canDo, canSeeSite, cleanAccess, moduleFor, resolveAccess, roleForAccess, siteFor, visibleSites } from '../src/services/auth/access.js';
import { DEFAULT_ADMIN, ensureDefaultAdmin } from '../src/services/auth/index.js';
import { _resetAccounts } from '../src/store/accountStore.js';
import { siteStore } from '../src/store/siteStore.js';

/** Modules × level × sites: who may use what (services/auth/access.js). */

describe('access, pure', () => {
  test('someone saved before modules keeps exactly what their role gave them, on every module and site', () => {
    assert.deepEqual(resolveAccess({ role: 'editor' }), { admin: false, modules: { seo: 'write', marketing: 'write', calling: 'write', messaging: 'write' }, sites: null });
    assert.deepEqual(resolveAccess({ role: 'viewer' }).modules.calling, 'read');
    assert.equal(resolveAccess({ role: 'admin', access: { modules: { seo: 'read' } } }).admin, true, 'a super admin is never narrowed');
    assert.deepEqual(resolveAccess({ role: 'editor', access: { modules: { calling: 'approve', nope: 'write' }, sites: ['s1'] } }), { admin: false, modules: { calling: 'approve' }, sites: ['s1'] });
  });

  test('every API path belongs to its module, or to none when every module shares it', () => {
    assert.equal(moduleFor('/api/sites/s1/calling/calls'), 'calling');
    assert.equal(moduleFor('/api/sites/s1/marketing/content/c1/approve'), 'marketing');
    assert.equal(moduleFor('/api/sites/s1/gsc/queries'), 'seo');
    assert.equal(moduleFor('/api/sites/s1/pipeline'), 'seo');
    assert.equal(moduleFor('/api/crawl/jobs'), 'seo');
    assert.equal(moduleFor('/api/content/linkedin'), 'marketing');
    for (const shared of ['/api/sites', '/api/sites/s1', '/api/sites/s1/assistant/ask', '/api/sites/s1/report', '/api/sites/s1/automation', '/api/me']) assert.equal(moduleFor(shared), null, shared);
    assert.equal(siteFor('/api/sites/s1/calling'), 's1');
    assert.equal(siteFor('/api/sites/inspect'), null);
  });

  test('a level is enough for the levels below it; the workspace is a super admin\'s only', () => {
    const caller = { admin: false, modules: { calling: 'approve', marketing: 'read' }, sites: ['s1'] };
    assert.equal(canDo(caller, 'calling', 'write'), true);
    assert.equal(canDo(caller, 'calling', 'manage'), false);
    assert.equal(canDo(caller, 'marketing', 'write'), false);
    assert.equal(canDo(caller, 'seo', 'read'), false);
    assert.equal(canDo(caller, null, 'write'), true, 'a shared request: write in any module');
    assert.equal(canDo(caller, null, 'admin'), false);
    assert.equal(canDo({ admin: true }, null, 'admin'), true);
    assert.equal(canSeeSite(caller, 's2'), false);
    assert.deepEqual(visibleSites(caller, [{ id: 's1' }, { id: 's2' }]), [{ id: 's1' }]);
    assert.equal(roleForAccess(caller), 'approver', 'the old role column says the highest level');
  });

  test('access typed on the Users screen is checked', () => {
    assert.deepEqual(cleanAccess({ modules: { calling: 'write', seo: '' }, sites: null }), { access: { modules: { calling: 'write' }, sites: null } });
    assert.match(cleanAccess({ modules: { seo: '' } }).error, /at least one module/);
    assert.match(cleanAccess({ modules: { seo: 'owner' } }).error, /The level for SEO, AEO & GEO/);
    assert.match(cleanAccess({ modules: { crm: 'read' } }).error, /no module "crm"/);
    assert.match(cleanAccess({ modules: { seo: 'read' }, sites: ['s9'] }, { siteIds: ['s1'] }).error, /does not exist/);
    assert.match(cleanAccess({ modules: { seo: 'read' }, sites: [] }).error, /at least one site/);
  });
});

describe('access, end to end (app mode, memory stores)', () => {
  const saved = { ...config.identity };
  let server;
  let base;
  let tf;
  let other;

  const client = () => {
    let cookie = '';
    const call = async (method, path, body) => {
      const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    };
    return { call };
  };
  const admin = client();
  const caller = client();

  before(async () => {
    Object.assign(config.identity, { mode: 'app', secureCookies: false });
    _resetAccounts();
    _resetLoginLimiter();
    server = http.createServer(createApp(null));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
    tf = await siteStore.create({ domain: `tf-${Date.now()}.example.com`, name: 'TommyAndFurry', categories: [], competitors: [] });
    other = await siteStore.create({ domain: `other-${Date.now()}.example.com`, name: 'Other', categories: [], competitors: [] });
    await ensureDefaultAdmin();
    await admin.call('POST', '/api/auth/login', { username: 'Admin', password: DEFAULT_ADMIN.password });
    await admin.call('POST', '/api/auth/password', { current: DEFAULT_ADMIN.password, next: 'a decent password' });
  });
  after(() => {
    Object.assign(config.identity, saved);
    server.close();
  });

  test('a calling-only person on one site: their module and site, nothing else', async () => {
    const added = await admin.call('POST', '/api/users', { username: 'caller', password: 'calls all day long', access: { modules: { calling: 'write' }, sites: [tf.id] } });
    assert.equal(added.status, 201);
    assert.deepEqual(added.body.user.access, { admin: false, modules: { calling: 'write' }, sites: [tf.id] });
    assert.equal(added.body.user.role, 'editor');
    await caller.call('POST', '/api/auth/login', { username: 'caller', password: 'calls all day long' });

    const state = await caller.call('GET', '/api/auth/state');
    assert.deepEqual(state.body.actor.access.modules, { calling: 'write' });
    const sites = await caller.call('GET', '/api/sites');
    assert.deepEqual(sites.body.sites.map((site) => site.name), ['TommyAndFurry'], 'only their site is listed');

    assert.notEqual((await caller.call('GET', `/api/sites/${tf.id}/calling`)).status, 403);
    const otherSite = await caller.call('GET', `/api/sites/${other.id}/calling`);
    assert.equal(otherSite.status, 403);
    assert.equal(otherSite.body.code, 'forbidden_site');
    const marketing = await caller.call('GET', `/api/sites/${tf.id}/marketing/content`);
    assert.equal(marketing.status, 403);
    assert.match(marketing.body.error, /You cannot view Digital marketing/);
    assert.equal((await caller.call('GET', '/api/crawl/jobs')).status, 403, 'crawls are SEO');
    const settings = await caller.call('PUT', `/api/sites/${tf.id}/calling/profile`, {});
    assert.equal(settings.status, 403);
    assert.match(settings.body.error, /manage the settings of AI calling/);
    assert.equal((await caller.call('GET', '/api/users')).status, 403, 'people are a super admin\'s');
  });

  test('a super admin changes it; the next request already follows the new access', async () => {
    const { users } = (await admin.call('GET', '/api/users')).body;
    const person = users.find((user) => user.username === 'caller');
    const changed = await admin.call('PATCH', `/api/users/${person.id}`, { access: { modules: { calling: 'manage', marketing: 'read' }, sites: null } });
    assert.equal(changed.status, 200);
    assert.notEqual((await caller.call('GET', `/api/sites/${other.id}/calling`)).status, 403, 'all sites now');
    assert.notEqual((await caller.call('GET', `/api/sites/${tf.id}/marketing/content`)).status, 403);
    assert.equal((await caller.call('POST', `/api/sites/${tf.id}/marketing/ideas`, {})).status, 403, 'view only in marketing');
    assert.equal((await admin.call('PATCH', `/api/users/${person.id}`, { access: { modules: {} } })).status, 400, 'at least one module');
    const promoted = await admin.call('PATCH', `/api/users/${person.id}`, { role: 'admin' });
    assert.equal(promoted.body.user.access.admin, true);
  });

  test('an invite carries its access to the new account', async () => {
    const { link } = (await admin.call('POST', '/api/users/invites', { access: { modules: { seo: 'read' }, sites: [tf.id] } })).body;
    const token = new URL(link).searchParams.get('token');
    const joined = await client().call('POST', '/api/auth/link', { token, username: 'reader', password: 'reads every morning' });
    assert.deepEqual(joined.body.user.access, { admin: false, modules: { seo: 'read' }, sites: [tf.id] });
  });
});
