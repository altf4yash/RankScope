import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, open, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config } from '../../../config/index.js';
import { HttpError } from '../../../utils/errors.js';
import { imageInfo, videoInfo } from './media.js';

/**
 * Images and videos uploaded from a person's computer (a Short on the laptop, a designed card).
 *
 * The networks fetch media by URL (Instagram, Facebook) and n8n downloads it (YouTube, LinkedIn), so an
 * upload is kept on this server and served at `/api/public/media/<name>`: public on purpose, with a
 * random 128-bit name nobody can guess or list. Only images and videos are kept, identified from their
 * bytes, never from what the browser claims.
 */

export const MAX_UPLOAD_IMAGE_BYTES = 15 * 1024 * 1024;
export const MAX_UPLOAD_VIDEO_BYTES = 1024 * 1024 * 1024;

const EXTENSIONS = { png: 'png', jpg: 'jpg', gif: 'gif', webp: 'webp', mp4: 'mp4', mov: 'mov', webm: 'webm' };
/** A stored file's name: 32 hex characters and a known extension. Anything else is not ours. */
export const MEDIA_FILE = /^[0-9a-f]{32}\.(png|jpg|gif|webp|mp4|mov|webm)$/;

export const mediaDir = () => config.media.dir;

/** The address a network or n8n fetches the file from: the public base when set, else this server. */
export const mediaUrl = (file) => `${config.publicBaseUrl || config.n8n.appUrl || `http://localhost:${config.port}`}/api/public/media/${file}`;

/** A file name from the browser, kept only as a label. Pure. */
export function cleanFileName(raw) {
  let name = String(raw ?? '');
  try {
    name = decodeURIComponent(name);
  } catch {
    // keep it as sent
  }
  return name.replace(/[\\/]/g, '_').replace(/[^\p{L}\p{N} ._()-]/gu, '').trim().slice(0, 200) || null;
}

/** Counts what passes through and stops at `max` bytes, so an oversized upload is never kept. */
function byteLimit(max) {
  let seen = 0;
  return new Transform({
    transform(chunk, _encoding, done) {
      seen += chunk.length;
      if (seen > max) return done(new HttpError(413, `The file is larger than ${Math.round(max / 1048576)} MB.`));
      done(null, chunk);
    },
  });
}

async function readHead(file, bytes) {
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * Stores an upload streamed in `stream`. `declaredType` (the request's Content-Type) only chooses the size
 * limit; what the file is comes from its bytes. Returns what a media item holds:
 * `{ kind, url, name, size, format, width?, height? }`.
 */
export async function storeUpload(stream, { declaredType = '', name = null } = {}) {
  const video = /^video\//i.test(declaredType);
  if (!video && !/^image\//i.test(declaredType)) throw new HttpError(415, 'Upload an image (JPEG, PNG, GIF, WebP) or a video (MP4, MOV, WebM).');
  const max = video ? MAX_UPLOAD_VIDEO_BYTES : MAX_UPLOAD_IMAGE_BYTES;

  const dir = mediaDir();
  await mkdir(dir, { recursive: true });
  const id = randomBytes(16).toString('hex');
  const part = path.join(dir, `.${id}.part`);
  try {
    await pipeline(stream, byteLimit(max), createWriteStream(part, { flags: 'wx' }));
    const { size } = await stat(part);
    if (!size) throw new HttpError(400, 'The file is empty.');

    // An image is measured from the whole file (it is small); a video is identified from its first bytes
    const head = await readHead(part, video ? 64 * 1024 : Math.min(size, MAX_UPLOAD_IMAGE_BYTES));
    const image = imageInfo(head);
    const clip = image ? null : videoInfo(head);
    if (!image && !clip) throw new HttpError(415, 'That file is not an image (JPEG, PNG, GIF, WebP) or a video (MP4, MOV, WebM).');
    if (image && (!image.width || !image.height)) throw new HttpError(415, 'That image could not be measured. Save it again as JPEG or PNG.');
    if (image && size > MAX_UPLOAD_IMAGE_BYTES) throw new HttpError(413, 'Images can be at most 15 MB.');

    const format = (image ?? clip).format;
    const file = `${id}.${EXTENSIONS[format]}`;
    await rename(part, path.join(dir, file));
    const label = cleanFileName(name) ?? file;
    return image
      ? { kind: 'image', url: mediaUrl(file), name: label, size, format, width: image.width, height: image.height }
      : { kind: 'video', url: mediaUrl(file), name: label, size, format };
  } catch (err) {
    await unlink(part).catch(() => {});
    // A dropped connection is the person's, not a bug
    if (err instanceof HttpError) throw err;
    if (err.code === 'ERR_STREAM_PREMATURE_CLOSE' || err.code === 'ECONNRESET' || err.code === 'ECONNABORTED') throw new HttpError(400, 'The upload was interrupted. Try again.');
    throw err;
  }
}

/** The stored file for a public request, or null when the name is not one of ours or it is gone. */
export async function mediaFile(file) {
  if (!MEDIA_FILE.test(String(file ?? ''))) return null;
  const full = path.join(mediaDir(), file);
  try {
    return (await stat(full)).isFile() ? full : null;
  } catch {
    return null;
  }
}
