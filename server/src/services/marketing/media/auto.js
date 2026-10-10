import { agentActor } from '../../audit/index.js';
import { logger } from '../../../utils/logger.js';
import { contentStore } from '../../../store/contentStore.js';
import { hasVideoScript } from '../video/plan.js';
import { startVideo } from '../video/index.js';
import { drawCard, drawSlides, drawStory, getKit, suggestPhotos } from './index.js';
import { isPixabayConfigured } from './pixabay.js';
import { isCloudflareConfigured } from './cloudflare.js';

/**
 * The media agent: as soon as the content agent has written a piece that passed its review, it makes the
 * piece's pictures or video, so the piece reaches the approval queue ready to publish in one click.
 * Only the free paths (code-drawn images, stock photos and footage, free AI photos when the brand kit's
 * `autoPhotoSource` asks for them, the Google voice); the brand kit's
 * "make media automatically" switch turns it off. Failures are logged, never thrown: the piece is still
 * there to finish by hand.
 *
 *   a script (Reel, Short, YouTube)  → the video; a long YouTube video also gets its thumbnail (the title on a photo)
 *   a carousel                       → its slides
 *   a Story                          → its frames
 *   a post that describes an image   → a card: a stock photo with the headline over it, or the bold style
 */

const ACTOR = agentActor('media-agent');
const IMAGE_SLOT = /image|graphic|photo|thumbnail|slide/i;

/** The opening line of a post, as a card headline. Pure. */
export function cardHeadline(row) {
  const body = row.body ?? {};
  const text = body.hook || body.caption || body.text || body.body || row.title || '';
  const first = String(text).split(/(?<=[.?!])\s|\n/)[0]?.trim() ?? '';
  return shortHeadline(first) || shortHeadline(row.title);
}

/**
 * A headline short enough for a picture (a designed post has 3–12 words): the first sentence, ended at a
 * clause break (a dash, colon, semicolon or comma) when it runs past 80 characters, else at a word. Pure.
 */
export function shortHeadline(text, max = 80) {
  const sentence = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (sentence.length <= max) return sentence;
  // A clause break a little past the limit still beats cutting mid-thought
  const window = sentence.slice(0, max + 16);
  const breakAt = Math.max(...['—', '–', ':', ';', ','].map((mark) => window.lastIndexOf(mark)));
  if (breakAt >= 30) return sentence.slice(0, breakAt).trim();
  return `${sentence.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
}

/** A long YouTube video's thumbnail words: its first title (YouTube shows the title beside it anyway). Pure. */
export function thumbnailHeadline(row) {
  const title = String(row.body?.titles?.[0] || row.title || '').trim();
  return title.length > 70 ? `${title.slice(0, 67).replace(/\s+\S*$/, '')}…` : title;
}

/** Where a long YouTube video's thumbnail goes: its picture slot without one, else a new one. Pure. */
export function thumbnailIndex(row) {
  const media = row.media ?? [];
  if (media.some((item) => item.url && item.kind !== 'video')) return null;
  const slot = media.findIndex((item) => !item.url && /thumbnail/i.test(`${item.type} ${item.description}`));
  return slot >= 0 ? slot : media.length;
}

/** What the media agent would make for a piece: 'video', 'slides', 'story', 'card' or null. Pure. */
export function plannedMedia(row) {
  if (hasVideoScript(row)) return 'video';
  if (row.format === 'carousel' && (row.body?.slides ?? []).length >= 2) return 'slides';
  if (row.format === 'story' && (row.body?.frames ?? []).some((frame) => String(frame?.text ?? '').trim())) return 'story';
  if ((row.media ?? []).some((item) => !item.url && IMAGE_SLOT.test(item.type ?? ''))) return 'card';
  return null;
}

export async function autoMedia(site, contentId) {
  try {
    const { kit } = await getKit(site);
    if (kit.autoMedia === false) return null;
    const row = await contentStore.items.get(site.id, contentId);
    if (!row || row.status !== 'pending_approval') return null;
    const kind = plannedMedia(row);
    // A card with a free AI photo when the brand kit asks for one; any refusal (the day's allowance used up,
    // Cloudflare down) falls back to the stock photo, so a piece never waits on it
    const card = async (input) => {
      if (kit.autoPhotoSource === 'free-ai' && isCloudflareConfigured()) {
        try {
          return await drawCard(site, contentId, { ...input, template: input.template ?? 'poster', photoSource: 'free-ai' }, ACTOR);
        } catch (err) {
          logger.warn(`media agent: free AI photo for ${contentId}: ${err.message}; using a stock photo`);
        }
      }
      const photoId = await firstPhoto(input.index);
      // The brand poster works without a photo too; a thumbnail's photo style falls back to the bold card
      const template = input.template === 'photo' && !photoId ? 'bold' : input.template ?? 'poster';
      return drawCard(site, contentId, { ...input, template, photoId }, ACTOR);
    };
    const firstPhoto = async (index) => (isPixabayConfigured() ? ((await suggestPhotos(site, contentId, { index }).catch(() => ({ photos: [] }))).photos[0]?.id ?? null) : null);
    if (kind === 'video') {
      // The thumbnail first: it is quick, and the video job reads the piece again when it ends
      const index = row.platform === 'youtube' && row.format === 'video' ? thumbnailIndex(row) : null;
      if (index !== null) {
        await card({ index, template: 'photo', heading: thumbnailHeadline(row), body: '' }).catch((err) => logger.warn(`media agent: thumbnail for ${contentId}: ${err.message}`));
      }
      return await startVideo(site, contentId, ACTOR);
    }
    if (kind === 'slides') return await drawSlides(site, contentId, {}, ACTOR);
    if (kind === 'story') return await drawStory(site, contentId, { photoId: await firstPhoto(undefined) }, ACTOR);
    if (kind === 'card') {
      const index = row.media.findIndex((item) => !item.url && IMAGE_SLOT.test(item.type ?? ''));
      // A free AI photo, or the stock photo a person would be offered first (the best tag match for the slot)
      return await card({ index, heading: cardHeadline(row), body: '' });
    }
    return null;
  } catch (err) {
    logger.warn(`media agent: ${site.domain} piece ${contentId}: ${err.message}`);
    return null;
  }
}
