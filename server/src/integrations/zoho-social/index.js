import { config } from '../../config/index.js';
import { ConnectorError, classifyNetworkError, classifyStatus } from '../connector.js';
import {
  buildPostBody,
  DATA_CENTRES,
  DEFAULT_DATA_CENTRE,
  dataCentreFromCallback,
  ERROR_HELP,
  readError,
  readPostResult,
  readPublishStatus,
  SCOPES,
  supports,
  toChannels,
} from './shape.js';

/**
 * Zoho Social, through its REST API v2.
 *
 * Everything Zoho-specific lives in this folder. The rest of the app sees the connector interface in
 * `../connector.js` and never a portal id, a data centre or a token.
 *
 * Tokens: the refresh token is long-lived; access tokens last an hour and Zoho allows only ten token
 * requests per ten minutes, so the access token is cached inside the sealed credentials and refreshed
 * only when it is about to expire, or once when Zoho rejects it.
 */

const TIMEOUT_MS = 30_000;
/** Refresh this long before the stated expiry, so a slow request does not start with a dying token. */
const EXPIRY_MARGIN_MS = 5 * 60_000;

const dc = (code) => DATA_CENTRES[code] ?? DATA_CENTRES[DEFAULT_DATA_CENTRE];

function missingConfig() {
  const { clientId, clientSecret } = config.zohoSocial;
  if (!clientId || !clientSecret) return 'ZOHO_CLIENT_ID and ZOHO_CLIENT_SECRET are not set in server/.env (create a Server-based client at api-console.zoho.com).';
  return null;
}

function redirectUriFor(base) {
  if (config.zohoSocial.redirectUri) return config.zohoSocial.redirectUri;
  const root = config.publicBaseUrl || base;
  return root ? `${root.replace(/\/+$/, '')}/api/integrations/zoho-social/callback` : null;
}

async function tokenRequest(accounts, params) {
  let res;
  try {
    res = await fetch(`${accounts}/oauth/v2/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: config.zohoSocial.clientId, client_secret: config.zohoSocial.clientSecret, ...params }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new ConnectorError(`Could not reach Zoho accounts: ${err.cause?.code ?? err.message}`, { retryable: true });
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error || !json.access_token) {
    const reason = json.error_description ?? json.error ?? `HTTP ${res.status}`;
    // `Access Denied` here is the ten-tokens-per-ten-minutes throttle: it passes
    throw new ConnectorError(`Zoho sign-in failed: ${reason}`, { retryable: json.error === 'Access Denied', status: res.status, code: json.error ?? null });
  }
  return json;
}

/** A valid access token, refreshing (and re-sealing) it when needed. */
async function accessToken(context, { force = false } = {}) {
  const credentials = context.credentials;
  if (!force && credentials.accessToken && credentials.expiresAt && Date.parse(credentials.expiresAt) - EXPIRY_MARGIN_MS > Date.now()) {
    return credentials.accessToken;
  }
  if (!credentials.refreshToken) throw new ConnectorError('The saved Zoho sign-in has no refresh token. Reconnect Zoho Social.', { status: 401 });
  const json = await tokenRequest(dc(context.dataCentre).accounts, { grant_type: 'refresh_token', refresh_token: credentials.refreshToken });
  const next = { ...credentials, accessToken: json.access_token, expiresAt: new Date(Date.now() + (Number(json.expires_in) || 3600) * 1000).toISOString() };
  context.credentials = next;
  await context.saveCredentials?.(next);
  return next.accessToken;
}

/**
 * One call to the Social API. Retries once with a fresh token on INVALID_OAUTHTOKEN; everything else
 * becomes a `ConnectorError` that says whether a retry is safe.
 */
async function call(context, method, path, { body = null, portal = true, brand = true, retried = false } = {}) {
  const settings = context.settings ?? {};
  const headers = { Authorization: `Zoho-oauthtoken ${await accessToken(context, { force: retried })}` };
  if (portal && settings.portalId) headers.portal_id = String(settings.portalId);
  if (brand && settings.brandId) headers.brand_id = String(settings.brandId);
  if (body) headers['content-type'] = 'application/json';

  let res;
  try {
    res = await fetch(`${dc(context.dataCentre).api}/social/v2${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    const kind = classifyNetworkError(err);
    throw new ConnectorError(`Zoho Social did not answer (${err.cause?.code ?? err.name}).`, kind);
  }
  const json = await res.json().catch(() => null);
  if (res.ok) return json ?? {};

  const error = readError(json, res.status);
  if (error.code === 'INVALID_OAUTHTOKEN' && !retried) return call(context, method, path, { body, portal, brand, retried: true });
  const help = ERROR_HELP[error.code];
  throw new ConnectorError(help ?? `Zoho Social: ${error.message}`, { ...classifyStatus(res.status), status: res.status, code: error.code, details: { status: res.status, code: error.code, message: error.message } });
}

/** Uploads the piece's attached images (by their public URLs) and returns what a post's `medias` needs. */
async function uploadImages(context, media) {
  const uploaded = [];
  for (const item of (media ?? []).filter((entry) => entry?.url && entry.width && entry.height).slice(0, 10)) {
    const json = await call(context, 'POST', '/attachments/upload', { body: { image_url: item.url, ...(item.name ? { file_name: item.name } : {}) } });
    const data = json.data ?? {};
    if (!data.file_path) throw new ConnectorError(`Zoho Social did not accept the image ${item.url}.`, { details: { response: data } });
    uploaded.push({
      filePath: data.file_path,
      name: data.file_name ?? item.name,
      size: data.file_size ?? item.size,
      // The upload reports the extension as `type`, which is a post's media `format`
      format: data.type ?? item.format,
      // ...and no dimensions, which a post requires: these were measured when the image was attached
      width: item.width,
      height: item.height,
      altText: item.altText || null,
    });
  }
  return uploaded;
}

async function send(context, post, scheduleAt) {
  const brandId = context.settings?.brandId;
  if (!brandId) throw new ConnectorError('No Zoho Social brand is chosen for this site. Finish connecting it.');
  const uploaded = await uploadImages(context, post.media);
  const body = buildPostBody(post, { brandId, uploaded, scheduleAt });
  const json = await call(context, 'POST', scheduleAt ? '/posts/schedules' : '/posts/publish', { body });
  const result = readPostResult(json, brandId);
  if (!result.ok || !result.postId) {
    // A definite refusal (validation, plan, permissions): nothing was created, so no retry will help
    throw new ConnectorError(`Zoho Social refused it: ${result.message ?? 'no reason given'}`, { details: { message: result.message } });
  }
  return result;
}

export const zohoSocialConnector = {
  id: 'zoho-social',
  label: 'Zoho Social',
  // Built and unit-tested, never run live: not offered on the Channels screen unless already connected
  parked: true,
  capabilities: { oauth: true, channels: true, schedule: true, publishNow: true, cancel: true, status: true, media: ['image'], metrics: true },
  dataCentres: Object.entries(DATA_CENTRES).map(([id, entry]) => ({ id, label: entry.label })),

  missingConfig,
  redirectUriFor,
  supports,

  normalizeDataCentre(value) {
    return DATA_CENTRES[value] ? value : DEFAULT_DATA_CENTRE;
  },

  authorizeUrl({ state, dataCentre, redirectUri }) {
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: config.zohoSocial.clientId,
      scope: SCOPES.join(','),
      redirect_uri: redirectUri,
      // offline: without it Zoho issues no refresh token, and the connection dies in an hour.
      // consent: a refresh token is only issued on a consented exchange, so a reconnect needs it too
      access_type: 'offline',
      prompt: 'consent',
      state,
    });
    return `${dc(dataCentre).accounts}/oauth/v2/auth?${params}`;
  },

  async exchangeCode({ code, dataCentre, accountsServer, location, redirectUri }) {
    const resolved = dataCentreFromCallback({ accountsServer, location, fallback: dataCentre });
    const json = await tokenRequest(dc(resolved).accounts, { grant_type: 'authorization_code', code, redirect_uri: redirectUri });
    if (!json.refresh_token) throw new ConnectorError('Zoho did not issue a refresh token. Remove the app’s access in your Zoho account settings, then connect again.');
    return {
      dataCentre: resolved,
      refreshToken: json.refresh_token,
      accessToken: json.access_token,
      expiresAt: new Date(Date.now() + (Number(json.expires_in) || 3600) * 1000).toISOString(),
    };
  },

  /** Every portal × brand the account can post as. One is chosen per site. */
  async discover(context) {
    const portals = (await call(context, 'GET', '/socialportals', { portal: false, brand: false })).data ?? [];
    const options = [];
    for (const portal of portals) {
      const brands = (await call({ ...context, settings: { portalId: portal.id } }, 'GET', '/socialbrands?limit=100', { brand: false })).data ?? [];
      for (const brand of brands) {
        options.push({
          id: `${portal.id}:${brand.id}`,
          label: portals.length > 1 ? `${brand.name} (${portal.portal_name})` : brand.name,
          settings: { portalId: String(portal.id), brandId: String(brand.id), brandTimezone: brand.timezone ?? null },
        });
      }
    }
    return { accountLabel: portals[0]?.portal_name ?? null, options };
  },

  async listChannels(context) {
    const json = await call(context, 'GET', '/channels');
    return toChannels(json.data ?? []);
  },

  async schedule(context, post) {
    const result = await send(context, post, post.publishAt);
    return { externalId: result.postId, url: null, state: 'scheduled', response: { approvalNeeded: result.approvalNeeded, message: result.message } };
  },

  async publishNow(context, post) {
    const result = await send(context, post, null);
    // Publishing is queued at Zoho; the status check confirms it went out
    return { externalId: result.postId, url: null, state: 'pending', response: { approvalNeeded: result.approvalNeeded, message: result.message } };
  },

  async cancel(context, externalId) {
    await call(context, 'DELETE', `/posts/schedules/${encodeURIComponent(externalId)}`);
  },

  async status(context, externalId, { network = null } = {}) {
    const json = await call(context, 'GET', `/posts/publish/${encodeURIComponent(externalId)}`);
    return readPublishStatus(json, network);
  },

  async revoke(context) {
    const token = context.credentials?.refreshToken;
    if (!token) return;
    await fetch(`${dc(context.dataCentre).accounts}/oauth/v2/token/revoke?${new URLSearchParams({ token })}`, { method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS) });
  },
};
