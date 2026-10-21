import { randomBytes } from 'node:crypto';
import { config } from '../../config/index.js';
import { publishingStore } from '../../store/publishingStore.js';
import { HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { recordEvent } from '../../services/audit/index.js';
import { connectionContext, connectWithToken, listConnections, syncChannels } from '../../services/marketing/publishing/connections.js';
import { callbackBase } from './index.js';
import { parseAccounts, SECRET_HEADER } from './shape.js';
import { starterWorkflow } from './workflow.js';

/**
 * One-click n8n: RankScope builds a site's workflow in n8n itself, through n8n's public API
 * (the n8n API key in App settings, or N8N_API_KEY), instead of a person downloading, importing and wiring it.
 *
 *   1. the shared secret becomes a Header Auth credential in n8n, and the Meta token (pasted once) a
 *      Query Auth credential: neither is stored by RankScope beyond the secret it already keeps sealed
 *   2. the starter workflow is created (or updated) with those credentials already on its nodes
 *   3. it is activated (published), and RankScope connects to it exactly as a manual setup would: a
 *      ping must come back before anything is saved
 *
 * LinkedIn, X and YouTube sign in through their own OAuth screens, which only a person in n8n's editor
 * can complete; their nodes are left for that. Re-running setup updates the same workflow and keeps the
 * sign-ins a person chose on those nodes (`keepSignIns`).
 */

// n8n can take over 20s to answer the first calls after it has been idle (measured 2026-10-19: an activate
// timed out at 20s, the same call 0.2s once warm), which failed the first click of a rebuild
const TIMEOUT_MS = 45_000;

export const isAutoSetupAvailable = () => Boolean(config.n8n.url && config.n8n.apiKey);

/** One call to n8n's public API. Errors are said in words a person can act on. */
export async function n8nApi(method, path, body = null) {
  let res;
  try {
    res = await fetch(`${config.n8n.url}/api/v1${path}`, {
      method,
      headers: { 'X-N8N-API-KEY': config.n8n.apiKey, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new HttpError(502, `n8n did not answer (${err.cause?.code ?? err.name}). Is it running at ${config.n8n.url}?`);
  }
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    const reason = json?.message ?? text.slice(0, 200);
    if (res.status === 401) throw new HttpError(502, 'n8n refused the API key. Check the n8n API key in Settings → n8n (n8n → Settings → n8n API).');
    if (res.status === 404 && path === '/workflows') throw new HttpError(502, "n8n's API is not available. It may be switched off (N8N_PUBLIC_API_DISABLED).");
    const err = new HttpError(502, `n8n answered ${res.status}: ${reason}`);
    err.n8nStatus = res.status;
    throw err;
  }
  return json;
}

const credential = async (name, type, data) => {
  const created = await n8nApi('POST', '/credentials', { name, type, data });
  return { id: String(created.id), name: created.name ?? name };
};

const quietly = (promise, what) =>
  promise.catch((err) => {
    logger.warn(`n8n setup: could not ${what}: ${err.message}`);
  });

/**
 * Nothing half-made is left behind: a workflow and credentials made by an attempt that failed are removed
 * again (a retry used to leave one more active workflow and two more credentials each time).
 */
async function undo(workflowId, credentialIds) {
  if (workflowId) await quietly(n8nApi('DELETE', `/workflows/${workflowId}`), `remove workflow ${workflowId}`);
  for (const id of credentialIds) await quietly(n8nApi('DELETE', `/credentials/${id}`), `remove credential ${id}`);
}

/** Puts a rebuilt workflow's previous version back, active as it was. False when n8n would not take it. */
async function restore(workflowId, previous) {
  try {
    await n8nApi('PUT', `/workflows/${workflowId}`, workflowBody(previous));
    if (previous.active) await publish(workflowId);
    return true;
  } catch (err) {
    logger.warn(`n8n setup: could not put workflow ${workflowId} back as it was: ${err.message}`);
    return false;
  }
}

/** n8n accepts only these keys when a workflow is created or replaced. Pure. */
export const workflowBody = (workflow) => ({ name: workflow.name, nodes: workflow.nodes, connections: workflow.connections, settings: workflow.settings });

/**
 * LinkedIn's two sign-in types in n8n. "LinkedIn OAuth2 API" always asks for `openid`, which an app with
 * the Community Management API (posting as a Page) cannot have: that app signs in with "LinkedIn Community
 * Management OAuth2 API" instead, which can post as the person and as their Pages. The workflow is built
 * with the first; a person may switch its LinkedIn nodes to the second.
 */
const LINKEDIN_TYPES = ['linkedInOAuth2Api', 'linkedInCommunityManagementOAuth2Api'];
/** Sign-ins a person chooses in n8n's editor; RankScope never holds them, so a rebuild must carry them over. */
const GBP_TYPE = 'googleBusinessProfileOAuth2Api';
const SIGN_IN_TYPES = [...LINKEDIN_TYPES, 'twitterOAuth2Api', 'youTubeOAuth2Api', GBP_TYPE];

const signInTypeOf = (entry) => entry.parameters?.nodeCredentialType ?? (entry.type === 'n8n-nodes-base.youTube' ? 'youTubeOAuth2Api' : null);

/**
 * The rebuilt nodes with the sign-ins chosen on the previous version: by node name (an X or YouTube
 * account's own node), and for LinkedIn also onto nodes that are new (the image upload steps), keeping
 * the LinkedIn sign-in type that was chosen. Only a credential of the type the node uses is carried
 * (X and YouTube are per account), and one the build already set is kept. Pure.
 */
export function keepSignIns(nodes, previousNodes = []) {
  const chosen = (entry) => Object.entries(entry.credentials ?? {}).filter(([type]) => SIGN_IN_TYPES.includes(type));
  const byName = new Map(previousNodes.map((entry) => [entry.name, Object.fromEntries(chosen(entry))]));
  // One LinkedIn sign-in serves every LinkedIn node; the one on the posting node wins
  const linkedin =
    chosen(previousNodes.find((entry) => entry.name === 'Post to LinkedIn') ?? {}).find(([type]) => LINKEDIN_TYPES.includes(type)) ??
    previousNodes.flatMap(chosen).find(([type]) => LINKEDIN_TYPES.includes(type)) ??
    null;
  // One Google Business Profile sign-in serves every location
  const googleBusiness = previousNodes.flatMap(chosen).find(([type]) => type === GBP_TYPE)?.[1] ?? null;
  const youtubeSignIns = [...new Map(previousNodes.flatMap(chosen).filter(([type]) => type === 'youTubeOAuth2Api').map(([, value]) => [value.id, value])).values()];
  const onlyYoutube = youtubeSignIns.length === 1 ? youtubeSignIns[0] : null;
  return nodes.map((entry) => {
    const type = signInTypeOf(entry);
    if (!SIGN_IN_TYPES.includes(type) || entry.credentials?.[type]) return entry;
    if (LINKEDIN_TYPES.includes(type)) {
      if (!linkedin) return entry;
      const [linkedinType, credential] = linkedin;
      return { ...entry, parameters: { ...entry.parameters, nodeCredentialType: linkedinType }, credentials: { ...(entry.credentials ?? {}), [linkedinType]: credential } };
    }
    if (type === GBP_TYPE) return googleBusiness ? { ...entry, credentials: { ...(entry.credentials ?? {}), [type]: googleBusiness } } : entry;
    // A channel's YouTube steps share its sign-in (the start and thumbnail steps are new next to an older node);
    // the metrics reads take the channel's sign-in when there is exactly one channel to take it from
    const carried =
      byName.get(entry.name)?.[type] ??
      byName.get(entry.name.replace(/^(Start the YouTube upload|Set the YouTube thumbnail)/, 'Upload to YouTube'))?.[type] ??
      (entry.name.startsWith('Metrics:') && type === 'youTubeOAuth2Api' ? onlyYoutube : null);
    return carried ? { ...entry, credentials: { ...(entry.credentials ?? {}), [type]: carried } } : entry;
  });
}

/** A webhook path no other site's workflow uses. Pure apart from randomness. */
export const webhookPathFor = (site) => `/webhook/rankscope-${String(site.domain ?? 'site').replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 40)}-${randomBytes(3).toString('hex')}`;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** How often publishing is tried, and the pause between tries. */
export const PUBLISH_RETRY = { attempts: 3, everyMs: 1500 };

/**
 * Activates (publishes) a workflow; an already-active one is re-published so the new version runs.
 * Updating an active workflow makes n8n re-activate it by itself, and an activate sent while that is
 * under way can be refused (the first click of a rebuild failed and the second worked): a refusal is
 * tried again after a pause, unless n8n says the workflow is active by then.
 */
async function publish(workflowId) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      try {
        await n8nApi('POST', `/workflows/${workflowId}/activate`);
      } catch (err) {
        if (!/active/i.test(err.message)) throw err;
        await n8nApi('POST', `/workflows/${workflowId}/deactivate`);
        await n8nApi('POST', `/workflows/${workflowId}/activate`);
      }
      return;
    } catch (err) {
      if (err.n8nStatus === 401 || err.n8nStatus === 404 || attempt >= PUBLISH_RETRY.attempts) throw err;
      logger.warn(`n8n setup: publishing ${workflowId} was refused (${err.message}); trying again`);
      await pause(PUBLISH_RETRY.everyMs);
      const state = await n8nApi('GET', `/workflows/${workflowId}`).catch(() => null);
      if (state?.active) return;
    }
  }
}

/** How long n8n may take to answer the first ping on a workflow it has just activated. */
export const LISTEN_WAIT = { attempts: 30, everyMs: 500 };

/**
 * Waits until the workflow answers a real ping (with the secret) with `{ ok: true }`. Activation returns
 * before the webhook is registered, and while a re-activated workflow comes back the address can answer
 * 404 or a 5xx: waiting only for "not 404" let the connect check run too early and fail. A definite
 * refusal (403: wrong secret) ends the wait at once, and the connect check then says what went wrong.
 */
async function untilListening(webhookPath, secret) {
  for (let attempt = 1; attempt <= LISTEN_WAIT.attempts; attempt += 1) {
    const res = await fetch(`${config.n8n.url}${webhookPath}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [SECRET_HEADER]: secret },
      body: JSON.stringify({ version: 1, event: 'ping' }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    if (res) {
      const answer = await res.json().catch(() => null);
      if (res.ok && (Array.isArray(answer) ? answer[0]?.ok : answer?.ok) === true) return;
      if (res.status !== 404 && res.status < 500) return;
    }
    await pause(LISTEN_WAIT.everyMs);
  }
}

/**
 * Builds or rebuilds a site's n8n workflow.
 *
 * @param {object} body `{ accounts: [{ platform, name, targetId }], metaToken? }` — the token only when it
 *   is new or changed; it goes into n8n and nowhere else
 */
export async function setupN8n(site, body = {}, actor) {
  if (!isAutoSetupAvailable()) throw new HttpError(409, 'Add the n8n API key in Settings → n8n (and N8N_URL in server/.env) to let RankScope set n8n up, or set it up by hand.');
  const parsed = parseAccounts(body.accounts);
  if (parsed.error) throw new HttpError(400, parsed.error);
  const accounts = parsed.accounts;
  const needsMeta = accounts.some((account) => account.platform === 'facebook' || account.platform === 'instagram');
  const metaToken = String(body.metaToken ?? '').trim();
  if (metaToken && (metaToken.length < 20 || /\s/.test(metaToken))) throw new HttpError(400, 'Paste the whole Meta access token (it has no spaces).');

  const existing = (await publishingStore.connections.find({ siteId: site.id, connector: 'n8n' }))[0] ?? null;
  const managed = existing?.settings?.n8n ?? {};
  if (needsMeta && !metaToken && !managed.metaCredentialId) throw new HttpError(400, 'Paste the Meta access token: Facebook and Instagram post with it.');

  // The secret and the path stay the same on a rebuild; a first setup makes both
  const secret = existing ? (await connectionContext(site, existing)).credentials?.secret : null;
  const reuse = Boolean(existing && secret && managed.secretCredentialId);
  const finalSecret = reuse ? secret : randomBytes(24).toString('hex');
  const webhookPath = reuse ? existing.settings.webhookPath : webhookPathFor(site);

  const created = [];
  const secretCredential = reuse ? { id: managed.secretCredentialId, name: managed.secretCredentialName ?? SECRET_HEADER } : await credential(`RankScope secret · ${site.domain}`, 'httpHeaderAuth', { name: SECRET_HEADER, value: finalSecret });
  if (!reuse) created.push(secretCredential.id);
  let metaCredential = managed.metaCredentialId ? { id: managed.metaCredentialId, name: managed.metaCredentialName ?? 'Meta access token' } : null;
  if (metaToken) {
    metaCredential = await credential(`Meta access token · ${site.domain}`, 'httpQueryAuth', { name: 'access_token', value: metaToken });
    created.push(metaCredential.id);
  }

  const workflow = starterWorkflow({
    siteName: site.name ?? site.domain,
    siteId: site.id,
    webhookPath,
    accounts,
    appUrl: callbackBase(),
    credentials: { secret: secretCredential, ...(metaCredential ? { meta: metaCredential } : {}) },
  });

  let workflowId = managed.workflowId ?? null;
  let madeWorkflow = false;
  // The version a rebuild replaced: a failed rebuild puts it back before removing the credentials it made,
  // or the live workflow would point at a deleted Meta credential (seen 2026-10-17)
  let replaced = null;
  const rollBack = async () => {
    if (replaced && !(await restore(workflowId, replaced))) created.length = 0;
    await undo(madeWorkflow ? workflowId : null, created);
  };
  try {
    if (workflowId) {
      try {
        const previous = await n8nApi('GET', `/workflows/${workflowId}`);
        await n8nApi('PUT', `/workflows/${workflowId}`, workflowBody({ ...workflow, nodes: keepSignIns(workflow.nodes, previous?.nodes ?? []) }));
        replaced = previous;
      } catch (err) {
        // Deleted in n8n since: make a new one
        if (err.n8nStatus !== 404) throw err;
        workflowId = null;
      }
    }
    if (!workflowId) {
      workflowId = String((await n8nApi('POST', '/workflows', workflowBody(workflow))).id);
      madeWorkflow = true;
    }
    await publish(workflowId);
  } catch (err) {
    await rollBack();
    throw err;
  }

  // Connect exactly as a manual setup would: the ping must answer before anything is saved
  let connection;
  try {
    await untilListening(webhookPath, finalSecret);
    connection = await connectWithToken(site, 'n8n', { webhookPath, secret: finalSecret, accounts }, actor);
  } catch (err) {
    await rollBack();
    throw err;
  }
  const ids = {
    managed: true,
    // What this workflow answers besides posts: RankScope asks only a workflow that has the branch
    features: ['metrics', 'profiles', 'comments', 'replies', 'calling'],
    workflowId,
    secretCredentialId: secretCredential.id,
    secretCredentialName: secretCredential.name,
    metaCredentialId: metaCredential?.id ?? null,
    metaCredentialName: metaCredential?.name ?? null,
    builtAt: new Date().toISOString(),
  };
  await publishingStore.connections.update(site.id, connection.id, { settings: { webhookPath, accounts, n8n: ids } });
  // A replaced Meta token's old credential is removed once the new one is in use
  if (metaToken && managed.metaCredentialId && managed.metaCredentialId !== metaCredential.id) {
    await quietly(n8nApi('DELETE', `/credentials/${managed.metaCredentialId}`), 'remove the old Meta credential');
  }
  await syncChannels(site, connection.id, actor).catch(() => null);
  recordEvent({
    actor,
    siteId: site.id,
    action: 'marketing.connection.n8n-setup',
    entityType: 'marketing_connection',
    entityId: connection.id,
    platform: 'n8n',
    summary: `${managed.workflowId ? 'Rebuilt' : 'Built'} the n8n workflow for ${accounts.length} account(s)${metaToken ? ' with a new Meta token' : ''}`,
    details: { workflowId },
  });
  const needsSignIn = [...new Set(accounts.map((account) => account.platform).filter((platform) => ['linkedin', 'x', 'youtube'].includes(platform)))];
  return {
    connection: (await listConnections(site)).connections.find((row) => row.id === connection.id),
    workflowUrl: `${config.n8n.editorUrl}/workflow/${workflowId}`,
    needsSignIn,
  };
}
