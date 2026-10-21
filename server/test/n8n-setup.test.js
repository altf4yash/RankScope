import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import { after, before, describe, test } from 'node:test';
import { config } from '../src/config/index.js';
import { keepSignIns, PUBLISH_RETRY, setupN8n, workflowBody } from '../src/integrations/n8n/setup.js';
import { _resetVaultKey } from '../src/services/vault/index.js';
import { publishingStore } from '../src/store/publishingStore.js';

/**
 * One-click n8n setup, against a stand-in n8n that behaves like the real one: its API stores
 * credentials and workflows, and an active workflow's webhook answers only with the secret held in the
 * credential its Webhook node names.
 */

const API_KEY = 'n8n-api-key-test';

function fakeN8n() {
  // Like the real n8n, a webhook listens a moment after activation returns (listenDelayMs)
  // busyActivations: activates refused while n8n is still re-activating after an update; unavailableMs: the
  // webhook answers 503 for a while after activation (both seen on the first click of a live rebuild)
  const state = { credentials: new Map(), workflows: new Map(), calls: [], listenDelayMs: 600, refuseAll: false, busyActivations: 0, unavailableMs: 0 };
  let next = 1;
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : null;
    const send = (status, json) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(json));
    state.calls.push(`${req.method} ${req.url}`);

    if (req.url.startsWith('/api/v1/')) {
      if (req.headers['x-n8n-api-key'] !== API_KEY) return send(401, { message: 'unauthorized' });
      const [, , , kind, id, action] = req.url.split('/');
      if (kind === 'credentials' && req.method === 'POST') {
        const credential = { id: String(next++), ...body };
        state.credentials.set(credential.id, credential);
        return send(200, { id: credential.id, name: credential.name, type: credential.type });
      }
      if (kind === 'credentials' && req.method === 'DELETE') return send(state.credentials.delete(id) ? 200 : 404, {});
      if (kind === 'workflows' && req.method === 'DELETE') return send(state.workflows.delete(id) ? 200 : 404, {});
      if (kind === 'workflows' && req.method === 'POST' && !id) {
        assert.deepEqual(Object.keys(body).sort(), ['connections', 'name', 'nodes', 'settings'], 'n8n refuses any other key');
        const workflow = { id: String(next++), ...body, active: false };
        state.workflows.set(workflow.id, workflow);
        return send(200, workflow);
      }
      if (kind === 'workflows' && req.method === 'GET' && id) return state.workflows.has(id) ? send(200, state.workflows.get(id)) : send(404, { message: 'not found' });
      if (kind === 'workflows' && req.method === 'PUT') {
        if (!state.workflows.has(id)) return send(404, { message: 'not found' });
        state.workflows.set(id, { ...state.workflows.get(id), ...body });
        return send(200, state.workflows.get(id));
      }
      if (kind === 'workflows' && action === 'activate') {
        const workflow = state.workflows.get(id);
        if (state.busyActivations > 0) {
          state.busyActivations -= 1;
          return send(409, { message: 'The workflow is being updated, try again' });
        }
        if (workflow.active) return send(400, { message: 'Workflow is already active' });
        workflow.active = true;
        workflow.listensAt = Date.now() + state.listenDelayMs;
        workflow.unavailableUntil = Date.now() + state.listenDelayMs + state.unavailableMs;
        return send(200, workflow);
      }
      if (kind === 'workflows' && action === 'deactivate') {
        state.workflows.get(id).active = false;
        return send(200, {});
      }
      return send(404, { message: 'no route' });
    }

    // The production webhook of an active workflow, checked against its Header Auth credential
    const workflow = [...state.workflows.values()].find((entry) => entry.active && Date.now() >= entry.listensAt && `/webhook/${entry.nodes.find((n) => n.type === 'n8n-nodes-base.webhook').parameters.path}` === req.url);
    if (!workflow) return send(404, { message: 'not registered' });
    if (Date.now() < workflow.unavailableUntil) return send(503, { message: 'Workflow could not be started' });
    const hook = workflow.nodes.find((n) => n.type === 'n8n-nodes-base.webhook');
    const secret = state.credentials.get(hook.credentials?.httpHeaderAuth?.id)?.data?.value;
    if (state.refuseAll || !secret || req.headers['x-rankscope-secret'] !== secret) return res.writeHead(403).end('Authorization data is wrong!');
    return send(200, body?.event === 'ping' ? { ok: true } : { ok: true, externalId: 'p1' });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, state, url: `http://127.0.0.1:${server.address().port}` })));
}

describe('one-click n8n setup (stand-in n8n, memory stores)', () => {
  const site = { id: randomUUID(), domain: 'acme.in', name: 'Acme' };
  const person = { type: 'user', id: 'u1', username: 'dev2' };
  const saved = { ...config.n8n, vault: config.vault.key };
  let fake;

  before(async () => {
    config.vault.key = randomBytes(32).toString('base64');
    _resetVaultKey();
    fake = await fakeN8n();
    Object.assign(config.n8n, { url: fake.url, apiKey: API_KEY, editorUrl: 'https://n8n.example.com' });
  });
  after(() => {
    Object.assign(config.n8n, { url: saved.url, apiKey: saved.apiKey, editorUrl: saved.editorUrl });
    config.vault.key = saved.vault;
    _resetVaultKey();
    fake.server.close();
  });

  const accounts = [
    { platform: 'facebook', name: 'Acme Page', targetId: '111' },
    { platform: 'instagram', name: 'acme', targetId: '1784' },
    { platform: 'linkedin', name: 'Acme Co', targetId: 'urn:li:organization:5' },
  ];

  test('a Meta account needs the token; nothing is made in n8n without it', async () => {
    await assert.rejects(setupN8n(site, { accounts }, person), /Paste the Meta access token/);
    assert.equal(fake.state.calls.length, 0);
  });

  test('builds credentials and the workflow, publishes it, and connects only after the ping answers', async () => {
    const token = `EAA${'x'.repeat(40)}`;
    const result = await setupN8n(site, { accounts, metaToken: token }, person);
    assert.equal(result.connection.status, 'connected');
    assert.deepEqual(result.needsSignIn, ['linkedin']);
    assert.match(result.workflowUrl, /^https:\/\/n8n\.example\.com\/workflow\/\d+$/);

    const [workflow] = [...fake.state.workflows.values()];
    assert.equal(workflow.active, true);
    const byName = Object.fromEntries(workflow.nodes.map((n) => [n.name, n]));
    const meta = [...fake.state.credentials.values()].find((c) => c.type === 'httpQueryAuth');
    assert.equal(meta.data.value, token, 'the token went to n8n');
    assert.deepEqual(byName['Get the Page token'].credentials.httpQueryAuth.id, meta.id);
    assert.equal(JSON.stringify(workflow).includes(token), false, 'and is not in the workflow');

    const connection = (await publishingStore.connections.find({ siteId: site.id, connector: 'n8n' }))[0];
    assert.equal(JSON.stringify(connection.settings).includes(token), false, 'nor in RankScope');
    assert.equal(connection.settings.n8n.workflowId, workflow.id);
    assert.match(connection.settings.webhookPath, /^\/webhook\/rankscope-acme-in-[0-9a-f]{6}$/);
    assert.deepEqual((await publishingStore.channels.find({ siteId: site.id })).map((channel) => channel.externalId).sort(), ['n8n:facebook:111', 'n8n:instagram:1784', 'n8n:linkedin:urn:li:organization:5']);
  });

  test('a rebuild updates the same workflow, keeps the secret, and swaps a new Meta token in', async () => {
    const before = (await publishingStore.connections.find({ siteId: site.id, connector: 'n8n' }))[0].settings;
    const oldMeta = before.n8n.metaCredentialId;
    await setupN8n(site, { accounts: [...accounts, { platform: 'facebook', name: 'Second Page', targetId: '222' }], metaToken: `EAA${'y'.repeat(40)}` }, person);
    assert.equal(fake.state.workflows.size, 1, 'the same workflow, updated');
    const after = (await publishingStore.connections.find({ siteId: site.id, connector: 'n8n' }))[0].settings;
    assert.equal(after.webhookPath, before.webhookPath);
    assert.equal(after.n8n.secretCredentialId, before.n8n.secretCredentialId);
    assert.notEqual(after.n8n.metaCredentialId, oldMeta);
    assert.equal(fake.state.credentials.has(oldMeta), false, 'the old Meta credential is removed');
    assert.ok(fake.state.calls.includes(`POST /api/v1/workflows/${after.n8n.workflowId}/deactivate`), 'an active workflow is re-published');
    // Without a new token the existing credential is kept
    await setupN8n(site, { accounts }, person);
    assert.equal((await publishingStore.connections.find({ siteId: site.id, connector: 'n8n' }))[0].settings.n8n.metaCredentialId, after.n8n.metaCredentialId);
  });

  test('a rebuild keeps the LinkedIn sign-in chosen in n8n, on every LinkedIn step', async () => {
    const { workflowId } = (await publishingStore.connections.find({ siteId: site.id, connector: 'n8n' }))[0].settings.n8n;
    const stored = fake.state.workflows.get(workflowId);
    const signIn = { id: '900', name: 'LinkedIn · Tommy' };
    // A person picks it on one node in the editor (as an older workflow had only "Post to LinkedIn")
    stored.nodes = stored.nodes.map((entry) => (entry.name === 'Post to LinkedIn' ? { ...entry, credentials: { linkedInOAuth2Api: signIn } } : entry));
    await setupN8n(site, { accounts }, person);
    const rebuilt = fake.state.workflows.get(workflowId).nodes;
    for (const name of ['Register the image with LinkedIn', 'Upload the image to LinkedIn', 'Post to LinkedIn']) {
      assert.deepEqual(rebuilt.find((entry) => entry.name === name).credentials, { linkedInOAuth2Api: signIn }, name);
    }
    assert.equal(rebuilt.find((entry) => entry.name === 'Download the image').credentials, undefined, 'the image download carries no sign-in');
  });

  test('keepSignIns: a LinkedIn Community Management sign-in (Page posting) is kept, with its type, on every LinkedIn node', () => {
    const http = (name, type, credentials) => ({ name, type: 'n8n-nodes-base.httpRequest', parameters: { authentication: 'predefinedCredentialType', nodeCredentialType: type }, ...(credentials ? { credentials } : {}) });
    const page = { id: 'cm-1', name: 'LinkedIn · Page' };
    const previous = [http('Post to LinkedIn', 'linkedInCommunityManagementOAuth2Api', { linkedInCommunityManagementOAuth2Api: page }), http('Register the image with LinkedIn', 'linkedInOAuth2Api', { linkedInOAuth2Api: { id: 'old' } })];
    const next = keepSignIns(['Register the image with LinkedIn', 'Upload the image to LinkedIn', 'Post to LinkedIn'].map((name) => http(name, 'linkedInOAuth2Api')), previous);
    for (const entry of next) {
      assert.equal(entry.parameters.nodeCredentialType, 'linkedInCommunityManagementOAuth2Api', entry.name);
      assert.deepEqual(entry.credentials, { linkedInCommunityManagementOAuth2Api: page }, 'the posting node’s sign-in wins');
    }
  });

  test('keepSignIns: by node name, only the type the node uses, never over what the build set', () => {
    const youtube = (name, credentials) => ({ name, type: 'n8n-nodes-base.youTube', parameters: {}, ...(credentials ? { credentials } : {}) });
    const x = (name, credentials) => ({ name, type: 'n8n-nodes-base.httpRequest', parameters: { nodeCredentialType: 'twitterOAuth2Api' }, ...(credentials ? { credentials } : {}) });
    const previous = [youtube('Upload to YouTube · A', { youTubeOAuth2Api: { id: 'yt-a' } }), x('Post to X · A', { twitterOAuth2Api: { id: 'x-a' } })];
    const next = keepSignIns([youtube('Upload to YouTube · A'), youtube('Upload to YouTube · B'), x('Post to X · A'), x('Post to X · B'), { name: 'Get the Page token', type: 'n8n-nodes-base.httpRequest', parameters: {}, credentials: { httpQueryAuth: { id: 'm' } } }], previous);
    assert.deepEqual(next.map((entry) => entry.credentials ?? null), [{ youTubeOAuth2Api: { id: 'yt-a' } }, null, { twitterOAuth2Api: { id: 'x-a' } }, null, { httpQueryAuth: { id: 'm' } }], 'a new account’s node is not given another account’s sign-in');
    assert.deepEqual(keepSignIns([x('Post to X · A', { twitterOAuth2Api: { id: 'built' } })], previous)[0].credentials, { twitterOAuth2Api: { id: 'built' } });
    // The old single YouTube node's sign-in reaches both of the channel's new steps
    const ytHttp = (name) => ({ name, type: 'n8n-nodes-base.httpRequest', parameters: { nodeCredentialType: 'youTubeOAuth2Api' } });
    assert.deepEqual(keepSignIns([ytHttp('Start the YouTube upload · A'), ytHttp('Upload to YouTube · A'), ytHttp('Start the YouTube upload · B')], previous).map((entry) => entry.credentials ?? null), [{ youTubeOAuth2Api: { id: 'yt-a' } }, { youTubeOAuth2Api: { id: 'yt-a' } }, null]);
    // The new thumbnail step takes its channel's sign-in
    assert.deepEqual(keepSignIns([ytHttp('Set the YouTube thumbnail · A')], previous)[0].credentials, { youTubeOAuth2Api: { id: 'yt-a' } });
  });

  test('keepSignIns: the Google Business Profile sign-in is kept on its posting step', () => {
    const gbp = (credentials) => ({ name: 'Post to Google Business Profile', type: 'n8n-nodes-base.httpRequest', parameters: { nodeCredentialType: 'googleBusinessProfileOAuth2Api' }, ...(credentials ? { credentials } : {}) });
    const signedIn = { googleBusinessProfileOAuth2Api: { id: 'g1', name: 'Google Business · TF' } };
    assert.deepEqual(keepSignIns([gbp()], [gbp(signedIn)])[0].credentials, signedIn);
    assert.equal(keepSignIns([gbp()], [])[0].credentials, undefined, 'nothing to carry before anyone signs in');
  });

  test('a rebuild survives n8n refusing the first activate and the webhook answering 503 while it comes back', async () => {
    const savedPause = PUBLISH_RETRY.everyMs;
    PUBLISH_RETRY.everyMs = 50;
    Object.assign(fake.state, { busyActivations: 1, unavailableMs: 1200 });
    try {
      const result = await setupN8n(site, { accounts }, person);
      assert.equal(result.connection.status, 'connected');
    } finally {
      PUBLISH_RETRY.everyMs = savedPause;
      Object.assign(fake.state, { busyActivations: 0, unavailableMs: 0 });
    }
  });

  test('a failed rebuild puts the previous workflow back and keeps the Meta credential it uses', async () => {
    const before = (await publishingStore.connections.find({ siteId: site.id, connector: 'n8n' }))[0].settings.n8n;
    const previous = structuredClone(fake.state.workflows.get(before.workflowId).nodes);
    const credentials = new Set(fake.state.credentials.keys());
    fake.state.refuseAll = true;
    try {
      await assert.rejects(setupN8n(site, { accounts: [...accounts, { platform: 'facebook', name: 'Third', targetId: '333' }], metaToken: `EAA${'w'.repeat(40)}` }, person));
    } finally {
      fake.state.refuseAll = false;
    }
    const restored = fake.state.workflows.get(before.workflowId);
    assert.deepEqual(restored.nodes, previous, 'the version that worked is back');
    assert.equal(restored.active, true);
    assert.deepEqual(new Set(fake.state.credentials.keys()), credentials, 'the new Meta credential is removed, the one in use is kept');
    assert.equal((await publishingStore.connections.find({ siteId: site.id, connector: 'n8n' }))[0].settings.n8n.metaCredentialId, before.metaCredentialId);
  });

  test('a failed connect leaves nothing behind in n8n', async () => {
    const other = { id: randomUUID(), domain: 'other.in', name: 'Other' };
    const before = { workflows: fake.state.workflows.size, credentials: fake.state.credentials.size };
    fake.state.refuseAll = true;
    try {
      await assert.rejects(setupN8n(other, { accounts, metaToken: `EAA${'z'.repeat(40)}` }, person));
    } finally {
      fake.state.refuseAll = false;
    }
    assert.deepEqual({ workflows: fake.state.workflows.size, credentials: fake.state.credentials.size }, before, 'the workflow and both credentials are removed again');
    assert.equal((await publishingStore.connections.find({ siteId: other.id, connector: 'n8n' })).length, 0);
  });

  test('a wrong API key is said plainly', async () => {
    config.n8n.apiKey = 'wrong';
    await assert.rejects(setupN8n({ ...site, id: randomUUID() }, { accounts: [{ platform: 'linkedin', name: 'x', targetId: 'urn:li:person:1' }] }, person), /refused the API key/);
    config.n8n.apiKey = API_KEY;
  });

  test('only the keys n8n accepts are sent', () => {
    assert.deepEqual(Object.keys(workflowBody({ name: 'w', nodes: [], connections: {}, settings: {}, pinData: {}, id: '1' })), ['name', 'nodes', 'connections', 'settings']);
  });
});
