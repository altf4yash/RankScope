import { config } from '../../config/index.js';
import { ConnectorError, classifyNetworkError, classifyStatus } from '../connector.js';
import { carouselDocument } from '../../services/marketing/media/pdf.js';
import { channelsFrom, parseAccounts, parseConnectRequest, publishEvent, readPublishResponse, SECRET_HEADER, supports } from './shape.js';

/**
 * n8n: the app's own automation hub and its one publishing route.
 *
 * One n8n instance (`N8N_URL`) serves every site. Each site's connection stores the path of the
 * workflow's Webhook node and a shared secret. Outbound, the app POSTs a publish event to the workflow
 * with the secret in `X-RankScope-Secret`, which n8n's Webhook node checks natively (Header Auth), so no
 * code runs in n8n. The workflow posts with its own platform node and answers with the result; a slow
 * upload answers `accepted` and reports back later to `/api/hooks/n8n/:siteId/result`.
 *
 * n8n's social nodes use the business's own developer apps (Meta, LinkedIn, X, Google).
 * That is set up once, in n8n; nothing about it lives here.
 */

const TIMEOUT_MS = 120_000;
const PING_TIMEOUT_MS = 15_000;

const webhookUrl = (settings) => `${config.n8n.url}${settings.webhookPath}`;

/** Where the workflow reports back. Pure apart from config. */
export function callbackBase() {
  return config.n8n.appUrl || `http://localhost:${config.port}`;
}

async function send(context, event, timeoutMs) {
  if (!config.n8n.url) throw new ConnectorError('N8N_URL is not set in server/.env.');
  const secret = context.credentials?.secret;
  if (!secret) throw new ConnectorError('No n8n secret is saved for this site. Reconnect n8n.', { status: 401 });

  let res;
  try {
    // The n8n address is the server's own setting, not something typed into the app, so it may be a
    // private address (n8n on this same machine) and is not passed through the SSRF guard
    res = await fetch(webhookUrl(context.settings ?? {}), {
      method: 'POST',
      headers: { 'content-type': 'application/json', [SECRET_HEADER]: secret },
      body: JSON.stringify(event),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new ConnectorError(`n8n did not answer (${err.cause?.code ?? err.name}). Is it running at ${config.n8n.url}?`, classifyNetworkError(err));
  }
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  if (!res.ok) {
    const hint =
      res.status === 404
        ? ' The workflow is not active, or the webhook path is wrong (n8n only listens on /webhook/… while the workflow is active).'
        : res.status === 403 || res.status === 401
          ? ' The secret does not match the Header Auth credential in the Webhook node.'
          : '';
    throw new ConnectorError(`n8n answered ${res.status}.${hint}`, { ...classifyStatus(res.status), status: res.status, details: { status: res.status, body: text.slice(0, 500) } });
  }
  return json;
}

/**
 * Asks the workflow for the latest numbers (a metrics run). It reads the platforms and answers
 * `{ accounts, posts, errors }` at once. Only a workflow built with the metrics branch is asked.
 */
export async function requestMetrics(context, body) {
  return send(context, { version: 1, event: 'metrics', ...body }, TIMEOUT_MS);
}

/**
 * Posts one approved reply (the Inbox): `{ platform, target, text, account, kind }`. The workflow answers
 * `{ ok, externalId }` or `{ ok: false, error }`. Only a workflow built with the replies branch is asked.
 */
export async function requestReply(context, body) {
  return send(context, { version: 1, event: 'reply', ...body }, TIMEOUT_MS);
}

/**
 * The AI calling agent's messages out (`services/calling`): `{ type: 'followup', phone, whatsapp, sms }`
 * after a missed call, or `{ type: 'result', enquiryRef, remark, ... }` to write the call's result back to
 * the enquiry in the panel. The workflow answers `{ ok, sent?: { whatsapp, sms } }` or `{ ok: false, error }`.
 * Only a workflow with the calling branch is asked.
 */
export async function requestCalling(context, body) {
  return send(context, { version: 1, event: 'calling', ...body }, 30_000);
}

export const n8nConnector = {
  id: 'n8n',
  label: 'n8n',
  // `tokenAuth`: connected by typing a path and a secret, not by an OAuth redirect
  capabilities: { tokenAuth: true, channels: true, schedule: false, publishNow: true, cancel: false, status: false, media: ['image', 'video'], metrics: true },
  connectForm: 'n8n',
  // RankScope can build the workflow itself when it has n8n's API key
  autoSetup: () => Boolean(config.n8n.url && config.n8n.apiKey),

  supports,

  missingConfig: () => (config.n8n.url ? null : 'N8N_URL is not set in server/.env (the address of your n8n, e.g. http://localhost:5678).'),

  /** Turns what the person typed into credentials and settings, or refuses with a reason. */
  prepareConnection(body) {
    const parsed = parseConnectRequest(body);
    if (parsed.error) throw new ConnectorError(parsed.error);
    return { credentials: { secret: parsed.secret }, settings: parsed.settings };
  },

  /** A ping the workflow answers `{ ok: true }` to, proving the path, the secret and that it is active. */
  async verify(context) {
    const answer = await send(context, { version: 1, event: 'ping', site: { id: context.siteId ?? null } }, PING_TIMEOUT_MS);
    const ok = Array.isArray(answer) ? answer[0]?.ok : answer?.ok;
    if (ok !== true) throw new ConnectorError('The workflow answered, but not with { "ok": true } to a ping. Add the ping branch from the starter workflow.');
    return { accountLabel: `n8n · ${context.settings.webhookPath}` };
  },

  /** Validates an edited list of accounts (Channels screen). */
  parseAccounts,

  async listChannels(context) {
    return channelsFrom(context.settings);
  },

  async publishNow(context, post) {
    // A LinkedIn carousel goes as a PDF of its slides, made now from the images it has (null: as images)
    const document = await carouselDocument(post);
    const event = publishEvent({
      post: document ? { ...post, document } : post,
      channel: post.channel,
      site: { id: context.siteId, domain: context.siteDomain, name: context.siteName },
      callbackUrl: `${callbackBase()}/api/hooks/n8n/${context.siteId}/result`,
    });
    const answer = readPublishResponse(await send(context, event, TIMEOUT_MS));
    // The workflow said no: nothing went out, and sending the same thing again will not change that
    if (answer.error) throw new ConnectorError(`n8n: ${answer.error}`);
    // A workflow that will answer later gets a placeholder id, so the engine can tell "waiting for n8n"
    // from "interrupted before anything was sent"
    return {
      externalId: answer.externalId ?? (answer.state === 'pending' ? `pending:${post.idempotencyKey.slice(0, 16)}` : null),
      url: answer.url,
      state: answer.state,
      response: { state: answer.state, ...(answer.warning ? { warning: answer.warning } : {}), ...(document ? { document: document.url } : {}) },
    };
  },
};
