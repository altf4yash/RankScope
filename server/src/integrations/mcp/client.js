import { ConnectorError, classifyNetworkError, classifyStatus } from '../connector.js';

/**
 * A minimal MCP client over Streamable HTTP: enough to call tools on a remote MCP server (Zapier MCP)
 * from this server, without an SDK.
 *
 * One session per use: `initialize`, the `initialized` notification, then requests. A response comes
 * back either as plain JSON or as a server-sent event stream; both are read. The bearer token is the
 * caller's (opened from the vault for this one call) and is never logged.
 */

const PROTOCOL_VERSION = '2025-06-18';
const CLIENT_INFO = { name: 'rankscope', version: '0.1.0' };

/** Reads JSON-RPC messages out of a `text/event-stream` body. Pure. */
export function parseSse(text) {
  const messages = [];
  for (const block of String(text ?? '').split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n');
    if (!data) continue;
    try {
      messages.push(JSON.parse(data));
    } catch {
      // A keep-alive or a partial event: not a message
    }
  }
  return messages;
}

/**
 * Opens a session.
 *
 * @param {object} options `{ url, token, timeoutMs }`
 * @returns {Promise<{ callTool(name, args, opts?): Promise<object>, listTools(): Promise<object[]>, close(): Promise<void> }>}
 */
export async function openMcpSession({ url, token, timeoutMs = 60_000 }) {
  let sessionId = null;
  let protocol = PROTOCOL_VERSION;
  let nextId = 1;

  async function post(message, { timeout = timeoutMs } = {}) {
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${token}`,
      'mcp-protocol-version': protocol,
    };
    if (sessionId) headers['mcp-session-id'] = sessionId;

    let res;
    try {
      res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(message), signal: AbortSignal.timeout(timeout) });
    } catch (err) {
      throw new ConnectorError(`The MCP server did not answer (${err.cause?.code ?? err.name}).`, classifyNetworkError(err));
    }
    const returned = res.headers.get('mcp-session-id');
    if (returned) sessionId = returned;

    if (res.status === 202 || message.id == null) {
      await res.body?.cancel();
      return null;
    }
    const body = await res.text();
    if (!res.ok) {
      const unauthorised = res.status === 401 || res.status === 403;
      throw new ConnectorError(
        unauthorised ? 'The MCP server refused the connection token. Generate a new one and reconnect.' : `The MCP server answered ${res.status}.`,
        { ...classifyStatus(res.status), status: res.status, details: { status: res.status, body: body.slice(0, 500) } },
      );
    }

    const type = res.headers.get('content-type') ?? '';
    const messages = type.includes('text/event-stream') ? parseSse(body) : [safeJson(body)];
    const reply = messages.find((entry) => entry && entry.id === message.id);
    if (!reply) throw new ConnectorError('The MCP server sent no answer to the request.', { ambiguous: true });
    if (reply.error) {
      throw new ConnectorError(`MCP error: ${reply.error.message ?? 'unknown'}`, { details: { code: reply.error.code, message: reply.error.message } });
    }
    return reply.result;
  }

  const request = (method, params, options) => post({ jsonrpc: '2.0', id: nextId++, method, params }, options);

  const init = await request('initialize', { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO });
  if (init?.protocolVersion) protocol = init.protocolVersion;
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' });

  return {
    serverInfo: init?.serverInfo ?? null,

    async listTools() {
      const result = await request('tools/list', {});
      return result?.tools ?? [];
    },

    /**
     * Calls a tool and returns `{ isError, text, json }`: the text content joined, and parsed as JSON
     * when it is JSON. A tool that reports an error is returned, not thrown — the caller decides.
     */
    async callTool(name, args = {}, { timeout = timeoutMs } = {}) {
      const result = await request('tools/call', { name, arguments: args }, { timeout });
      const text = (result?.content ?? [])
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('\n');
      return { isError: Boolean(result?.isError), text, json: result?.structuredContent ?? safeJson(text) };
    },

    async close() {
      if (!sessionId) return;
      await fetch(url, { method: 'DELETE', headers: { authorization: `Bearer ${token}`, 'mcp-session-id': sessionId }, signal: AbortSignal.timeout(5000) }).catch(() => {});
    },
  };
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Opens a session, runs `work(session)`, and always closes it. */
export async function withMcpSession(options, work) {
  const session = await openMcpSession(options);
  try {
    return await work(session);
  } finally {
    await session.close();
  }
}
