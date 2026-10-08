import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { recordEvent } from '../../audit/index.js';
import { HttpError } from '../../../utils/errors.js';
import { brandKitStore } from '../../../store/brandKitStore.js';
import { setMedia, stripAttachment, mediaPosition } from '../content/index.js';
import { imageInfo } from '../publishing/media.js';
import { readStored, storeBuffer, storeUpload } from '../publishing/uploads.js';
import { CAPTION_STYLES, cleanKit, defaultKit, FONTS, kitWarnings, SARVAM_SPEAKERS, sizeFor, SIZES, VOICE_GENDERS, VOICE_LANGUAGES, VOICE_PROVIDERS } from './kit.js';
import { config } from '../../../config/index.js';
import { downloadPhoto, isPixabayConfigured, searchPhotos } from './pixabay.js';
import { assertBudget, prices, recordSpend } from '../premium/index.js';
import { aiPhoto } from '../premium/fal.js';
import { contentStore } from '../../../store/contentStore.js';
import { specFor } from '../content/platforms.js';
import { stockQueries, subjectFallbacks } from '../video/plan.js';
import { convertToJpeg, renderJpeg } from './render.js';
import { CARD_TEMPLATES, cardHtml, slideHtml, storyHtml } from './templates.js';

/**
 * M8 Media studio: the images the marketing agent draws for a piece, in the site's brand kit.
 *
 *   slides  a carousel's slides, one image each, from the approved slide text
 *   card    one image for a post: the words a person chose (the hook, by default) on a photo, the
 *           primary colour or a light background; or a stock photo on its own
 *
 * Everything is drawn by code (templates.js), so the words and any disclaimer come out exactly as
 * written; no AI is asked to put text in a picture. Drawing is free. A drawn image changes the piece, so
 * an approved piece goes back for approval (`setMedia`).
 */

const FONT_DIR = fileURLToPath(new URL('../../../../assets/fonts/', import.meta.url));
const fontCache = new Map();
const MIME = { jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };

async function fontUri(key) {
  if (!fontCache.has(key)) fontCache.set(key, `data:font/woff2;base64,${(await readFile(FONT_DIR + FONTS[key].file)).toString('base64')}`);
  return fontCache.get(key);
}

const dataUri = (buffer) => {
  const info = imageInfo(buffer);
  return info ? `data:${MIME[info.format]};base64,${buffer.toString('base64')}` : null;
};

export async function assetsFor(kit, photo = null) {
  const logo = kit.logo?.url ? await readStored(kit.logo.url).catch(() => null) : null;
  return {
    fonts: { heading: await fontUri(kit.fonts.heading), body: await fontUri(kit.fonts.body) },
    logo: logo ? dataUri(logo) : null,
    photo: photo ? dataUri(photo) : null,
  };
}

// ---------------------------------------------------------------------------------------------------
// The brand kit

async function kitRow(site) {
  return (await brandKitStore.find({ siteId: site.id }))[0] ?? null;
}

/** The site's kit (the neutral default until one is saved), and what the screen needs to edit it. */
export async function getKit(site) {
  const row = await kitRow(site);
  const base = defaultKit({ ...site, country: site.country ?? config.visibility.country });
  const kit = row ? cleanKit(row.kit, base) : base;
  return {
    kit,
    saved: Boolean(row),
    updatedBy: row?.updatedBy ?? null,
    updatedAt: row?.updatedAt ?? null,
    warnings: kitWarnings(kit),
    fonts: Object.entries(FONTS).map(([id, font]) => ({ id, label: font.label })),
    voices: {
      languages: Object.entries(VOICE_LANGUAGES).map(([id, label]) => ({ id, label })),
      genders: Object.entries(VOICE_GENDERS).map(([id, label]) => ({ id, label })),
      providers: Object.entries(VOICE_PROVIDERS).map(([id, label]) => ({ id, label })),
      sarvamSpeakers: Object.fromEntries(Object.entries(SARVAM_SPEAKERS).map(([gender, names]) => [gender, names.map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1) }))])),
    },
    captionStyles: Object.entries(CAPTION_STYLES).map(([id, label]) => ({ id, label })),
    templates: Object.entries(CARD_TEMPLATES).map(([id, label]) => ({ id, label })),
    pixabay: isPixabayConfigured(),
  };
}

async function writeKit(site, kit, actor, summary) {
  const row = await kitRow(site);
  const by = actor?.username ?? actor?.name ?? null;
  if (row) await brandKitStore.update(site.id, row.id, { kit, updatedBy: by });
  else await brandKitStore.insert({ siteId: site.id, kit, updatedBy: by });
  recordEvent({ actor, siteId: site.id, action: 'marketing.brandkit.save', entityType: 'marketing_brand_kit', entityId: site.id, summary });
  return getKit(site);
}

export async function saveKit(site, input, actor) {
  const { kit: current } = await getKit(site);
  // The logo changes only by an upload (uploadLogo) or by removing it, never to an address typed in
  const { logo, ...rest } = input ?? {};
  return writeKit(site, cleanKit({ ...rest, ...(logo === null ? { logo: null } : {}) }, current), actor, logo === null ? 'Removed the brand kit logo' : 'Saved the brand kit');
}

/** The logo, uploaded from the computer and kept as it is (a PNG keeps its transparency). */
export async function uploadLogo(site, stream, { declaredType, name }, actor) {
  if (!/^image\//i.test(declaredType ?? '')) throw new HttpError(415, 'The logo must be an image (PNG with a transparent background works best).');
  const stored = await storeUpload(stream, { declaredType, name });
  const { kit: current } = await getKit(site);
  return writeKit(site, { ...current, logo: { url: stored.url, width: stored.width, height: stored.height, name: stored.name } }, actor, 'Uploaded a logo for the brand kit');
}

/**
 * A sample card in the kit, as JPEG bytes (nothing stored). `input` previews unsaved changes.
 */
export async function previewKit(site, input = null, { template = 'bold', aspect = '4:5' } = {}) {
  const { kit: saved } = await getKit(site);
  const kit = input ? cleanKit(input, saved) : saved;
  const size = sizeFor(aspect);
  const html = cardHtml({
    kit,
    template: CARD_TEMPLATES[template] ? template : 'bold',
    heading: `This is how ${site.name || site.domain || 'your'} posts will look`,
    body: 'Every image is drawn in these colours and fonts, with your logo and footer line.',
    size,
    assets: await assetsFor(kit),
  });
  return renderJpeg(html, size);
}

// ---------------------------------------------------------------------------------------------------
// Drawing for a piece

const clean = (value, max, label) => {
  const text = String(value ?? '').replace(/\s+\n/g, '\n').trim();
  if (text.length > max) throw new HttpError(400, `${label} is at most ${max} characters on an image.`);
  return text;
};

async function photoFor(photoId) {
  if (!photoId) return null;
  return downloadPhoto(photoId);
}

/** The slides of a carousel, one drawn image each; they become the piece's media. */
export async function drawSlides(site, contentId, { photoId = null } = {}, actor) {
  const { kit } = await getKit(site);
  let count = 0;
  return setMedia(
    site,
    contentId,
    async (row, spec) => {
      const slides = (row.body?.slides ?? []).filter((slide) => slide?.heading || slide?.body);
      if (row.format !== 'carousel' || slides.length < 2) throw new HttpError(409, 'Slides are drawn for a carousel with at least two slides.');
      const size = sizeFor(spec.aspect);
      const photo = await photoFor(photoId);
      const assets = await assetsFor(kit, photo?.buffer);
      const media = [];
      for (const [index, slide] of slides.entries()) {
        const html = slideHtml({ kit, slide: { heading: clean(slide.heading, 200, 'A slide heading'), body: clean(slide.body, 500, 'A slide') }, index, total: slides.length, size, assets: index === 0 ? assets : { ...assets, photo: null } });
        const stored = await storeBuffer(await renderJpeg(html, size), { name: `slide-${index + 1}.jpg`, format: 'jpg', ...size });
        media.push({
          type: 'slide',
          description: slide.heading ?? '',
          aspectRatio: size.aspect,
          altText: [slide.heading, slide.body].filter(Boolean).join('. ').slice(0, 300),
          ...stored,
          drawn: { template: 'slide', index, ...(index === 0 && photo ? { photo: photo.photo.id } : {}) },
          ...(index === 0 && photo ? { credit: { source: 'Pixabay', user: photo.photo.user, pageUrl: photo.photo.pageUrl } } : {}),
        });
      }
      count = media.length;
      return media;
    },
    actor,
    { action: 'marketing.content.visuals', describe: () => ({ summary: `Drew ${count} slides for`, details: { kind: 'slides', count, photo: photoId ?? null } }) },
  );
}

/**
 * A Story's frames, one 9:16 image each, from the approved frame lines; the last carries the call to action
 * and the small print (the disclaimer) exactly as written. They become the piece's media. The sticker
 * (a poll, a question) cannot be added through the platforms' APIs: it is for posting by hand.
 */
export async function drawStory(site, contentId, { photoId = null } = {}, actor) {
  const { kit } = await getKit(site);
  let count = 0;
  return setMedia(
    site,
    contentId,
    async (row) => {
      const frames = (row.body?.frames ?? []).filter((frame) => String(frame?.text ?? '').trim());
      if (row.format !== 'story' || !frames.length) throw new HttpError(409, 'Frames are drawn for a Story with at least one frame of text.');
      const size = sizeFor('9:16');
      const photo = await photoFor(photoId);
      const assets = await assetsFor(kit, photo?.buffer);
      const cta = clean(row.body?.cta, 80, 'The call to action');
      const footnote = clean(row.body?.footnote, 600, 'The small print');
      const media = [];
      for (const [index, frame] of frames.entries()) {
        const html = storyHtml({ kit, frame: { text: clean(frame.text, 160, 'A Story frame') }, index, total: frames.length, cta, footnote, size, assets: index === 0 ? assets : { ...assets, photo: null } });
        const stored = await storeBuffer(await renderJpeg(html, size), { name: `story-${index + 1}.jpg`, format: 'jpg', ...size });
        media.push({
          type: 'story frame',
          description: frame.visual ?? '',
          aspectRatio: '9:16',
          altText: [frame.text, index === frames.length - 1 ? cta : ''].filter(Boolean).join('. ').slice(0, 300),
          ...stored,
          drawn: { template: 'story', index, ...(index === 0 && photo ? { photo: photo.photo.id } : {}) },
          ...(index === 0 && photo ? { credit: { source: 'Pixabay', user: photo.photo.user, pageUrl: photo.photo.pageUrl } } : {}),
        });
      }
      count = media.length;
      return media;
    },
    actor,
    { action: 'marketing.content.visuals', describe: () => ({ summary: `Drew ${count} Story frames for`, details: { kind: 'story', count, photo: photoId ?? null } }) },
  );
}

/**
 * One image for a post at `index` (the first slot without one, by default). `template` is a card
 * template, or `plain` for the stock photo on its own.
 */
export async function drawCard(site, contentId, input = {}, actor) {
  const { kit } = await getKit(site);
  const template = input.template === 'plain' || CARD_TEMPLATES[input.template] ? input.template : 'bold';
  // The photo: a stock one chosen by id (free), or one made by AI for this piece (premium, paid)
  const aiPhotoWanted = input.photoSource === 'ai';
  if ((template === 'plain' || template === 'photo') && !input.photoId && !aiPhotoWanted) throw new HttpError(400, 'Choose a photo first.');
  if (aiPhotoWanted && !['plain', 'photo'].includes(template)) throw new HttpError(400, 'An AI photo goes with "Photo with headline" or "Photo only".');
  const heading = template === 'plain' ? '' : clean(input.heading, 160, 'The headline');
  const body = template === 'plain' ? '' : clean(input.body, 300, 'The text under the headline');
  if (template !== 'plain' && !heading) throw new HttpError(400, 'Write the headline for the image.');
  let made = null;
  let position = null;
  return setMedia(
    site,
    contentId,
    async (row, spec) => {
      const media = row.media ?? [];
      position = mediaPosition(media, input.index);
      const slot = media[position] ?? { type: 'image', description: '', aspectRatio: '', altText: '' };
      const size = sizeFor(SIZES[slot.aspectRatio] ? slot.aspectRatio : slot.type === 'thumbnail' ? '16:9' : spec.aspect);
      let photo;
      if (aiPhotoWanted) {
        // Estimated and checked against the month's budget before fal.ai is asked; recorded once it is made
        const cost = prices().photo;
        await assertBudget(site, cost, 'An AI photo');
        const prompt = slot.description || slot.altText || heading || row.title;
        const buffer = await aiPhoto(prompt, { aspect: size.aspect, setting: kit.setting });
        await recordSpend(site, { contentId, kind: 'photo', provider: 'fal', model: config.media.falImageModel, units: 1, costUsd: cost }, actor);
        const info = imageInfo(buffer);
        photo = { buffer, ai: true, photo: { id: null, user: null, pageUrl: null, tags: '', width: info?.width, height: info?.height } };
      } else photo = await photoFor(input.photoId);
      let stored;
      if (template === 'plain') {
        const info = imageInfo(photo.buffer);
        stored =
          info?.format === 'jpg'
            ? await storeBuffer(photo.buffer, { name: photo.ai ? 'ai-photo.jpg' : `pixabay-${photo.photo.id}.jpg`, format: 'jpg' })
            : await storeBuffer((await convertToJpeg(photo.buffer, { mime: MIME[info?.format] ?? 'image/png', width: info?.width ?? photo.photo.width, height: info?.height ?? photo.photo.height })).buffer, { name: photo.ai ? 'ai-photo.jpg' : `pixabay-${photo.photo.id}.jpg`, format: 'jpg' });
      } else {
        const html = cardHtml({ kit, template, heading, body, size, assets: await assetsFor(kit, photo?.buffer) });
        stored = await storeBuffer(await renderJpeg(html, size), { name: `${template}-card.jpg`, format: 'jpg', ...size });
      }
      made = stored;
      const item = {
        ...stripAttachment(slot),
        aspectRatio: slot.aspectRatio || (template === 'plain' ? '' : size.aspect),
        altText: slot.altText || [heading, body].filter(Boolean).join('. ').slice(0, 300) || photo?.photo.tags || '',
        ...stored,
        drawn: { template, heading, body, ...(photo?.ai ? { photo: 'ai', model: config.media.falImageModel } : photo ? { photo: photo.photo.id } : {}) },
        // An AI photo is marked as such: Meta and YouTube ask for AI-made realistic media to be labelled
        ...(photo?.ai ? { credit: { source: 'AI', model: config.media.falImageModel }, aiGenerated: true } : photo ? { credit: { source: 'Pixabay', user: photo.photo.user, pageUrl: photo.photo.pageUrl } } : {}),
      };
      return position === media.length ? [...media, item] : media.map((entry, i) => (i === position ? item : entry));
    },
    actor,
    {
      action: 'marketing.content.visuals',
      describe: () => ({ summary: `Drew a ${made.width}×${made.height} ${template === 'plain' ? (aiPhotoWanted ? 'AI photo' : 'stock photo') : `${template} card`}${aiPhotoWanted ? ' (AI photo, premium)' : ''} for`, details: { kind: 'card', template, index: position, photo: aiPhotoWanted ? 'ai' : input.photoId ?? null } }),
    },
  );
}

/** The orientation to search for an aspect ratio: tall for 9:16 and 4:5, wide for 16:9 and 1.91:1. Pure. */
export function orientationFor(aspect) {
  const { width, height } = sizeFor(aspect);
  return height > width ? 'vertical' : width > height ? 'horizontal' : 'all';
}

/**
 * Photos ranked best first for a search: those whose Pixabay tags name more of the searched words
 * (Pixabay's own order is popularity). Pure.
 */
/** The share of a search's words a photo's (or clip's) tags name, 0 to 1. Pure. */
export function tagFit(item, query) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!item || !words.length) return 0;
  const tags = String(item.tags ?? '').toLowerCase();
  return words.filter((word) => tags.includes(word)).length / words.length;
}

export function rankPhotos(photos, query) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const score = (photo) => words.filter((word) => photo.tags.toLowerCase().includes(word)).length;
  return [...photos].sort((a, b) => score(b) - score(a));
}

/**
 * Stock photos suggested for a piece's picture, without anyone typing: searched from what the piece says
 * the picture shows (the media slot's description, else its first slide, hook or title), most specific
 * words first, falling back to fewer words and then the site's categories until enough are found.
 * Returns `{ query, orientation, photos }`; `query` is the words used, so a person can refine them.
 */
export async function suggestPhotos(site, contentId, { index } = {}) {
  const row = await contentStore.items.get(site.id, contentId);
  if (!row) throw new HttpError(404, 'Content not found');
  const media = row.media ?? [];
  const position = index === undefined || index === null || index === '' ? media.findIndex((item) => !item.url) : Number(index);
  const slot = media[position] ?? null;
  const body = row.body ?? {};
  const text = [slot?.description, body.slides?.[0]?.heading, body.hook, row.title].find((value) => String(value ?? '').trim());
  const orientation = orientationFor(slot?.aspectRatio || specFor(row.platform, row.format)?.aspect);
  // A search is good when its best photo's tags name most of the searched words, not merely when it
  // finds something ("hereditary conditions check" found electricians); else try the next, broader one
  let best = { query: '', orientation, photos: [], fit: -1 };
  const about = subjectFallbacks([row.title, body.hook, body.caption, body.body, slot?.description, ...(body.slides ?? []).map((slide) => `${slide.heading} ${slide.body}`)].join(' '), site.categories ?? []);
  for (const query of stockQueries(text, about, slot?.search)) {
    const { photos } = await searchPhotos(query, { orientation });
    if (!photos.length) continue;
    const ranked = rankPhotos(photos, query);
    const fit = tagFit(ranked[0], query) + Math.min(photos.length, 6) / 100;
    if (fit > best.fit) best = { query, orientation, photos: ranked, fit };
    if (tagFit(ranked[0], query) >= 0.66 && photos.length >= 4) break;
  }
  const { fit, ...answer } = best;
  return answer;
}

/** Uploads converted for Instagram: a PNG, WebP or GIF is kept as JPEG. */
export const jpegForUploads = (buffer, info) => convertToJpeg(buffer, info);
