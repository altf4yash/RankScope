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
    const image = { url: 'https://cdn/a.jpg', kind: 'image' };
    assert.match(supports({ format: 'reel', media: [] }, { platform: 'instagram' }).reason, /video/);
    assert.match(supports({ format: 'post', media: [] }, { platform: 'instagram' }).reason, /image or a video/);
    assert.match(supports({ format: 'post', media: [] }, { platform: 'youtube' }).reason, /videos only/);
    assert.equal(supports({ format: 'post', media: [] }, { platform: 'linkedin' }).ok, true);
    assert.equal(supports({ format: 'post', media: [image] }, { platform: 'linkedin' }).ok, true);
    assert.match(supports({ format: 'post', media: [{ url: 'https://cdn/v.mp4', kind: 'video' }] }, { platform: 'linkedin' }).reason, /video goes by hand/);
    assert.match(supports({ format: 'post', body: { thread: ['2'] }, media: [] }, { platform: 'x' }).reason, /threads/);
    assert.match(supports({ format: 'post', media: [image] }, { platform: 'x' }).reason, /images go by hand/);
    assert.match(supports({ format: 'story', media: [image] }, { platform: 'instagram' }).reason, /Stories/);
    assert.equal(supports({ format: 'carousel', media: [image, { ...image, url: 'https://cdn/b.jpg' }] }, { platform: 'instagram' }).ok, true);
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

  /** Every link points at a node that exists, names are unique, and every HTTP node has an error output. */
  function assertWired(workflow) {
    const names = new Set(workflow.nodes.map((entry) => entry.name));
    assert.equal(names.size, workflow.nodes.length, 'node names are unique');
    for (const [from, outputs] of Object.entries(workflow.connections)) {
      assert.ok(names.has(from), from);
      for (const output of outputs.main) for (const link of output) assert.ok(names.has(link.node), `${from} → ${link.node}`);
    }
    for (const entry of workflow.nodes.filter((item) => item.type === 'n8n-nodes-base.httpRequest' || item.type === 'n8n-nodes-base.youTube')) {
      assert.equal(entry.onError, 'continueErrorOutput', entry.name);
      assert.equal(workflow.connections[entry.name].main.length, 2, `${entry.name} has an error output`);
    }
  }

  test('the starter workflow is wired end to end and holds no secret', () => {
    const workflow = starterWorkflow({ siteName: 'TF', siteId: 's1', webhookPath: '/webhook/rankscope-publish', platforms: ['linkedin', 'facebook', 'instagram', 'x', 'youtube', 'google_business'], appUrl: 'http://localhost:5000' });
    assertWired(workflow);
    const webhook = workflow.nodes.find((entry) => entry.type === 'n8n-nodes-base.webhook');
    assert.equal(webhook.parameters.path, 'rankscope-publish');
    assert.equal(webhook.parameters.authentication, 'headerAuth');
    assert.equal(workflow.nodes.find((entry) => entry.name === 'Which platform?').parameters.rules.values.length, 6);
    assert.ok(!JSON.stringify(workflow).includes(SECRET));
    assert.ok(!JSON.stringify(workflow).includes('access_token":"'), 'no token in the file');
    assert.match(JSON.stringify(workflow), /api\/hooks\/n8n\/s1\/result/);
    assert.equal(webhook.credentials, undefined, 'a downloaded workflow names no credential');
  });

  /** Evaluates an n8n `={{ … }}` expression the way n8n would, with `$()` and `$json` stubbed. */
  function evaluate(expression, { body, ids = { facebookPageId: 'P1', instagramAccountId: 'IG1', graphVersion: 'v26.0', linkedinVersion: '202608' }, json = {}, nodes = {} }) {
    const code = expression.replace(/^=\{\{\s*/, '').replace(/\s*\}\}$/, '');
    const data = (name) => (name === 'RankScope sends a post' ? { body } : name === 'Your account IDs' ? ids : nodes[name] ?? {});
    const $ = (name) => ({ item: { json: data(name) }, first: () => ({ json: data(name) }) });
    // eslint-disable-next-line no-new-func
    return new Function('$', '$json', `return (${code});`)($, json);
  }

  test('Facebook: text, one photo, several photos and video, each with the Page\'s own token', () => {
    const workflow = starterWorkflow({ siteName: 'TF', siteId: 's1', platforms: ['facebook'], appUrl: 'http://localhost:5000' });
    const byName = Object.fromEntries(workflow.nodes.map((entry) => [entry.name, entry]));
    assert.equal(evaluate(byName['Get the Page token'].parameters.url, { body: {} }), 'https://graph.facebook.com/v26.0/P1?fields=access_token');
    assert.equal(byName['Get the Page token'].parameters.genericAuthType, 'httpQueryAuth');
    for (const name of ['Post to Facebook', 'Upload a photo (unpublished)', 'Post the photos']) {
      assert.equal(byName[name].parameters.authentication, 'none', name);
      assert.equal(evaluate(byName[name].parameters.queryParameters.parameters[0].value, { body: {}, nodes: { 'Get the Page token': { access_token: 'PAGE' } } }), 'PAGE');
    }

    const text = { caption: 'Hello', images: [], video: null };
    const photo = { caption: 'Pic', images: [{ url: 'https://cdn/a.jpg' }], video: null };
    const album = { caption: 'Two', images: [{ url: 'https://cdn/a.jpg' }, { url: 'https://cdn/b.jpg' }], video: null };
    const video = { caption: 'Vid', images: [], video: 'https://cdn/v.mp4' };
    const several = byName['Several photos?'].parameters.conditions.conditions[0].leftValue;
    assert.deepEqual([text, photo, album, video].map((body) => evaluate(several, { body })), [false, false, true, false]);

    const post = byName['Post to Facebook'].parameters;
    assert.equal(evaluate(post.url, { body: text }), 'https://graph.facebook.com/v26.0/P1/feed');
    assert.equal(evaluate(post.jsonBody, { body: text }), JSON.stringify({ message: 'Hello' }));
    assert.equal(evaluate(post.url, { body: photo }), 'https://graph.facebook.com/v26.0/P1/photos');
    assert.equal(evaluate(post.jsonBody, { body: photo }), JSON.stringify({ url: 'https://cdn/a.jpg', caption: 'Pic' }));
    assert.equal(evaluate(post.url, { body: video }), 'https://graph-video.facebook.com/v26.0/P1/videos');

    // Several photos: each uploaded unpublished, then one post with all of them attached
    assert.equal(evaluate(byName['Facebook: the images'].parameters.assignments.assignments[0].value, { body: album }).length, 2);
    assert.equal(evaluate(byName['Upload a photo (unpublished)'].parameters.jsonBody, { body: album, json: { url: 'https://cdn/b.jpg' } }), JSON.stringify({ url: 'https://cdn/b.jpg', published: false }));
    assert.equal(evaluate(byName['Post the photos'].parameters.jsonBody, { body: album, json: { ids: ['11', '12'] } }), JSON.stringify({ message: 'Two', attached_media: [{ media_fbid: '11' }, { media_fbid: '12' }] }));

    assert.deepEqual(evaluate(byName['Answer: Facebook'].parameters.responseBody, { body: text, json: { id: '1_2' } }), { ok: true, externalId: '1_2', url: 'https://www.facebook.com/1_2' });
    assert.deepEqual(evaluate(byName['Facebook refused it'].parameters.responseBody, { body: text, json: { error: { message: 'Invalid token' } } }), { ok: false, error: 'Facebook: Invalid token' });
  });

  test('Instagram: one image, a Reel, or a carousel of up to 10', () => {
    const workflow = starterWorkflow({ siteName: 'TF', siteId: 's1', platforms: ['instagram'], appUrl: 'http://localhost:5000' });
    const byName = Object.fromEntries(workflow.nodes.map((entry) => [entry.name, entry]));
    const photo = { caption: 'Pic', images: [{ url: 'https://cdn/a.jpg' }], video: null };
    const video = { caption: 'Vid', images: [], video: 'https://cdn/v.mp4' };
    const carousel = { caption: 'Set', images: Array.from({ length: 12 }, (_, index) => ({ url: `https://cdn/${index}.jpg` })), video: null };

    const create = byName['Create Instagram post'].parameters;
    assert.equal(evaluate(create.url, { body: photo }), 'https://graph.facebook.com/v26.0/IG1/media');
    assert.equal(evaluate(create.jsonBody, { body: photo }), JSON.stringify({ image_url: 'https://cdn/a.jpg', caption: 'Pic' }));
    assert.equal(evaluate(create.jsonBody, { body: video }), JSON.stringify({ media_type: 'REELS', video_url: 'https://cdn/v.mp4', caption: 'Vid' }));
    assert.equal(evaluate(byName['Carousel?'].parameters.conditions.conditions[0].leftValue, { body: carousel }), true);
    assert.equal(evaluate(byName['Instagram: the images'].parameters.assignments.assignments[0].value, { body: carousel }).length, 10, 'Instagram takes at most 10');
    assert.equal(evaluate(byName['Create a carousel item'].parameters.jsonBody, { body: carousel, json: { url: 'https://cdn/3.jpg' } }), JSON.stringify({ image_url: 'https://cdn/3.jpg', is_carousel_item: true }));
    assert.equal(evaluate(byName['Create the carousel'].parameters.jsonBody, { body: carousel, json: { ids: ['a', 'b'] } }), JSON.stringify({ media_type: 'CAROUSEL', children: 'a,b', caption: 'Set' }));
    assert.deepEqual([video, carousel, photo].map((body) => evaluate(byName['Let Instagram process it'].parameters.amount, { body })), [60, 20, 10]);
    assert.equal(evaluate(byName['Publish on Instagram'].parameters.jsonBody, { body: photo, json: { id: 'C9' } }), JSON.stringify({ creation_id: 'C9' }));
    assert.equal(evaluate(byName['Get the Instagram link'].parameters.url, { body: photo, json: { id: 'M5' } }), 'https://graph.facebook.com/v26.0/M5?fields=permalink');
    assert.deepEqual(
      evaluate(byName['Answer: Instagram'].parameters.responseBody, { body: photo, json: { permalink: 'https://instagram.com/p/x' }, nodes: { 'Publish on Instagram': { id: 'M5' } } }),
      { ok: true, externalId: 'M5', url: 'https://instagram.com/p/x' },
    );
  });

  test('LinkedIn posts as the page or person it names, escaping what LinkedIn would cut', () => {
    const workflow = starterWorkflow({ siteName: 'TF', siteId: 's1', platforms: ['linkedin'], appUrl: 'http://localhost:5000' });
    const byName = Object.fromEntries(workflow.nodes.map((entry) => [entry.name, entry]));
    const post = byName['Post to LinkedIn'].parameters;
    assert.equal(post.nodeCredentialType, 'linkedInOAuth2Api');
    assert.equal(evaluate(post.headerParameters.parameters[0].value, { body: {} }), '202608');
    const page = JSON.parse(evaluate(post.jsonBody, { body: { caption: 'Claims (made easy) #pets', images: [], account: { targetId: '42' } } }));
    assert.equal(page.author, 'urn:li:organization:42');
    assert.equal(page.commentary, 'Claims \\(made easy\\) \\#pets');
    assert.equal(JSON.parse(evaluate(post.jsonBody, { body: { caption: 'x', images: [], account: { targetId: 'urn:li:person:ab' } } })).author, 'urn:li:person:ab');
    assert.equal(evaluate(byName['LinkedIn: images attached?'].parameters.conditions.conditions[0].leftValue, { body: { images: [{ url: 'u' }] } }), true);
    assert.equal(evaluate(byName['LinkedIn: video attached?'].parameters.conditions.conditions[0].leftValue, { body: { images: [], video: 'https://cdn/v.mp4' } }), true);
    assert.equal(page.content, undefined, 'a text post has no content');
    assert.deepEqual(evaluate(byName['Answer: LinkedIn'].parameters.responseBody, { body: {}, json: { headers: { 'x-restli-id': 'urn:li:share:7' } } }), { ok: true, externalId: 'urn:li:share:7', url: 'https://www.linkedin.com/feed/update/urn:li:share:7' });
  });

  test('LinkedIn images: registered for the author, downloaded, uploaded, then one post names them all', () => {
    const workflow = starterWorkflow({ siteName: 'TF', siteId: 's1', platforms: ['linkedin'], appUrl: 'http://localhost:5000' });
    assertWired(workflow);
    const byName = Object.fromEntries(workflow.nodes.map((entry) => [entry.name, entry]));
    const many = { caption: 'Three tips', images: Array.from({ length: 25 }, (_, index) => ({ url: `https://cdn/${index}.jpg` })), account: { targetId: 'urn:li:organization:104342223' } };

    assert.equal(evaluate(byName['LinkedIn: the images'].parameters.assignments.assignments[0].value, { body: many }).length, 20, 'LinkedIn takes at most 20');
    const register = byName['Register the image with LinkedIn'].parameters;
    assert.equal(register.nodeCredentialType, 'linkedInOAuth2Api');
    assert.equal(evaluate(register.url, { body: many }), 'https://api.linkedin.com/rest/images?action=initializeUpload');
    assert.equal(evaluate(register.jsonBody, { body: many }), JSON.stringify({ initializeUploadRequest: { owner: 'urn:li:organization:104342223' } }));

    const registered = { value: { uploadUrl: 'https://www.linkedin.com/dms-uploads/abc', image: 'urn:li:image:C1' } };
    const nodes = { 'LinkedIn: one by one': { url: 'https://cdn/3.jpg' }, 'Register the image with LinkedIn': registered };
    assert.equal(evaluate(byName['Download the image'].parameters.url, { body: many, nodes }), 'https://cdn/3.jpg');
    assert.equal(byName['Download the image'].parameters.authentication, 'none', 'no LinkedIn token goes to the image host');
    const upload = byName['Upload the image to LinkedIn'].parameters;
    assert.equal(upload.method, 'PUT');
    assert.equal(upload.contentType, 'binaryData');
    assert.equal(upload.inputDataFieldName, 'data');
    assert.equal(evaluate(upload.url, { body: many, nodes }), 'https://www.linkedin.com/dms-uploads/abc');
    assert.equal(evaluate(byName['LinkedIn: the image id'].parameters.assignments.assignments[0].value, { body: many, nodes }), 'urn:li:image:C1');

    // Posted only when every image made it
    const every = byName['LinkedIn: every image uploaded?'].parameters.conditions.conditions[0].leftValue;
    assert.equal(evaluate(every, { body: many, json: { ids: Array(20).fill('x') } }), true);
    assert.equal(evaluate(every, { body: many, json: { ids: Array(19).fill('x') } }), false);
    assert.deepEqual(workflow.connections['LinkedIn: every image uploaded?'].main.map((output) => output[0].node), ['Let LinkedIn process the images', 'LinkedIn: images missing']);

    const post = byName['Post to LinkedIn'].parameters;
    const one = JSON.parse(evaluate(post.jsonBody, { body: many, json: { ids: ['urn:li:image:C1'] } }));
    assert.deepEqual(one.content, { media: { id: 'urn:li:image:C1' } });
    const two = JSON.parse(evaluate(post.jsonBody, { body: many, json: { ids: ['urn:li:image:C1', 'urn:li:image:C2'] } }));
    assert.deepEqual(two.content, { multiImage: { images: [{ id: 'urn:li:image:C1' }, { id: 'urn:li:image:C2' }] } });
    assert.equal(two.author, 'urn:li:organization:104342223');
  });

  test('Facebook and Instagram post several images only when every one uploaded', () => {
    const workflow = starterWorkflow({ siteName: 'TF', siteId: 's1', platforms: ['facebook', 'instagram'], appUrl: 'http://localhost:5000' });
    const byName = Object.fromEntries(workflow.nodes.map((entry) => [entry.name, entry]));
    const three = { images: [{ url: 'a' }, { url: 'b' }, { url: 'c' }] };
    for (const [guard, next, missing] of [
      ['Facebook: every photo uploaded?', 'Post the photos', 'Facebook: photos missing'],
      ['Instagram: every item created?', 'Create the carousel', 'Instagram: items missing'],
    ]) {
      const expression = byName[guard].parameters.conditions.conditions[0].leftValue;
      assert.equal(evaluate(expression, { body: three, json: { ids: ['1', '2', '3'] } }), true, guard);
      assert.equal(evaluate(expression, { body: three, json: { ids: ['1', '3'] } }), false, guard);
      assert.deepEqual(workflow.connections[guard].main.map((output) => output[0].node), [next, missing]);
    }
  });

  test('X and YouTube: one chain per account, each with its own sign-in', () => {
    const workflow = starterWorkflow({
      siteName: 'TF',
      siteId: 's1',
      appUrl: 'http://localhost:5000',
      accounts: [
        { platform: 'x', name: 'Brand', targetId: 'brand' },
        { platform: 'x', name: 'Founder', targetId: 'founder' },
        { platform: 'youtube', name: 'Channel', targetId: 'UC1' },
      ],
    });
    assertWired(workflow);
    const byName = Object.fromEntries(workflow.nodes.map((entry) => [entry.name, entry]));
    assert.deepEqual(workflow.connections['Which X account?'].main.map((output) => output[0].node), ['X · Brand: text only?', 'X · Founder: text only?']);
    const check = byName['X · Brand: text only?'].parameters.conditions.conditions[0].leftValue;
    assert.equal(evaluate(check, { body: { images: [], video: null, thread: [] } }), true);
    assert.equal(evaluate(check, { body: { images: [], video: null, thread: ['two'] } }), false);
    assert.equal(evaluate(byName['Post to X · Brand'].parameters.jsonBody, { body: { caption: 'Hi' } }), JSON.stringify({ text: 'Hi' }));
    assert.deepEqual(evaluate(byName['Answer: X · Brand'].parameters.responseBody, { body: {}, json: { data: { id: '99' } } }), { ok: true, externalId: '99', url: 'https://x.com/i/web/status/99' });

    // One channel: no Switch; start the upload with the details, download, then send the video there
    assert.equal(workflow.nodes.some((entry) => entry.type === 'n8n-nodes-base.youTube'), false, 'n8n will not publish a YouTube node without a sign-in');
    const begin = byName['Start the YouTube upload'].parameters;
    assert.equal(begin.nodeCredentialType, 'youTubeOAuth2Api');
    assert.match(evaluate(begin.url, { body: {} }), /upload\/youtube\/v3\/videos\?uploadType=resumable&part=snippet,status$/);
    const details = JSON.parse(evaluate(begin.jsonBody, { body: { title: 'How <claims> work', caption: 'c', tags: ['pets', 'claims'] } }));
    assert.deepEqual(details, { snippet: { title: 'How claims work', description: 'c', tags: ['pets', 'claims'], categoryId: '22' }, status: { privacyStatus: 'public', selfDeclaredMadeForKids: false } });
    assert.equal(JSON.parse(evaluate(begin.jsonBody, { body: { caption: 'x'.repeat(300) } })).snippet.title.length, 100);
    assert.equal(evaluate(byName['Download the video'].parameters.url, { body: { video: 'https://cdn/v.mp4' } }), 'https://cdn/v.mp4');
    const upload = byName['Upload to YouTube'].parameters;
    assert.equal(upload.method, 'PUT');
    assert.equal(upload.contentType, 'binaryData');
    assert.equal(evaluate(upload.url, { body: {}, nodes: { 'Start the YouTube upload': { headers: { location: 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=U1' } } } }), 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=U1');
    assert.deepEqual(evaluate(byName['Answer: YouTube'].parameters.responseBody, { body: {}, json: { id: 'vid1' } }), { ok: true, externalId: 'vid1', url: 'https://youtu.be/vid1' });
  });

  test('a post goes to the account it names', () => {
    const workflow = starterWorkflow({
      siteName: 'TF',
      siteId: 's1',
      appUrl: 'http://localhost:5000',
      accounts: [
        { platform: 'facebook', name: 'Tommy & Furry', targetId: 'P1' },
        { platform: 'facebook', name: 'NovaCred', targetId: 'P2' },
        { platform: 'instagram', name: 'tf', targetId: 'IG7' },
        { platform: 'google_business', name: 'Pune office', targetId: 'loc1' },
        { platform: 'google_business', name: 'Mumbai office', targetId: 'loc2' },
      ],
    });
    assertWired(workflow);
    const byName = Object.fromEntries(workflow.nodes.map((entry) => [entry.name, entry]));
    const second = { caption: 'Hi', images: [], video: null, account: { targetId: 'P2' } };
    assert.equal(evaluate(byName['Get the Page token'].parameters.url, { body: second }), 'https://graph.facebook.com/v26.0/P2?fields=access_token');
    assert.equal(evaluate(byName['Post to Facebook'].parameters.url, { body: second }), 'https://graph.facebook.com/v26.0/P2/feed');
    // The first registered id is the fallback for a post that names no account
    assert.equal(byName['Your account IDs'].parameters.assignments.assignments[0].value, 'P1');
    assert.equal(evaluate(byName['Create Instagram post'].parameters.url, { body: { ...second, images: [{ url: 'u' }], account: { targetId: 'IG7' } } }), 'https://graph.facebook.com/v26.0/IG7/media');
    assert.deepEqual(workflow.connections['Which Google Business Profile account?'].main.map((output) => output[0].node), ['Answer: Google Business Profile · Pune office', 'Answer: Google Business Profile · Mumbai office']);
    assert.match(JSON.stringify(byName['How to finish this workflow'].parameters.content), /NovaCred/);
  });

  test('a workflow RankScope creates names its credentials on the right nodes', () => {
    const credentials = { secret: { id: 's1', name: 'RankScope secret' }, meta: { id: 'm1', name: 'Meta access token' } };
    const workflow = starterWorkflow({ siteName: 'TF', siteId: 's1', platforms: ['facebook', 'instagram'], appUrl: 'http://localhost:5000', credentials });
    const byName = Object.fromEntries(workflow.nodes.map((entry) => [entry.name, entry]));
    assert.deepEqual(byName['RankScope sends a post'].credentials, { httpHeaderAuth: credentials.secret });
    for (const name of ['Get the Page token', 'Create Instagram post', 'Create a carousel item', 'Create the carousel', 'Publish on Instagram', 'Get the Instagram link']) {
      assert.deepEqual(byName[name].credentials, { httpQueryAuth: credentials.meta }, name);
    }
    assert.equal(byName['Post to Facebook'].credentials, undefined, 'the Page token step needs none');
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

  test('a lead from n8n lands in the leads pipeline; the call is logged', async () => {
    const connection = await authenticate(site.id, SECRET);
    const out = await receive(site, connection, 'lead', { name: 'Asha', message: 'Need cover for my beagle', platform: 'instagram' });
    assert.ok(out.leadId);
    const lead = await metricsStore.leads.get(site.id, out.leadId);
    assert.equal(lead.activity[0].text, 'Need cover for my beagle');
    const rows = await metricsStore.inbound.find({ siteId: site.id, kind: 'lead' });
    assert.equal(rows[0].status, 'processed');
  });
});
