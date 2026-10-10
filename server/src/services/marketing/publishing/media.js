import { config } from '../../../config/index.js';
import { HttpError } from '../../../utils/errors.js';
import { assertPublicUrl } from '../../../utils/ssrf.js';

/**
 * Images attached to a piece, by URL.
 *
 * The content engine only *describes* the media a piece needs ("a vet holding a beagle, 4:5"). To
 * publish, a person attaches the real image: a public URL, which is fetched once here to prove it is
 * an image and to read its size — the publishing service wants width, height, bytes and format, and
 * does not report them itself. Attaching changes the piece, so it is approved with its images.
 */

/** Large enough for any social image; larger is a video or a mistake. */
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;

/**
 * Format and pixel size from an image's first bytes. Pure. Returns null when it is not a PNG, JPEG,
 * GIF or WebP — the formats every network accepts.
 */
export function imageInfo(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer ?? []);
  if (bytes.length < 12) return null;

  // PNG: signature, then the IHDR chunk's width and height
  if (bytes.readUInt32BE(0) === 0x89504e47 && bytes.length >= 24) {
    return { format: 'png', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }

  // GIF: "GIF87a" / "GIF89a", little-endian logical screen size
  if (bytes.toString('ascii', 0, 3) === 'GIF') {
    return { format: 'gif', width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
  }

  // WebP: RIFF....WEBP, then one of three chunk layouts
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP' && bytes.length >= 30) {
    const chunk = bytes.toString('ascii', 12, 16);
    if (chunk === 'VP8 ') return { format: 'webp', width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
    if (chunk === 'VP8L') {
      const bits = bytes.readUInt32LE(21);
      return { format: 'webp', width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (chunk === 'VP8X') return { format: 'webp', width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1 };
    return null;
  }

  // JPEG: walk the segments to the first start-of-frame marker
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = bytes[offset + 1];
      // Padding and standalone markers have no length
      if (marker === 0xff || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
        offset += 2;
        continue;
      }
      const length = bytes.readUInt16BE(offset + 2);
      const isFrame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
      if (isFrame) return { format: 'jpg', width: bytes.readUInt16BE(offset + 7), height: bytes.readUInt16BE(offset + 5) };
      offset += 2 + length;
    }
    return null;
  }

  return null;
}

/** Fetches a public image URL (every redirect hop SSRF-checked) and returns what a publisher needs. */
export async function inspectImage(input) {
  let url;
  try {
    url = new URL(String(input ?? '').trim());
  } catch {
    throw new HttpError(400, 'That is not a URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new HttpError(400, 'The image URL must start with http:// or https://');

  let current = url.href;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    try {
      await assertPublicUrl(current);
    } catch (err) {
      throw new HttpError(400, `That address cannot be used: ${err.message}`);
    }
    let res;
    try {
      res = await fetch(current, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'User-Agent': config.crawler.userAgent, Accept: 'image/*' } });
    } catch (err) {
      throw new HttpError(400, `Could not fetch the image: ${err.cause?.code ?? err.message}`);
    }
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel();
      current = new URL(location, current).href;
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new HttpError(400, `The image URL answered ${res.status}. It must be publicly reachable, without a login.`);
    }
    const declared = Number(res.headers.get('content-length')) || 0;
    if (declared > MAX_IMAGE_BYTES) {
      await res.body?.cancel();
      throw new HttpError(400, `The image is ${(declared / 1048576).toFixed(1)} MB; the limit is ${MAX_IMAGE_BYTES / 1048576} MB.`);
    }

    // Read with a cap, so a lying content-length cannot fill memory
    const chunks = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > MAX_IMAGE_BYTES) throw new HttpError(400, `The image is larger than ${MAX_IMAGE_BYTES / 1048576} MB.`);
      chunks.push(chunk);
    }
    const info = imageInfo(Buffer.concat(chunks));
    if (!info || !info.width || !info.height) throw new HttpError(400, 'That URL is not a PNG, JPEG, GIF or WebP image.');

    const name = decodeURIComponent(new URL(current).pathname.split('/').pop() || '') || `image.${info.format}`;
    return { url: current, name: name.slice(0, 200), size, ...info };
  }
  throw new HttpError(400, 'The image URL redirects too many times.');
}

/**
 * A video's container from its first bytes, or null. Pure. MP4 and MOV share the ISO box format
 * (`ftyp` at byte 4, `qt  ` brand for QuickTime); WebM and MKV start with the EBML magic.
 */
/**
 * An audio file's format from its first bytes, or null: MP3 (an ID3 tag or an MPEG frame), WAV, OGG, or
 * M4A (an MP4 box whose brand says audio; a video MP4 is not taken for one). Pure.
 */
export function audioInfo(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer ?? []);
  if (bytes.length >= 3 && bytes.toString('ascii', 0, 3) === 'ID3') return { format: 'mp3' };
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe6) === 0xe2) return { format: 'mp3' };
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE') return { format: 'wav' };
  if (bytes.length >= 4 && bytes.toString('ascii', 0, 4) === 'OggS') return { format: 'ogg' };
  if (bytes.length >= 12 && bytes.toString('ascii', 4, 8) === 'ftyp' && /^M4[AB] /.test(bytes.toString('ascii', 8, 12))) return { format: 'm4a' };
  return null;
}

export function videoInfo(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer ?? []);
  if (bytes.length >= 12 && bytes.toString('ascii', 4, 8) === 'ftyp') {
    return { format: bytes.toString('ascii', 8, 12) === 'qt  ' ? 'mov' : 'mp4' };
  }
  if (bytes.length >= 4 && bytes.readUInt32BE(0) === 0x1a45dfa3) return { format: 'webm' };
  return null;
}

/** How much of a video is read to identify it: never the whole file. */
const VIDEO_PROBE_BYTES = 64 * 1024;
/** Networks cap uploads well below this; a larger file is almost certainly a mistake. */
const MAX_VIDEO_BYTES = 1024 * 1024 * 1024;

/**
 * Fetches the first bytes of a public URL and identifies it as an image (measured, as `inspectImage`)
 * or a video (container and size from the headers; the file itself is not downloaded).
 */
export async function inspectMedia(input) {
  let url;
  try {
    url = new URL(String(input ?? '').trim());
  } catch {
    throw new HttpError(400, 'That is not a URL.');
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new HttpError(400, 'The link must start with http:// or https://');

  let current = url.href;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    try {
      await assertPublicUrl(current);
    } catch (err) {
      throw new HttpError(400, `That address cannot be used: ${err.message}`);
    }
    let res;
    try {
      res = await fetch(current, {
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { 'User-Agent': config.crawler.userAgent, Accept: 'image/*, video/*', Range: `bytes=0-${VIDEO_PROBE_BYTES - 1}` },
      });
    } catch (err) {
      throw new HttpError(400, `Could not fetch it: ${err.cause?.code ?? err.message}`);
    }
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel();
      current = new URL(location, current).href;
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new HttpError(400, `The link answered ${res.status}. It must be publicly reachable, without a login.`);
    }

    const type = (res.headers.get('content-type') ?? '').toLowerCase();
    // A ranged answer gives the full size after the slash; a server that ignores Range gives content-length
    const total = Number((res.headers.get('content-range') ?? '').split('/')[1]) || (res.status === 200 ? Number(res.headers.get('content-length')) || null : null);

    // Images are measured from the whole file (they are small); videos only from their first bytes
    if (type.startsWith('image/')) {
      await res.body?.cancel();
      return { kind: 'image', ...(await inspectImage(current)) };
    }
    const chunks = [];
    let read = 0;
    for await (const chunk of res.body) {
      chunks.push(chunk);
      read += chunk.length;
      if (read >= VIDEO_PROBE_BYTES) break;
    }
    await res.body?.cancel().catch(() => {});
    const head = Buffer.concat(chunks);

    if (imageInfo(head)) return { kind: 'image', ...(await inspectImage(current)) };
    const video = videoInfo(head) ?? (type.startsWith('video/') ? { format: type.slice(6).split(/[;+]/)[0] || 'video' } : null);
    if (!video) throw new HttpError(400, 'That link is not an image (PNG, JPEG, GIF, WebP) or a video (MP4, MOV, WebM).');
    if (total && total > MAX_VIDEO_BYTES) throw new HttpError(400, 'The video is larger than 1 GB.');
    const name = decodeURIComponent(new URL(current).pathname.split('/').pop() || '') || `video.${video.format}`;
    return { kind: 'video', url: current, name: name.slice(0, 200), size: total, format: video.format };
  }
  throw new HttpError(400, 'The link redirects too many times.');
}

/** Attached images of a piece, in order. Pure. */
export const attachedImages = (media) => (media ?? []).filter((item) => item?.url && item.kind !== 'video' && item.width && item.height);

/** Attached videos of a piece, in order. Pure. */
export const attachedVideos = (media) => (media ?? []).filter((item) => item?.url && item.kind === 'video');
