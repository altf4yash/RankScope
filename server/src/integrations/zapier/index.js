import { config } from '../../config/index.js';
import { ConnectorError } from '../connector.js';
import { withMcpSession } from '../mcp/client.js';
import { APPS, buildCall, CHANNEL_SOURCES, readConnections, readEnumOptions, readResult, supports } from './shape.js';

/**
 * Zapier, called from this server through Zapier MCP.
 *
 * The senior's reference app calls Zapier through the claude.ai connector in the browser, which only
 * works while someone has that page open. A server cannot borrow that, so this uses the documented
 * route for "your own code": a Zapier MCP server created at mcp.zapier.com, and its connection token
 * (`Authorization: Bearer …` to https://mcp.zapier.com/api/v1/connect, Streamable HTTP).
 *
 * Zapier holds the Facebook, Instagram and YouTube logins, which those networks have already approved,
 * so nothing here needs an app review. Zapier does not hold posts for later: this app keeps a scheduled
 * piece and publishes it when it is due (the automation tick, every 15 minutes).
 */

const PUBLISH_TIMEOUT_MS = 180_000; // a video upload is slow

const session = (context, work, timeoutMs) => {
  const token = context.credentials?.token;
  if (!token) throw new ConnectorError('No Zapier connection token is saved. Reconnect Zapier.', { status: 401 });
  return withMcpSession({ url: config.zapier.mcpUrl, token, timeoutMs }, work);
};

export const zapierConnector = {
  id: 'zapier',
  label: 'Zapier',
  // Parked 2026-10-05: n8n is the one publishing route (free, more platforms, sends numbers and leads
  // back). Kept working and tested, offered on the Channels screen only if a site is already connected.
  parked: true,
  // `tokenAuth`: connected by pasting a token, not by an OAuth redirect
  capabilities: { oauth: false, tokenAuth: true, channels: true, schedule: false, publishNow: true, cancel: false, status: false, media: ['image', 'video'], metrics: false },

  supports,

  missingConfig: () => null,

  /** Proves the token works and the server can run actions. */
  async verify(context) {
    return session(context, async (mcp) => {
      const tools = await mcp.listTools();
      const names = new Set(tools.map((tool) => tool.name));
      if (!names.has('execute_zapier_write_action')) {
        throw new ConnectorError('This Zapier MCP server is in managed mode without the execute tools. Switch it to agentic mode at mcp.zapier.com.');
      }
      return { accountLabel: mcp.serverInfo?.name ? `Zapier MCP (${mcp.serverInfo.name})` : 'Zapier MCP' };
    }, 30_000);
  },

  /**
   * The Facebook Pages, Instagram Business accounts and YouTube channels the Zapier account can post
   * to. Reads only: it never enables actions or connects apps in the person's Zapier account.
   */
  async listChannels(context) {
    return session(context, async (mcp) => {
      const apps = (await mcp.callTool('inspect_zapier_actions', {})).json?.apps ?? [];
      const has = (selectedApi) => apps.find((app) => app.selected_api === selectedApi);
      const channels = [];

      for (const platform of ['facebook', 'instagram']) {
        const app = has(APPS[platform].selectedApi);
        if (!app || !app.connections?.total) continue;
        const result = await mcp.callTool('inspect_zapier_actions', CHANNEL_SOURCES[platform]);
        for (const option of readEnumOptions(result.json)) {
          channels.push({
            externalId: `${platform}:${option.value}`,
            platform,
            network: APPS[platform].network,
            name: option.label,
            details: { label: APPS[platform].label, targetId: option.value },
          });
        }
      }

      const youtube = has(APPS.youtube.selectedApi);
      if (youtube?.connections?.total) {
        const result = await mcp.callTool('list_zapier_connections', { selected_api: APPS.youtube.selectedApi });
        for (const connection of readConnections(result.json)) {
          channels.push({
            externalId: `youtube:${connection.id}`,
            platform: 'youtube',
            network: APPS.youtube.network,
            name: connection.label,
            details: { label: APPS.youtube.label, connectionId: connection.id },
          });
        }
      }

      if (!channels.length) {
        const missing = Object.values(APPS).filter((app) => !has(app.selectedApi)?.connections?.total).map((app) => app.label);
        throw new ConnectorError(`Zapier has no ${missing.join(', ')} account connected yet. Connect them in Zapier (zapier.com/app/connections), then sync.`);
      }
      return channels;
    }, 60_000);
  },

  async publishNow(context, post) {
    const call = buildCall(post, { platform: post.platform, details: post.channel?.details ?? {} });
    return session(context, async (mcp) => {
      const raw = await mcp.callTool('execute_zapier_write_action', call, { timeout: PUBLISH_TIMEOUT_MS });
      const result = readResult(raw, post.platform);
      if (!result.ok) {
        // Zapier answered with a definite failure: nothing was posted, and the same call will fail again
        throw new ConnectorError(`Zapier: ${result.error}`, { details: { response: raw.text.slice(0, 1000) } });
      }
      return { externalId: result.id, url: result.url, state: 'published', response: { id: result.id, text: raw.text.slice(0, 1000) } };
    }, PUBLISH_TIMEOUT_MS);
  },
};
