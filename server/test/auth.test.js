import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { createApp } from '../src/app.js';
import { config } from '../src/config/index.js';
import { _resetLoginLimiter, parseCookies, sameOriginRequest, sessionCookie } from '../src/middleware/auth.js';
import { hashPassword, passwordProblem, verifyPassword } from '../src/services/auth/passwords.js';
import { DEFAULT_ADMIN, ensureDefaultAdmin, resetAdminPassword } from '../src/services/auth/index.js';
import { abilities, isPublic, levelFor } from '../src/services/auth/policy.js';
import { _resetAccounts } from '../src/store/accountStore.js';

/** Sign-in inside the app (IDENTITY_MODE=app): passwords, sessions, roles, invites and resets. */

describe('the role policy', () => {
  test('each request needs the right level; a new route is an editor\'s by default', () => {
    const cases = [
      ['GET', '/api/sites/s1/marketing/content', 'read'],
      ['POST', '/api/sites/s1/marketing/content', 'write'],
      ['POST', '/api/sites/s1/marketing/tools/viral/run', 'write'],
      ['POST', '/api/sites/s1/marketing/content/c1/approve', 'approve'],
      ['POST', '/api/sites/s1/marketing/content/c1/schedule', 'approve'],
      ['POST', '/api/sites/s1/pipeline/drafts/d1/publish', 'approve'],
      ['POST', '/api/sites/s1/visibility/sweep', 'approve'],
      // A module's own settings are its managers' (access.js); the workspace stays a super admin's
      ['POST', '/api/sites/s1/marketing/connections/n8n/setup', 'manage'],
      ['DELETE', '/api/sites/s1/marketing/connections/c1', 'manage'],
      ['PUT', '/api/sites/s1/calling/profile', 'manage'],
      ['POST', '/api/sites/inspect', 'admin'],
      ['PUT', '/api/sites/s1/automation', 'admin'],
      ['POST', '/api/sites', 'admin'],
      ['DELETE', '/api/sites/s1', 'admin'],
      ['GET', '/api/users', 'admin'],
      ['POST', '/api/users/u1/password', 'admin'],
      ['GET', '/api/admin/settings', 'admin'],
      ['PUT', '/api/admin/settings', 'admin'],
      ['GET', '/api/admin/settings/ai.perplexity.apiKey/value', 'admin'],
      ['GET', '/api/sites/s1/marketing/connections', 'read'],
    ];
    for (const [method, path, level] of cases) assert.equal(levelFor(method, path), level, `${method} ${path}`);
    assert.deepEqual(abilities('editor'), { read: true, write: true, approve: false, manage: false, admin: false });
    assert.deepEqual(abilities('approver'), { read: true, write: true, approve: true, manage: false, admin: false });
    assert.equal(abilities('admin').manage, true);
    assert.equal(abilities('nobody').read, false);
    assert.ok(isPublic('/api/hooks/n8n/s1/result') && isPublic('/api/auth/login') && isPublic('/api/public/posts'));
    assert.equal(isPublic('/api/sites'), false);
  });

  test('passwords: scrypt round trip, and the rules for a new one', async () => {
    const hash = await hashPassword('correct horse battery');
    assert.match(hash, /^scrypt\$16384\$8\$1\$/);
    assert.equal(await verifyPassword('correct horse battery', hash), true);
    assert.equal(await verifyPassword('wrong horse battery', hash), false);
    assert.match(passwordProblem('short'), /at least 10/);
    assert.equal(passwordProblem('aniket-is-great'), null, 'the username may be part of it');
    assert.match(passwordProblem('password123456'), /easy/);
    assert.equal(passwordProblem('a long and decent one'), null);
  });

  test('cookies and the same-origin check', () => {
    assert.deepEqual(parseCookies('a=1; rs_session=abc%3D; bad'), { a: '1', rs_session: 'abc=' });
    const cookie = sessionCookie('tok', { secure: true, maxAgeDays: 1 });
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.match(cookie, /Secure/);
    assert.match(sessionCookie(null, { secure: false }), /Max-Age=0/);
    assert.equal(sameOriginRequest({ origin: 'https://seo-ai.regtechapi.in', host: 'seo-ai.regtechapi.in' }), true);
    assert.equal(sameOriginRequest({ origin: 'https://evil.example', host: 'seo-ai.regtechapi.in' }), false);
    assert.equal(sameOriginRequest({ referer: 'https://evil.example/page', host: 'seo-ai.regtechapi.in' }), false);
    assert.equal(sameOriginRequest({ host: 'seo-ai.regtechapi.in' }), true, 'no Origin: not a browser form');
  });
});

describe('signing in, end to end (app mode, memory stores)', () => {
  const saved = { ...config.identity };
  let server;
  let base;

  before(async () => {
    Object.assign(config.identity, { mode: 'app', secureCookies: false });
    _resetAccounts();
    _resetLoginLimiter();
    server = http.createServer(createApp(null));
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => {
    Object.assign(config.identity, saved);
    server.close();
  });

  /** A tiny client that keeps its own session cookie. */
  const client = () => {
    let cookie = '';
    const call = async (method, path, body, headers = {}) => {
      const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    };
    return { call, get cookie() {
      return cookie;
    } };
  };

  const admin = client();
  const editor = client();

  test('nothing is open before sign-in; the default admin must choose a new password before anything else', async () => {
    const anonymous = client();
    assert.equal((await anonymous.call('GET', '/api/sites')).status, 401);
    assert.equal(await ensureDefaultAdmin(), true);
    assert.equal(await ensureDefaultAdmin(), false, 'only while nobody can sign in');

    // "Admin" signs in in any case
    const signed = await admin.call('POST', '/api/auth/login', { username: 'Admin', password: DEFAULT_ADMIN.password });
    assert.equal(signed.status, 200);
    assert.equal(signed.body.user.mustChangePassword, true);
    assert.match(admin.cookie, /^rs_session=/);
    assert.equal((await admin.call('GET', '/api/auth/state')).body.mustChangePassword, true);
    const blocked = await admin.call('GET', '/api/sites');
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.code, 'password_change_required');

    assert.equal((await admin.call('POST', '/api/auth/password', { current: DEFAULT_ADMIN.password, next: 'short' })).status, 400, 'the rules apply to the new one');
    assert.equal((await admin.call('POST', '/api/auth/password', { current: DEFAULT_ADMIN.password, next: 'a decent password' })).status, 204);
    assert.equal((await admin.call('GET', '/api/auth/state')).body.mustChangePassword, false);
    assert.notEqual((await admin.call('GET', '/api/sites')).status, 403);
    assert.equal((await admin.call('GET', '/api/me')).body.actor.username, 'admin');
    assert.equal((await client().call('POST', '/api/auth/login', { username: 'admin', password: DEFAULT_ADMIN.password })).status, 401, 'the default password is gone');
  });

  test('wrong passwords say nothing about which part was wrong, and five lock the account', async () => {
    _resetLoginLimiter();
    // A right password clears the earlier wrong one, so the count starts at zero
    assert.equal((await client().call('POST', '/api/auth/login', { username: 'admin', password: 'a decent password' })).status, 200);
    const guesser = client();
    assert.equal((await guesser.call('POST', '/api/auth/login', { username: 'ghost', password: 'whatever it is' })).body.error, 'Wrong username or password.');
    for (let attempt = 0; attempt < 5; attempt += 1) assert.equal((await guesser.call('POST', '/api/auth/login', { username: 'admin', password: 'not the password' })).status, 401);
    assert.equal((await guesser.call('POST', '/api/auth/login', { username: 'admin', password: 'a decent password' })).status, 429, 'locked even with the right one');
  });

  test('an invite makes an editor, who can write but not approve or manage people', async () => {
    const { link } = (await admin.call('POST', '/api/users/invites', { role: 'editor', email: 'meera@example.com' })).body;
    const token = new URL(link).searchParams.get('token');
    assert.match(link, /\/join\?token=/);
    assert.deepEqual((await client().call('GET', `/api/auth/link?token=${token}`)).body.role, 'editor');
    const joined = await editor.call('POST', '/api/auth/link', { token, username: 'meera', displayName: 'Meera', password: 'she has a good one here' });
    assert.equal(joined.body.user.role, 'editor');
    assert.equal((await client().call('POST', '/api/auth/link', { token, username: 'meera2', password: 'she has a good one here' })).status, 404, 'one use');

    const approve = await editor.call('POST', '/api/sites/s1/marketing/content/c1/approve', {});
    assert.equal(approve.status, 403);
    assert.match(approve.body.error, /You cannot approve and publish in Digital marketing/);
    assert.equal((await editor.call('GET', '/api/users')).status, 403);
    assert.equal((await editor.call('GET', '/api/admin/settings')).status, 403, 'App settings are admins only');
    assert.equal((await editor.call('PUT', '/api/admin/settings', { changes: { 'crawler.delayMs': 100 } })).status, 403);
    assert.equal((await admin.call('GET', '/api/admin/settings')).status, 200);
    assert.notEqual((await editor.call('GET', '/api/sites')).status, 403, 'reading is fine');
  });

  test('a change sent from another site\'s page is refused', async () => {
    assert.equal((await editor.call('POST', '/api/sites/s1/marketing/leads', { name: 'x' }, { origin: 'https://evil.example' })).status, 403);
  });

  test('the last admin cannot be demoted; a reset link ends old sessions; a disabled user is out at once', async () => {
    const { users } = (await admin.call('GET', '/api/users')).body;
    const me = users.find((user) => user.username === 'admin');
    const meera = users.find((user) => user.username === 'meera');
    assert.equal(JSON.stringify(users).includes('scrypt'), false, 'no hash on the screen');
    assert.match((await admin.call('PATCH', `/api/users/${me.id}`, { role: 'editor' })).body.error, /last admin/);
    assert.match((await admin.call('PATCH', `/api/users/${me.id}`, { status: 'disabled' })).body.error, /your own account/);

    const { link } = (await admin.call('POST', `/api/users/${meera.id}/reset`)).body;
    assert.equal((await editor.call('GET', '/api/sites')).status, 401, 'her old session ended');
    const token = new URL(link).searchParams.get('token');
    const reset = await editor.call('POST', '/api/auth/link', { token, password: 'she picked a new one here' });
    assert.equal(reset.body.user.username, 'meera');

    await admin.call('PATCH', `/api/users/${meera.id}`, { status: 'disabled' });
    assert.equal((await editor.call('GET', '/api/sites')).status, 401);
    assert.equal((await client().call('POST', '/api/auth/login', { username: 'meera', password: 'she picked a new one here' })).status, 401);
  });

  test('an admin adds a user with a password and can set it again; only the default admin is made to change it', async () => {
    const added = await admin.call('POST', '/api/users', { username: 'ravi', displayName: 'Ravi', role: 'approver', password: 'a starting password' });
    assert.equal(added.status, 201);
    assert.equal(added.body.user.mustChangePassword, false);
    assert.equal((await admin.call('POST', '/api/users', { username: 'ravi', role: 'editor', password: 'another starting one' })).status, 409, 'taken');

    const ravi = client();
    await ravi.call('POST', '/api/auth/login', { username: 'ravi', password: 'a starting password' });
    assert.notEqual((await ravi.call('GET', '/api/sites')).status, 403, 'straight in');

    // Forgotten: the admin sets one; it works at once and his old sessions end
    const set = await admin.call('POST', `/api/users/${added.body.user.id}/password`, { password: 'replacement password here' });
    assert.equal(set.body.user.mustChangePassword, false);
    assert.equal((await ravi.call('GET', '/api/sites')).status, 401, 'signed out');
    const again = client();
    assert.equal((await again.call('POST', '/api/auth/login', { username: 'ravi', password: 'replacement password here' })).status, 200);
    assert.notEqual((await again.call('GET', '/api/sites')).status, 403);
    const me = (await admin.call('GET', '/api/users')).body.users.find((user) => user.username === 'admin');
    assert.match((await admin.call('POST', `/api/users/${me.id}/password`, { password: 'whatever goes here' })).body.error, /your own row/);
  });

  test('reset-admin: a forgotten admin password goes back to the default, which must be changed', async () => {
    const before = admin.cookie;
    const { user, created } = await resetAdminPassword();
    assert.equal(created, false);
    assert.equal(user.mustChangePassword, true);
    assert.equal((await fetch(`${base}/api/sites`, { headers: { cookie: before } })).status, 401, 'old sessions end');
    _resetLoginLimiter();
    const back = client();
    assert.equal((await back.call('POST', '/api/auth/login', { username: 'Admin', password: DEFAULT_ADMIN.password })).status, 200);
    assert.equal((await back.call('GET', '/api/sites')).body.code, 'password_change_required');
    assert.equal((await back.call('POST', '/api/auth/password', { current: DEFAULT_ADMIN.password, next: 'a decent password again' })).status, 204);
    // Another account, created as an admin when it does not exist
    const other = await resetAdminPassword({ username: 'Rescue', password: 'Temp-1234' });
    assert.deepEqual([other.created, other.user.username, other.user.role], [true, 'rescue', 'admin']);
  });

  test('signing out clears the cookie and the session', async () => {
    const before = admin.cookie;
    assert.equal((await admin.call('POST', '/api/auth/logout')).status, 204);
    assert.equal((await fetch(`${base}/api/sites`, { headers: { cookie: before } })).status, 401);
  });
});
