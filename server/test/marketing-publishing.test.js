import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { ConnectorError, classifyStatus } from '../src/integrations/connector.js';
import { _registerForTests } from '../src/integrations/index.js';
import {
  buildPostBody,
  dataCentreFromCallback,
  messageFor,
  readError,
  readPostResult,
  readPublishStatus,
  supports,
  toChannels,
} from '../src/integrations/zoho-social/shape.js';
import { approve, reject, withdraw } from '../src/services/marketing/approval/index.js';
import { approvalHolds, canonicalJson, check, contentHash } from '../src/services/marketing/approval/rules.js';
import { attachMedia, editContent, keepAttachments, removeContent } from '../src/services/marketing/content/index.js';
import { specFor } from '../src/services/marketing/content/platforms.js';
import { deliveriesOf, idempotencyKey, markPublished, runPublishing, schedulePiece, summarize, unschedule } from '../src/services/marketing/publishing/index.js';
import { imageInfo } from '../src/services/marketing/publishing/media.js';
import { utcToZoned, zonedToUtc } from '../src/services/marketing/publishing/time.js';
import { frequenciesFor, planFor, taskById } from '../src/services/automation/schedule.js';
import { _resetVaultKey, open, parseKey, seal, VaultError } from '../src/services/vault/index.js';
import { contentStore } from '../src/store/contentStore.js';
import { publishingStore } from '../src/store/publishingStore.js';

/** Marketing agent, phase 4: approval and social publishing. */

const person = { type: 'user', id: 'u1', username: 'dev2', name: 'dev2' };
const anonymous = { type: 'anonymous', id: null, username: null, name: 'anonymous' };

function linkedinBody(hook = 'Three questions before you buy dog insurance') {
  return { hook, body: 'Waiting periods, exclusions, and the claim process.', cta: 'Ask us', hashtags: ['PetInsurance'], media: [{ type: 'image', description: 'A beagle', aspectRatio: '1:1', altText: 'Beagle' }], placeholders: [] };
}

async function insertPiece(site, overrides = {}) {
  const spec = specFor('linkedin', 'post');
  const body = overrides.body ?? linkedinBody();
  return contentStore.items.insert({
    siteId: site.id,
    platform: 'linkedin',
    format: 'post',
    title: 'Three questions',
    body,
    text: spec.textOf(body),
    media: body.media,
    hashtags: body.hashtags,
    quality: { score: 92, passed: true, issues: [] },
    status: 'pending_approval',
    approvalStatus: 'pending',
    version: 1,
    ...overrides,
  });
}

const future = (days = 3) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

describe('approval rules', () => {
  test('canonical JSON ignores key order, so a MySQL round trip does not change a hash', () => {
    assert.equal(canonicalJson({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: null } }), canonicalJson({ a: { c: null, d: [1, { x: 1, y: 2 }] }, b: 1 }));
  });

  test('the hash covers what the audience sees and nothing else', () => {
    const row = { platform: 'linkedin', format: 'post', title: 'T', body: { hook: 'a' }, text: 'a', media: [], hashtags: ['x'], status: 'pending_approval' };
    const hash = contentHash(row);
    assert.equal(contentHash({ ...row, status: 'scheduled', scheduledDate: '2026-10-10', costUsd: 1 }), hash, 'status and dates are not content');
    assert.notEqual(contentHash({ ...row, body: { hook: 'b' } }), hash);
    assert.notEqual(contentHash({ ...row, media: [{ url: 'https://x/a.png' }] }), hash, 'an attached image is content');
    assert.notEqual(contentHash({ ...row, hashtags: ['y'] }), hash);
  });

  test('approval needs a named person, a passing review, the pending state and the version that was seen', () => {
    const row = { platform: 'linkedin', format: 'post', title: 'T', body: {}, text: 'x', status: 'pending_approval', quality: { passed: true } };
    assert.equal(check('approve', row, { actor: person }).ok, true);
    assert.equal(check('approve', row, { actor: anonymous }).code, 403);
    assert.equal(check('approve', { ...row, quality: { passed: false } }, { actor: person }).ok, false);
    assert.equal(check('approve', { ...row, status: 'draft' }, { actor: person }).ok, false);
    assert.match(check('approve', row, { actor: person, expectedHash: 'stale' }).reason, /changed while you were reviewing/);
    assert.equal(check('approve', row, { actor: person, expectedHash: contentHash(row) }).ok, true);
    assert.equal(check('approve', { ...row, platform: 'blog', format: 'article' }, { actor: person }).ok, false, 'articles use the pipeline queue');
  });

  test('scheduling requires the approval to still match the content', () => {
    const row = { platform: 'x', format: 'post', title: 'T', body: { text: 'a' }, text: 'a', media: [], hashtags: [], status: 'approved' };
    row.approvedHash = contentHash(row);
    assert.equal(approvalHolds(row), true);
    assert.equal(check('schedule', row).ok, true);
    const edited = { ...row, text: 'b' };
    assert.equal(approvalHolds(edited), false);
    assert.match(check('schedule', edited).reason, /changed since it was approved/);
  });

  test('a scheduled or published piece cannot be edited, regenerated or deleted out from under its schedule', () => {
    for (const status of ['scheduled', 'publishing', 'published']) {
      assert.equal(check('edit', { status }).ok, false, status);
      assert.equal(check('regenerate', { status }).ok, false, status);
    }
    assert.equal(check('delete', { status: 'scheduled' }).ok, false);
    assert.equal(check('delete', { status: 'published' }).ok, true, 'our record of a post can be removed');
    assert.equal(check('edit', { status: 'approved' }).ok, true, 'editing an approved piece is allowed: it voids the approval');
  });
});

describe('credential vault', () => {
  const key = randomBytes(32);

  test('seals and opens a value for the same context only', () => {
    const sealed = seal({ refreshToken: 'r-123' }, 'conn-1', key);
    assert.match(sealed, /^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
    assert.ok(!sealed.includes('r-123'));
    assert.deepEqual(open(sealed, 'conn-1', key), { refreshToken: 'r-123' });
    assert.throws(() => open(sealed, 'conn-2', key), VaultError, 'bound to its connection');
    assert.throws(() => open(sealed, 'conn-1', randomBytes(32)), VaultError, 'wrong key');
    const parts = sealed.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    assert.throws(() => open(parts.join('.'), 'conn-1', key), VaultError, 'tampering is detected');
  });

  test('two seals of the same value differ (fresh IV each time)', () => {
    assert.notEqual(seal('x', 'c', key), seal('x', 'c', key));
  });

  test('keys must be exactly 32 bytes, hex or base64', () => {
    assert.equal(parseKey(''), null);
    assert.equal(parseKey('a'.repeat(64)).length, 32);
    assert.equal(parseKey(randomBytes(32).toString('base64')).length, 32);
    assert.throws(() => parseKey('short'), VaultError);
  });
});

describe('publishing time', () => {
  test('wall-clock time in the brand timezone becomes the right instant', () => {
    assert.equal(zonedToUtc('2026-10-06', '10:00', 'Asia/Kolkata'), '2026-10-06T04:30:00.000Z');
    assert.equal(zonedToUtc('2026-07-01', '09:00', 'America/New_York'), '2026-07-01T13:00:00.000Z', 'EDT');
    assert.equal(zonedToUtc('2026-12-01', '09:00', 'America/New_York'), '2026-12-01T14:00:00.000Z', 'EST');
    // Across the 2026-11-01 fall-back, the offset is the one in force at that wall time
    assert.equal(zonedToUtc('2026-11-01', '12:00', 'America/New_York'), '2026-11-01T17:00:00.000Z');
    assert.deepEqual(utcToZoned('2026-10-06T04:30:00.000Z', 'Asia/Kolkata'), { date: '2026-10-06', time: '10:00' });
    assert.throws(() => zonedToUtc('2026-10-06', '25:00', 'Asia/Kolkata'), RangeError);
  });
});

describe('attached images', () => {
  test('reads format and size from PNG, GIF, JPEG and WebP headers', () => {
    const png = Buffer.alloc(24);
    png.writeUInt32BE(0x89504e47, 0);
    png.writeUInt32BE(1080, 16);
    png.writeUInt32BE(1350, 20);
    assert.deepEqual(imageInfo(png), { format: 'png', width: 1080, height: 1350 });

    const gif = Buffer.from('GIF89a\x40\x01\xf0\x00\x00\x00', 'latin1');
    assert.deepEqual(imageInfo(gif), { format: 'gif', width: 320, height: 240 });

    // SOI, an APP0 segment, then SOF0 with height 600 and width 800
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20, 0x03, 0, 0, 0, 0]);
    assert.deepEqual(imageInfo(jpeg), { format: 'jpg', width: 800, height: 600 });

    const webp = Buffer.alloc(30);
    webp.write('RIFF', 0, 'ascii');
    webp.write('WEBP', 8, 'ascii');
    webp.write('VP8X', 12, 'ascii');
    webp.writeUIntLE(1199, 24, 3);
    webp.writeUIntLE(627, 27, 3);
    assert.deepEqual(imageInfo(webp), { format: 'webp', width: 1200, height: 628 });

    assert.equal(imageInfo(Buffer.from('<html>not an image</html>')), null);
  });

  test('an edit keeps the images already attached to each media item', () => {
    const kept = keepAttachments([{ type: 'image', description: 'new words' }, { type: 'image', description: 'b' }], [{ type: 'image', description: 'old', url: 'https://x/a.png', width: 10, height: 20, size: 5, format: 'png', name: 'a.png' }]);
    assert.equal(kept[0].description, 'new words');
    assert.equal(kept[0].url, 'https://x/a.png');
    assert.equal(kept[1].url, undefined);
  });
});

describe('Zoho Social shapes', () => {
  test('the callback data centre is believed only when it is a known Zoho accounts server', () => {
    assert.equal(dataCentreFromCallback({ accountsServer: 'https://accounts.zoho.eu' }), 'eu');
    assert.equal(dataCentreFromCallback({ location: 'au' }), 'com.au');
    // Our client secret is sent to this host: an unknown one is ignored, never used
    assert.equal(dataCentreFromCallback({ accountsServer: 'https://evil.example', fallback: 'in' }), 'in');
  });

  test('channels map to our platforms, and two on one network are flagged', () => {
    const channels = toChannels([
      { id: 1, network: 'linkedinpage', name: 'Acme', status: 'token_active' },
      { id: 2, network: 'facebookpage', name: 'Page A', status: 'token_active' },
      { id: 3, network: 'facebookpage', name: 'Page B', status: 'token_active' },
      { id: 4, network: 'bluesky', name: 'acme.bsky', status: 'token_reconnect' },
    ]);
    assert.deepEqual(channels.map((channel) => channel.platform), ['linkedin', 'facebook', 'facebook', null]);
    assert.equal(channels[1].details.sharedNetwork, true);
    assert.equal(channels[0].details.sharedNetwork, false);
    assert.equal(channels[3].active, false);
  });

  test('refuses what the API cannot post, with a reason', () => {
    const channel = (network) => toChannels([{ id: 1, network, name: 'x', status: 'token_active' }])[0];
    const image = { url: 'https://x/a.png', width: 1080, height: 1350 };
    assert.equal(supports({ platform: 'linkedin', format: 'post', media: [] }, channel('linkedinpage')).ok, true);
    assert.match(supports({ platform: 'instagram', format: 'post', media: [{ type: 'image' }] }, channel('instagram')).reason, /needs an image/);
    assert.equal(supports({ platform: 'instagram', format: 'post', media: [image] }, channel('instagram')).ok, true);
    assert.match(supports({ platform: 'instagram', format: 'reel', media: [image] }, channel('instagram')).reason, /video/);
    assert.match(supports({ platform: 'x', format: 'post', body: { thread: ['two'] }, media: [] }, channel('twitter')).reason, /threads/);
    assert.match(supports({ platform: 'linkedin', format: 'carousel', media: [image] }, channel('linkedinpage')).reason, /two attached images/);
    assert.match(supports({ platform: 'youtube', format: 'video', media: [] }, channel('youtube')).reason, /videos/);
  });

  test('builds the documented request body: network + brand, epoch milliseconds, measured media', () => {
    const body = buildPostBody(
      { platform: 'linkedin', text: 'Hello', channel: { network: 'linkedinpage' } },
      { brandId: 99, uploaded: [{ filePath: '/ViewProfilePicture.do?fileId=1', name: 'a.jpg', size: 10, format: 'jpg', width: 1080, height: 1350, altText: 'A dog' }], scheduleAt: '2026-10-06T04:30:00.000Z' },
    );
    assert.deepEqual(body, {
      post: {
        messages: [
          {
            channels: [{ network: 'linkedinpage', brand_id: '99' }],
            message: 'Hello',
            has_media: 'image',
            medias: [{ file_path: '/ViewProfilePicture.do?fileId=1', name: 'a.jpg', size: 10, type: 'image', format: 'jpg', width: 1080, height: 1350, alt_text: 'A dog' }],
          },
        ],
        schedule_time: 1791261000000,
        type: 'schedule',
      },
    });
  });

  test('a Google Business button line is not posted literally', () => {
    assert.equal(messageFor({ platform: 'google_business', text: 'Now open\n\nCall us\n\n[Learn more]' }), 'Now open\n\nCall us');
    assert.equal(messageFor({ platform: 'linkedin', text: 'Keep [this] text' }), 'Keep [this] text');
  });

  test('HTTP 200 is not success: each answer is read for what it says', () => {
    assert.deepEqual(readPostResult({ data: [{ success: true, post_id: '37715000010618020', brand_id: '5', is_approval_needed: false, message: 'All set!' }] }, '5'), {
      ok: true,
      postId: '37715000010618020',
      approvalNeeded: false,
      message: 'All set!',
    });
    assert.equal(readPostResult({ data: [{ success: false, message: 'Invalid' }] }, '5').ok, false);
    assert.equal(readPublishStatus({ data: [{ network: 'facebookpage', status: 'published', post_id: '1_2' }] }, 'facebookpage').state, 'published');
    assert.deepEqual(readPublishStatus({ data: [{ network: 'bluesky', status: 'unpublished', error: { code: 3, message: "Sorry, we couldn't publish this." } }] }, 'bluesky'), {
      state: 'failed',
      error: "Sorry, we couldn't publish this.",
    });
    assert.equal(readPublishStatus({ data: [{ network: 'instagram', status: 'scheduled' }] }, 'instagram').state, 'scheduled');
    assert.deepEqual(readError({ error: { code: 401, message: 'INVALID_OAUTHTOKEN' } }, 401), { code: 'INVALID_OAUTHTOKEN', message: 'INVALID_OAUTHTOKEN', oauth: true });
    assert.equal(readError({ code: 'API_NOT_ALLOWED', message: 'API Access is Restricted.' }, 403).code, 'API_NOT_ALLOWED');
  });

  test('only a refusal the service certainly did not act on is retryable', () => {
    assert.deepEqual(classifyStatus(503), { retryable: true, ambiguous: false });
    assert.deepEqual(classifyStatus(500), { retryable: false, ambiguous: true });
    assert.deepEqual(classifyStatus(400), { retryable: false, ambiguous: false });
  });
});

describe('the publishing task', () => {
  test('runs every tick when on, and only it may', () => {
    assert.ok(frequenciesFor(taskById('publishing')).includes('continuous'));
    assert.ok(!frequenciesFor(taskById('crawl')).includes('continuous'));
    const plan = planFor({ automation: {}, lastRunAt: { publishing: new Date(Date.now() - 11 * 60_000).toISOString() } });
    const task = plan.tasks.find((entry) => entry.id === 'publishing');
    assert.equal(task.frequency, 'continuous');
    assert.equal(task.due, true);
    assert.equal(planFor({ automation: { paused: true } }).tasks.find((entry) => entry.id === 'publishing').due, false, 'Pause all stops it');
  });
});

describe('approval and publishing, end to end (memory stores, fake connector)', () => {
  const site = { id: randomUUID(), domain: 'example.com', name: 'Acme' };
  const provider = config.ai.provider;
  const vaultKey = config.vault.key;
  const calls = [];
  let behaviour = 'ok';

  const fake = {
    id: 'fake-social',
    label: 'Fake Social',
    capabilities: { oauth: false, channels: true, schedule: true, publishNow: true, cancel: true, status: true, media: ['image'], metrics: false },
    supports: () => ({ ok: true }),
    async schedule(context, post) {
      calls.push({ action: 'schedule', post, credentials: context.credentials });
      if (behaviour === 'busy') throw new ConnectorError('Try later', { retryable: true, status: 503 });
      if (behaviour === 'timeout') throw new ConnectorError('Timed out', { ambiguous: true });
      return { externalId: `ext-${calls.length}`, state: 'scheduled' };
    },
    async publishNow(_context, post) {
      calls.push({ action: 'publish', post });
      return { externalId: `ext-${calls.length}`, state: 'pending' };
    },
    async cancel(_context, externalId) {
      calls.push({ action: 'cancel', externalId });
    },
    async status() {
      return { state: 'published', url: 'https://linkedin.example/post/1' };
    },
  };

  let channel;
  before(async () => {
    config.ai.provider = 'none-in-tests';
    config.vault.key = randomBytes(32).toString('base64');
    _resetVaultKey();
    _registerForTests(fake);
    const connection = await publishingStore.connections.insert({ siteId: site.id, connector: 'fake-social', status: 'connected', settings: {} });
    await publishingStore.connections.update(site.id, connection.id, { credentials: seal({ token: 'secret' }, connection.id) });
    channel = await publishingStore.channels.insert({ siteId: site.id, connectionId: connection.id, connector: 'fake-social', externalId: 'c1', platform: 'linkedin', network: 'linkedinpage', name: 'Acme page', enabled: true, details: {} });
  });
  after(() => {
    config.ai.provider = provider;
    config.vault.key = vaultKey;
    _resetVaultKey();
  });

  test('an anonymous request cannot approve; a named person can, and the decision is kept with its hash', async () => {
    const piece = await insertPiece(site);
    await assert.rejects(approve(site, piece.id, {}, anonymous), /named person/);
    const approved = await approve(site, piece.id, { expectedHash: contentHash(piece), note: 'Good' }, person);
    assert.equal(approved.status, 'approved');
    assert.equal(approved.approvedBy, 'dev2');
    assert.equal(approved.approvedHash, contentHash(piece));
    const history = await publishingStore.approvals.find({ siteId: site.id, contentId: piece.id });
    assert.equal(history.length, 1);
    assert.equal(history[0].decision, 'approved');
  });

  test('an approval for content the approver did not see is refused', async () => {
    const piece = await insertPiece(site);
    await assert.rejects(approve(site, piece.id, { expectedHash: 'f'.repeat(64) }, person), /changed while you were reviewing/);
  });

  test('a rejection needs a reason; withdrawing returns it to the queue', async () => {
    const piece = await insertPiece(site);
    await assert.rejects(reject(site, piece.id, {}, person), /Say why/);
    assert.equal((await reject(site, piece.id, { note: 'Wrong tone' }, person)).status, 'rejected');
    const other = await insertPiece(site);
    await approve(site, other.id, {}, person);
    const back = await withdraw(site, other.id, {}, person);
    assert.equal(back.status, 'pending_approval');
    assert.equal(back.approvedHash, null);
  });

  test('an edit after approval voids the approval, so it cannot be scheduled', async () => {
    const piece = await insertPiece(site);
    await approve(site, piece.id, {}, person);
    const edited = await editContent(site, piece.id, { body: { hook: 'A different hook entirely' } }, person);
    assert.notEqual(edited.status, 'approved');
    assert.equal(edited.approvedHash, null);
    await assert.rejects(schedulePiece(site, piece.id, { date: future() }, person), /approved/);
  });

  test('scheduled to a connected channel: the connector gets the approved text and the opened credentials; the tick confirms it', async () => {
    const piece = await insertPiece(site);
    await approve(site, piece.id, {}, person);
    const scheduled = await schedulePiece(site, piece.id, { channelId: channel.id, date: future(), time: '09:30' }, person);
    assert.equal(scheduled.status, 'scheduled');
    assert.equal(scheduled.timezone, 'Asia/Kolkata');
    assert.equal(scheduled.publishAt, zonedToUtc(future(), '09:30', 'Asia/Kolkata'));
    const sent = calls.at(-1);
    assert.equal(sent.post.text, piece.text);
    assert.deepEqual(sent.credentials, { token: 'secret' });
    assert.equal(sent.post.idempotencyKey, idempotencyKey(piece.id, contentHash(piece), channel.id));

    // A scheduled piece is locked
    await assert.rejects(editContent(site, piece.id, { body: { hook: 'x' } }, person), /Unschedule it first/);
    await assert.rejects(removeContent(site, piece.id, person), /Unschedule it first/);

    // Before its time nothing is checked; after it, the status check marks it published
    assert.deepEqual(await runPublishing(site, { now: new Date() }), { skip: 'nothing due yet' });
    const result = await runPublishing(site, { now: new Date(Date.now() + 10 * 86_400_000) });
    assert.match(result, /1 published/);
    const done = await contentStore.items.get(site.id, piece.id);
    assert.equal(done.status, 'published');
    assert.equal(done.publishedUrl, 'https://linkedin.example/post/1');
  });

  test('unscheduling cancels it at the service and leaves it approved', async () => {
    const piece = await insertPiece(site);
    await approve(site, piece.id, {}, person);
    await schedulePiece(site, piece.id, { channelId: channel.id, date: future(), time: '10:00' }, person);
    // The post's id at the service lives on its delivery (the piece keeps only what was published)
    const [delivery] = await deliveriesOf(site, piece.id);
    const back = await unschedule(site, piece.id, person);
    assert.equal(back.status, 'approved');
    assert.deepEqual(calls.at(-1), { action: 'cancel', externalId: delivery.externalId });
  });

  test('one approval, several destinations: each delivered on its own, one failure does not block the others', async () => {
    const second = await publishingStore.channels.insert({ siteId: site.id, connectionId: channel.connectionId, connector: 'fake-social', externalId: 'c2', platform: 'linkedin', network: 'linkedinpage', name: 'Second page', enabled: true, details: {} });
    const piece = await insertPiece(site);
    await approve(site, piece.id, {}, person);
    const before = calls.length;
    const scheduled = await schedulePiece(site, piece.id, { channelIds: [channel.id, second.id, null], date: future(), time: '16:00' }, person);
    assert.equal(scheduled.status, 'scheduled');
    const deliveries = await deliveriesOf(site, piece.id);
    assert.equal(deliveries.length, 3);
    assert.equal(calls.length - before, 2, 'each connected destination got its own call');
    assert.equal(new Set(deliveries.map((delivery) => delivery.idempotencyKey)).size, 3, 'one idempotency key per destination');

    // Take one destination off: the others stay scheduled
    const byHand = deliveries.find((delivery) => !delivery.channelId);
    await unschedule(site, piece.id, { deliveryId: byHand.id }, person);
    assert.equal((await deliveriesOf(site, piece.id)).filter((delivery) => delivery.status === 'scheduled').length, 2);
  });

  test('the piece summarises its destinations', () => {
    const at = (offset) => new Date(Date.now() + offset).toISOString();
    assert.equal(summarize([]).status, 'approved');
    assert.equal(summarize([{ status: 'scheduled', publishAt: at(1000) }, { status: 'published', publishedAt: at(0) }]).status, 'scheduled');
    const partial = summarize([
      { status: 'published', publishedAt: at(0), externalId: 'p1', publishedUrl: 'https://x/1', channelId: 'a' },
      { status: 'publish_failed', error: 'Token expired', channelId: 'b' },
    ]);
    assert.equal(partial.status, 'published', 'what went out stays published');
    assert.match(partial.error, /1 of 2 destinations posted, 1 failed: Token expired/);
    assert.equal(partial.publishedUrl, 'https://x/1');
    assert.equal(summarize([{ status: 'publish_failed', error: 'No' }, { status: 'cancelled' }]).status, 'publish_failed');
    assert.equal(summarize([{ status: 'cancelled' }]).status, 'approved');
  });

  test('a passing failure is retried by the tick; an ambiguous one waits for a person', async () => {
    behaviour = 'busy';
    const piece = await insertPiece(site);
    await approve(site, piece.id, {}, person);
    const failed = await schedulePiece(site, piece.id, { channelId: channel.id, date: future(), time: '11:00' }, person);
    assert.equal(failed.status, 'publish_failed');

    behaviour = 'ok';
    assert.match(await runPublishing(site), /1 retried/);
    assert.equal((await contentStore.items.get(site.id, piece.id)).status, 'scheduled');

    behaviour = 'timeout';
    const other = await insertPiece(site);
    await approve(site, other.id, {}, person);
    const unsure = await schedulePiece(site, other.id, { channelId: channel.id, date: future(), time: '12:00' }, person);
    assert.equal(unsure.status, 'publish_failed');
    assert.match(unsure.error, /check there before retrying/);
    behaviour = 'ok';
    const before = calls.length;
    await runPublishing(site);
    assert.equal(calls.filter((call, index) => index >= before && call.action === 'schedule').length, 0, 'not resent automatically');
  });

  test('two schedules of the same piece at once: exactly one reaches the connector', async () => {
    const piece = await insertPiece(site);
    await approve(site, piece.id, {}, person);
    const before = calls.length;
    const results = await Promise.allSettled([
      schedulePiece(site, piece.id, { channelId: channel.id, date: future(), time: '13:00' }, person),
      schedulePiece(site, piece.id, { channelId: channel.id, date: future(), time: '13:00' }, person),
    ]);
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    assert.equal(calls.length - before, 1);
  });

  test('by hand: scheduled without a channel, then marked posted with its link', async () => {
    const piece = await insertPiece(site);
    await approve(site, piece.id, {}, person);
    const scheduled = await schedulePiece(site, piece.id, { date: future(), time: '19:00' }, person);
    assert.equal(scheduled.status, 'scheduled');
    assert.equal(scheduled.channelId, null);
    await assert.rejects(markPublished(site, piece.id, { url: 'ftp://nope' }, person), /http/);
    const posted = await markPublished(site, piece.id, { url: 'https://www.linkedin.com/feed/update/1' }, person);
    assert.equal(posted.status, 'published');
    assert.equal(posted.publishedUrl, 'https://www.linkedin.com/feed/update/1');
  });

  test('times in the past are refused', async () => {
    const piece = await insertPiece(site);
    await approve(site, piece.id, {}, person);
    await assert.rejects(schedulePiece(site, piece.id, { date: '2020-01-01', time: '10:00' }, person), /has already passed/);
    // One minute ahead is in the future but under the lead time: said as such, not called "the past"
    const soon = new Date(Date.now() + 60_000);
    const local = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(soon);
    const part = (type) => local.find((entry) => entry.type === type).value;
    await assert.rejects(
      schedulePiece(site, piece.id, { date: `${part('year')}-${part('month')}-${part('day')}`, time: `${part('hour')}:${part('minute')}` }, person),
      /less than 2 minutes away/,
    );
  });

  test('attaching an image to an approved piece sends it back for approval', async () => {
    const piece = await insertPiece(site);
    await approve(site, piece.id, {}, person);
    await assert.rejects(attachMedia(site, piece.id, 5, { url: 'https://example.com/a.png' }, person), /No such media item/);
    // Detaching needs no network and still counts as a change to what was approved
    await contentStore.items.update(site.id, piece.id, { media: [{ ...piece.media[0], url: 'https://x/a.png', width: 1, height: 1 }] });
    const relocked = await contentStore.items.get(site.id, piece.id);
    await contentStore.items.update(site.id, piece.id, { approvedHash: contentHash(relocked) });
    const detached = await attachMedia(site, piece.id, 0, { url: null }, person);
    assert.equal(detached.status, 'pending_approval');
    assert.equal(detached.media[0].url, undefined);
  });
});
