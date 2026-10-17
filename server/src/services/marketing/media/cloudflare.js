import { randomInt } from 'node:crypto';
import { config } from '../../../config/index.js';
import { HttpError } from '../../../utils/errors.js';
import { sizeFor } from './kit.js';
import { NEGATIVE_PROMPT, photoBrief } from './photoPrompt.js';

/**
 * Free AI photos through Cloudflare Workers AI (an official API, so no site is driven by a bot).
 *
 * The free plan gives 10,000 "neurons" a day; FLUX.2 [klein] 4B, the default model, costs about
 * $0.000287 per 512×512 tile of output, so a photo is roughly 150–300 neurons: some 30–60 photos a day
 * for nothing. Past the allowance Cloudflare refuses until 00:00 UTC (05:30 in India); nothing is ever
 * charged on the free plan.
 *
 *   POST https://api.cloudflare.com/client/v4/accounts/{account}/ai/run/{model}
 *   FLUX.2 models take multipart form data (prompt, width, height: 256–1920, seed); FLUX.1 [schnell]
 *   JSON with the prompt and steps only (1024×1024); Leonardo's models JSON with the size, steps and a
 *   negative prompt. The answer is JSON ({ result: { image: base64 } }) or the image itself.
 *
 * The prompt is a photographer's brief (photoPrompt.js), made at the shape the photo is shown in.
 */

const API = 'https://api.cloudflare.com/client/v4/accounts';
const MODEL = /^@cf\/[a-z0-9][a-z0-9._/-]{2,120}$/i;

/**
 * The Cloudflare accounts to make photos with, in order: the main one, then the backup (used only when the
 * main one's daily allowance is used up). Each `{ label, accountId, token }`; only those with both set.
 */
export function cloudflareAccounts() {
  return [
    { label: 'main', accountId: config.media.cloudflareAccountId, token: config.media.cloudflareApiToken },
    { label: 'backup', accountId: config.media.cloudflareAccountId2, token: config.media.cloudflareApiToken2 },
  ].filter((account) => account.accountId && account.token);
}

export const isCloudflareConfigured = () => cloudflareAccounts().length > 0;

/**
 * About how many photos one account's free allowance makes a day with a model, from our own runs (null when
 * we have not measured it). Pure.
 *
 * FLUX.2 [klein] 9B is priced per megapixel, not per tile: 1,364 neurons for the first, 182 for each after,
 * so a 1280px photo is about 1,420 (2026-10-16). Side by side with the same seed it drew no malformed
 * anatomy where 4B did, at a third of the time. FLUX.2 [dev] (per tile per step) and Leonardo Lucid Origin
 * make about 2 a day and looked no better than 9B, so they are not offered.
 */
export function freePhotosPerDay(model = config.media.cloudflareImageModel) {
  if (/flux-2-klein-4b/i.test(model)) return 40;
  if (/flux-2-klein-9b/i.test(model)) return 7;
  if (/leonardo\/phoenix/i.test(model)) return 4;
  return null;
}

// An account whose allowance ran out is skipped until Cloudflare resets it at 00:00 UTC (05:30 in India),
// so each later photo that day does not first spend a refused call on it
const spentUntil = new Map(); // account id -> ms
const nextUtcMidnight = (now = Date.now()) => {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1);
};

/** For tests: forget which accounts ran out today. */
export const _resetCloudflareAccounts = () => spentUntil.clear();

/**
 * The size to ask for: the shape the photo is shown in (a card's aspect, or `box`, a poster's photo
 * frame), its longer side 1280px, in multiples of 16 within 256–1920. Pure.
 */
export function cloudflareSize(aspect, box = null) {
  const { width, height } = box ?? sizeFor(aspect);
  const scale = 1280 / Math.max(width, height);
  const fit = (value) => Math.min(1920, Math.max(256, Math.round((value * scale) / 16) * 16));
  return { width: fit(width), height: fit(height) };
}

/** The request for a model: how it wants its inputs. Pure. */
export function cloudflareRequest(model, prompt, { width, height }, { seed = null } = {}) {
  if (/flux-2/i.test(model)) {
    const form = new FormData();
    form.append('prompt', prompt);
    form.append('width', String(width));
    form.append('height', String(height));
    if (seed != null) form.append('seed', String(seed));
    return { body: form, headers: {} };
  }
  const json = (input) => ({ body: JSON.stringify(input), headers: { 'content-type': 'application/json' } });
  // FLUX.1 [schnell] refuses any field but prompt and steps (8, its most); it draws 1024×1024
  if (/flux-1-schnell/i.test(model)) return json({ prompt, steps: 8 });
  if (/leonardo\//i.test(model)) return json({ prompt, width, height, num_steps: 25, negative_prompt: NEGATIVE_PROMPT, ...(seed != null ? { seed } : {}) });
  return json({ prompt, width, height, ...(seed != null ? { seed } : {}) });
}

/** Cloudflare's reason in words, for the screen. Pure. */
export function cloudflareError(status, json) {
  const first = json?.errors?.[0] ?? {};
  const message = String(first.message ?? json?.message ?? '').trim();
  if (status === 401 || status === 403 || first.code === 10000) {
    return new HttpError(502, 'Cloudflare refused the API token or account ID. Check both in Settings → Marketing → Media (the token needs the Workers AI permission).');
  }
  if (status === 429 || /neuron|daily free|free allocation|quota/i.test(message)) {
    return new HttpError(429, "Today's free Cloudflare AI allowance is used up. It resets at 05:30 India time; use a stock photo until then.");
  }
  if (/nsfw|safety|flagged/i.test(message)) return new HttpError(422, 'Cloudflare would not draw that picture. Reword what the picture shows and try again.');
  return new HttpError(502, `Cloudflare: ${message || `answered ${status}`}`);
}

/**
 * One AI photo. `subject` is what the camera should see (a slot's photo prompt, or a cleaned
 * description); `box` the shape it is shown in. `model` overrides the setting (the comparison script).
 * Returns the image bytes (JPEG or PNG).
 */
export async function cloudflarePhoto(subject, { aspect = '1:1', box = null, setting = '', people = 'auto', model = config.media.cloudflareImageModel, seed = randomInt(1, 2 ** 31 - 1) } = {}) {
  const accounts = cloudflareAccounts();
  if (!accounts.length) throw new HttpError(409, 'Add the Cloudflare account ID and API token in Settings → Marketing → Media for free AI photos.');
  if (!MODEL.test(String(model))) throw new HttpError(400, 'The Cloudflare photo model in Settings → Marketing → Media is not valid.');
  for (const account of accounts) {
    if (!/^[a-f0-9]{32}$/.test(account.accountId)) throw new HttpError(400, `The Cloudflare ${account.label === 'backup' ? 'backup ' : ''}account ID in Settings → Marketing → Media is not valid.`);
  }

  const size = cloudflareSize(aspect, box);
  const prompt = photoBrief(subject, { setting, people, ...size });
  // The main account, then the backup when the main one's allowance is used up today
  const usable = accounts.filter((account) => (spentUntil.get(account.accountId) ?? 0) <= Date.now());
  let refusal = null;
  for (const account of usable.length ? usable : accounts) {
    try {
      return await runPhoto(account, model, prompt, size, seed);
    } catch (err) {
      if (err.status !== 429) throw err;
      spentUntil.set(account.accountId, nextUtcMidnight());
      refusal = err;
    }
  }
  throw refusal ?? new HttpError(429, "Today's free Cloudflare AI allowance is used up. It resets at 05:30 India time; use a stock photo until then.");
}

/** One photo from one account. Throws the account's refusal in words (a used-up allowance as status 429). */
async function runPhoto(account, model, prompt, size, seed) {
  const { body, headers } = cloudflareRequest(model, prompt, size, { seed });
  let res;
  try {
    res = await fetch(`${API}/${account.accountId}/ai/run/${model}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${account.token}`, ...headers },
      body,
      signal: AbortSignal.timeout(120_000),
    });
  } catch (err) {
    throw new HttpError(502, `Cloudflare did not answer (${err.cause?.code ?? err.name}).`);
  }
  const type = res.headers.get('content-type') ?? '';
  if (res.ok && type.startsWith('image/')) return Buffer.from(await res.arrayBuffer());
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.success === false) throw cloudflareError(res.status, json);
  const image = json.result?.image;
  if (typeof image !== 'string' || !image) throw new HttpError(502, 'Cloudflare made no photo.');
  return Buffer.from(image.replace(/^data:image\/\w+;base64,/, ''), 'base64');
}
