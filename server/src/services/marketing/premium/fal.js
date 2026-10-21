import { writeFile } from 'node:fs/promises';
import { config } from '../../../config/index.js';
import { HttpError } from '../../../utils/errors.js';
import { sizeFor } from '../media/kit.js';
import { nearestAspect, photoBrief } from '../media/photoPrompt.js';

/**
 * fal.ai: AI photos and video clips (premium, paid per use). One key reaches many models; the model is a
 * setting (Settings → Marketing → Media), so a better or cheaper one is a setting change, not new code.
 *
 * fal's queue API: POST https://queue.fal.run/{model} → { request_id, status_url, response_url }; the status
 * is polled until COMPLETED, then the response holds the file links (on fal's own media hosts). The
 * result is downloaded at once: fal keeps files for a limited time.
 */

const QUEUE = 'https://queue.fal.run';
const POLL_MS = 2000;
const FAL_HOST = /(^|\.)(fal\.media|fal\.run|fal\.ai|fal-cdn\.[a-z]+)$/;

export const isFalConfigured = () => Boolean(config.media.falApiKey);

/** For tests: wait less between polls. */
let pollMs = POLL_MS;
export const _falPollMs = (ms) => {
  pollMs = ms ?? POLL_MS;
};

async function falFetch(url, { method = 'GET', body = null } = {}) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { authorization: `Key ${config.media.falApiKey}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60_000),
    });
  } catch (err) {
    throw new HttpError(502, `fal.ai did not answer (${err.cause?.code ?? err.name}).`);
  }
  const json = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) throw new HttpError(502, 'fal.ai refused the API key. Check it in Settings → Marketing → Media.');
  if (res.status === 402) throw new HttpError(402, 'fal.ai says the account has no credit left. Add credit at fal.ai.');
  if (!res.ok) throw new HttpError(502, `fal.ai: ${json.detail?.[0]?.msg ?? json.detail ?? json.message ?? `answered ${res.status}`}`);
  return json;
}

/** Runs one model and returns its result, or throws after `timeoutMs`. */
export async function falRun(model, input, { timeoutMs = 6 * 60 * 1000 } = {}) {
  if (!isFalConfigured()) throw new HttpError(409, 'Add the fal.ai API key in Settings → Marketing → Media for AI photos and clips.');
  if (!/^[a-z0-9][a-z0-9._/-]{2,150}$/i.test(String(model))) throw new HttpError(400, 'The fal.ai model id in Settings → Marketing is not valid.');
  const queued = await falFetch(`${QUEUE}/${model}`, { method: 'POST', body: input });
  const statusUrl = queued.status_url ?? `${QUEUE}/${model}/requests/${queued.request_id}/status`;
  const responseUrl = queued.response_url ?? `${QUEUE}/${model}/requests/${queued.request_id}`;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const status = await falFetch(statusUrl);
    if (status.status === 'COMPLETED') break;
    if (status.status && !['IN_QUEUE', 'IN_PROGRESS'].includes(status.status)) throw new HttpError(502, `fal.ai: the request ended as ${status.status}.`);
    if (Date.now() > deadline) throw new HttpError(504, 'fal.ai took too long; nothing was kept.');
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  return falFetch(responseUrl);
}

/** Downloads a file fal made (its own hosts only). */
export async function falDownload(url) {
  const parsed = new URL(String(url ?? ''));
  if (parsed.protocol !== 'https:' || !FAL_HOST.test(parsed.hostname)) throw new HttpError(502, 'fal.ai pointed somewhere unexpected.');
  const res = await fetch(parsed, { signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new HttpError(502, `fal.ai answered ${res.status} for the file.`);
  return Buffer.from(await res.arrayBuffer());
}

/** The words that keep AI pictures usable: no text (ours is drawn on top), no logos, real-looking. */
const PHOTO_STYLE = 'Photorealistic, natural light, authentic and candid, true-to-life colours. No text, no letters, no captions, no logos, no watermarks.';
const CLIP_STYLE = 'Realistic, cinematic, smooth natural motion, true-to-life colours. No text, no captions, no subtitles, no logos, no watermarks.';

/** fal's image_size for an aspect ratio (the card is cropped to its exact size afterwards). Pure. */
export function falImageSize(aspect) {
  return { '9:16': 'portrait_16_9', '4:5': 'portrait_4_3', '4:3': 'landscape_4_3', '16:9': 'landscape_16_9', '1.91:1': 'landscape_16_9' }[aspect] ?? 'square_hd';
}

/** The prompt for a photo or clip: what the piece describes, where the brand is, and the house style. Pure. */
export function falPrompt(description, { setting = '', video = false } = {}) {
  const what = String(description ?? '').replace(/\s+/g, ' ').trim().slice(0, 600);
  return [what.replace(/[.\s]+$/, '') + '.', setting ? `Set in ${setting}.` : '', video ? CLIP_STYLE : PHOTO_STYLE].filter(Boolean).join(' ');
}

/**
 * One AI photo. `subject` is what the camera should see; `box` the shape it is shown in (a poster's photo
 * frame), else the card's aspect. The prompt is the same photographer's brief as the free photos'.
 * Returns the image bytes.
 */
export async function aiPhoto(subject, { aspect = '1:1', box = null, setting = '', people = 'auto' } = {}) {
  const shape = box ?? sizeFor(aspect);
  const result = await falRun(config.media.falImageModel, {
    prompt: photoBrief(subject, { setting, people, width: shape.width, height: shape.height }),
    image_size: falImageSize(box ? nearestAspect(box.width, box.height) : aspect),
    num_images: 1,
    enable_safety_checker: true,
  });
  const url = result.images?.[0]?.url;
  if (!url) throw new HttpError(502, 'fal.ai made no photo.');
  return falDownload(url);
}

/** Clip lengths the video model takes; the shortest that covers the request. Pure. */
export const clipDuration = (seconds) => (seconds <= 4 ? '4s' : seconds <= 6 ? '6s' : '8s');

/**
 * An original instrumental background track (Lyria 2 by default: 30 seconds of 48 kHz WAV, which the mix loops
 * to the video's length). `prompt` from musicPrompt(); vocals are kept out. Returns the audio bytes.
 */
export async function falMusic(prompt, { negative = '' } = {}) {
  const result = await falRun(config.media.falMusicModel, { prompt, ...(negative ? { negative_prompt: negative } : {}) });
  const url = result.audio?.url;
  if (!url) throw new HttpError(502, 'fal.ai made no music.');
  return falDownload(url);
}

/** One AI video clip, written to `file`. Returns `{ file, seconds }`. Silent: the video brings its own sound. */
export async function aiClip(description, file, { aspect = '9:16', seconds = 4, setting = '' } = {}) {
  const duration = clipDuration(seconds);
  const result = await falRun(config.media.falVideoModel, {
    prompt: falPrompt(description, { setting, video: true }),
    aspect_ratio: aspect === '16:9' ? '16:9' : '9:16',
    duration,
    resolution: '1080p',
    generate_audio: false,
    negative_prompt: 'text, captions, subtitles, watermark, logo, distorted faces, extra limbs',
  });
  const url = result.video?.url;
  if (!url) throw new HttpError(502, 'fal.ai made no clip.');
  await writeFile(file, await falDownload(url));
  return { file, seconds: Number.parseInt(duration, 10) };
}
