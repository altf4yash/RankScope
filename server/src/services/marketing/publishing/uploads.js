import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config } from '../../../config/index.js';
import { HttpError } from '../../../utils/errors.js';
import { audioInfo, imageInfo, videoInfo } from './media.js';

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
// A music track for the brand kit's library: a few minutes of MP3 is 3–10 MB
export const MAX_UPLOAD_AUDIO_BYTES = 30 * 1024 * 1024;

const EXTENSIONS = { png: 'png', jpg: 'jpg', gif: 'gif', webp: 'webp', mp4: 'mp4', mov: 'mov', webm: 'webm', pdf: 'pdf', mp3: 'mp3', m4a: 'm4a', wav: 'wav', ogg: 'ogg' };
/** A stored file's name: 32 hex characters and a known extension. Anything else is not ours. */
export const MEDIA_FILE = /^[0-9a-f]{32}\.(png|jpg|gif|webp|mp4|mov|webm|pdf|mp3|m4a|wav|ogg)$/;

export const mediaDir = () => config.media.dir;

/** The address a network or n8n fetches the file from: the public base when set, else this server. */
export const mediaUrl = (file) => `${config.publicBaseUrl || config.n8n.appUrl || `http://localhost:${config.port}`}/api/public/media/${file}`;

/**
 * One of our media links at the server's current public address: a link stored while the app ran on a
 * laptop (http://localhost:5173/…) or under an older domain still works once it is deployed. Links that
 * are not ours are returned as they are.
 */
export function currentMediaUrl(url) {
  const ours = String(url ?? '').match(/\/api\/public\/media\/([0-9a-f]{32}\.(?:png|jpg|gif|webp|mp4|mov|webm))$/);
  return ours ? mediaUrl(ours[1]) : url;
}

/** Whether a link points at this computer or a private network, which the networks' servers cannot reach. Pure. */
export function isPrivateLink(url) {
  let host;
  try {
    host = new URL(String(url)).hostname.toLowerCase();
  } catch {
    return false;
  }
  return /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0|\[?::1\]?$)/.test(host) || host.endsWith('.local') || host.endsWith('.localhost');
}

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
 *
 * `toJpeg` (render.js `convertToJpeg`, passed by the caller so this module needs no browser): a PNG,
 * WebP or GIF is kept as a JPEG of the same picture, because Instagram takes only JPEG.
 */
export async function storeUpload(stream, { declaredType = '', name = null, toJpeg = null } = {}) {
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

    const label = cleanFileName(name) ?? null;
    if (image && image.format !== 'jpg' && toJpeg) {
      const converted = await toJpeg(await readFile(part), { mime: `image/${image.format === 'jpg' ? 'jpeg' : image.format}`, width: image.width, height: image.height }).catch(() => {
        throw new HttpError(415, 'That image could not be converted to JPEG. Save it as JPEG and upload it again.');
      });
      await unlink(part).catch(() => {});
      return storeBuffer(converted.buffer, { name: label && label.replace(/.(png|webp|gif)$/i, '.jpg'), format: 'jpg', width: converted.width, height: converted.height });
    }

    const format = (image ?? clip).format;
    const file = `${id}.${EXTENSIONS[format]}`;
    await rename(part, path.join(dir, file));
    return image
      ? { kind: 'image', url: mediaUrl(file), name: label ?? file, size, format, width: image.width, height: image.height }
      : { kind: 'video', url: mediaUrl(file), name: label ?? file, size, format };
  } catch (err) {
    await unlink(part).catch(() => {});
    // A dropped connection is the person's, not a bug
    if (err instanceof HttpError) throw err;
    if (err.code === 'ERR_STREAM_PREMATURE_CLOSE' || err.code === 'ECONNRESET' || err.code === 'ECONNABORTED') throw new HttpError(400, 'The upload was interrupted. Try again.');
    throw err;
  }
}

/**
 * A music track for the brand kit's library (MP3, M4A, WAV or OGG), identified from its bytes. Returns
 * `{ kind: 'audio', url, name, size, format, file }`; `file` is its path here, for reading its length.
 */
export async function storeAudio(stream, { declaredType = '', name = null } = {}) {
  if (!/^audio\//i.test(declaredType) && declaredType !== 'application/octet-stream') throw new HttpError(415, 'Upload an audio file (MP3, M4A, WAV or OGG).');
  const dir = mediaDir();
  await mkdir(dir, { recursive: true });
  const id = randomBytes(16).toString('hex');
  const part = path.join(dir, `.${id}.part`);
  try {
    await pipeline(stream, byteLimit(MAX_UPLOAD_AUDIO_BYTES), createWriteStream(part, { flags: 'wx' }));
    const { size } = await stat(part);
    if (!size) throw new HttpError(400, 'The file is empty.');
    const audio = audioInfo(await readHead(part, 64 * 1024));
    if (!audio) throw new HttpError(415, 'That file is not an MP3, M4A, WAV or OGG track.');
    const file = `${id}.${EXTENSIONS[audio.format]}`;
    await rename(part, path.join(dir, file));
    return { kind: 'audio', url: mediaUrl(file), name: cleanFileName(name) ?? file, size, format: audio.format, file: path.join(dir, file) };
  } catch (err) {
    await unlink(part).catch(() => {});
    if (err instanceof HttpError) throw err;
    if (err.code === 'ERR_STREAM_PREMATURE_CLOSE' || err.code === 'ECONNRESET' || err.code === 'ECONNABORTED') throw new HttpError(400, 'The upload was interrupted. Try again.');
    throw err;
  }
}

/**
 * Stores an image this server made (a drawn slide, a converted upload, a downloaded stock photo). The
 * caller knows what it is; the bytes are still checked to be that image.
 */
export async function storeBuffer(buffer, { name = null, format, width, height }) {
  const info = imageInfo(buffer);
  if (!info || info.format !== format) throw new HttpError(500, `The stored image is not a ${format}.`);
  const dir = mediaDir();
  await mkdir(dir, { recursive: true });
  const file = `${randomBytes(16).toString('hex')}.${EXTENSIONS[format]}`;
  await writeFile(path.join(dir, file), buffer, { flag: 'wx' });
  return { kind: 'image', url: mediaUrl(file), name: cleanFileName(name) ?? file, size: buffer.length, format, width: width ?? info.width, height: height ?? info.height };
}

/**
 * Keeps a video this server made (the video engine's finished MP4): checked to be an MP4, then moved into
 * the media folder under a random name. `file` must be on the same disk (the engine works in MEDIA_DIR).
 */
export async function storeVideoFile(file, { name = null, width = null, height = null, seconds = null } = {}) {
  const head = await readHead(file, 64 * 1024);
  if (videoInfo(head)?.format !== 'mp4') throw new HttpError(500, 'The finished video is not an MP4.');
  const { size } = await stat(file);
  const stored = `${randomBytes(16).toString('hex')}.mp4`;
  await rename(file, path.join(mediaDir(), stored));
  return { kind: 'video', url: mediaUrl(stored), name: cleanFileName(name) ?? stored, size, format: 'mp4', width, height, seconds };
}

/**
 * Keeps a PDF this server made (a LinkedIn carousel's slides). `key` (32 hex) names it: the same slides give
 * the same file, so publishing again reuses it rather than writing another.
 */
export async function storePdf(buffer, { key, name = null, pages = null }) {
  if (!/^[0-9a-f]{32}$/.test(key ?? '')) throw new HttpError(500, 'A stored PDF needs a 32-hex key.');
  if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') throw new HttpError(500, 'The made document is not a PDF.');
  const dir = mediaDir();
  await mkdir(dir, { recursive: true });
  const file = `${key}.pdf`;
  await writeFile(path.join(dir, file), buffer, { flag: 'wx' }).catch((err) => {
    if (err.code !== 'EEXIST') throw err;
  });
  return { kind: 'document', url: mediaUrl(file), name: cleanFileName(name) ?? file, size: buffer.length, format: 'pdf', pages };
}

/** The bytes of one of our stored files, from its public link; null when the link is not ours. */
export async function readStored(url) {
  const file = await mediaFile(String(url ?? '').split('/').pop());
  return file ? readFile(file) : null;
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
