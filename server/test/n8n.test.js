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
    assert.deepEqual(readPublishResponse({ ok: true, externalId: 'urn:li:1', url: 'https://www.linkedin.com/feed/update/urn:li:1' }), { state: 'published', externalId: 'urn:li:1', url: 'https://www.linkedin.com/feed/update/urn:li:1', warning: null });
    assert.match(readPublishResponse({ ok: true, externalId: 'v1', warning: 'no thumbnail' }).warning, /no thumbnail/, 'published, with what did not go');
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
    assert.equal(supports({ format: 'video', media: [{ url: 'https://cdn/v.mp4', kind: 'video', size: 5_000_000 }] }, { platform: 'linkedin' }).ok, true, 'LinkedIn takes a video whose size is known');
    assert.match(supports({ format: 'video', media: [{ url: 'https://cdn/v.mp4', kind: 'video' }] }, { platform: 'linkedin' }).reason, /file size/);
    assert.match(supports({ format: 'article', media: [] }, { platform: 'linkedin' }).reason, /LinkedIn's own editor/);
    assert.equal(supports({ format: 'post', body: { button: 'learn_more' }, media: [image] }, { platform: 'google_business' }).ok, true);
    assert.match(supports({ format: 'post', body: { button: 'WHATSAPP' }, media: [] }, { platform: 'google_business' }).reason, /LEARN_MORE/);
    assert.match(supports({ format: 'post', media: [{ url: 'https://cdn/v.mp4', kind: 'video' }] }, { platform: 'google_business' }).reason, /photo, not a video/);
    assert.match(supports({ format: 'post', media: [{ url: 'http://localhost:5000/api/public/media/a.jpg', kind: 'image' }] }, { platform: 'google_business' }).reason, /Google downloads the picture/);
    assert.match(supports({ format: 'post', body: { thread: ['2'] }, media: [] }, { platform: 'x' }).reason, /threads/);
    assert.match(supports({ format: 'post', media: [image] }, { platform: 'x' }).reason, /images go by hand/);
    assert.equal(supports({ format: 'story', media: [image] }, { platform: 'instagram' }).ok, true, 'a Story of drawn frames');
    assert.equal(supports({ format: 'story', media: [{ url: 'https://cdn/v.mp4', kind: 'video' }] }, { platform: 'facebook' }).ok, true, 'a video Story');
    assert.match(supports({ format: 'story', media: [{ type: 'image', description: 'Frame 1' }] }, { platform: 'facebook' }).reason, /draw the Story frames/);
    assert.equal(supports({ format: 'reel', media: [{ url: 'https://cdn/v.mp4', kind: 'video' }] }, { platform: 'facebook' }).ok, true);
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
      // A metrics read and a missed-call follow-up (WhatsApp, then SMS) carry their error on as data, so one
      // failure never stops the rest; every other step answers RankScope through an error output
      if (entry.name.startsWith('Metrics:') || entry.name.startsWith('Calling: send the')) {
        assert.equal(entry.onError, 'continueRegularOutput', entry.name);
        continue;
      }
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

  test('LinkedIn video: registered with its size, cut into LinkedIn\'s parts, each uploaded, finalized with their ETags, posted', async () => {
    const workflow = starterWorkflow({ siteName: 'TF', siteId: 's1', platforms: ['linkedin'], appUrl: 'http://localhost:5000' });
    assertWired(workflow);
    const byName = Object.fromEntries(workflow.nodes.map((entry) => [entry.name, entry]));
    assert.deepEqual(workflow.connections['LinkedIn: video attached?'].main[0], [{ node: 'Register the video with LinkedIn', type: 'main', index: 0 }]);
    const body = { caption: 'Five details', images: [], video: 'https://app.example.com/api/public/media/v.mp4', videoSize: 9_000_000, account: { targetId: 'urn:li:person:ab' } };
    assert.equal(evaluate(byName['Register the video with LinkedIn'].parameters.jsonBody, { body }), JSON.stringify({ initializeUploadRequest: { owner: 'urn:li:person:ab', fileSizeBytes: 9_000_000, uploadCaptions: false, uploadThumbnail: false } }));
    assert.equal(evaluate(byName['Download the LinkedIn video'].parameters.url, { body }), body.video);

    // The parts: the byte ranges LinkedIn gave, each its own item with its own binary
    const video = Buffer.from('0123456789');
    const init = { value: { video: 'urn:li:video:V1', uploadToken: '', uploadInstructions: [{ uploadUrl: 'https://up/1', firstByte: 0, lastByte: 3 }, { uploadUrl: 'https://up/2', firstByte: 4, lastByte: 9 }] } };
    const helpers = { getBinaryDataBuffer: async () => video, prepareBinaryData: async (buffer, fileName) => ({ data: buffer.toString(), fileName }) };
    const run = (code, $, $input) => new Function('$', '$input', `return (async () => { ${code} })();`).call({ helpers }, $, $input);
    const parts = await run(byName['LinkedIn: the video parts'].parameters.jsCode, (name) => ({ first: () => ({ json: name === 'Register the video with LinkedIn' ? init : {} }) }));
    assert.deepEqual(parts.map((part) => [part.json.uploadUrl, part.binary.data.data]), [['https://up/1', '0123'], ['https://up/2', '456789']]);
    assert.equal(byName['Upload a video part to LinkedIn'].parameters.method, 'PUT');
    assert.equal(byName['Upload a video part to LinkedIn'].parameters.contentType, 'binaryData');

    const [etags] = await run(byName['LinkedIn: the uploaded parts'].parameters.jsCode, null, { all: () => [{ json: { headers: { etag: 'e1' } } }, { json: { headers: { etag: 'e2' } } }] });
    assert.deepEqual(etags.json.etags, ['e1', 'e2']);
    const finalize = JSON.parse(evaluate(byName['Finish the LinkedIn video upload'].parameters.jsonBody, { body, json: { etags: ['e1', 'e2'] }, nodes: { 'Register the video with LinkedIn': init } }));
    assert.deepEqual(finalize, { finalizeUploadRequest: { video: 'urn:li:video:V1', uploadToken: '', uploadedPartIds: ['e1', 'e2'] } });
    assert.deepEqual(evaluate(byName['LinkedIn: the video id'].parameters.assignments.assignments[0].value, { body, nodes: { 'Register the video with LinkedIn': init } }), ['urn:li:video:V1']);
    // …and the same post step names it as its media
    assert.deepEqual(JSON.parse(evaluate(byName['Post to LinkedIn'].parameters.jsonBody, { body, json: { ids: ['urn:li:video:V1'] } })).content, { media: { id: 'urn:li:video:V1' } });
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
    assert.deepEqual(evaluate(byName['Answer: YouTube'].parameters.responseBody, { body: {}, nodes: { 'Upload to YouTube': { id: 'vid1' } } }), { ok: true, externalId: 'vid1', url: 'https://youtu.be/vid1' });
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
    // Google Business Profile: one sign-in for every location; the post names its location
    const gbp = byName['Post to Google Business Profile'].parameters;
    assert.equal(evaluate(gbp.url, { body: { account: { targetId: 'accounts/1/locations/22' } } }), 'https://mybusiness.googleapis.com/v4/accounts/1/locations/22/localPosts');
    assert.equal(evaluate(gbp.url, { body: { account: { targetId: '1:23' } } }), 'https://mybusiness.googleapis.com/v4/accounts/1/locations/23/localPosts');
    assert.match(JSON.stringify(byName['How to finish this workflow'].parameters.content), /NovaCred/);
  });

  const condition = (entry) => entry.parameters.conditions.conditions[0].leftValue;
  const nextOf = (workflow, name) => workflow.connections[name].main.map((output) => output[0]?.node);

  test('Facebook Reel: the Reels upload (start, Facebook fetches the file, publish), not an ordinary video', () => {
    const workflow = starterWorkflow({ siteName: 'TF', siteId: 's1', platforms: ['facebook'], appUrl: 'http://localhost:5000' });
    assertWired(workflow);
    const byName = Object.fromEntries(workflow.nodes.map((entry) => [entry.name, entry]));
    const reel = { format: 'reel', caption: 'Vet bills, sorted', images: [], video: 'https://app.example.com/api/public/media/r.mp4' };
    assert.equal(evaluate(condition(byName['Facebook: a Reel?']), { body: reel }), true);
    assert.equal(evaluate(condition(byName['Facebook: a Reel?']), { body: { ...reel, format: 'video' } }), false, 'a Facebook video stays a video');
    assert.deepEqual(nextOf(workflow, 'Facebook: a Reel?'), ['Facebook Reel: start', 'Several photos?']);

    const nodes = { 'Get the Page token': { access_token: 'PAGE' }, 'Facebook Reel: start': { video_id: 'V9', upload_url: 'https://rupload.facebook.com/video-upload/v26.0/V9' } };
    assert.equal(evaluate(byName['Facebook Reel: start'].parameters.url, { body: reel }), 'https://graph.facebook.com/v26.0/P1/video_reels');
    assert.equal(evaluate(byName['Facebook Reel: start'].parameters.jsonBody, { body: reel }), JSON.stringify({ upload_phase: 'start' }));
    const send = byName['Facebook Reel: send the video'].parameters;
    assert.equal(evaluate(send.url, { body: reel, nodes }), 'https://rupload.facebook.com/video-upload/v26.0/V9');
    const headers = Object.fromEntries(send.headerParameters.parameters.map((header) => [header.name, evaluate(header.value, { body: reel, nodes })]));
    assert.deepEqual(headers, { Authorization: 'OAuth PAGE', file_url: reel.video }, 'Facebook fetches the file by link, with the Page token');
    assert.equal(send.authentication, 'none');
    assert.equal(evaluate(byName['Facebook Reel: publish'].parameters.jsonBody, { body: reel, nodes }), JSON.stringify({ upload_phase: 'finish', video_id: 'V9', video_state: 'PUBLISHED', description: 'Vet bills, sorted' }));
    assert.deepEqual(evaluate(byName['Answer: Facebook Reel'].parameters.responseBody, { body: reel, nodes }), { ok: true, externalId: 'V9', url: 'https://www.facebook.com/reel/V9' });
  });

  test('Facebook Story: photo frames (all uploaded before any is posted, posted in order) or one video', () => {
    const workflow = starterWorkflow({ siteName: 'TF', siteId: 's1', platforms: ['facebook'], appUrl: 'http://localhost:5000' });
    const byName = Object.fromEntries(workflow.nodes.map((entry) => [entry.name, entry]));
    const frames = { format: 'story', caption: '', images: [{ url: 'https://cdn/1.jpg' }, { url: 'https://cdn/2.jpg' }, { url: 'https://cdn/3.jpg' }], video: null };
    assert.deepEqual(nextOf(workflow, 'Get the Page token'), ['Facebook: a Story?', 'Facebook refused it']);
    assert.equal(evaluate(condition(byName['Facebook: a Story?']), { body: frames }), true);
    assert.equal(evaluate(condition(byName['Facebook: a Story?']), { body: { ...frames, format: 'post' } }), false);
    assert.deepEqual(nextOf(workflow, 'Facebook Story: a video?'), ['Facebook video Story: start', 'Facebook Story: the images']);
    assert.equal(evaluate(byName['Facebook Story: upload a frame'].parameters.jsonBody, { body: frames, json: { url: 'https://cdn/2.jpg' } }), JSON.stringify({ url: 'https://cdn/2.jpg', published: false }));
    const every = condition(byName['Facebook Story: every frame uploaded?']);
    assert.equal(evaluate(every, { body: frames, json: { ids: ['a', 'b', 'c'] } }), true);
    assert.equal(evaluate(every, { body: frames, json: { ids: ['a', 'b'] } }), false);
    assert.deepEqual(nextOf(workflow, 'Facebook Story: every frame uploaded?'), ['Facebook Story: frames in order', 'Facebook Story: frames missing']);
    assert.equal(evaluate(byName['Facebook Story: post a frame'].parameters.url, { body: frames }), 'https://graph.facebook.com/v26.0/P1/photo_stories');
    assert.equal(evaluate(byName['Facebook Story: post a frame'].parameters.jsonBody, { body: frames, json: { ids: 'a' } }), JSON.stringify({ photo_id: 'a' }));
    assert.deepEqual(evaluate(byName['Answer: Facebook Story'].parameters.responseBody, { body: frames, json: { posts: ['P1_7', 'P1_8'] } }), { ok: true, externalId: 'P1_7', url: 'https://www.facebook.com/P1' });

    const video = { format: 'story', caption: '', images: [], video: 'https://cdn/s.mp4' };
    assert.equal(evaluate(byName['Facebook video Story: start'].parameters.url, { body: video }), 'https://graph.facebook.com/v26.0/P1/video_stories');
    assert.equal(evaluate(byName['Facebook video Story: publish'].parameters.jsonBody, { body: video, nodes: { 'Facebook video Story: start': { video_id: 'S1' } } }), JSON.stringify({ upload_phase: 'finish', video_id: 'S1' }));
    assert.deepEqual(evaluate(byName['Answer: Facebook Story'].parameters.responseBody, { body: video, json: { success: true, post_id: 'P1_9' } }), { ok: true, externalId: 'P1_9', url: 'https://www.facebook.com/P1' });
  });

  test('Instagram Story: every frame created before any is published, then published in order', () => {
    const workflow = starterWorkflow({ siteName: 'TF', siteId: 's1', platforms: ['instagram'], appUrl: 'http://localhost:5000' });
    assertWired(workflow);
    const byName = Object.fromEntries(workflow.nodes.map((entry) => [entry.name, entry]));
    const frames = { format: 'story', caption: 'ignored', images: [{ url: 'https://cdn/1.jpg' }, { url: 'https://cdn/2.jpg' }], video: null };
    assert.deepEqual(nextOf(workflow, 'Instagram: a Story?'), ['Instagram Story: the frames', 'Carousel?']);
    assert.deepEqual(evaluate(byName['Instagram Story: the frames'].parameters.assignments.assignments[0].value, { body: frames }), [{ url: 'https://cdn/1.jpg' }, { url: 'https://cdn/2.jpg' }]);
    assert.deepEqual(evaluate(byName['Instagram Story: the frames'].parameters.assignments.assignments[0].value, { body: { ...frames, video: 'https://cdn/s.mp4' } }), [{ video: 'https://cdn/s.mp4' }]);
    const create = byName['Instagram Story: create a frame'].parameters;
    assert.equal(evaluate(create.jsonBody, { body: frames, json: { url: 'https://cdn/2.jpg' } }), JSON.stringify({ media_type: 'STORIES', image_url: 'https://cdn/2.jpg' }));
    assert.equal(evaluate(create.jsonBody, { body: frames, json: { video: 'https://cdn/s.mp4' } }), JSON.stringify({ media_type: 'STORIES', video_url: 'https://cdn/s.mp4' }));
    const every = condition(byName['Instagram Story: every frame created?']);
    assert.equal(evaluate(every, { body: frames, json: { ids: ['c1', 'c2'] } }), true);
    assert.equal(evaluate(every, { body: frames, json: { ids: ['c1'] } }), false);
    assert.deepEqual(nextOf(workflow, 'Instagram Story: every frame created?'), ['Let Instagram process the Story', 'Instagram Story: frames missing']);
    assert.equal(evaluate(byName['Instagram Story: publish a frame'].parameters.jsonBody, { body: frames, json: { ids: 'c2' } }), JSON.stringify({ creation_id: 'c2' }));
    assert.deepEqual(evaluate(byName['Answer: Instagram Story'].parameters.responseBody, { body: frames, json: { ids: ['m1', 'm2'] } }), { ok: true, externalId: 'm1', url: null });
  });

  test('LinkedIn carousel as a document: registered, downloaded, uploaded, posted with its title', () => {
    const workflow = starterWorkflow({ siteName: 'TF', siteId: 's1', platforms: ['linkedin'], appUrl: 'http://localhost:5000' });
    assertWired(workflow);
    const byName = Object.fromEntries(workflow.nodes.map((entry) => [entry.name, entry]));
    const body = { caption: 'Five checks', images: [{ url: 'https://cdn/1.jpg' }, { url: 'https://cdn/2.jpg' }], video: null, document: { url: 'https://app/api/public/media/d.pdf', title: 'Five checks before you buy' }, account: { targetId: '42' } };
    assert.deepEqual(nextOf(workflow, 'LinkedIn: video attached?'), ['Register the video with LinkedIn', 'LinkedIn: a document?']);
    assert.deepEqual(nextOf(workflow, 'LinkedIn: a document?'), ['Register the document with LinkedIn', 'LinkedIn: images attached?']);
    assert.equal(evaluate(condition(byName['LinkedIn: a document?']), { body }), true);
    assert.equal(evaluate(condition(byName['LinkedIn: a document?']), { body: { ...body, document: null } }), false);
    assert.equal(evaluate(byName['Register the document with LinkedIn'].parameters.url, { body }), 'https://api.linkedin.com/rest/documents?action=initializeUpload');
    assert.equal(evaluate(byName['Register the document with LinkedIn'].parameters.jsonBody, { body }), JSON.stringify({ initializeUploadRequest: { owner: 'urn:li:organization:42' } }));
    assert.equal(evaluate(byName['Download the LinkedIn document'].parameters.url, { body }), body.document.url);
    const registered = { value: { uploadUrl: 'https://www.linkedin.com/dms-uploads/doc', document: 'urn:li:document:D1' } };
    assert.equal(evaluate(byName['Upload the document to LinkedIn'].parameters.url, { body, nodes: { 'Register the document with LinkedIn': registered } }), 'https://www.linkedin.com/dms-uploads/doc');
    assert.equal(byName['Upload the document to LinkedIn'].parameters.contentType, 'binaryData');
    const posted = JSON.parse(evaluate(byName['Post to LinkedIn'].parameters.jsonBody, { body, json: {}, nodes: { 'Register the document with LinkedIn': registered } }));
    assert.deepEqual(posted.content, { media: { title: 'Five checks before you buy', id: 'urn:li:document:D1' } });
  });

  test('YouTube: a long video\'s thumbnail is set after the upload; a refused one is a warning, not a failure', () => {
    const workflow = starterWorkflow({ siteName: 'TF', siteId: 's1', platforms: ['youtube'], appUrl: 'http://localhost:5000' });
    assertWired(workflow);
    const byName = Object.fromEntries(workflow.nodes.map((entry) => [entry.name, entry]));
    const body = { thumbnail: 'https://cdn/t.jpg', video: 'https://cdn/v.mp4' };
    const nodes = { 'Upload to YouTube': { id: 'vid1' } };
    assert.deepEqual(nextOf(workflow, 'Upload to YouTube'), ['YouTube: a thumbnail?', 'YouTube refused it']);
    assert.deepEqual(nextOf(workflow, 'YouTube: a thumbnail?'), ['Download the thumbnail', 'Answer: YouTube']);
    assert.equal(evaluate(condition(byName['YouTube: a thumbnail?']), { body: { thumbnail: null } }), false);
    assert.equal(evaluate(byName['Download the thumbnail'].parameters.url, { body }), 'https://cdn/t.jpg');
    const set = byName['Set the YouTube thumbnail'].parameters;
    assert.equal(evaluate(set.url, { body, nodes }), 'https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=vid1');
    assert.equal(set.nodeCredentialType, 'youTubeOAuth2Api');
    assert.equal(set.contentType, 'binaryData');
    assert.deepEqual(nextOf(workflow, 'Set the YouTube thumbnail'), ['Answer: YouTube', 'Answer: YouTube, no thumbnail']);
    const warned = evaluate(byName['Answer: YouTube, no thumbnail'].parameters.responseBody, { body, nodes, json: { error: { message: 'The authenticated user doesn\'t have permissions to upload and set custom video thumbnails.' } } });
    assert.equal(warned.ok, true);
    assert.equal(warned.externalId, 'vid1');
    assert.match(warned.warning, /phone-verified.*permissions/);
  });

  test('Google Business Profile: the text, one photo and the button, to the location the post names', () => {
    const workflow = starterWorkflow({ siteName: 'TF', siteId: 's1', platforms: ['google_business'], appUrl: 'http://localhost:5000' });
    assertWired(workflow);
    const byName = Object.fromEntries(workflow.nodes.map((entry) => [entry.name, entry]));
    const post = byName['Post to Google Business Profile'].parameters;
    assert.equal(post.nodeCredentialType, 'googleBusinessProfileOAuth2Api');
    const body = { caption: 'Pet insurance questions? Ask us.', images: [{ url: 'https://cdn/p.jpg' }], button: 'LEARN_MORE', link: 'https://tommyandfurry.com', account: { targetId: 'accounts/1/locations/2' } };
    assert.deepEqual(JSON.parse(evaluate(post.jsonBody, { body })), {
      languageCode: 'en',
      topicType: 'STANDARD',
      summary: 'Pet insurance questions? Ask us.',
      callToAction: { actionType: 'LEARN_MORE', url: 'https://tommyandfurry.com' },
      media: [{ mediaFormat: 'PHOTO', sourceUrl: 'https://cdn/p.jpg' }],
    });
    assert.deepEqual(JSON.parse(evaluate(post.jsonBody, { body: { ...body, images: [], button: 'CALL' } })).callToAction, { actionType: 'CALL' });
    assert.equal(JSON.parse(evaluate(post.jsonBody, { body: { ...body, images: [], button: null } })).callToAction, undefined);
    assert.deepEqual(evaluate(byName['Answer: Google Business Profile'].parameters.responseBody, { body, json: { name: 'accounts/1/locations/2/localPosts/9', searchUrl: 'https://local.google.com/place?id=1' } }), { ok: true, externalId: 'accounts/1/locations/2/localPosts/9', url: 'https://local.google.com/place?id=1' });
  });

  test('the publish event: a thumbnail for a long YouTube video only, the document, the button and its link', () => {
    const base = { idempotencyKey: 'k'.repeat(64), title: 'T', caption: 'c', body: {}, media: [{ url: 'https://cdn/t.jpg', kind: 'image' }, { url: 'https://cdn/v.mp4', kind: 'video' }] };
    const site = { id: 's1', domain: 'tommyandfurry.com', name: 'TF' };
    assert.equal(publishEvent({ post: { ...base, platform: 'youtube', format: 'video' }, site }).thumbnail, 'https://cdn/t.jpg');
    assert.equal(publishEvent({ post: { ...base, platform: 'youtube', format: 'short' }, site }).thumbnail, null, 'a Short takes a frame of itself');
    const carousel = publishEvent({ post: { ...base, platform: 'linkedin', format: 'carousel', body: { slides: [{ heading: 'Five checks' }] }, document: { url: 'https://app/d.pdf', pages: 6 } }, site });
    assert.deepEqual(carousel.document, { url: 'https://app/d.pdf', title: 'Five checks', pages: 6 });
    const gbp = publishEvent({ post: { ...base, platform: 'google_business', format: 'post', body: { button: 'learn_more' } }, site });
    assert.equal(gbp.button, 'LEARN_MORE');
    assert.equal(gbp.link, 'https://tommyandfurry.com');
  });

  test('a Google Business Profile account is its location path', () => {
    assert.equal(parseAccounts([{ platform: 'google_business', targetId: 'accounts/12/locations/34' }]).accounts[0].targetId, 'accounts/12/locations/34');
    assert.equal(parseAccounts([{ platform: 'google_business', targetId: '12:34' }]).accounts.length, 1);
    assert.match(parseAccounts([{ platform: 'google_business', targetId: 'locations/34' }]).error, /accounts\/<account id>\/locations/);
    assert.match(parseAccounts([{ platform: 'facebook', targetId: 'a/b' }]).error, /letters, numbers/, 'a slash is only for Google locations');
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
