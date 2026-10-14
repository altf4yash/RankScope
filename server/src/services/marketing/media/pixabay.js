import { writeFile } from 'node:fs/promises';
import { config } from '../../../config/index.js';
import { HttpError } from '../../../utils/errors.js';

/**
 * Free stock photos from Pixabay (the key in Settings → Marketing → Media).
 *
 * Pixabay's rules: search results are cached for 24 hours, nothing is mass-downloaded, and an image that
 * is used is downloaded to our own server, never linked from theirs. So a search returns previews to
 * choose from, and only the chosen photo is downloaded (`downloadPhoto`) and stored with the piece.
 * Their licence needs no credit; the photographer's name and page are kept with the image anyway.
 */

const API = 'https://pixabay.com/api/';
const TIMEOUT_MS = 15_000;
const CACHE_MS = 24 * 60 * 60 * 1000;
const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
const cache = new Map();

export const isPixabayConfigured = () => Boolean(config.media.pixabayApiKey);

/** For tests. */
export const _clearPixabayCache = () => cache.clear();

/**
 * Previews are shown through this server: Pixabay's preview links refuse to load on another website
 * (the screen showed only alt text). Only previews of photos a search returned are fetched, by id.
 */
const previewUrls = new Map(); // photo id -> Pixabay's preview link
const previews = new Map(); // photo id -> { at, buffer, type }
const PREVIEW_CACHE = 300;

export async function photoPreview(id) {
  const key = String(id ?? '');
  const cached = previews.get(key);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached;
  let url = previewUrls.get(key);
  if (!url) {
    if (!/^\d{1,12}$/.test(key)) throw new HttpError(404, 'No such photo.');
    url = (await call({ id: key })).hits?.[0]?.webformatURL;
    if (!url) throw new HttpError(404, 'That Pixabay photo is no longer available.');
  }
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || !/(^|\.)pixabay\.com$/.test(parsed.hostname)) throw new HttpError(502, 'Pixabay pointed somewhere unexpected.');
  let res;
  // Pixabay answers 429 to previews fetched in a burst (a grid of 24): wait and try again, twice
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      res = await fetch(parsed, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'User-Agent': config.crawler.userAgent } });
    } catch (err) {
      throw new HttpError(502, `Pixabay did not answer (${err.cause?.code ?? err.name}).`);
    }
    if (res.status !== 429) break;
    await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)));
  }
  if (!res.ok) throw new HttpError(502, `Pixabay answered ${res.status} for a preview.`);
  const entry = { at: Date.now(), buffer: Buffer.from(await res.arrayBuffer()), type: res.headers.get('content-type') || 'image/jpeg' };
  previews.set(key, entry);
  if (previews.size > PREVIEW_CACHE) previews.delete(previews.keys().next().value);
  return entry;
}

/** A Pixabay hit, as the screen and the downloader need it. Pure apart from noting its preview link. */
export function toPhoto(hit) {
  if (hit.webformatURL) previewUrls.set(String(hit.id), hit.webformatURL);
  return {
    id: String(hit.id),
    preview: hit.webformatURL,
    // Pixabay's own CDN thumbnail (150px): a static file the browser can show directly
    thumb: /^https:\/\/cdn\.pixabay\.com\//.test(hit.previewURL ?? '') ? hit.previewURL : null,
    width: hit.imageWidth,
    height: hit.imageHeight,
    tags: String(hit.tags ?? ''),
    user: hit.user ?? null,
    pageUrl: hit.pageURL ?? null,
  };
}

async function call(params) {
  if (!isPixabayConfigured()) throw new HttpError(409, 'Add the Pixabay API key in Settings → Marketing → Media to search for photos.');
  const query = new URLSearchParams({ key: config.media.pixabayApiKey, image_type: 'photo', safesearch: 'true', ...params });
  let res;
  try {
    res = await fetch(`${API}?${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    throw new HttpError(502, `Pixabay did not answer (${err.cause?.code ?? err.name}).`);
  }
  const text = await res.text();
  if (res.status === 429) throw new HttpError(429, 'Pixabay asks us to slow down. Try again in a minute.');
  if (!res.ok) throw new HttpError(502, /key/i.test(text) ? 'Pixabay refused the API key. Check it in Settings → Marketing → Media.' : `Pixabay answered ${res.status}.`);
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(502, 'Pixabay sent an answer that could not be read.');
  }
}

/** Photos for a search: `orientation` is horizontal, vertical or all. Cached for 24 hours. */
export async function searchPhotos(q, { orientation = 'all', page = 1 } = {}) {
  const text = String(q ?? '').trim().slice(0, 100);
  if (!text) throw new HttpError(400, 'Type what the photo should show.');
  const params = { q: text, orientation: ['horizontal', 'vertical'].includes(orientation) ? orientation : 'all', per_page: '24', page: String(Math.min(Math.max(Number(page) || 1, 1), 10)) };
  const key = JSON.stringify(params);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const data = await call(params);
  const value = { total: data.totalHits ?? 0, photos: (data.hits ?? []).map(toPhoto) };
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return value;
}

/** A Pixabay video hit: its id, length, and the largest rendition up to 1920px wide. Pure. */
export function toClip(hit) {
  const renditions = ['large', 'medium', 'small'].map((size) => hit.videos?.[size]).filter((entry) => entry?.url && entry.width);
  const best = renditions.find((entry) => entry.width <= 1920) ?? renditions.at(-1) ?? null;
  return best ? { id: String(hit.id), seconds: Number(hit.duration) || 0, url: best.url, width: best.width, height: best.height, tags: String(hit.tags ?? ''), user: hit.user ?? null, pageUrl: hit.pageURL ?? null } : null;
}

/** Stock video clips for a search (footage only, no animation). Cached for 24 hours like photos. */
export async function searchClips(q) {
  const text = String(q ?? '').trim().slice(0, 100);
  if (!text) return [];
  const key = `clips:${text}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  if (!isPixabayConfigured()) throw new HttpError(409, 'Add the Pixabay API key in Settings → Marketing → Media: videos use its free stock footage.');
  const query = new URLSearchParams({ key: config.media.pixabayApiKey, q: text, video_type: 'film', safesearch: 'true', per_page: '20' });
  let res;
  try {
    res = await fetch(`${API}videos/?${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    throw new HttpError(502, `Pixabay did not answer (${err.cause?.code ?? err.name}).`);
  }
  if (res.status === 429) throw new HttpError(429, 'Pixabay asks us to slow down. Try again in a minute.');
  if (!res.ok) throw new HttpError(502, `Pixabay answered ${res.status} for videos.`);
  const value = ((await res.json()).hits ?? []).map(toClip).filter(Boolean);
  cache.set(key, { at: Date.now(), value });
  return value;
}

/** Downloads a clip found by `searchClips` (Pixabay's own address only) to `file`. */
export async function downloadClip(clip, file) {
  const url = new URL(clip.url);
  if (url.protocol !== 'https:' || !/(^|\.)pixabay\.com$/.test(url.hostname)) throw new HttpError(502, 'Pixabay pointed somewhere unexpected.');
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000), headers: { 'User-Agent': config.crawler.userAgent } });
  if (!res.ok) throw new HttpError(502, `Pixabay answered ${res.status} for a clip.`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > 200 * 1024 * 1024) throw new HttpError(502, 'A stock clip was too large.');
  await writeFile(file, buffer);
  return file;
}

/**
 * Downloads one photo by its Pixabay id, at the largest size the free API gives (1280px on the long
 * side). Returns `{ buffer, photo }`. Pixabay's own addresses only: the id is looked up, never a URL taken
 * from the browser.
 */
export async function downloadPhoto(id) {
  if (!/^\d{1,12}$/.test(String(id ?? ''))) throw new HttpError(400, 'That is not a Pixabay photo.');
  const data = await call({ id: String(id) });
  const hit = data.hits?.[0];
  if (!hit?.largeImageURL) throw new HttpError(404, 'That Pixabay photo is no longer available.');
  const url = new URL(hit.largeImageURL);
  if (url.protocol !== 'https:' || !/(^|\.)pixabay\.com$/.test(url.hostname)) throw new HttpError(502, 'Pixabay pointed somewhere unexpected.');
  let res;
  // Found live: 429 while a video was searching Pixabay at the same time. Wait and try again, three times
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS * 2), headers: { 'User-Agent': config.crawler.userAgent } });
    } catch (err) {
      throw new HttpError(502, `Could not download the photo (${err.cause?.code ?? err.name}).`);
    }
    if (res.status !== 429) break;
    await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
  }
  if (res.status === 429) throw new HttpError(429, 'Pixabay is limiting downloads right now (too many at once).');
  if (!res.ok) throw new HttpError(502, `Pixabay answered ${res.status} for the photo.`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > MAX_PHOTO_BYTES) throw new HttpError(502, 'The photo is too large.');
  return { buffer, photo: toPhoto(hit) };
}
