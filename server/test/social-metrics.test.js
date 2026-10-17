import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { keepSignIns } from '../src/integrations/n8n/setup.js';
import { MEASURE_MAX_POSTS, metricsRequest, postsGone, readMetricsAnswer } from '../src/integrations/n8n/shape.js';
import { METRICS_ANSWER_CODE, METRICS_PLAN_CODE, starterWorkflow } from '../src/integrations/n8n/workflow.js';
import { collectionStatus, collectResults } from '../src/services/marketing/dashboard/collect.js';
import { connectWithToken } from '../src/services/marketing/publishing/connections.js';
import { _resetVaultKey } from '../src/services/vault/index.js';
import { contentStore } from '../src/store/contentStore.js';
import { metricsStore } from '../src/store/metricsStore.js';
import { publishingStore } from '../src/store/publishingStore.js';

/** Results back from the platforms: RankScope asks n8n (event "metrics"), n8n reads and answers. */

const SECRET = 'n8n-secret-0123456789-abcdefghij';
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString();

/** Runs one of the workflow's Code nodes the way n8n would: `$(name)` gives a node's items. */
function runCode(code, outputs) {
  const $ = (name) => {
    if (!(name in outputs)) return { first: () => assert.fail(`${name} did not run`), all: () => { throw new Error(`Referenced node is unexecuted: ${name}`); } };
    const items = outputs[name].map((json) => ({ json }));
    return { first: () => items[0], all: () => items };
  };
  // eslint-disable-next-line no-new-func
  return new Function('$', code)($);
}

describe('what is asked, and how the answer is read (pure)', () => {
  const channels = [
    { id: 'c-fb', platform: 'facebook', details: { targetId: '111' } },
    { id: 'c-li', platform: 'linkedin', details: { targetId: 'urn:li:person:x' } },
    { id: 'c-yt', platform: 'youtube', details: { targetId: 'UC1' } },
  ];
  test('measured platforms only, posts with a platform id from the last 30 days, newest first and capped', () => {
    const deliveries = [
      { channelId: 'c-fb', status: 'published', externalId: '111_1', contentId: 'p1', publishedAt: day(-2) },
      { channelId: 'c-fb', status: 'published', externalId: '111_old', contentId: 'p0', publishedAt: day(-40) },
      { channelId: 'c-li', status: 'published', externalId: 'urn:li:share:1', contentId: 'p2', publishedAt: day(-1) },
      { channelId: 'c-yt', status: 'published', externalId: 'vid1', contentId: 'p3', publishedAt: day(-1) },
      { channelId: 'c-fb', status: 'published', externalId: null, contentId: 'p4', publishedAt: day(-1) },
    ];
    const accounts = [{ platform: 'facebook', name: 'Page', targetId: '111' }, { platform: 'linkedin', name: 'Me', targetId: 'urn:li:person:x' }, { platform: 'instagram', name: 'No id', targetId: null }];
    const request = metricsRequest({ accounts, deliveries, channels });
    assert.deepEqual(request.accounts, [{ platform: 'facebook', name: 'Page', targetId: '111' }]);
    assert.deepEqual(request.posts, [
      { platform: 'youtube', externalId: 'vid1', contentId: 'p3', account: 'UC1' },
      { platform: 'facebook', externalId: '111_1', contentId: 'p1', account: '111' },
    ]);
    // A Story is gone after a day and is not read like a post
    const story = { channelId: 'c-fb', status: 'published', externalId: '111_9', contentId: 'st1', publishedAt: day(-1) };
    assert.equal(metricsRequest({ deliveries: [story], channels, formats: { st1: 'story' } }).posts.length, 0);
    assert.equal(metricsRequest({ deliveries: [story], channels, formats: { st1: 'post' } }).posts.length, 1);
    const many = Array.from({ length: 80 }, (_, index) => ({ channelId: 'c-fb', status: 'published', externalId: `111_${index}`, contentId: `p${index}`, publishedAt: day(-1) }));
    assert.equal(metricsRequest({ deliveries: many, channels }).posts.length, MEASURE_MAX_POSTS);
  });

  test('two Pages add up to the brand\'s Facebook; a workflow without the branch is told to rebuild', () => {
    const read = readMetricsAnswer({ ok: true, accounts: [{ platform: 'facebook', targetId: 'a', followers: 100 }, { platform: 'facebook', targetId: 'b', followers: '250' }, { platform: 'linkedin', followers: 9 }], posts: [{ platform: 'instagram', externalId: 'm1', likes: 3 }, { platform: 'instagram', likes: 1 }], errors: ['Instagram post m2: deleted'] }, { today: '2026-10-07' });
    assert.deepEqual(read.accounts, [{ platform: 'facebook', date: '2026-10-07', followers: 350 }]);
    assert.deepEqual(read.profiles, [], 'an older workflow answers no profiles');
    const withProfile = readMetricsAnswer({ ok: true, accounts: [{ platform: 'instagram', targetId: 'IG1', followers: 5, profile: { name: 'Acme', bio: 'Pet cover', website: 'https://acme.in', extra: 'ignored' } }], posts: [] });
    assert.equal(withProfile.profiles[0].bio, 'Pet cover');
    assert.equal(withProfile.profiles[0].extra, undefined, 'only the known profile fields are kept');
    assert.equal(read.posts.length, 1);
    assert.deepEqual(read.errors, ['Instagram post m2: deleted']);
    assert.match(readMetricsAnswer({ ok: true, externalId: 'x' }).errors[0], /Rebuild it in n8n/);
  });

  test('a post the platform says is gone counts only when its own account was read in the same run', () => {
    const posts = [
      { platform: 'facebook', externalId: '111_9', account: '111' },
      { platform: 'facebook', externalId: '222_1', account: '222' },
      { platform: 'instagram', externalId: 'M2', account: 'IG1' },
      { platform: 'youtube', externalId: 'v2', account: 'UC1' },
    ];
    const errors = ['Facebook post 111_9: not found (deleted?)', 'Facebook post 222_1: not found (deleted?)', 'Instagram post M2: not found (deleted?)', 'YouTube video v2: not found (deleted?)', 'Facebook post 111_5: not found (deleted?)', 'Instagram account IG9: token expired'];
    const { answered } = readMetricsAnswer({ ok: true, accounts: [{ platform: 'facebook', targetId: '111', followers: 3 }, { platform: 'instagram', targetId: 'IG1' }], posts: [] });
    assert.deepEqual(postsGone({ errors, answered, posts }), [
      { platform: 'facebook', externalId: '111_9' },
      { platform: 'instagram', externalId: 'M2' },
      { platform: 'youtube', externalId: 'v2' },
    ], 'Page 222 was not read (a sign-in problem says "does not exist" too), and 111_5 was never asked about');
  });
});

describe('the workflow\'s metrics branch', () => {
  const workflow = starterWorkflow({ siteName: 'TF', siteId: 's1', platforms: ['facebook', 'instagram', 'youtube'], appUrl: 'http://localhost:5000', credentials: { meta: { id: 'm1', name: 'Meta' } } });
  const byName = Object.fromEntries(workflow.nodes.map((entry) => [entry.name, entry]));

  test('a metrics event takes its own branch before the platform switch; Meta reads carry the Meta credential', () => {
    assert.deepEqual(workflow.connections['Is it a ping?'].main[1], [{ node: 'Is it a metrics run?', type: 'main', index: 0 }]);
    assert.deepEqual(workflow.connections['Is it a metrics run?'].main.map((output) => output[0].node), ['Metrics: what to measure', 'Is it AI calling?']);
    // AI calling (enquiries, follow-ups, panel remarks) takes its own branch next
    assert.deepEqual(workflow.connections['Is it AI calling?'].main.map((output) => output[0].node), ['Calling settings', 'Is it a reply?']);
    // A reply (the Inbox) takes its own branch too, before the platform switch
    assert.deepEqual(workflow.connections['Is it a reply?'].main.map((output) => output[0].node), ['Reply: which platform?', 'Which platform?']);
    assert.deepEqual(byName['Reply on Instagram'].credentials, { httpQueryAuth: { id: 'm1', name: 'Meta' } });
    assert.equal(byName['Reply on YouTube'].parameters.nodeCredentialType, 'youTubeOAuth2Api');
    for (const name of ['Metrics: Page token', 'Metrics: read Instagram', 'Metrics: Instagram views']) assert.deepEqual(byName[name].credentials, { httpQueryAuth: { id: 'm1', name: 'Meta' } }, name);
    assert.equal(byName['Metrics: read Facebook'].parameters.authentication, 'none', 'Facebook is read with the Page\'s own token');
    assert.equal(byName['Metrics: read YouTube channel'].parameters.nodeCredentialType, 'youTubeOAuth2Api');
    assert.equal(byName['Answer: metrics'].type, 'n8n-nodes-base.respondToWebhook');
  });

  test('the plan builds each read\'s address from the request', () => {
    const [plan] = runCode(METRICS_PLAN_CODE, {
      'RankScope sends a post': [{ body: { accounts: [{ platform: 'facebook', targetId: '111' }, { platform: 'instagram', targetId: 'IG1' }, { platform: 'youtube', targetId: 'UC1' }], posts: [{ platform: 'facebook', externalId: '111_9', contentId: 'p1', account: '111' }, { platform: 'instagram', externalId: 'M1', contentId: 'p2' }, { platform: 'youtube', externalId: 'v1', contentId: 'p3' }] } }],
      'Your account IDs': [{ graphVersion: 'v26.0' }],
    });
    const { facebook, instagram, youtube } = plan.json;
    // The account read fetches the profile too (bio, website…), for Social Profile SEO
    assert.equal(facebook[0].url, 'https://graph.facebook.com/v26.0/111?fields=followers_count,fan_count,name,username,about,description,website,phone,emails,category,single_line_address,link');
    assert.deepEqual([facebook[1].kind, facebook[1].page], ['post', '111']);
    assert.match(facebook[1].url, /\/111_9\?fields=reactions\.summary\(total_count\)/);
    assert.match(instagram[1].extraUrl, /\/M1\/insights\?metric=views,reach,shares,saved$/);
    assert.deepEqual(youtube, { channel: 'UC1', videos: [{ id: 'v1', contentId: 'p3' }] });
  });

  test('the answer turns what came back into RankScope\'s numbers; one failed read is an error, not a lost run', () => {
    const plan = {
      facebook: [{ kind: 'account', id: '111' }, { kind: 'post', id: '111_9', contentId: 'p1' }],
      instagram: [{ kind: 'post', id: 'M1', contentId: 'p2' }, { kind: 'post', id: 'M2', contentId: 'p3' }],
      youtube: { channel: null, videos: [] },
    };
    const [out] = runCode(METRICS_ANSWER_CODE, {
      'Metrics: what to measure': [plan],
      'Metrics: read Facebook': [{ followers_count: 1200, name: 'Acme', about: 'Pet cover, explained.', website: 'https://acme.in' }, { reactions: { summary: { total_count: 14 } }, comments: { summary: { total_count: 3 } }, shares: { count: 2 } }],
      'Metrics: read Instagram': [{ like_count: 40, comments_count: 5 }, { error: { message: 'Object does not exist' } }],
      'Metrics: Instagram views': [{ data: [{ name: 'views', values: [{ value: 900 }] }, { name: 'shares', values: [{ value: 7 }] }] }, { error: { message: 'x' } }],
    });
    assert.deepEqual(out.json.accounts, [
      {
        platform: 'facebook',
        targetId: '111',
        followers: 1200,
        profile: { name: 'Acme', username: null, bio: 'Pet cover, explained.', description: null, website: 'https://acme.in', phone: null, email: null, category: null, address: null, link: null },
      },
    ]);
    assert.deepEqual(out.json.posts, [
      { platform: 'facebook', externalId: '111_9', contentId: 'p1', likes: 14, comments: 3, shares: 2 },
      { platform: 'instagram', externalId: 'M1', contentId: 'p2', likes: 40, comments: 5, views: 900, shares: 7 },
    ]);
    assert.deepEqual(out.json.errors, ['Instagram post M2: not found (deleted?)']);
  });

  test('a refusal keeps the platform\'s own words; a video YouTube leaves out is reported', () => {
    const plan = { facebook: [{ kind: 'account', id: '111' }], instagram: [], youtube: { channel: null, videos: [{ id: 'v1' }, { id: 'v2' }] } };
    const [out] = runCode(METRICS_ANSWER_CODE, {
      'Metrics: what to measure': [plan],
      'Metrics: read Facebook': [{ error: { message: '400 - "{\\"error\\":{\\"message\\":\\"(#10) Requires pages_read_engagement\\",\\"code\\":10}}"' } }],
      'Metrics: read YouTube videos': [{ items: [{ id: 'v1', statistics: { viewCount: '30' } }] }],
    });
    assert.deepEqual(out.json.errors, ['Facebook account 111: (#10) Requires pages_read_engagement', 'YouTube video v2: not found (deleted?)']);
    assert.deepEqual(out.json.posts, [{ platform: 'youtube', externalId: 'v1', contentId: null, views: 30, likes: null, comments: null }]);
  });

  test('a rebuild gives the metrics reads the YouTube sign-in when there is only one channel', () => {
    const yt = (name, credentials) => ({ name, type: 'n8n-nodes-base.httpRequest', parameters: { nodeCredentialType: 'youTubeOAuth2Api' }, ...(credentials ? { credentials } : {}) });
    const one = { youTubeOAuth2Api: { id: 'y1', name: 'Channel' } };
    const next = keepSignIns([yt('Metrics: read YouTube channel'), yt('Metrics: read YouTube videos')], [yt('Upload to YouTube', one), yt('Start the YouTube upload', one)]);
    assert.deepEqual(next.map((entry) => entry.credentials), [one, one]);
    const two = keepSignIns([yt('Metrics: read YouTube channel')], [yt('Upload to YouTube · A', one), yt('Upload to YouTube · B', { youTubeOAuth2Api: { id: 'y2' } })]);
    assert.equal(two[0].credentials, undefined, 'with two channels a person chooses');
  });
});

describe('collecting (stand-in n8n, memory stores)', () => {
  const site = { id: randomUUID(), domain: 'tommyandfurry.com', name: 'Tommy & Furry' };
  const person = { type: 'user', id: 'u1', username: 'dev2' };
  const saved = { url: config.n8n.url, vault: config.vault.key };
  const seen = [];
  let server;
  let answer = null;

  before(async () => {
    config.vault.key = randomBytes(32).toString('base64');
    _resetVaultKey();
    server = http.createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      if (req.headers['x-rankscope-secret'] !== SECRET) return res.writeHead(403).end();
      const body = JSON.parse(raw);
      seen.push(body);
      const out =
        answer && body.event === 'metrics'
          ? answer
          : body.event === 'ping'
          ? { ok: true }
          : { ok: true, accounts: [{ platform: 'facebook', targetId: '111', followers: 1500 }], posts: [{ platform: 'facebook', externalId: '111_9', likes: 20, comments: 4, shares: 1 }], errors: ['Instagram account IG1: token expired'] };
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    config.n8n.url = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => {
    config.n8n.url = saved.url;
    config.vault.key = saved.vault;
    _resetVaultKey();
    server.close();
  });

  test('only a workflow built with the metrics branch is asked; then the numbers land beside the post', async () => {
    const connection = await connectWithToken(site, 'n8n', { webhookPath: '/webhook/rankscope-publish', secret: SECRET, accounts: [{ platform: 'facebook', name: 'Page', targetId: '111' }, { platform: 'instagram', name: 'IG', targetId: 'IG1' }] }, person);
    assert.match((await collectionStatus(site)).blocker, /rebuild it/);
    await assert.rejects(collectResults(site, person), /rebuild it/);

    const row = await publishingStore.connections.get(site.id, connection.id);
    await publishingStore.connections.update(site.id, connection.id, { settings: { ...row.settings, n8n: { managed: true, features: ['metrics'] } } });
    const channel = (await publishingStore.channels.find({ siteId: site.id, platform: 'facebook' }))[0];
    await publishingStore.deliveries.insert({ siteId: site.id, contentId: 'piece-1', channelId: channel.id, connector: 'n8n', status: 'published', idempotencyKey: 'k1', externalId: '111_9', publishedAt: day(-3) });

    const result = await collectResults(site, person);
    const asked = seen.at(-1);
    assert.equal(asked.event, 'metrics');
    assert.deepEqual(asked.posts, [{ platform: 'facebook', externalId: '111_9', contentId: 'piece-1', account: '111' }]);
    assert.deepEqual([result.accounts, result.posts, result.matched], [1, 1, 1]);
    assert.deepEqual(result.errors, ['Instagram account IG1: token expired']);

    const [account] = await metricsStore.metrics.find({ siteId: site.id, platform: 'facebook' });
    assert.equal(account.followers, 1500);
    const [post] = await metricsStore.postMetrics.find({ siteId: site.id, platform: 'facebook' });
    assert.deepEqual([post.contentId, post.likes, post.comments], ['piece-1', 20, 4]);
    assert.equal((await collectionStatus(site)).last.posts, 1, 'the last collection is kept for the Performance page');
  });

  test('a post deleted on Facebook is marked taken down, and its piece is approved again', async () => {
    const channel = (await publishingStore.channels.find({ siteId: site.id, platform: 'facebook' }))[0];
    const piece = await contentStore.items.insert({ siteId: site.id, platform: 'facebook', format: 'post', title: 'Gone soon', body: {}, text: 'x', status: 'published', version: 1 });
    await publishingStore.deliveries.insert({ siteId: site.id, contentId: piece.id, channelId: channel.id, connector: 'n8n', status: 'published', idempotencyKey: 'k2', externalId: '111_7', publishedAt: day(-1) });
    answer = { ok: true, accounts: [{ platform: 'facebook', targetId: '111', followers: 1500 }], posts: [], errors: ['Facebook post 111_7: not found (deleted?)'] };
    try {
      const result = await collectResults(site, person);
      assert.equal(result.removed, 1);
    } finally {
      answer = null;
    }
    const [delivery] = await publishingStore.deliveries.find({ siteId: site.id, contentId: piece.id });
    assert.equal(delivery.status, 'removed');
    assert.match(delivery.error, /Facebook says the post no longer exists/);
    assert.equal((await contentStore.items.get(site.id, piece.id)).status, 'approved');
  });
});
