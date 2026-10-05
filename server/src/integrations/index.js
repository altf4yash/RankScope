import { manualConnector } from './manual/index.js';
import { n8nConnector } from './n8n/index.js';
import { zapierConnector } from './zapier/index.js';
import { zohoSocialConnector } from './zoho-social/index.js';

/**
 * Every publishing connector the app knows. Adding a direct platform API later is one more entry here
 * and a folder beside these; the publishing engine does not change.
 */
const CONNECTORS = [manualConnector, n8nConnector, zapierConnector, zohoSocialConnector];

export const getConnector = (id) => CONNECTORS.find((connector) => connector.id === id) ?? null;
export const listConnectors = () => [...CONNECTORS];

/** Tests register a fake connector to drive the publishing engine without a network. */
export function _registerForTests(connector) {
  const index = CONNECTORS.findIndex((entry) => entry.id === connector.id);
  if (index >= 0) CONNECTORS.splice(index, 1, connector);
  else CONNECTORS.push(connector);
}
