import { getAccessToken } from '../google/auth.js';

/**
 * Search Console API over plain fetch: the two endpoints the agent needs.
 *
 * `webmasters.readonly` is the only scope requested. The agent reads ranking data; it never needs to
 * submit sitemaps or change settings, so it cannot.
 */

const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const BASE = 'https://searchconsole.googleapis.com/webmasters/v3';
// The API's own maximum page size
const PAGE_SIZE = 25_000;

export class GscApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function call(path, init = {}) {
  const token = await getAccessToken(SCOPE);
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...init.headers },
    signal: AbortSignal.timeout(60_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = body.error?.message ?? `HTTP ${res.status}`;
    // A 403 here means the property exists but this service account was never added to it
    throw new GscApiError(res.status, res.status === 403 ? `No access to this property: ${detail}` : detail);
  }
  return body;
}

/** Properties the service account can read: `[{ siteUrl, permissionLevel }]`. */
export async function listProperties() {
  const body = await call('/sites');
  return (body.siteEntry ?? []).filter((entry) => entry.permissionLevel !== 'siteUnverifiedUser');
}

/**
 * Every row for a Search Analytics request, following `startRow` until a short page comes back.
 *
 * `dataState: 'all'` includes the last ~2 days, which are still being finalised. The sync re-pulls a
 * trailing window every day, so the partial numbers are replaced once Google settles them.
 */
export async function querySearchAnalytics(property, { startDate, endDate, dimensions }) {
  const rows = [];
  for (let startRow = 0; ; startRow += PAGE_SIZE) {
    const body = await call(`/sites/${encodeURIComponent(property)}/searchAnalytics/query`, {
      method: 'POST',
      body: JSON.stringify({ startDate, endDate, dimensions, rowLimit: PAGE_SIZE, startRow, dataState: 'all' }),
    });
    const page = body.rows ?? [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}
