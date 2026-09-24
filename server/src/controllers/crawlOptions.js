import { config } from '../config/index.js';
import { HttpError } from '../utils/errors.js';
import { assertPublicUrl } from '../utils/ssrf.js';
import { normalizeInputUrl } from '../utils/url.js';

const MAX_KEYWORD_LENGTH = 100;

const clampInt = (value, min, max, fallback) => {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
};

function parseTargetKeyword(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') throw new HttpError(400, 'targetKeyword must be a string');
  const keyword = value.replace(/\s+/g, ' ').trim();
  if (keyword.length > MAX_KEYWORD_LENGTH) {
    throw new HttpError(400, `targetKeyword must be at most ${MAX_KEYWORD_LENGTH} characters`);
  }
  return keyword || null;
}

/** Validates a crawl request body (shared by /api/crawl and /api/analysis). */
export async function parseCrawlOptions(body = {}) {
  let startUrl;
  try {
    startUrl = normalizeInputUrl(body.url);
    await assertPublicUrl(startUrl);
  } catch (err) {
    throw new HttpError(400, err.message);
  }

  const mode = body.mode === 'site' ? 'site' : 'page';
  return {
    startUrl,
    mode,
    maxPages: mode === 'page' ? 1 : clampInt(body.maxPages, 1, config.crawler.maxPagesLimit, 25),
    maxDepth: mode === 'page' ? 0 : clampInt(body.maxDepth, 0, config.crawler.maxDepthLimit, 3),
    render: Boolean(body.render),
    respectRobots: body.respectRobots !== false,
    useSitemap: body.useSitemap !== false,
    targetKeyword: parseTargetKeyword(body.targetKeyword),
    // Optional: links the crawl to a site we operate, which is what gives it score history
    siteId: body.siteId ? String(body.siteId).trim() : null,
  };
}
