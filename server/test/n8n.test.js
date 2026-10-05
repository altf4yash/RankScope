import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { n8nConnector } from '../src/integrations/n8n/index.js';
import { channelsFrom, parseAccounts, parseConnectRequest, parseMetrics, parseResult, publishEvent, readPublishResponse, supports } from '../src/integrations/n8n/shape.js';
import { starterWorkflow } from '../src/integrations/n8n/workflow.js';
import { approve } from '../src/services/marketing/approval/index.js';
import { specFor } from '../src/services/marketing/content/platforms.js';
import { authenticate, receive } from '../src/services/marketing/inbound/index.js';
import { connectWithToken, updateAccounts } from '../src/services/marketing/publishing/connections.js';
import { deliveriesOf, publishNow, runPublishing, schedulePiece } from '../src/services/marketing/publishing/index.js';
import { _resetVaultKey } from '../src/services/vault/index.js';
import { contentStore } from '../src/store/contentStore.js';
import { metricsStore } from '../src/store/metricsStore.js';
import { publishingStore } from '../src/store/publishingStore.js';

/** Marketing M6: n8n as a publishing and data hub. */

const SECRET = 'n8n-secret-0123456789-abcdefghij';

/** A stand-in n8n: a webhook that checks the header and answers as `reply(body)` decides. */
function fakeN8n(reply) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    if (req.url !== '/webhook/rankscope-publish') return res.writeHead(404).end('{"message":"not registered"}');
    if (req.headers['x-rankscope-secret'] !== SECRET) return res.writeHead(403).end('Authorization data is wrong!');
    const body = JSON.parse(raw);
    seen.push(body);
    const out = body.event === 'ping' ? { ok: true } : reply(body);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, seen, url: `http://127.0.0.1:${server.address().port}` })));
}

describe('n8n shapes', () => {
  test('connecting: a webhook path, a long secret, at least one account', () => {
    assert.match(parseConnectRequest({ webhookPath: 'rankscope', secret: SECRET, platforms: ['linkedin'] }).error, /webhook path/);
    assert.match(parseConnectRequest({ webhookPath: '/webhook/x', secret: 'short', platforms: ['linkedin'] }).error, /24 characters/);
    assert.match(parseConnectRequest({ webhookPath: '/webhook/x', secret: SECRET, platforms: [] }).error, /at least one account/);
    assert.match(parseConnectRequest({ webhookPath: '/webhook/x', secret: SECRET, platforms: ['myspace'] }).error, /not a platform/);
    // The older form: a list of platforms, one account each
    const ok = parseConnectRequest({ webhookPath: '/webhook/rankscope-publish', secret: SECRET, platforms: ['linkedin', 'facebook', 'linkedin'], names: { linkedin: 'Tommy & Furry page' } });
    assert.deepEqual(ok.settings, {
      webhookPath: '/webhook/rankscope-publish',
      accounts: [{ platform: 'linkedin', name: 'Tommy & Furry page', targetId: null }, { platform: 'facebook', name: 'Facebook', targetId: null }],
    });
    assert.deepEqual(channelsFrom(ok.settings).map((channel) => [channel.externalId, channel.platform, channel.name]), [
      ['n8n:linkedin', 'linkedin', 'Tommy & Furry page'],
      ['n8n:facebook', 'facebook', 'Facebook'],
    ]);
    // A connection saved before accounts existed keeps its channel ids
    assert.deepEqual(channelsFrom({ platforms: ['facebook'], names: { facebook: 'TF' } }).map((channel) => channel.externalId), ['n8n:facebook']);
  });

  test('several accounts on one platform, each with its own id', () => {
    const { accounts } = parseAccounts([
      { platform: 'facebook', name: 'Tommy & Furry', targetId: '1386496117874573' },
      { platform: 'facebook', name: 'NovaCred', targetId: '2200000000000001' },
      { platform: 'linkedin', name: '', targetId: 'urn:li:organization:42' },
    ]);
    assert.deepEqual(accounts.map((account) => account.name), ['Tommy & Furry', 'NovaCred', 'LinkedIn urn:li:organization:42']);
    assert.deepEqual(channelsFrom({ accounts }).map((channel) => channel.externalId), ['n8n:facebook:1386496117874573', 'n8n:facebook:2200000000000001', 'n8n:linkedin:urn:li:organization:42']);
    assert.equal(channelsFrom({ accounts })[1].details.targetId, '2200000000000001');

    assert.match(parseAccounts([{ platform: 'facebook', targetId: '1' }, { platform: 'facebook' }]).error, /each needs its ID/);
    assert.match(parseAccounts([{ platform: 'facebook', targetId: '1' }, { platform: 'facebook', targetId: '1' }]).error, /listed twice/);
    assert.match(parseAccounts([{ platform: 'facebook', targetId: 'a b' }]).error, /only letters/);
    assert.match(parseAccounts(Array.from({ length: 41 }, (_, i) => ({ platform: 'x', targetId: String(i) }))).error, /At most 40/);
    assert.equal(parseAccounts([{ platform: 'facebook' }]).accounts[0].targetId, null, 'one account per platform needs no id');
  });

  test('the publish event carries the caption, split media and where to report back', () => {
    const event = publishEvent({
      post: {
        idempotencyKey: 'k'.repeat(64), contentId: 'c1', platform: 'instagram', format: 'reel', title: 'T',
        caption: 'The caption', text: 'Hook: script…', hashtags: ['dogs'],
        media: [{ url: 'https://cdn/a.jpg', kind: 'image', width: 1, height: 1 }, { url: 'https://cdn/v.mp4', kind: 'video' }],
        body: {},
      },
      channel: { name: 'tommyandfurry' },
      site: { id: 's1', domain: 'tommyandfurry.com', name: 'TF' },
      callbackUrl: 'http://localhost:5000/api/hooks/n8n/s1/result',
    });
    assert.equal(event.event, 'publish');
    assert.equal(event.caption, 'The caption');
    assert.deepEqual(event.images.map((image) => image.url), ['https://cdn/a.jpg']);
    assert.equal(event.video, 'https://cdn/v.mp4');
    assert.equal(event.callbackUrl, 'http://localhost:5000/api/hooks/n8n/s1/result');
  });

  test('what the workflow may answer', () => {
    assert.deepEqual(readPublishResponse({ ok: true, externalId: 'urn:li:1', url: 'https://www.linkedin.com/feed/update/urn:li:1' }), { state: 'published', externalId: 'urn:li:1', url: 'https://www.linkedin.com/feed/update/urn:li:1' });
    assert.deepEqual(readPublishResponse([{ accepted: true }]), { state: 'pending', externalId: null, url: null });
    assert.match(readPublishResponse({ ok: false, error: 'Token expired' }).error, /Token expired/);
    assert.match(readPublishResponse(null).error, /Respond to Webhook/);
    assert.equal(readPublishResponse({ ok: true, url: 'javascript:alert(1)' }).url, null, 'only http(s) links are kept');
  });

  test('what n8n can be handed', () => {
    assert.match(supports({ format: 'reel', media: [] }, { platform: 'instagram' }).reason, /video/);
    assert.match(supports({ format: 'post', media: [] }, { platform: 'instagram' }).reason, /image or a video/);
    assert.match(supports({ format: 'post', media: [] }, { platform: 'youtube' }).reason, /videos only/);
    assert.equal(supports({ format: 'post', media: [] }, { platform: 'linkedin' }).ok, true);
    assert.equal(supports({ format: 'post', body: { thread: ['2'] }, media: [] }, { platform: 'x' }).ok, true, 'the workflow decides threads');
  });

  test('metrics pushes: good rows kept, bad rows named', () => {
    const parsed = parseMetrics(
      {
        accounts: [{ platform: 'instagram', date: '2026-10-04', followers: '1,240', views: 5300 }, { platform: 'myspace' }, { platform: 'facebook', date: '4/10/2026' }],
        posts: [{ platform: 'instagram', externalId: '1789', views: 900, likes: 41 }, { platform: 'instagram', views: 3 }],
      },
      { today: '2026-10-05' },
    );
    assert.deepEqual(parsed.accounts, [{ platform: 'instagram', metricDate: '2026-10-04', followers: 1240, views: 5300, likes: null, comments: null, shares: null, watchMinutes: null }]);
    assert.equal(parsed.posts.length, 1);
    assert.equal(parsed.problems.length, 3);
    assert.match(parseResult({ ok: true }).error, /idempotencyKey/);
  });

  test('the starter workflow is wired end to end and holds no secret', () => {
    const workflow = starterWorkflow({ siteName: 'TF', siteId: 's1', webhookPath: '/webhook/rankscope-publish', platforms: ['linkedin', 'facebook'], appUrl: 'http://localhost:5000' });
    const names = new Set(workflow.nodes.map((entry) => entry.name));
    assert.equal(names.size, workflow.nodes.length, 'node names are unique');
    for (const [from, outputs] of Object.entries(workflow.connections)) {
      assert.ok(names.has(from));
      for (const output of outputs.main) for (const link of output) assert.ok(names.has(link.node), `${from} → ${link.node}`);
    }
    const webhook = workflow.nodes.find((entry) => entry.type === 'n8n-nodes-base.webhook');
    assert.equal(webhook.parameters.path, 'rankscope-publish');
    assert.equal(webhook.parameters.authentication, 'headerAuth');
    assert.equal(workflow.nodes.find((entry) => entry.type === 'n8n-nodes-base.switch').parameters.rules.values.length, 2);
    assert.ok(!JSON.stringify(workflow).includes(SECRET));
    assert.match(JSON.stringify(workflow), /api\/hooks\/n8n\/s1\/result/);
  });

  /** Evaluates an n8n `={{ … }}` expression the way n8n would, with `$()` and `$json` stubbed. */
  function evaluate(expression, { body, ids = { facebookPageId: 'P1', instagramAccountId: 'IG1', graphVersion: 'v26.0' }, json = {}, nodes = {} }) {
    const code = expression.replace(/^=\{\{\s*/, '').replace(/\s*\}\}$/, '');
    const $ = (name) => ({ item: { json: name === 'RankScope sends a post' ? { body } : name === 'Your account IDs' ? ids : nodes[name] ?? {} } });
    // eslint-disable-next-line no-new-func
    return new Function('$', '$json', `return (${code});`)($, json);
  }

  test('Facebook and Instagram come ready-built, and their expressions run', () => {
    const workflow = starterWorkflow({ siteName: 'TF', siteId: 's1', platforms: ['facebook', 'instagram', 'linkedin'], appUrl: 'http://localhost:5000' });
    const byName = Object.fromEntries(workflow.nodes.map((entry) => [entry.name, entry]));
    for (const name of ['Your account IDs', 'Get the Page token', 'Post to Facebook', 'Create Instagram post', 'Publish on Instagram', 'Get the Instagram link', 'Answer: LinkedIn']) assert.ok(byName[name], name);
    // Every Graph call reports a refusal through its error output. All are signed by the "Meta access
    // token" Query Auth credential, except the Facebook post, which uses the Page token fetched for it
    for (const entry of workflow.nodes.filter((item) => item.type === 'n8n-nodes-base.httpRequest')) {
      if (entry.name === 'Post to Facebook') {
        assert.equal(entry.parameters.authentication, 'none');
        assert.equal(evaluate(entry.parameters.queryParameters.parameters[0].value, { body: {}, nodes: { 'Get the Page token': { access_token: 'PAGE' } } }), 'PAGE');
      } else {
        assert.equal(entry.parameters.genericAuthType, 'httpQueryAuth', entry.name);
      }
      assert.equal(entry.onError, 'continueErrorOutput');
      assert.equal(workflow.connections[entry.name].main.length, 2, `${entry.name} has an error output`);
    }
    assert.ok(!JSON.stringify(workflow).includes('access_token":"'), 'no token in the file');
    assert.equal(evaluate(byName['Get the Page token'].parameters.url, { body: {} }), 'https://graph.facebook.com/v26.0/P1?fields=access_token');

    const facebook = byName['Post to Facebook'].parameters;
    const text = { caption: 'Hello', images: [], video: null };
    assert.equal(evaluate(facebook.url, { body: text }), 'https://graph.facebook.com/v26.0/P1/feed');
    assert.equal(evaluate(facebook.jsonBody, { body: text }), JSON.stringify({ message: 'Hello' }));
    const photo = { caption: 'Pic', images: [{ url: 'https://cdn/a.jpg' }], video: null };
    assert.equal(evaluate(facebook.url, { body: photo }), 'https://graph.facebook.com/v26.0/P1/photos');
    assert.equal(evaluate(facebook.jsonBody, { body: photo }), JSON.stringify({ url: 'https://cdn/a.jpg', caption: 'Pic' }));
    const video = { caption: 'Vid', images: [], video: 'https://cdn/v.mp4' };
    assert.equal(evaluate(facebook.url, { body: video }), 'https://graph-video.facebook.com/v26.0/P1/videos');

    const create = byName['Create Instagram post'].parameters;
    assert.equal(evaluate(create.url, { body: photo }), 'https://graph.facebook.com/v26.0/IG1/media');
    assert.equal(evaluate(create.jsonBody, { body: photo }), JSON.stringify({ image_url: 'https://cdn/a.jpg', caption: 'Pic' }));
    assert.equal(evaluate(create.jsonBody, { body: video }), JSON.stringify({ media_type: 'REELS', video_url: 'https://cdn/v.mp4', caption: 'Vid' }));
    assert.equal(evaluate(byName['Let Instagram process it'].parameters.amount, { body: video }), 60);
    assert.equal(evaluate(byName['Publish on Instagram'].parameters.jsonBody, { body: photo, nodes: { 'Create Instagram post': { id: 'C9' } } }), JSON.stringify({ creation_id: 'C9' }));
    assert.equal(evaluate(byName['Get the Instagram link'].parameters.url, { body: photo, json: { id: 'M5' } }), 'https://graph.facebook.com/v26.0/M5?fields=permalink');

    // The answers RankScope reads
    assert.deepEqual(evaluate(byName['Answer: Facebook'].parameters.responseBody, { body: text, json: { id: '1_2' } }), { ok: true, externalId: '1_2', url: 'https://www.facebook.com/1_2' });
    assert.deepEqual(evaluate(byName['Facebook refused it'].parameters.responseBody, { body: text, json: { error: { message: 'Invalid token' } } }), { ok: false, error: 'Facebook: Invalid token' });
    assert.deepEqual(
      evaluate(byName['Answer: Instagram'].parameters.responseBody, { body: photo, json: { permalink: 'https://instagram.com/p/x' }, nodes: { 'Publish on Instagram': { id: 'M5' } } }),
      { ok: true, externalId: 'M5', url: 'https://instagram.com/p/x' },
    );
  });

  test('a post goes to the account it names; other platforms get one answer per account', () => {
    const workflow = starterWorkflow({
      siteName: 'TF',
      siteId: 's1',
      appUrl: 'http://localhost:5000',
      accounts: [
        { platform: 'facebook', name: 'Tommy & Furry', targetId: 'P1' },
        { platform: 'facebook', name: 'NovaCred', targetId: 'P2' },
        { platform: 'instagram', name: 'tf', targetId: 'IG7' },
        { platform: 'linkedin', name: 'Company page', targetId: 'org1' },
        { platform: 'linkedin', name: 'Founder', targetId: 'person9' },
      ],
    });
    const byName = Object.fromEntries(workflow.nodes.map((entry) => [entry.name, entry]));
    const names = new Set(Object.keys(byName));
    assert.equal(names.size, workflow.nodes.length, 'node names are unique');
    for (const outputs of Object.values(workflow.connections)) for (const output of outputs.main) for (const link of output) assert.ok(names.has(link.node), link.node);

    const second = { caption: 'Hi', images: [], video: null, account: { targetId: 'P2' } };
    assert.equal(evaluate(byName['Get the Page token'].parameters.url, { body: second }), 'https://graph.facebook.com/v26.0/P2?fields=access_token');
    assert.equal(evaluate(byName['Post to Facebook'].parameters.url, { body: second }), 'https://graph.facebook.com/v26.0/P2/feed');
    // The first registered id is the fallback for a post that names no account
    assert.equal(byName['Your account IDs'].parameters.assignments.assignments[0].value, 'P1');
    assert.equal(evaluate(byName['Create Instagram post'].parameters.url, { body: { ...second, images: [{ url: 'u' }], account: { targetId: 'IG7' } } }), 'https://graph.facebook.com/v26.0/IG7/media');

    // LinkedIn: a Switch on the account, one placeholder answer each
    const route = byName['Which LinkedIn account?'];
    assert.deepEqual(route.parameters.rules.values.map((rule) => rule.conditions.conditions[0].rightValue), ['org1', 'person9']);
    assert.deepEqual(workflow.connections[route.name].main.map((output) => output[0].node), ['Answer: LinkedIn · Company page', 'Answer: LinkedIn · Founder']);
    assert.match(JSON.stringify(byName['How to finish this workflow'].parameters.content), /NovaCred/);
  });
});

describe('n8n end to end (stand-in n8n, memory stores)', () => {
  const site = { id: randomUUID(), domain: 'tommyandfurry.com', name: 'Tommy & Furry' };
  const person = { type: 'user', id: 'u1', username: 'dev2' };
  const saved = { url: config.n8n.url, vault: config.vault.key, provider: config.ai.provider };
  let fake;
  let mode = 'ok';

  before(async () => {
    config.ai.provider = 'none-in-tests';
    config.vault.key = randomBytes(32).toString('base64');
    _resetVaultKey();
    fake = await fakeN8n((body) =>
      mode === 'ok' ? { ok: true, externalId: `urn:li:${body.contentId}`, url: `https://www.linkedin.com/feed/update/urn:li:${body.contentId}` } : mode === 'later' ? { accepted: true } : { ok: false, error: 'LinkedIn token expired' },
    );
    config.n8n.url = fake.url;
  });
  after(() => {
    config.n8n.url = saved.url;
    config.vault.key = saved.vault;
    config.ai.provider = saved.provider;
    _resetVaultKey();
    fake.server.close();
  });

  async function approvedPiece() {
    const spec = specFor('linkedin', 'post');
    const body = { hook: 'Three questions before you buy dog insurance', body: 'Waiting period, exclusions, claims.', cta: 'Ask us', hashtags: ['DogInsurance'], media: [], placeholders: [] };
    const row = await contentStore.items.insert({
      siteId: site.id, platform: 'linkedin', format: 'post', title: 'Questions', body, text: spec.textOf(body), media: [], hashtags: body.hashtags,
      quality: { score: 90, passed: true, issues: [] }, status: 'pending_approval', approvalStatus: 'pending', version: 1,
    });
    await approve(site, row.id, {}, person);
    return row;
  }

  test('a wrong path or secret is refused with a reason; the right ones connect and make channels', async () => {
    await assert.rejects(connectWithToken(site, 'n8n', { webhookPath: '/webhook/nope', secret: SECRET, platforms: ['linkedin'] }, person), /not active, or the webhook path is wrong/);
    await assert.rejects(connectWithToken(site, 'n8n', { webhookPath: '/webhook/rankscope-publish', secret: 'x'.repeat(30), platforms: ['linkedin'] }, person), /secret does not match/);
    const connection = await connectWithToken(site, 'n8n', { webhookPath: '/webhook/rankscope-publish', secret: SECRET, platforms: ['linkedin', 'facebook'] }, person);
    assert.equal(connection.status, 'connected');
    assert.deepEqual(connection.channels.map((channel) => channel.platform).sort(), ['facebook', 'linkedin']);
    assert.equal(JSON.stringify(connection).includes(SECRET), false, 'the secret never comes back');
  });

  test('publish now: the workflow posts and answers; the piece is published with its link', async () => {
    const piece = await approvedPiece();
    const channel = (await publishingStore.channels.find({ siteId: site.id, platform: 'linkedin' }))[0];
    mode = 'ok';
    const done = await publishNow(site, piece.id, { channelId: channel.id }, person);
    assert.equal(done.status, 'published');
    assert.equal(done.publishedUrl, `https://www.linkedin.com/feed/update/urn:li:${piece.id}`);
    const sent = fake.seen.at(-1);
    assert.equal(sent.platform, 'linkedin');
    assert.match(sent.caption, /Three questions/);
  });

  test('a slow workflow answers "accepted" and reports back through the hook', async () => {
    const piece = await approvedPiece();
    const channel = (await publishingStore.channels.find({ siteId: site.id, platform: 'linkedin' }))[0];
    mode = 'later';
    const waiting = await publishNow(site, piece.id, { channelId: channel.id }, person);
    assert.equal(waiting.status, 'publishing');

    await assert.rejects(authenticate(site.id, 'wrong-secret'), /Not authorised/);
    const connection = await authenticate(site.id, SECRET);
    const key = fake.seen.at(-1).idempotencyKey;
    const outcome = await receive(site, connection, 'result', { idempotencyKey: key, ok: true, externalId: 'urn:li:late', url: 'https://www.linkedin.com/feed/update/urn:li:late' });
    assert.equal(outcome.applied, true);
    const done = await contentStore.items.get(site.id, piece.id);
    assert.equal(done.status, 'published');
    assert.equal(done.externalId, 'urn:li:late');
    const again = await receive(site, connection, 'result', { idempotencyKey: key, ok: true });
    assert.equal(again.applied, false, 'a repeated callback changes nothing');
  });

  test('a workflow that never reports back is flagged for a person after an hour', async () => {
    const piece = await approvedPiece();
    const channel = (await publishingStore.channels.find({ siteId: site.id, platform: 'linkedin' }))[0];
    mode = 'later';
    await publishNow(site, piece.id, { channelId: channel.id }, person);
    await runPublishing(site, { now: new Date(Date.now() + 30 * 60_000) });
    assert.equal((await contentStore.items.get(site.id, piece.id)).status, 'publishing', 'still waiting at 30 minutes');
    await runPublishing(site, { now: new Date(Date.now() + 2 * 3600_000) });
    const flagged = await contentStore.items.get(site.id, piece.id);
    assert.equal(flagged.status, 'publish_failed');
    assert.match(flagged.error, /did not report back within an hour/);
  });

  test('a refusal from the workflow fails the piece with its reason', async () => {
    const piece = await approvedPiece();
    const channel = (await publishingStore.channels.find({ siteId: site.id, platform: 'linkedin' }))[0];
    mode = 'refuse';
    const failed = await publishNow(site, piece.id, { channelId: channel.id }, person);
    assert.equal(failed.status, 'publish_failed');
    assert.match(failed.error, /LinkedIn token expired/);
  });

  test('metrics: account days are upserted and post numbers land beside the piece they measure', async () => {
    const connection = await authenticate(site.id, SECRET);
    const published = (await contentStore.items.find({ siteId: site.id, status: 'published' }))[0];
    const first = await receive(site, connection, 'metrics', {
      accounts: [{ platform: 'linkedin', date: '2026-10-04', followers: 410, views: 2200 }],
      posts: [{ platform: 'linkedin', externalId: published.externalId, views: 120, likes: 9 }],
    });
    assert.equal(first.matched, 1);
    await receive(site, connection, 'metrics', { accounts: [{ platform: 'linkedin', date: '2026-10-04', followers: 415 }] });
    const days = await metricsStore.metrics.find({ siteId: site.id, platform: 'linkedin' });
    assert.equal(days.length, 1, 'one row per platform and day');
    assert.equal(days[0].followers, 415);
    assert.equal(days[0].views, 2200, 'a field not sent keeps its value');
    const posts = await metricsStore.postMetrics.find({ siteId: site.id });
    assert.equal(posts[0].contentId, published.id);
    await assert.rejects(receive(site, connection, 'metrics', { accounts: [] }), /Nothing to record/);
  });

  test('several Pages: one piece goes to each, named by its id; a Page with a post waiting cannot be removed', async () => {
    const connection = (await publishingStore.connections.find({ siteId: site.id, connector: 'n8n' }))[0];
    const pages = [
      { platform: 'linkedin', name: 'Company page', targetId: 'org1' },
      { platform: 'linkedin', name: 'Founder', targetId: 'person9' },
      { platform: 'facebook', name: 'Tommy & Furry', targetId: 'P1' },
    ];
    const updated = await updateAccounts(site, connection.id, { accounts: pages }, person);
    assert.deepEqual(updated.channels.map((channel) => channel.name).sort(), ['Company page', 'Founder', 'Tommy & Furry'], 'the old one-per-platform channels are gone from the list');

    const [company, founder] = ['org1', 'person9'].map((id) => updated.channels.find((channel) => channel.details.targetId === id));
    const piece = await approvedPiece();
    mode = 'ok';
    const done = await publishNow(site, piece.id, { channelIds: [company.id, founder.id] }, person);
    assert.equal(done.status, 'published');
    assert.deepEqual(fake.seen.slice(-2).map((event) => event.account.targetId), ['org1', 'person9']);
    assert.equal((await deliveriesOf(site, piece.id)).filter((delivery) => delivery.status === 'published').length, 2);

    const later = await approvedPiece();
    const when = new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10);
    await schedulePiece(site, later.id, { channelIds: [founder.id], date: when, time: '10:00' }, person);
    await assert.rejects(updateAccounts(site, connection.id, { accounts: pages.filter((page) => page.targetId !== 'person9') }, person), /"Founder" still has posts waiting/);

    // Removing an idle one is fine, and adding it back brings the same channel back on
    await updateAccounts(site, connection.id, { accounts: pages.filter((page) => page.targetId !== 'org1') }, person);
    const back = await updateAccounts(site, connection.id, { accounts: pages }, person);
    const again = back.channels.find((channel) => channel.details.targetId === 'org1');
    assert.equal(again.id, company.id);
    assert.equal(again.enabled, true);
  });

  test('leads and comments are kept for phase 7', async () => {
    const connection = await authenticate(site.id, SECRET);
    const out = await receive(site, connection, 'lead', { name: 'Asha', message: 'Need cover for my beagle', platform: 'instagram' });
    assert.equal(out.stored, true);
    const rows = await metricsStore.inbound.find({ siteId: site.id, kind: 'lead' });
    assert.equal(rows[0].payload.message, 'Need cover for my beagle');
  });
});
