import { HttpError } from '../../utils/errors.js';

/** Request validation shared by every content format, mirroring `controllers/crawlOptions.js`. */

// LinkedIn and YouTube moved to the marketing content engine (services/marketing/content), with Content Studio
export const FORMATS = ['blog', 'optimize', 'page'];

/** Page types the `page` format knows how to write, matching `competitors/profile.js`. */
export const PAGE_TYPES = ['faq', 'comparison', 'pricing', 'about', 'contact', 'claims', 'glossary', 'guide', 'reviews'];

export const TONES = ['professional', 'conversational', 'authoritative', 'friendly', 'technical'];

export const LENGTHS = ['short', 'medium', 'long'];

const MAX_TOPIC = 200;
const MAX_KEYWORDS = 10;
const MAX_KEYWORD = 60;
const MAX_AUDIENCE = 200;
const MAX_NOTES = 1000;

const str = (value, field, max) => {
  if (value == null) return null;
  if (typeof value !== 'string') throw new HttpError(400, `"${field}" must be a string`);
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > max) throw new HttpError(400, `"${field}" must be at most ${max} characters`);
  return trimmed;
};

const oneOf = (value, field, allowed, fallback) => {
  if (value == null) return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (!allowed.includes(normalized)) throw new HttpError(400, `"${field}" must be one of ${allowed.join(', ')}`);
  return normalized;
};

/**
 * Keywords may arrive as an array or a comma-separated string, which is what the UI's single
 * text input produces. Duplicates are dropped case-insensitively.
 */
function parseKeywords(value) {
  if (value == null) return [];
  const list = Array.isArray(value) ? value : String(value).split(',');
  const seen = new Set();
  const keywords = [];
  for (const entry of list) {
    const keyword = str(String(entry), 'keywords', MAX_KEYWORD);
    if (!keyword) continue;
    const key = keyword.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    keywords.push(keyword);
  }
  if (keywords.length > MAX_KEYWORDS) throw new HttpError(400, `At most ${MAX_KEYWORDS} keywords`);
  return keywords;
}

/**
 * @param {string} format one of FORMATS
 * @param {object} body   the request body
 * @returns {object} `{ format, topic, keywords, audience, tone, length, notes, jobId, pageId }`
 */
export function parseContentOptions(format, body = {}) {
  if (!FORMATS.includes(format)) {
    throw new HttpError(404, `Unknown content format "${format}" (expected ${FORMATS.join(', ')})`);
  }

  const options = {
    format,
    topic: str(body.topic, 'topic', MAX_TOPIC),
    keywords: parseKeywords(body.keywords),
    audience: str(body.audience, 'audience', MAX_AUDIENCE),
    tone: oneOf(body.tone, 'tone', TONES, 'professional'),
    length: oneOf(body.length, 'length', LENGTHS, 'medium'),
    notes: str(body.notes, 'notes', MAX_NOTES),
    jobId: str(body.jobId, 'jobId', 100),
    pageId: str(body.pageId, 'pageId', 100),
    // `page` only: which kind of page to write. Unknown types fall back to a generic page prompt.
    pageType: str(body.pageType, 'pageType', 40),
    // Used for the byline in generated Article JSON-LD, which GEO's author rule grades
    author: str(body.author, 'author', 120),
  };

  if (options.pageType && !PAGE_TYPES.includes(options.pageType)) {
    throw new HttpError(400, `"pageType" must be one of ${PAGE_TYPES.join(', ')}`);
  }

  // `optimize` rewrites a page that was actually crawled, so it needs the page rather than a topic
  if (format === 'optimize') {
    if (!options.jobId || !options.pageId) {
      throw new HttpError(400, 'Optimizing existing content needs "jobId" and "pageId" from a finished crawl');
    }
  } else if (!options.topic) {
    throw new HttpError(400, '"topic" is required');
  }

  return options;
}
