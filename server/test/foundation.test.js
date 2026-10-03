import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { usernameFrom } from '../src/middleware/actor.js';
import { actorColumns, diffFields, recordEvent, redact, SYSTEM_ACTOR, listEvents } from '../src/services/audit/index.js';
import { articleUrlFor, judgeLiveness, pageShowsArticle } from '../src/services/publish/liveCheck.js';
import { checksumOf, parseMigrationFiles, planMigrations } from '../src/store/migrate.js';

/**
 * The plumbing the marketing agent stands on: migrations, identity, the audit trail, and the
 * "is it actually on the website?" check for published articles.
 */

describe('migrations', () => {
  test('orders files by version and ignores non-SQL files', () => {
    const files = parseMigrationFiles(['010_later.sql', 'README.md', '002_second.sql', '001_first.sql']);
    assert.deepEqual(files.map((file) => file.version), ['001', '002', '010']);
    assert.equal(files[0].name, 'first');
  });

  test('refuses a badly named or duplicated migration rather than skipping it', () => {
    assert.throws(() => parseMigrationFiles(['4_add_column.sql']), /NNN_snake_case/);
    assert.throws(() => parseMigrationFiles(['001_Add-Column.sql']), /NNN_snake_case/);
    assert.throws(() => parseMigrationFiles(['001_one.sql', '001_two.sql']), /share version 001/);
  });

  test('a checksum ignores line endings, so a Windows checkout matches the Linux server', () => {
    assert.equal(checksumOf('CREATE TABLE a;\r\nCREATE TABLE b;\r\n'), checksumOf('CREATE TABLE a;\nCREATE TABLE b;\n'));
    assert.notEqual(checksumOf('CREATE TABLE a;'), checksumOf('CREATE TABLE b;'));
  });

  test('plans pending, edited-after-apply and missing migrations', () => {
    const files = [
      { version: '001', file: '001_a.sql', checksum: 'x' },
      { version: '002', file: '002_b.sql', checksum: 'y' },
      { version: '003', file: '003_c.sql', checksum: 'z' },
    ];
    const plan = planMigrations(files, [
      { version: '001', checksum: 'x' },
      { version: '002', checksum: 'changed' },
      { version: '009', checksum: 'gone' },
    ]);
    assert.deepEqual(plan.pending.map((file) => file.version), ['003']);
    assert.deepEqual(plan.changed.map((file) => file.version), ['002']);
    assert.deepEqual(plan.missing, ['009']);
  });

  test('the migrations shipped in the repo parse, and none edits schema.sql tables with a bare ADD COLUMN IF NOT EXISTS', () => {
    const dir = path.join(import.meta.dirname, '../src/store/migrations');
    const names = fs.readdirSync(dir);
    const files = parseMigrationFiles(names);
    assert.ok(files.length >= 3);
    for (const file of files) {
      const sql = fs.readFileSync(path.join(dir, file.file), 'utf8');
      // MySQL 8.0 has no ADD COLUMN IF NOT EXISTS; it would fail on the production server
      assert.doesNotMatch(sql, /ADD COLUMN IF NOT EXISTS/i, file.file);
    }
  });
});

describe('identity', () => {
  const basic = (user, pass) => `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
  const headers = (map) => (name) => map[name.toLowerCase()];

  test('reads the username from the proxy Basic auth header and discards the password', () => {
    const identity = { mode: 'basic', header: 'x-remote-user', devUser: '' };
    assert.equal(usernameFrom(headers({ authorization: basic('Dev2', 's3cret:with:colons') }), identity), 'dev2');
  });

  test('a header-mode proxy names the user in its own header', () => {
    const identity = { mode: 'header', header: 'x-remote-user', devUser: '' };
    assert.equal(usernameFrom(headers({ 'x-remote-user': 'Asha' }), identity), 'asha');
    // A Basic header is not trusted in header mode
    assert.equal(usernameFrom(headers({ authorization: basic('mallory', 'x') }), identity), null);
  });

  test('falls back to the development user, then to anonymous', () => {
    assert.equal(usernameFrom(headers({}), { mode: 'basic', devUser: 'local-dev' }), 'local-dev');
    assert.equal(usernameFrom(headers({}), { mode: 'basic', devUser: '' }), null);
    assert.equal(usernameFrom(headers({ authorization: basic('x', 'y') }), { mode: 'none', devUser: '' }), null);
  });

  test('rejects a malformed header and a username with control characters', () => {
    const identity = { mode: 'basic', devUser: '' };
    assert.equal(usernameFrom(headers({ authorization: 'Basic !!!' }), identity), null);
    assert.equal(usernameFrom(headers({ authorization: 'Bearer abc' }), identity), null);
    assert.equal(usernameFrom(headers({ authorization: basic('evil\nname', 'x') }), identity), null);
  });
});

describe('audit trail', () => {
  test('redacts anything that looks like a credential, however deep', () => {
    const out = redact({
      accessToken: 'abc',
      nested: { refresh_token: 'def', apiKey: 'ghi', note: 'kept' },
      list: [{ password: 'x', ok: 1 }],
    });
    assert.equal(out.accessToken, '[redacted]');
    assert.equal(out.nested.refresh_token, '[redacted]');
    assert.equal(out.nested.apiKey, '[redacted]');
    assert.equal(out.nested.note, 'kept');
    assert.deepEqual(out.list, [{ password: '[redacted]', ok: 1 }]);
  });

  test('records only the fields that changed', () => {
    const changes = diffFields({ a: 1, b: ['x'], c: null }, { a: 1, b: ['x', 'y'], c: 'new' }, ['a', 'b', 'c']);
    assert.deepEqual(changes.map((change) => change.field), ['b', 'c']);
    assert.deepEqual(changes[0], { field: 'b', before: ['x'], after: ['x', 'y'] });
  });

  test('names the actor, and the scheduler when there is none', () => {
    assert.deepEqual(actorColumns({ type: 'user', id: 'u1', username: 'dev2' }), { actorType: 'user', actorId: 'u1', actorName: 'dev2' });
    assert.deepEqual(actorColumns(null), { actorType: 'system', actorId: null, actorName: 'scheduler' });
    assert.equal(actorColumns(SYSTEM_ACTOR).actorType, 'system');
  });

  test('writes an event that can be read back, and marks failures', async () => {
    const siteId = `site-${Date.now()}`;
    await recordEvent({ actor: { type: 'user', id: 'u1', username: 'dev2' }, siteId, action: 'draft.approve', summary: 'Approved "x"' });
    await recordEvent({ actor: null, siteId, action: 'draft.publish', error: new Error('blocked'), details: { token: 'secret' } });
    const events = await listEvents({ siteId });
    assert.equal(events.length, 2);
    const failed = events.find((event) => event.action === 'draft.publish');
    assert.equal(failed.result, 'error');
    assert.equal(failed.error, 'blocked');
    assert.equal(failed.details.token, '[redacted]');
  });
});

describe('published article live check', () => {
  test('builds the article URL from the configured template, the crawl start URL, or the domain', () => {
    assert.equal(
      articleUrlFor({ domain: 'example.com', publish: { articleUrl: 'https://blog.example.com/posts/{slug}' } }, 'a-b'),
      'https://blog.example.com/posts/a-b',
    );
    assert.equal(
      articleUrlFor({ domain: 'tommyandfurry.com', crawlDefaults: { startUrl: 'https://insurance.tommyandfurry.com/home' } }, 'pet-cover'),
      'https://insurance.tommyandfurry.com/blog/pet-cover',
    );
    assert.equal(articleUrlFor({ domain: 'example.com' }, 'x'), 'https://example.com/blog/x');
  });

  test('recognises the article by its title, allowing for a site-name suffix and HTML entities', () => {
    const html = '<html><head><title>Pet Insurance &amp; Claims Explained | Acme</title></head><body><h1>Other</h1></body></html>';
    assert.equal(pageShowsArticle(html, 'Pet insurance & claims explained'), true);
    assert.equal(pageShowsArticle('<html><body><div id="root"></div></body></html>', 'Pet insurance & claims explained'), false);
  });

  test('a 200 that does not show the article is not "live"', () => {
    assert.equal(judgeLiveness({ expected: 'live', httpStatus: 200, showsArticle: true }).status, 'live');
    assert.equal(judgeLiveness({ expected: 'live', httpStatus: 200, showsArticle: false }).status, 'mismatch');
    assert.equal(judgeLiveness({ expected: 'live', httpStatus: 404, showsArticle: false }).status, 'missing');
    assert.equal(judgeLiveness({ expected: 'live', httpStatus: 503, showsArticle: false }).status, 'error');
    assert.equal(judgeLiveness({ expected: 'live', networkError: 'Request timed out' }).status, 'error');
  });

  test('a withdrawn article still served is flagged; one that is gone is confirmed removed', () => {
    assert.equal(judgeLiveness({ expected: 'withdrawn', httpStatus: 200, showsArticle: true }).status, 'still_live');
    assert.equal(judgeLiveness({ expected: 'withdrawn', httpStatus: 404, showsArticle: false }).status, 'removed');
    // An SPA answering 200 with its not-found screen has removed it too
    assert.equal(judgeLiveness({ expected: 'withdrawn', httpStatus: 200, showsArticle: false }).status, 'removed');
  });
});
