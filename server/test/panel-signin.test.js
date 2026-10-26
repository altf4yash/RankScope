import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { createApp } from '../src/app.js';
import { config } from '../src/config/index.js';
import { _resetLoginLimiter } from '../src/middleware/auth.js';
import { DEFAULT_ADMIN, ensureDefaultAdmin } from '../src/services/auth/index.js';
import { _setPanelFetch, panelModules } from '../src/services/auth/panel.js';
import { _resetAccounts, accountStore } from '../src/store/accountStore.js';
import { siteStore } from '../src/store/siteStore.js';

/** Panel staff sign in with their panel email and password; the panel holds their modules (services/auth/panel.js). */

describe('panel sign-in, end to end (a stand-in panel, app mode, memory stores)', () => {
  const saved = { identity: { ...config.identity }, panel: { ...config.panel } };
  const SECRET = 'panel-secret-0123456789';
  // What the stand-in panel holds: one person, their password and modules
  const panel = { password: 'panel password 1', active: true, modules: { calling: 'write' }, seen: [] };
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
  const staff = client();

  before(async () => {
    Object.assign(config.identity, { mode: 'app', secureCookies: false });
    _resetAccounts();
    _resetLoginLimiter();
    tf = await siteStore.create({ domain: `tf-panel-${Date.now()}.example.com`, name: 'TommyAndFurry', categories: [], competitors: [] });
    other = await siteStore.create({ domain: `other-panel-${Date.now()}.example.com`, name: 'Other', categories: [], competitors: [] });
    Object.assign(config.panel, { apiUrl: 'https://panel-api.example.com/api/', secret: SECRET, siteId: tf.id });
    _setPanelFetch(async (url, options) => {
      const path = new URL(url).pathname.replace(/^\/api/, '');
      const body = options.body ? JSON.parse(options.body) : null;
      panel.seen.push({ method: options.method, path, body, secret: options.headers['X-RankScope-Secret'] });
      const reply = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
      if (options.headers['X-RankScope-Secret'] !== SECRET) return reply(401, { ok: false, message: 'Not authorised.' });
      if (path === '/rankscope/login') {
        if (body.email !== 'meera@tommyandfurry.com' || body.password !== panel.password) return reply(401, { ok: false, code: 'wrong', message: 'Wrong email or password.' });
        if (!Object.keys(panel.modules).length) return reply(403, { ok: false, code: 'no_access', message: 'Your panel account has no RankScope access yet.' });
        return reply(200, { ok: true, user: { id: 42, name: 'Meera Joshi', email: 'meera@tommyandfurry.com' }, modules: panel.modules });
      }
      if (path === '/rankscope/access/42' && options.method === 'GET') return reply(200, { ok: true, active: panel.active, modules: panel.modules });
      if (path === '/rankscope/access/42' && options.method === 'PUT') {
        panel.modules = body.modules;
        return reply(200, { ok: true, modules: panel.modules });
      }
      return reply(404, { ok: false });
    });
    server = http.createServer(createApp(null));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
    await ensureDefaultAdmin();
    await admin.call('POST', '/api/auth/login', { username: 'Admin', password: DEFAULT_ADMIN.password });
    await admin.call('POST', '/api/auth/password', { current: DEFAULT_ADMIN.password, next: 'a decent password' });
  });
  after(() => {
    Object.assign(config.identity, saved.identity);
    Object.assign(config.panel, saved.panel);
    _setPanelFetch();
    server.close();
  });

  test('only modules and levels RankScope knows are taken from the panel', () => {
    assert.deepEqual(panelModules({ calling: 'write', crm: 'manage', seo: 'owner' }), { calling: 'write' });
  });

  test('a panel email and password sign in; the account is made with the panel\'s modules and site', async () => {
    assert.equal((await staff.call('POST', '/api/auth/login', { username: 'meera@tommyandfurry.com', password: 'wrong one' })).status, 401);
    const ok = await staff.call('POST', '/api/auth/login', { username: 'meera@tommyandfurry.com', password: panel.password });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.user.username, 'panel-42');
    assert.equal(ok.body.user.fromPanel, true);
    assert.deepEqual(ok.body.user.access, { admin: false, modules: { calling: 'write' }, sites: [tf.id] });
    assert.equal(panel.seen.at(-1).secret, SECRET);
    const stored = await accountStore.findUser('panel-42');
    assert.equal(stored.passwordHash, null, 'the panel password is never kept');

    assert.deepEqual((await staff.call('GET', '/api/sites')).body.sites.map((site) => site.name), ['TommyAndFurry']);
    assert.equal((await staff.call('GET', `/api/sites/${other.id}/calling`)).status, 403);
    assert.equal((await staff.call('GET', `/api/sites/${tf.id}/marketing/content`)).status, 403);
  });

  test('a super admin changes their modules here: the panel is written first', async () => {
    const { users } = (await admin.call('GET', '/api/users')).body;
    const meera = users.find((user) => user.username === 'panel-42');
    const changed = await admin.call('PATCH', `/api/users/${meera.id}`, { access: { modules: { calling: 'approve', marketing: 'read' }, sites: [tf.id] } });
    assert.equal(changed.status, 200);
    assert.deepEqual(panel.modules, { calling: 'approve', marketing: 'read' });
    assert.equal(panel.seen.at(-1).method, 'PUT');
    assert.notEqual((await staff.call('GET', `/api/sites/${tf.id}/marketing/content`)).status, 403);
    assert.equal((await admin.call('POST', `/api/users/${meera.id}/password`, { password: 'a new one for her' })).status, 409, 'their password is the panel\'s');
  });

  test('every hour the panel is asked again; switched off there means signed out here', async () => {
    const meera = await accountStore.findUser('panel-42');
    await accountStore.updateUser(meera.id, { access: { ...meera.access, panel: { ...meera.access.panel, syncedAt: new Date(Date.now() - 2 * 3_600_000).toISOString() } } });
    panel.modules = { calling: 'read' };
    assert.equal((await staff.call('GET', '/api/auth/state')).body.actor.access.modules.calling, 'read', 'the new level, on the next request');

    const again = await accountStore.findUser('panel-42');
    await accountStore.updateUser(again.id, { access: { ...again.access, panel: { ...again.access.panel, syncedAt: new Date(0).toISOString() } } });
    panel.active = false;
    assert.equal((await staff.call('GET', '/api/sites')).status, 401, 'inactive in the panel: their session stops');
    assert.equal((await accountStore.findUser('panel-42')).status, 'disabled');

    panel.active = true;
    panel.modules = {};
    const refused = await client().call('POST', '/api/auth/login', { username: 'meera@tommyandfurry.com', password: panel.password });
    assert.equal(refused.status, 403);
    assert.match(refused.body.error, /no RankScope access/);
    panel.modules = { calling: 'write' };
    assert.equal((await client().call('POST', '/api/auth/login', { username: 'meera@tommyandfurry.com', password: panel.password })).status, 200, 'given back in the panel: in again');
    assert.equal((await accountStore.findUser('panel-42')).status, 'active');
  });
});
