import dns from 'node:dns/promises';
import net from 'node:net';
import { config } from '../config/index.js';

/**
 * Stops the crawler from being used to reach internal infrastructure
 * (localhost, private networks, cloud metadata endpoints).
 */
export async function assertPublicUrl(input) {
  if (config.crawler.allowPrivateUrls) return;

  const { hostname } = new URL(input);
  const host = hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal')) {
    throw new Error(`Blocked request to private host: ${hostname}`);
  }

  const addresses = net.isIP(host)
    ? [{ address: host }]
    : await dns.lookup(host, { all: true, verbatim: true });

  for (const { address } of addresses) {
    if (isPrivateAddress(address)) {
      throw new Error(`Blocked request to private network address (${hostname} -> ${address})`);
    }
  }
}

export function isPrivateAddress(address) {
  if (net.isIPv4(address)) {
    const [a, b] = address.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  const lower = address.toLowerCase();
  if (lower.startsWith('::ffff:')) return isPrivateAddress(lower.slice(7));
  return (
    lower === '::' ||
    lower === '::1' ||
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe80')
  );
}
