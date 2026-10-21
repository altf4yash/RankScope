import { config } from '../../../config/index.js';
import { mediaSpendStore } from '../../../store/mediaSpendStore.js';
import { HttpError } from '../../../utils/errors.js';
import { getKit } from '../media/index.js';
import { isElevenConfigured } from './eleven.js';
import { isFalConfigured } from './fal.js';
import { isSarvamConfigured } from './sarvam.js';
import { cloudflareAccounts, freePhotosPerDay, isCloudflareConfigured } from '../media/cloudflare.js';

/**
 * Premium media: what it costs, and each site's monthly budget for it (the brand kit's
 * `premiumMonthlyUsd`; 0, the default, means premium is off). Every paid call is estimated and checked
 * against what is left this month before it is made, and recorded after (marketing_media_spend).
 *
 * The prices are the providers' list prices, rounded up: the providers bill the account, this is the
 * app's own guard against a surprise.
 */

const PHOTO_USD = { 'fal-ai/bytedance/seedream/v5/lite/text-to-image': 0.035, 'fal-ai/nano-banana': 0.04, 'fal-ai/imagen4/preview/ultra': 0.06, 'fal-ai/nano-banana-pro': 0.15 };

/** One AI-designed image's price with a model (an unknown model is priced at Nano Banana Pro's, the dearer). Pure. */
export const designPrice = (model) => PHOTO_USD[model] ?? 0.15;
const CLIP_USD_PER_SECOND = { 'fal-ai/veo3.1/fast': 0.15, 'fal-ai/veo3.1': 0.4 };

/** What each premium item is expected to cost. Pure apart from the models chosen in settings. */
export function prices() {
  return {
    photo: PHOTO_USD[config.media.falImageModel] ?? 0.06,
    clipPerSecond: CLIP_USD_PER_SECOND[config.media.falVideoModel] ?? 0.2,
    voicePerThousandChars: 0.15,
    // Sarvam Bulbul v3: ₹30 per 10,000 characters, about $0.036 per thousand, rounded up
    sarvamPerThousandChars: 0.04,
    musicPerMinute: 0.15,
    // fal.ai Lyria 2: $0.10 for its 30-second track, looped under a longer video
    falMusicPerTrack: 0.1,
  };
}

/** The price per thousand characters of the brand kit's voice: free for Google. Pure. */
export const voicePrice = (provider, price = prices()) => (provider === 'elevenlabs' ? price.voicePerThousandChars : provider === 'sarvam' ? price.sarvamPerThousandChars : 0);

/** The estimate for one video's premium parts. Pure. */
export function estimateVideo({ hookSeconds = 0, musicSeconds = 0, falMusic = false, voiceCharacters = 0 }, price = prices()) {
  const clip = hookSeconds * price.clipPerSecond;
  // ElevenLabs is priced by the minute it composes; fal's Lyria by its one 30-second track, looped
  const music = (musicSeconds ? (Math.max(10, musicSeconds) / 60) * price.musicPerMinute : 0) + (falMusic ? price.falMusicPerTrack : 0);
  const voice = (voiceCharacters / 1000) * price.voicePerThousandChars;
  return Number((clip + music + voice).toFixed(4));
}

const monthStart = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();

/** This month's premium spend for a site, in dollars. */
export async function spentThisMonth(site, now = new Date()) {
  const rows = await mediaSpendStore.find({ siteId: site.id }, { range: { field: 'createdAt', from: monthStart(now) } });
  return Number(rows.reduce((sum, row) => sum + (Number(row.costUsd) || 0), 0).toFixed(4));
}

/**
 * Free AI photos made today across every site: Cloudflare's allowance (10,000 neurons, about 40 photos) is
 * per account and resets at 00:00 UTC. Counted from the photos we logged, so it is close, not exact.
 */
export async function freePhotosToday(now = new Date()) {
  const midnight = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
  return (await mediaSpendStore.find({ provider: 'cloudflare' }, { range: { field: 'createdAt', from: midnight } })).length;
}

/** Whether premium can be used, and how much is left, for the screen. */
export async function premiumStatus(site) {
  const { kit } = await getKit(site);
  const budget = Number(kit.premiumMonthlyUsd) || 0;
  const spent = await spentThisMonth(site);
  return {
    fal: isFalConfigured(),
    elevenlabs: isElevenConfigured(),
    sarvam: isSarvamConfigured(),
    // Free AI photos (no budget needed): Cloudflare Workers AI
    cloudflare: isCloudflareConfigured(),
    cloudflareToday: isCloudflareConfigured() ? await freePhotosToday() : null,
    // The main account, plus the backup when one is set (each about 40 photos a day with klein 4B, 7 with 9B)
    cloudflareAccounts: cloudflareAccounts().length,
    // About how many a day all of them make with the chosen model (null: not measured for that model)
    cloudflarePerDay: freePhotosPerDay() == null ? null : freePhotosPerDay() * Math.max(1, cloudflareAccounts().length),
    budgetUsd: budget,
    spentUsd: spent,
    remainingUsd: Math.max(0, Number((budget - spent).toFixed(4))),
    prices: prices(),
    models: { photo: config.media.falImageModel, clip: config.media.falVideoModel, freePhoto: config.media.cloudflareImageModel },
  };
}

/** Throws HttpError(402) with the reason when `estimateUsd` does not fit what is left this month. */
export async function assertBudget(site, estimateUsd, what) {
  const status = await premiumStatus(site);
  if (!status.budgetUsd) throw new HttpError(402, `${what} is a paid premium option: set a monthly premium budget in the brand kit first.`);
  if (estimateUsd > status.remainingUsd) {
    throw new HttpError(402, `${what} would cost about $${estimateUsd.toFixed(2)}, more than the $${status.remainingUsd.toFixed(2)} left of this month's premium budget.`);
  }
  return status;
}

/** Records one paid call. */
export async function recordSpend(site, { contentId = null, kind, provider, model = null, units = null, costUsd }, actor) {
  return mediaSpendStore.insert({ siteId: site.id, contentId, kind, provider, model, units, costUsd: Number(Number(costUsd).toFixed(4)), createdBy: actor?.username ?? actor?.name ?? null });
}
