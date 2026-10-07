import { createHash } from 'node:crypto';
import { logger } from '../../../utils/logger.js';
import { imageInfo } from '../publishing/media.js';
import { readStored, storePdf } from '../publishing/uploads.js';
import { renderPdf } from './render.js';

/**
 * A LinkedIn carousel is posted as a document: LinkedIn shows a PDF as swipeable pages, and that is the
 * format that gets carousel reach there. The PDF is made when the piece is published, from the slide
 * images it has at that moment (drawn or uploaded), so it always matches what was approved.
 */

const MIME = { jpg: 'image/jpeg', png: 'image/png' };
/** LinkedIn takes documents up to 300 pages and 100 MB; a carousel is far below both. */
const MAX_PAGES = 20;

/** Does this post go to LinkedIn as a document? Pure. */
export const wantsDocument = (post) => post.platform === 'linkedin' && post.format === 'carousel';

/** The images a document is made from: attached pictures, in order. Pure. */
export const documentImages = (media) => (media ?? []).filter((item) => item?.url && item.kind !== 'video' && item.kind !== 'document').slice(0, MAX_PAGES);

/**
 * The carousel as a stored PDF `{ url, size, pages }`, or null when it cannot be made (an image that is
 * not one of ours, a picture Chrome cannot read): the post then goes as images, as before.
 */
export async function carouselDocument(post) {
  if (!wantsDocument(post)) return null;
  const items = documentImages(post.media);
  if (items.length < 2) return null;
  try {
    const images = [];
    for (const item of items) {
      const buffer = await readStored(item.url);
      const info = buffer && imageInfo(buffer);
      if (!info || !MIME[info.format]) return null;
      images.push({ buffer, mime: MIME[info.format], width: info.width, height: info.height });
    }
    // The same slides give the same file (named from their links), so a retry reuses it
    const key = createHash('sha256').update(items.map((item) => item.url.split('/').pop()).join('|')).digest('hex').slice(0, 32);
    const pdf = await renderPdf(images, { width: images[0].width, height: images[0].height });
    const stored = await storePdf(pdf, { key, name: `${String(post.title ?? 'carousel').slice(0, 60)}.pdf`, pages: images.length });
    return { url: stored.url, size: stored.size, pages: images.length };
  } catch (err) {
    logger.warn(`LinkedIn document for "${post.title}": ${err.message}; posting the slides as images instead`);
    return null;
  }
}
