import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { _registerForTests } from '../src/integrations/index.js';
import { openMcpSession, parseSse } from '../src/integrations/mcp/client.js';
import { zapierConnector } from '../src/integrations/zapier/index.js';
import { buildCall, captionOf, readConnections, readEnumOptions, readResult, supports, youtubeFields } from '../src/integrations/zapier/shape.js';
import { approve } from '../src/services/marketing/approval/index.js';
import { specFor } from '../src/services/marketing/content/platforms.js';
import { runPublishing, schedulePiece } from '../src/services/marketing/publishing/index.js';
import { videoInfo } from '../src/services/marketing/publishing/media.js';
import { _resetVaultKey, seal } from '../src/services/vault/index.js';
import { contentStore } from '../src/store/contentStore.js';
import { publishingStore } from '../src/store/publishingStore.js';

/** Marketing M5: publishing through Zapier (Zapier MCP, called from the server). */

/**
 * A stand-in for mcp.zapier.com: Streamable HTTP, a session id, and either JSON or SSE answers.
 * `tools` maps a tool name to `(args) => result`.
 */
function fakeMcpServer({ token, sse = false, tools }) {
  const seen = { initialized: false, calls: [], sessions: new Set() };
  const server = http.createServer(async (req, res) => {
    if (req.method === 'DELETE') return res.writeHead(200).end();
    if (req.headers.authorization !== `Bearer ${token}`) return res.writeHead(401).end('unauthorised');
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const message = JSON.parse(raw);
    if (message.method === 'notifications/initialized') {
      seen.initialized = true;
      return res.writeHead(202).end();
    }
    if (message.method !== 'initialize') seen.sessions.add(req.headers['mcp-session-id']);
    let result;
    if (message.method === 'initialize') result = { protocolVersion: '2025-06-18', serverInfo: { name: 'zapier-test' }, capabilities: {} };
    else if (message.method === 'tools/list') result = { tools: Object.keys(tools).map((name) => ({ name })) };
    else if (message.method === 'tools/call') {
      seen.calls.push(message.params);
      const out = tools[message.params.name]?.(message.params.arguments);
      result = out ?? { isError: true, content: [{ type: 'text', text: 'unknown tool' }] };
    }
    const reply = JSON.stringify({ jsonrpc: '2.0', id: message.id, result });
    const headers = { 'mcp-session-id': 'session-1' };
    if (sse) res.writeHead(200, { ...headers, 'content-type': 'text/event-stream' }).end(`event: message\ndata: ${reply}\n\n`);
    else res.writeHead(200, { ...headers, 'content-type': 'application/json' }).end(reply);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, seen, url: `http://127.0.0.1:${server.address().port}/mcp` })));
}

const text = (value) => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }] });

describe('MCP client (Streamable HTTP)', () => {
  test('reads event streams', () => {
    assert.deepEqual(parseSse('event: message\ndata: {"id":1}\n\n: keep-alive\n\ndata: {"id":2}\n\n'), [{ id: 1 }, { id: 2 }]);
  });

  for (const sse of [false, true]) {
    test(`initialises, keeps the session, and calls a tool (${sse ? 'SSE' : 'JSON'} answers)`, async () => {
      const { server, seen, url } = await fakeMcpServer({ token: 't0k3n-abcdefghijkl', sse, tools: { echo: (args) => text({ got: args }) } });
      try {
        const session = await openMcpSession({ url, token: 't0k3n-abcdefghijkl' });
        const out = await session.callTool('echo', { a: 1 });
        assert.deepEqual(out.json, { got: { a: 1 } });
        assert.equal(seen.initialized, true);
        assert.deepEqual([...seen.sessions], ['session-1'], 'the session id goes back on every request');
        await session.close();
      } finally {
        server.close();
      }
    });
  }

  test('a refused token is a clear error', async () => {
    const { server, url } = await fakeMcpServer({ token: 'right-token-123456', tools: {} });
    try {
      await assert.rejects(openMcpSession({ url, token: 'wrong-token-123456' }), /refused the connection token/);
    } finally {
      server.close();
    }
  });
});

describe('Zapier shapes', () => {
  const fb = { platform: 'facebook', details: { targetId: 'PAGE1' } };
  const ig = { platform: 'instagram', details: { targetId: 'IG1' } };
  const yt = { platform: 'youtube', details: { connectionId: 'C9' } };
  const jpg = { url: 'https://cdn.example/a.jpg', kind: 'image', width: 1080, height: 1350, format: 'jpg', size: 200_000 };
  const mp4 = { url: 'https://cdn.example/a.mp4', kind: 'video', format: 'mp4' };

  test('what can go where', () => {
    assert.equal(supports({ format: 'post', media: [] }, fb).ok, true, 'a text Facebook post');
    assert.match(supports({ format: 'post', media: [] }, ig).reason, /needs an image/);
    assert.match(supports({ format: 'post', media: [{ ...jpg, format: 'webp' }] }, ig).reason, /webp/);
    assert.equal(supports({ format: 'carousel', media: [jpg, jpg] }, ig).ok, true);
    assert.match(supports({ format: 'carousel', media: [jpg] }, ig).reason, /two/);
    assert.match(supports({ format: 'reel', media: [jpg] }, ig).reason, /video/);
    assert.equal(supports({ format: 'reel', media: [mp4] }, ig).ok, true);
    assert.match(supports({ format: 'story', media: [mp4] }, ig).reason, /Stories/);
    assert.match(supports({ format: 'post', media: [{ ...jpg, size: 5_000_000 }] }, fb).reason, /4 MB/);
    assert.equal(supports({ format: 'short', body: { title: 'T' }, media: [mp4] }, yt).ok, true);
    assert.match(supports({ format: 'short', body: {}, media: [mp4] }, yt).reason, /title/);
    assert.match(supports({ format: 'post', media: [] }, { platform: 'linkedin' }).reason, /not connected through Zapier/);
  });

  test('the exact Zapier calls', () => {
    const post = { platform: 'facebook', format: 'post', caption: 'Hello #pets', text: 'ignored', media: [jpg] };
    assert.deepEqual(buildCall(post, fb), {
      selected_api: 'FacebookV2CLIAPI',
      action: 'page_stream',
      tool_name: 'facebook_pages_create_page_post',
      params: { page: 'PAGE1', message: 'Hello #pets', source: ['https://cdn.example/a.jpg'] },
    });
    assert.deepEqual(buildCall({ platform: 'instagram', format: 'reel', caption: 'Reel caption', media: [mp4] }, ig), {
      selected_api: 'InstagramBusinessCLIAPI',
      action: 'publish_video',
      tool_name: 'instagram_for_business_publish_video',
      params: { video: 'https://cdn.example/a.mp4', caption: 'Reel caption', instagramPageId: 'IG1' },
    });
    const youtube = buildCall({ platform: 'youtube', format: 'video', body: { titles: ['Best title', 'Other'], description: 'About it', cta: 'Subscribe', hashtags: ['pets'], tags: ['dog'] }, media: [mp4] }, yt);
    assert.equal(youtube.connection_id, 'C9');
    assert.deepEqual(youtube.params, { title: 'Best title', description: 'About it\n\nSubscribe\n\n#pets', video: 'https://cdn.example/a.mp4', tags: ['dog'], privacy_status: 'public', made_for_kids: false });
  });

  test('a Reel posts its caption, never its shooting script', () => {
    const spec = specFor('instagram', 'reel');
    const body = { hook: 'Hook', scenes: [{ seconds: 3, visual: 'Dog', voiceover: 'VO line', onScreenText: 'Text' }], caption: 'The caption', cta: 'Follow us', hashtags: ['dogs'], media: [], placeholders: [] };
    assert.match(spec.textOf(body), /VO line/, 'the stored text is the script');
    const caption = spec.checkText(body);
    assert.equal(captionOf({ caption, text: spec.textOf(body) }), 'The caption\n\nFollow us\n\n#dogs');
    assert.equal(youtubeFields({ format: 'short', body: { title: 'Short', caption: 'C', cta: '', hashtags: [] } }).description, 'C');
  });

  test('reading answers: success with an id, a tool error, and a failure inside a 200', () => {
    assert.deepEqual(readResult({ isError: false, json: { results: [{ id: '123_456' }], status: 'success' } }, 'facebook'), { ok: true, id: '123_456', url: 'https://www.facebook.com/123_456', error: null });
    assert.equal(readResult({ isError: true, text: 'Invalid page' }, 'facebook').error, 'Invalid page');
    assert.equal(readResult({ isError: false, json: { status: 'error', message: 'Media too large' } }, 'instagram').error, 'Media too large');
    assert.equal(readResult({ isError: false, json: { results: [{ id: 'abc' }] } }, 'youtube').url, 'https://www.youtube.com/watch?v=abc');
  });

  test('channel lists, however Zapier nests them', () => {
    assert.deepEqual(readEnumOptions({ results: [{ dynamic_enum_values: [{ value: '1', label: 'Tommy & Furry' }, { value: '1', label: 'dup' }] }] }), [{ value: '1', label: 'Tommy & Furry' }]);
    assert.deepEqual(readConnections({ connections: [{ connection_id: 77, title: 'TF channel' }] }), [{ id: '77', label: 'TF channel' }]);
  });

  test('video containers are recognised from their first bytes', () => {
    const mp4Head = Buffer.alloc(16);
    mp4Head.write('ftypisom', 4, 'ascii');
    assert.deepEqual(videoInfo(mp4Head), { format: 'mp4' });
    const movHead = Buffer.alloc(16);
    movHead.write('ftypqt  ', 4, 'ascii');
    assert.deepEqual(videoInfo(movHead), { format: 'mov' });
    assert.deepEqual(videoInfo(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0])), { format: 'webm' });
    assert.equal(videoInfo(Buffer.from('<html>')), null);
  });
});

describe('Zapier connector against a fake Zapier MCP', () => {
  let fake;
  const url = config.zapier.mcpUrl;
  before(async () => {
    fake = await fakeMcpServer({
      token: 'zapier-token-0123456789',
      sse: true,
      tools: {
        execute_zapier_write_action: (args) => text({ results: [{ id: `${args.params.page ?? 'x'}_999` }], status: 'success' }),
        inspect_zapier_actions: (args) =>
          args.enum_property === 'page'
            ? text({ results: [{ dynamic_enum_values: [{ value: 'PAGE1', label: 'Tommy & Furry' }] }] })
            : args.enum_property === 'instagramPageId'
              ? text({ results: [{ dynamic_enum_values: [{ value: 'IG1', label: 'tommyandfurry' }] }] })
              : text({ apps: [{ selected_api: 'FacebookV2CLIAPI', connections: { total: 1 } }, { selected_api: 'InstagramBusinessCLIAPI', connections: { total: 1 } }, { selected_api: 'YouTubeV4CLIAPI', connections: { total: 0 } }] }),
        list_zapier_connections: () => text({ connections: [] }),
      },
    });
    config.zapier.mcpUrl = fake.url;
  });
  after(() => {
    config.zapier.mcpUrl = url;
    fake.server.close();
  });

  const context = { credentials: { token: 'zapier-token-0123456789' } };

  test('verifies the token, lists the Pages and Instagram accounts, and publishes', async () => {
    assert.match((await zapierConnector.verify(context)).accountLabel, /Zapier MCP/);
    const channels = await zapierConnector.listChannels(context);
    assert.deepEqual(channels.map((channel) => [channel.platform, channel.externalId, channel.name]), [
      ['facebook', 'facebook:PAGE1', 'Tommy & Furry'],
      ['instagram', 'instagram:IG1', 'tommyandfurry'],
    ]);
    const out = await zapierConnector.publishNow(context, { platform: 'facebook', format: 'post', caption: 'Hi', media: [], channel: { details: { targetId: 'PAGE1' } } });
    assert.equal(out.externalId, 'PAGE1_999');
    assert.equal(out.url, 'https://www.facebook.com/PAGE1_999');
    const call = fake.seen.calls.at(-1);
    assert.equal(call.name, 'execute_zapier_write_action');
    assert.equal(call.arguments.tool_name, 'facebook_pages_create_page_post');
  });
});

describe('scheduling through a connector that cannot hold a time (Zapier)', () => {
  const site = { id: randomUUID(), domain: 'example.com', name: 'Acme' };
  const person = { type: 'user', id: 'u1', username: 'dev2' };
  const provider = config.ai.provider;
  const vaultKey = config.vault.key;
  const sent = [];
  const held = {
    id: 'held-social',
    label: 'Held Social',
    capabilities: { schedule: false, publishNow: true, cancel: false, status: false },
    supports: () => ({ ok: true }),
    async publishNow(_context, post) {
      sent.push(post);
      return { externalId: 'p-1', url: 'https://example.social/p-1', state: 'published' };
    },
  };
  let channel;

  before(async () => {
    config.ai.provider = 'none-in-tests';
    config.vault.key = randomBytes(32).toString('base64');
    _resetVaultKey();
    _registerForTests(held);
    const connection = await publishingStore.connections.insert({ siteId: site.id, connector: 'held-social', status: 'connected', settings: {} });
    await publishingStore.connections.update(site.id, connection.id, { credentials: seal({ token: 'x' }, connection.id) });
    channel = await publishingStore.channels.insert({ siteId: site.id, connectionId: connection.id, connector: 'held-social', externalId: 'ig', platform: 'instagram', network: 'instagram_business', name: 'tommyandfurry', enabled: true, details: {} });
  });
  after(() => {
    config.ai.provider = provider;
    config.vault.key = vaultKey;
    _resetVaultKey();
  });

  test('the app holds it, sends nothing until it is due, then publishes the caption', async () => {
    const spec = specFor('instagram', 'reel');
    const body = { hook: 'Hook', scenes: [{ seconds: 3, visual: 'Dog', voiceover: 'Script only', onScreenText: 'x' }], caption: 'Posted caption', cta: '', hashtags: [], media: [], placeholders: [] };
    const piece = await contentStore.items.insert({
      siteId: site.id, platform: 'instagram', format: 'reel', title: 'Reel', body, text: spec.textOf(body), media: [], hashtags: [],
      quality: { score: 90, passed: true, issues: [] }, status: 'pending_approval', approvalStatus: 'pending', version: 1,
    });
    await approve(site, piece.id, {}, person);
    const date = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
    const scheduled = await schedulePiece(site, piece.id, { channelId: channel.id, date, time: '19:00' }, person);
    assert.equal(scheduled.status, 'scheduled');
    assert.equal(sent.length, 0, 'nothing is sent when scheduling');

    assert.deepEqual(await runPublishing(site), { skip: 'nothing due yet' });
    assert.equal(sent.length, 0);

    const result = await runPublishing(site, { now: new Date(Date.now() + 3 * 86_400_000) });
    assert.match(result, /1 published/);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].caption, 'Posted caption', 'the caption, not the shooting script');
    const done = await contentStore.items.get(site.id, piece.id);
    assert.equal(done.status, 'published');
    assert.equal(done.publishedUrl, 'https://example.social/p-1');
  });
});
