const TRACKING_PARAM = /^(utm_[a-z]+|fbclid|gclid|msclkid|mc_cid|mc_eid|_ga)$/i;

const NON_HTML_EXTENSION =
  /\.(pdf|jpe?g|png|gif|webp|avif|svg|ico|bmp|tiff?|mp4|mp3|m4a|wav|avi|mov|webm|ogg|zip|rar|gz|tgz|tar|7z|exe|dmg|msi|apk|docx?|xlsx?|pptx?|csv|xml|json|txt|rss|atom|css|js|mjs|map|woff2?|ttf|otf|eot)$/i;

/**
 * Validates user input and returns an absolute http(s) URL.
 * Accepts bare domains like "example.com" by assuming https.
 */
export function normalizeInputUrl(input) {
  if (typeof input !== 'string' || !input.trim()) {
    throw new Error('URL is required');
  }
  let raw = input.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;

  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Invalid URL: ${input}`);
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Only http and https URLs are supported');
  }
  if (!url.hostname.includes('.') && url.hostname !== 'localhost') {
    throw new Error(`Invalid hostname: ${url.hostname}`);
  }
  return normalizeUrl(url.href);
}

/** Canonical request form: no fragment, no tracking params, no default port. */
export function normalizeUrl(input) {
  const url = new URL(input);
  url.hash = '';
  url.hostname = url.hostname.toLowerCase();
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAM.test(key)) url.searchParams.delete(key);
  }
  return url.href;
}

/**
 * De-duplication key: ignores protocol, a leading "www." and trailing slashes,
 * so http://www.site.com/about/ and https://site.com/about map to the same page.
 */
export function urlKey(input) {
  const url = new URL(normalizeUrl(input));
  const path = url.pathname.replace(/\/+$/, '') || '/';
  return `${bareHost(url.hostname)}${path}${url.search}`;
}

export function bareHost(hostname) {
  return hostname.toLowerCase().replace(/^www\./, '');
}

export function isSameSite(url, siteHostname) {
  try {
    return bareHost(new URL(url).hostname) === bareHost(siteHostname);
  } catch {
    return false;
  }
}

/** True for http(s) URLs that likely point at an HTML document. */
export function isCrawlableUrl(input) {
  try {
    const url = new URL(input);
    if (!['http:', 'https:'].includes(url.protocol)) return false;
    return !NON_HTML_EXTENSION.test(url.pathname);
  } catch {
    return false;
  }
}

export function toAbsoluteUrl(href, base) {
  if (!href) return null;
  try {
    return new URL(href.trim(), base).href;
  } catch {
    return null;
  }
}

/**
 * Whole-word term matching, shared by the focus category and the crawler that steers on it.
 *
 * Whole-word because "cat" must not match "category" and "auto" must not match "automatic" — the
 * difference between crawling a competitor's pet section and crawling their sitemap index.
 * Hyphens, underscores and slashes read as spaces, so `/pet-insurance/dog-plans` matches "dog".
 */
const forMatching = (value) =>
  String(value ?? '').toLowerCase().replace(/[-_/]+/g, ' ').replace(/\s+/g, ' ').trim();

export function matchesTerms(text, terms = []) {
  if (!terms.length) return false;
  const haystack = forMatching(text);
  if (!haystack) return false;
  return terms.some((term) => {
    const escaped = forMatching(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // A trailing "s" is allowed because terms are written singular and pages are written plural:
    // "collect documents from borrowers" has to match the term "document".
    return escaped && new RegExp(`(^|[^a-z0-9])${escaped}s?($|[^a-z0-9])`).test(haystack);
  });
}
