import { config } from '../../../config/index.js';
import { CONNECTION_PUBLIC_FIELDS, publishingStore } from '../../../store/publishingStore.js';
import { HttpError } from '../../../utils/errors.js';
import { logger } from '../../../utils/logger.js';
import { ConnectorError } from '../../../integrations/connector.js';
import { getConnector, listConnectors } from '../../../integrations/index.js';
import { callbackBase } from '../../../integrations/n8n/index.js';
import { recordEvent } from '../../audit/index.js';
import { isVaultConfigured, open, seal } from '../../vault/index.js';
import { isNamedPerson } from '../approval/rules.js';

/**
 * Accounts at publishing services, per site, and the channels they can post to.
 *
 * Credentials go in through `seal` and come out through `connectionContext`, which only connectors
 * call. Nothing here returns, logs or audits a token: lists read `CONNECTION_PUBLIC_FIELDS`, and
 * audit details are redacted on top of that.
 */

const publicConnection = (row) => row && Object.fromEntries(CONNECTION_PUBLIC_FIELDS.map((name) => [name, row[name] ?? null]));

/** What a connector needs for one call. Only connectors receive it; it never leaves them. */
export async function connectionContext(site, connection) {
  return {
    credentials: open(connection.credentials, connection.id),
    settings: connection.settings ?? {},
    // n8n tells its workflow which site a post is for, and where to report back
    siteId: site.id,
    siteDomain: site.domain ?? null,
    siteName: site.name ?? null,
    // A refreshed access token is sealed straight back; the old value is never kept around
    saveCredentials: async (next) => {
      await publishingStore.connections.update(site.id, connection.id, { credentials: seal(next, connection.id) });
    },
  };
}

/** Why a connector cannot be connected on this deployment, or null when it can. */
function blockedReason(connector) {
  if (!isVaultConfigured()) return 'VAULT_KEY is not set in server/.env, so credentials cannot be stored safely.';
  const missing = connector.missingConfig?.() ?? null;
  return missing;
}

export async function listConnections(site) {
  const [rows, channels, scheduled] = await Promise.all([
    publishingStore.connections.find({ siteId: site.id }, { fields: CONNECTION_PUBLIC_FIELDS }),
    publishingStore.channels.find({ siteId: site.id }),
    publishingStore.deliveries.find({ siteId: site.id, status: ['scheduled', 'publishing'] }),
  ]);
  const scheduledOn = (channelId) => scheduled.filter((row) => row.channelId === channelId).length;
  return {
    connectors: listConnectors()
      .filter((connector) => connector.capabilities.tokenAuth)
      .map((connector) => ({
        id: connector.id,
        label: connector.label,
        capabilities: connector.capabilities,
        blocked: blockedReason(connector),
        // Where n8n sends results, metrics and leads back for this site
        hookBase: connector.id === 'n8n' ? `${callbackBase()}/api/hooks/n8n/${site.id}` : null,
        autoSetup: connector.autoSetup?.() ?? false,
        editorUrl: connector.id === 'n8n' ? config.n8n.editorUrl || null : null,
      })),
    connections: rows.map((row) => ({
      ...publicConnection(row),
      channels: channels
        // An account taken off the list stays in the table for its history, not on screen
        .filter((channel) => channel.connectionId === row.id && !channel.details?.gone)
        .sort((a, b) => String(a.platform ?? 'zz').localeCompare(String(b.platform ?? 'zz')) || a.name.localeCompare(b.name))
        .map((channel) => ({ ...channel, scheduled: scheduledOn(channel.id) })),
    })),
  };
}

/** Channels a piece for this platform could go to (enabled, on a connected account). */
export async function channelsFor(site, platform) {
  const [channels, connections] = await Promise.all([
    publishingStore.channels.find({ siteId: site.id, platform, enabled: true }),
    publishingStore.connections.find({ siteId: site.id, status: 'connected' }, { fields: ['id'] }),
  ]);
  const connected = new Set(connections.map((row) => row.id));
  return channels.filter((channel) => connected.has(channel.connectionId));
}

function requireConnector(id) {
  const connector = getConnector(id);
  if (!connector?.capabilities.tokenAuth) throw new HttpError(404, `No connector "${id}" to connect`);
  return connector;
}

/**
 * Connects a service from what was typed into its form (n8n: webhook path, secret, accounts). It is
 * checked against the service before anything is saved, sealed in the vault, and never returned.
 */
export async function connectWithToken(site, connectorId, body = {}, actor) {
  const connector = requireConnector(connectorId);
  if (!isNamedPerson(actor)) throw new HttpError(403, 'Connecting an account needs a named person.');
  const blocked = blockedReason(connector);
  if (blocked) throw new HttpError(409, blocked);
  let prepared;
  try {
    prepared = connector.prepareConnection(body);
  } catch (err) {
    throw new HttpError(400, err.message);
  }

  let verified;
  try {
    verified = await connector.verify({ ...prepared, siteId: site.id, siteDomain: site.domain ?? null, siteName: site.name ?? null });
  } catch (err) {
    throw new HttpError(400, `${connector.label} did not accept it: ${err.message}`);
  }

  const existing = (await publishingStore.connections.find({ siteId: site.id, connector: connectorId }))[0];
  const base = existing ?? (await publishingStore.connections.insert({ siteId: site.id, connector: connectorId, status: 'pending', settings: {}, connectedBy: actor.username }));
  await publishingStore.connections.update(site.id, base.id, {
    status: 'connected',
    accountLabel: verified.accountLabel ?? connector.label,
    settings: prepared.settings,
    credentials: seal(prepared.credentials, base.id),
    connectedBy: actor.username,
    error: null,
  });
  recordEvent({ actor, siteId: site.id, action: 'marketing.connection.connect', entityType: 'marketing_connection', entityId: base.id, platform: connectorId, summary: `Connected ${connector.label}` });

  // Channels are read straight away; a connection with no accounts yet is still valid, so a failed
  // sync is reported on the connection rather than undoing it
  try {
    await syncChannels(site, base.id, actor);
  } catch (err) {
    logger.warn(`Connections: first channel sync for ${connectorId} failed: ${err.message}`);
  }
  return (await listConnections(site)).connections.find((row) => row.id === base.id);
}

async function findConnection(site, id) {
  const row = await publishingStore.connections.get(site.id, id);
  if (!row) throw new HttpError(404, 'Connection not found');
  return row;
}

/**
 * Refreshes the channel list from the service: new accounts appear (enabled), renamed ones update,
 * and ones the service no longer has are disabled rather than deleted — a scheduled piece may point at one.
 */
export async function syncChannels(site, connectionId, actor) {
  const connection = await findConnection(site, connectionId);
  if (connection.status !== 'connected') throw new HttpError(409, 'Finish connecting the account first.');
  const connector = requireConnector(connection.connector);

  let remote;
  try {
    remote = await connector.listChannels(await connectionContext(site, connection));
  } catch (err) {
    const message = err instanceof ConnectorError || err instanceof HttpError ? err.message : `Could not read channels: ${err.message}`;
    await publishingStore.connections.update(site.id, connectionId, { error: message.slice(0, 1000), ...(err.status === 401 ? { status: 'error' } : {}) });
    throw new HttpError(502, message);
  }

  const now = new Date().toISOString();
  const existing = await publishingStore.channels.find({ siteId: site.id, connectionId });
  const byExternal = new Map(existing.map((channel) => [channel.externalId, channel]));
  const seen = new Set();
  for (const channel of remote) {
    seen.add(channel.externalId);
    const current = byExternal.get(channel.externalId);
    const fields = { platform: channel.platform ?? null, network: channel.network ?? null, name: channel.name, details: channel.details ?? {}, lastSyncedAt: now };
    // One the service dropped and now lists again comes back on; one a person switched off stays off
    if (current) await publishingStore.channels.update(site.id, current.id, { ...fields, enabled: (current.enabled || Boolean(current.details?.gone)) && channel.active !== false });
    else await publishingStore.channels.insert({ siteId: site.id, connectionId, connector: connection.connector, externalId: channel.externalId, enabled: channel.active !== false, ...fields });
  }
  for (const channel of existing) {
    if (!seen.has(channel.externalId) && !channel.details?.gone) {
      await publishingStore.channels.update(site.id, channel.id, { enabled: false, details: { ...(channel.details ?? {}), gone: true }, lastSyncedAt: now });
    }
  }
  await publishingStore.connections.update(site.id, connectionId, { lastSyncedAt: now, error: null });
  recordEvent({ actor, siteId: site.id, action: 'marketing.connection.sync', entityType: 'marketing_connection', entityId: connectionId, platform: connection.connector, summary: `Synced ${remote.length} channel(s) from ${connector.label}` });
  return (await listConnections(site)).connections.find((row) => row.id === connectionId);
}

/**
 * Replaces the accounts a connection posts to (n8n: several Facebook Pages, LinkedIn profiles…) and
 * re-syncs its channels. An account with posts waiting to go out cannot be removed: they would fail.
 */
export async function updateAccounts(site, connectionId, body = {}, actor) {
  const connection = await findConnection(site, connectionId);
  const connector = requireConnector(connection.connector);
  if (!connector.parseAccounts) throw new HttpError(400, `${connector.label} accounts come from the service; sync instead.`);
  const parsed = connector.parseAccounts(body.accounts);
  if (parsed.error) throw new HttpError(400, parsed.error);

  const next = new Set(parsed.accounts.map((account) => (account.targetId ? `n8n:${account.platform}:${account.targetId}` : `n8n:${account.platform}`)));
  const channels = await publishingStore.channels.find({ siteId: site.id, connectionId });
  const removed = channels.filter((channel) => channel.enabled && !next.has(channel.externalId));
  if (removed.length) {
    const waiting = await publishingStore.deliveries.find({ siteId: site.id, status: ['scheduled', 'publishing'] });
    const busy = removed.filter((channel) => waiting.some((delivery) => delivery.channelId === channel.id));
    if (busy.length) throw new HttpError(409, `${busy.map((channel) => `"${channel.name}"`).join(', ')} still has posts waiting to go out. Take them off the schedule first.`);
  }

  await publishingStore.connections.update(site.id, connectionId, { settings: { ...(connection.settings ?? {}), accounts: parsed.accounts, platforms: undefined, names: undefined } });
  recordEvent({ actor, siteId: site.id, action: 'marketing.connection.accounts', entityType: 'marketing_connection', entityId: connectionId, platform: connection.connector, summary: `Set ${parsed.accounts.length} account(s) for ${connector.label}` });
  return syncChannels(site, connectionId, actor);
}

export async function updateChannel(site, channelId, body = {}, actor) {
  const channel = await publishingStore.channels.get(site.id, channelId);
  if (!channel) throw new HttpError(404, 'Channel not found');
  if (typeof body.enabled !== 'boolean') throw new HttpError(400, '"enabled" must be true or false');
  const updated = await publishingStore.channels.update(site.id, channelId, { enabled: body.enabled });
  recordEvent({ actor, siteId: site.id, action: 'marketing.channel.update', entityType: 'marketing_channel', entityId: channelId, platform: channel.network, summary: `${body.enabled ? 'Turned on' : 'Turned off'} publishing to "${channel.name}"` });
  return updated;
}

/**
 * Removes the account: revokes the token at the service (best effort), deletes the sealed
 * credentials and the channels. Refused while posts are scheduled through it, because the service
 * would still publish them and nothing here could cancel them afterwards.
 */
export async function disconnect(site, connectionId, actor) {
  const connection = await findConnection(site, connectionId);
  const connector = getConnector(connection.connector);
  const channels = await publishingStore.channels.find({ siteId: site.id, connectionId });
  const ids = new Set(channels.map((channel) => channel.id));
  const scheduled = (await publishingStore.deliveries.find({ siteId: site.id, status: ['scheduled', 'publishing'] })).filter((delivery) => ids.has(delivery.channelId));
  if (scheduled.length) throw new HttpError(409, `${new Set(scheduled.map((delivery) => delivery.contentId)).size} post(s) are scheduled through this account. Unschedule them first.`);

  if (connection.credentials && connector?.revoke) {
    await connector.revoke(await connectionContext(site, connection)).catch((err) => logger.warn(`Connections: revoking ${connection.connector} token failed: ${err.message}`));
  }
  await publishingStore.channels.removeWhere({ siteId: site.id, connectionId });
  await publishingStore.connections.remove(site.id, connectionId);
  recordEvent({ actor, siteId: site.id, action: 'marketing.connection.disconnect', entityType: 'marketing_connection', entityId: connectionId, platform: connection.connector, summary: `Disconnected ${connector?.label ?? connection.connector}` });
}
