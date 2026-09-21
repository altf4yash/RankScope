import { config } from '../../config/index.js';
import { assertPublicUrl } from '../../utils/ssrf.js';

const TEXT_CONTENT = /text\/|html|xml|json|javascript/i;

const HEADERS_OF_INTEREST = [
  'content-type',
  'content-length',
  'content-encoding',
  'content-language',
  'cache-control',
  'last-modified',
  'etag',
  'server',
  'x-robots-tag',
  'strict-transport-security',
  'link',
];

/**
 * GET a URL, following redirects manually so every hop is SSRF-checked and
 * the redirect chain is recorded (redirects matter for SEO).
 */
export async function httpGet(url, { accept = '*/*', timeoutMs = config.crawler.timeoutMs } = {}) {
  const started = performance.now();
  const redirectChain = [];
  let current = url;

  for (let hop = 0; hop <= config.crawler.maxRedirects; hop++) {
    await assertPublicUrl(current);

    const res = await fetch(current, {
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'User-Agent': config.crawler.userAgent,
        Accept: accept,
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });

    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      const next = new URL(location, current).href;
      redirectChain.push({ url: current, status: res.status, location: next });
      await res.body?.cancel();
      current = next;
      continue;
    }

    const contentType = res.headers.get('content-type') || '';
    const declaredLength = Number(res.headers.get('content-length')) || 0;
    let body = '';
    if ((!contentType || TEXT_CONTENT.test(contentType)) && declaredLength <= config.crawler.maxBodyBytes) {
      body = await res.text();
      if (body.length > config.crawler.maxBodyBytes) body = body.slice(0, config.crawler.maxBodyBytes);
    } else {
      await res.body?.cancel();
    }

    return {
      requestedUrl: url,
      finalUrl: current,
      status: res.status,
      ok: res.ok,
      contentType,
      headers: pickHeaders(res.headers),
      body,
      sizeBytes: Buffer.byteLength(body),
      responseTimeMs: Math.round(performance.now() - started),
      redirectChain,
    };
  }

  throw new Error(`Too many redirects (more than ${config.crawler.maxRedirects})`);
}

function pickHeaders(headers) {
  const picked = {};
  for (const name of HEADERS_OF_INTEREST) {
    const value = headers.get(name);
    if (value) picked[name] = value;
  }
  return picked;
}
