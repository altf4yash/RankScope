import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { recordEvent } from '../../audit/index.js';
import { HttpError } from '../../../utils/errors.js';
import { brandKitStore } from '../../../store/brandKitStore.js';
import { setMedia, stripAttachment, mediaPosition } from '../content/index.js';
import { imageInfo } from '../publishing/media.js';
import { readStored, storeAudio, storeBuffer, storeUpload } from '../publishing/uploads.js';
import { mediaSeconds } from '../video/ffmpeg.js';
import { MUSIC_MOODS, MUSIC_SOURCES } from '../video/music.js';
import { CAPTION_STYLES, VIDEO_STYLES, MUSIC_MAX, PHOTO_SOURCES, cleanKit, defaultKit, FONTS, TYPE_STYLES, kitWarnings, PLACES, SARVAM_SPEAKERS, sizeFor, SIZES, voiceBlocker, VOICE_GENDERS, VOICE_LANGUAGES, VOICE_PROVIDERS } from './kit.js';
import { config } from '../../../config/index.js';
import { downloadPhoto, isPixabayConfigured, searchPhotos } from './pixabay.js';
import { assertBudget, freePhotosToday, prices, recordSpend } from '../premium/index.js';
import { aiPhoto, isFalConfigured } from '../premium/fal.js';
import { isElevenConfigured } from '../premium/eleven.js';
import { isSarvamConfigured } from '../premium/sarvam.js';
import { loadServiceAccount } from '../../google/auth.js';
import { cloudflarePhoto, isCloudflareConfigured } from './cloudflare.js';
import { contentStore } from '../../../store/contentStore.js';
import { specFor } from '../content/platforms.js';
import { stockQueries, subjectFallbacks } from '../video/plan.js';
import { convertToJpeg, renderJpeg } from './render.js';
import { CARD_TEMPLATES, cardHtml, posterPhotoSize, slideHtml, storyHtml } from './templates.js';
import { isConcrete, photoSubject, subjectOfText } from './photoPrompt.js';
import { designHistory, designImage, isDesignReady, pieceText, pieceTheme } from './designed.js';
import { designLessonsFor, freshNotes } from './lessons.js';

/**
 * The shape an AI-designed image is made in: tall 4:5 whenever the format takes it (it fills a phone's feed,
 * where a 1.91:1 image shows at half the height), else the format's own. Pure.
 */
export function designAspect(aspect) {
  const options = String(aspect ?? '').split(/\s*or\s*/).map((option) => option.trim());
  return options.includes('4:5') ? '4:5' : aspect;
}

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
    fonts: { heading: await fontUri(kit.fonts.heading), body: await fontUri(kit.fonts.body), serif: await fontUri(TYPE_STYLES.serif), rounded: await fontUri(TYPE_STYLES.rounded) },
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
    videoStyles: Object.entries(VIDEO_STYLES).map(([id, label]) => ({ id, label })),
    photoSources: Object.entries(PHOTO_SOURCES).map(([id, label]) => ({ id, label })),
    places: PLACES,
    musicMoods: Object.entries(MUSIC_MOODS).map(([id, label]) => ({ id, label })),
    musicSources: Object.entries(MUSIC_SOURCES).map(([id, label]) => ({ id, label })),
    musicMax: MUSIC_MAX,
    templates: Object.entries(CARD_TEMPLATES).map(([id, label]) => ({ id, label })),
    pixabay: isPixabayConfigured(),
    cloudflare: isCloudflareConfigured(),
    // AI-designed posts need fal.ai and a model that can read the result back (the word check)
    fal: isFalConfigured(),
    designReady: isDesignReady(),
    // Which video voices can speak now, and why the chosen one cannot (videos skip it until then)
    voiceServices: voiceServices(),
    voiceBlocked: voiceBlocker(kit, voiceServices()),
  };
}

/** The video voices that are set up: Google (the service account), Sarvam and ElevenLabs (their keys). */
export const voiceServices = () => ({ google: Boolean(loadServiceAccount()), sarvam: isSarvamConfigured(), elevenlabs: isElevenConfigured() });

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
  const { logo, music, ...rest } = input ?? {};
  // Likewise the music library: a save may rename, re-tag or remove tracks, never add one (uploadMusic does)
  const library = Array.isArray(music) ? keepUploaded(music, current.music ?? []) : undefined;
  return writeKit(site, cleanKit({ ...rest, ...(library ? { music: library } : {}), ...(logo === null ? { logo: null } : {}) }, current), actor, logo === null ? 'Removed the brand kit logo' : 'Saved the brand kit');
}

/** The edited tracks that were uploaded to this kit, with what a person may change on them. Pure. */
export function keepUploaded(edited, current) {
  const known = new Map(current.map((track) => [track.url, track]));
  return edited
    .filter((track) => known.has(track?.url))
    .map((track) => ({ ...known.get(track.url), name: track.name, mood: track.mood, source: track.source, licenceUrl: track.licenceUrl }));
}

/**
 * A music track for the library, uploaded from the computer: stored, measured with ffmpeg (which also
 * proves it plays), and added with a mood. Free to use on every video afterwards.
 */
export async function uploadMusic(site, stream, { declaredType, name, mood = 'warm', source = '', licenceUrl = '' }, actor) {
  const { kit: current } = await getKit(site);
  if ((current.music ?? []).length >= MUSIC_MAX) throw new HttpError(409, `The music library holds at most ${MUSIC_MAX} tracks. Remove one first.`);
  const stored = await storeAudio(stream, { declaredType, name });
  const probe = await mediaSeconds(stored.file);
  if (probe && !probe.audio) throw new HttpError(415, 'That file has no sound ffmpeg can play.');
  const track = { url: stored.url, name: String(stored.name ?? '').replace(/\.(mp3|m4a|wav|ogg)$/i, ''), mood, seconds: probe?.seconds ?? null, source, licenceUrl };
  const kit = cleanKit({ music: [...(current.music ?? []), track] }, current);
  return writeKit(site, kit, actor, `Added "${track.name}" to the music library`);
}

/** The logo, uploaded from the computer and kept as it is (a PNG keeps its transparency). */
export async function uploadLogo(site, stream, { declaredType, name }, actor) {
  if (!/^image\//i.test(declaredType ?? '')) throw new HttpError(415, 'The logo must be an image (PNG with a transparent background works best).');
  const stored = await storeUpload(stream, { declaredType, name });
  const { kit: current } = await getKit(site);
  return writeKit(site, { ...current, logo: { url: stored.url, width: stored.width, height: stored.height, name: stored.name } }, actor, 'Uploaded a logo for the brand kit');
}

/**
 * The logo and colours read from the brand's website (the assistant's Brand kit card), once a person applied
 * them. Fills only what is unset: a kit with a logo keeps it, and a colour someone changed from the neutral
 * default stays. The logo is downloaded under the SSRF guard and stored like an upload (an SVG or ICO is
 * drawn to a transparent PNG first), so `cleanKit` keeps it as one of our own files.
 *
 * @param {{ logoUrl?: string, logoSvg?: string, colors?: object }} input
 */
export async function applyKitFromWebsite(site, { logoUrl = null, logoSvg = null, colors = {} } = {}, actor) {
  const { downloadLogo, logoKind, logoPage, svgRatio } = await import('../../assistant/brandAssets.js');
  const { renderPng } = await import('./render.js');
  const { kit: current } = await getKit(site);
  const neutral = defaultKit({ ...site, country: site.country ?? config.visibility.country }).colors;
  const changed = [];

  let logo = current.logo ?? null;
  if (!logo && (logoUrl || logoSvg)) {
    const bytes = logoSvg ? Buffer.from(String(logoSvg)) : await downloadLogo(logoUrl);
    const kind = logoKind(bytes);
    if (!kind) throw new HttpError(415, 'The logo on the website is not an image this app can use. Upload one on Brand → Brand kit.');
    let stored;
    if (['png', 'jpg', 'gif', 'webp'].includes(kind)) {
      stored = await storeBuffer(bytes, { name: `logo-from-website.${kind}`, format: kind });
    } else {
      // Drawn in the crawler's Chrome from a data URI (the renderer loads nothing else), transparent around it
      const ratio = kind === 'svg' ? Math.min(6, Math.max(1 / 3, svgRatio(bytes.toString('utf8')))) : 1;
      const width = ratio >= 1 ? 600 : Math.round(600 * ratio);
      const height = ratio >= 1 ? Math.round(600 / ratio) : 600;
      const mime = kind === 'svg' ? 'image/svg+xml' : 'image/x-icon';
      const png = await renderPng(logoPage(`data:${mime};base64,${bytes.toString('base64')}`), { width, height, transparent: true });
      stored = await storeBuffer(png, { name: 'logo-from-website.png', format: 'png', width, height });
    }
    logo = { url: stored.url, width: stored.width, height: stored.height, name: stored.name };
    changed.push('the logo');
  }

  const nextColors = { ...current.colors };
  for (const [key, value] of Object.entries(colors ?? {})) {
    if (!(key in nextColors) || !value) continue;
    // Only a colour still at the neutral default is replaced
    if (String(nextColors[key]).toLowerCase() !== String(neutral[key]).toLowerCase()) continue;
    nextColors[key] = value;
    changed.push(`the ${key} colour`);
  }
  if (!changed.length) return { changed, kit: current };
  const saved = await writeKit(site, cleanKit({ colors: nextColors, logo }, { ...current, logo }), actor, `Set ${changed.join(', ')} from the website`);
  return { changed, kit: saved.kit };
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
    heading: `This is how ${site.name || site.domain || 'your'} posts *will look*`,
    body: 'Every image is drawn in these colours and fonts, with your logo and footer line.',
    badge: template === 'poster' ? 'Your sticker here' : '',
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

/** How many kept designs a piece holds (newest first); the oldest drop off the list, their files stay. */
export const DESIGN_OPTIONS_MAX = 40;

/**
 * Keeps one paid AI design on the piece to choose from later, passed or not (the user, 2026-10-21: "we paid for
 * this", a design the check refused must not be thrown away, and regenerating v2 or v3 must not lose them). The
 * branded image and the bare artwork are stored; the option goes first in `designOptions`. Patch-only, so it never
 * overwrites what setMedia writes.
 */
export async function keepDesignOption(site, contentId, design, slot) {
  const [stored, raw] = await Promise.all([
    storeBuffer(design.buffer, { name: 'design-option.jpg', format: 'jpg' }),
    design.raw ? storeBuffer(design.raw, { name: 'design-artwork.jpg', format: 'jpg' }) : null,
  ]);
  const row = await contentStore.items.get(site.id, contentId);
  if (!row) return null;
  const option = {
    id: randomUUID(),
    url: stored.url,
    width: stored.width,
    height: stored.height,
    rawUrl: raw?.url ?? null,
    model: design.model,
    costUsd: design.costUsd,
    passed: Boolean(design.passed),
    // No hard defect (its problems are notes for the approver): what the screen offers first
    usable: design.usable ?? Boolean(design.passed),
    problems: design.problems ?? [],
    format: design.format ?? null,
    // The design memory (lessons.js): what was asked for and what it was meant to say
    brief: design.brief ?? null,
    story: design.story ?? '',
    labels: design.labels ?? [],
    heading: slot.heading ?? '',
    body: slot.body ?? '',
    slot: { kind: slot.kind, index: slot.index },
    version: row.version ?? 1,
    at: new Date().toISOString(),
  };
  await contentStore.items.update(site.id, contentId, { designOptions: [option, ...(row.designOptions ?? [])].slice(0, DESIGN_OPTIONS_MAX) });
  return option;
}

/**
 * Puts a kept design on the piece in place of the picture it was made for (a card's slot or a carousel slide).
 * Through setMedia, so an approved piece goes back for approval and the change is audited.
 */
export async function useDesignOption(site, contentId, { optionId } = {}, actor) {
  let chosen = null;
  return setMedia(
    site,
    contentId,
    async (row) => {
      chosen = (row.designOptions ?? []).find((option) => option.id === optionId);
      if (!chosen) throw new HttpError(404, 'That design is not one of the designs made for this piece.');
      const media = row.media ?? [];
      const slide = chosen.slot?.kind === 'slide';
      if (slide && row.format !== 'carousel') throw new HttpError(409, 'That design is a carousel slide, and this piece is no longer a carousel.');
      const position = slide ? Math.min(Number(chosen.slot.index) || 0, media.length) : mediaPosition(media, chosen.slot?.index);
      const current = media[position] ?? { type: slide ? 'slide' : 'image', description: chosen.heading, aspectRatio: '', altText: '' };
      const item = {
        ...stripAttachment(current),
        type: slide ? 'slide' : current.type,
        aspectRatio: current.aspectRatio || (chosen.width > chosen.height ? '16:9' : chosen.width === chosen.height ? '1:1' : '4:5'),
        altText: current.altText || [chosen.heading, chosen.body].filter(Boolean).join('. ').slice(0, 300),
        kind: 'image',
        url: chosen.url,
        name: 'designed-card.jpg',
        format: 'jpg',
        width: chosen.width,
        height: chosen.height,
        drawn: { template: 'designed', heading: chosen.heading, body: chosen.body, photo: 'ai', model: chosen.model, checked: chosen.passed, format: chosen.format, option: chosen.id, ...(chosen.brief ? { brief: chosen.brief } : {}), ...(chosen.story ? { story: chosen.story } : {}), ...(chosen.labels?.length ? { labels: chosen.labels } : {}), ...(chosen.problems?.length ? { notes: chosen.problems } : {}), ...(slide ? { index: position } : {}) },
        credit: { source: 'AI', model: chosen.model },
        aiGenerated: true,
      };
      return position === media.length ? [...media, item] : media.map((entry, i) => (i === position ? item : entry));
    },
    actor,
    {
      action: 'marketing.content.visuals',
      describe: () => ({ summary: `Chose a kept AI design${chosen?.passed ? '' : ' (one the check had refused)'} for`, details: { kind: 'design-option', option: chosen?.id, passed: chosen?.passed ?? null, problems: chosen?.problems ?? [] } }),
    },
  );
}

/** What this brand's earlier designs teach the art director (designHistory), leaving out the piece being drawn. */
export async function historyFor(site, contentId) {
  const [rows, lessons] = await Promise.all([
    contentStore.items.find({ siteId: site.id }, { fields: ['id', 'media', 'status', 'approvalStatus', 'updatedAt'] }),
    designLessonsFor(site),
  ]);
  const history = designHistory(rows.filter((row) => row.id !== contentId));
  // The weekly lessons (lessons.js) win over the plain approved list once they have examples: they rank by real results
  const best = (lessons?.best ?? []).filter((entry) => entry.contentId !== contentId);
  return { recent: history.recent, liked: best.length ? best : history.liked, avoid: lessons?.avoid ?? [], leading: lessons?.formats ?? [], market: freshNotes(lessons?.market), references: (lessons?.references ?? []).map(({ name, format, recipe }) => ({ name, format, recipe })) };
}

/** The slides of a carousel, one drawn image each; they become the piece's media. */
export async function drawSlides(site, contentId, { photoId = null, designed = false } = {}, actor) {
  const { kit } = await getKit(site);
  let count = 0;
  let designedCount = 0;
  let designing = designed;
  const notes = [];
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
      const history = designing ? await historyFor(site, contentId) : null;
      // The first designed slide chooses the format; the others keep it, so the carousel belongs together
      let keep = '';
      // Two slides in a row with real defects: the rest are drawn by code rather than paid for again
      let defectsInRow = 0;
      for (const [index, slide] of slides.entries()) {
        const heading = clean(slide.heading, 200, 'A slide heading');
        const body = clean(slide.body, 500, 'A slide');
        // AI-designed (premium): the artwork and the heading by AI, checked word by word; the body on a panel by
        // code, exactly as approved. A slide whose design fails is drawn by code, so the carousel is never short
        let designedSlide = null;
        if (designing) {
          try {
            designedSlide = await designImage(site, contentId, { kit, assets: { ...assets, photo: null }, heading, body, counter: `${index + 1}/${slides.length}`, theme: pieceTheme(row), post: pieceText(row), direction: row.brief?.theme ?? '', blend: row.brief?.blend ?? '', subject: (index > 0 && slide.visual) || subjectOfText(`${row.title ?? ''} ${heading}`), size, ...history, keep, onDrawn: (design) => keepDesignOption(site, contentId, design, { kind: 'slide', index, heading, body }) }, actor);
            keep ||= designedSlide.format;
            defectsInRow = 0;
          } catch (err) {
            notes.push(`slide ${index + 1}: ${err.message.replace(/\.$/, '')}`);
            // No budget left, or no key: the other slides would fail the same way
            if ([402, 409].includes(err.status)) designing = false;
            if (err.status === 422 && ++defectsInRow >= 2) {
              designing = false;
              notes.push('the remaining slides are drawn by code, to stop paying for drawings with defects');
            }
          }
        }
        const buffer = designedSlide?.buffer ?? (await renderJpeg(slideHtml({ kit, slide: { heading, body }, index, total: slides.length, size, assets: index === 0 ? assets : { ...assets, photo: null } }), size));
        const stored = await storeBuffer(buffer, { name: `slide-${index + 1}.jpg`, format: 'jpg', ...size });
        if (designedSlide) designedCount += 1;
        media.push({
          type: 'slide',
          description: slide.heading ?? '',
          aspectRatio: size.aspect,
          altText: [slide.heading, slide.body].filter(Boolean).join('. ').slice(0, 300),
          ...stored,
          ...(designedSlide
            ? { drawn: { template: 'designed', index, model: designedSlide.model, checked: true, format: designedSlide.format, lettering: designedSlide.lettering ?? 'ai', ...(designedSlide.notes?.length ? { notes: designedSlide.notes } : {}), ...(designedSlide.labels?.length ? { labels: designedSlide.labels } : {}), ...(designedSlide.brief ? { brief: designedSlide.brief } : {}) }, credit: { source: 'AI', model: designedSlide.model }, aiGenerated: true }
            : {
                drawn: { template: 'slide', index, ...(index === 0 && photo ? { photo: photo.photo.id } : {}) },
                ...(index === 0 && photo ? { credit: { source: 'Pixabay', user: photo.photo.user, pageUrl: photo.photo.pageUrl } } : {}),
              }),
        });
      }
      count = media.length;
      return media;
    },
    actor,
    {
      action: 'marketing.content.visuals',
      describe: () => ({ summary: `Drew ${count} slides${designed ? ` (${designedCount} AI-designed)` : ''} for`, details: { kind: 'slides', count, photo: photoId ?? null, ...(designed ? { designed: designedCount, notes } : {}) } }),
    },
  ).then((result) => (designed ? { ...result, designed: designedCount, notes } : result));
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
/**
 * What an AI photo of a slot shows: what the person typed, else the writer's photo prompt, else the first
 * of the description, alt text, headline and title that names something a camera can point at, else a
 * what the piece itself is about (a slot briefed as a graphic of ideas has nothing to photograph). Pure.
 */
export function photoSubjectFor(slot, heading, row, typed = '') {
  const own = String(typed ?? '').replace(/\s+/g, ' ').trim();
  if (own) return own;
  if (slot?.photo) return slot.photo;
  const candidates = [photoSubject(slot?.description), photoSubject(slot?.altText), photoSubject(heading), photoSubject(row?.title)];
  return candidates.find(isConcrete) ?? subjectOfText(`${row?.title ?? ''} ${row?.text ?? ''}`);
}

/** The shape an AI photo is shown in: the poster's photo frame, else the whole card. Pure. */
export const photoBoxFor = (template, kit, size) => (template === 'poster' ? posterPhotoSize(kit, size) : { width: size.width, height: size.height });

/** A stored AI option's link, or an HttpError: only our own media files can be used. */
function storedOption(url) {
  const link = String(url ?? '');
  if (!/\/api\/public\/media\/[0-9a-f]{32}\.(jpg|png)$/.test(link)) throw new HttpError(400, 'That is not one of the photo options made for this piece.');
  return link;
}

const OPTIONS_MAX = 3;

/**
 * Free AI photos for one picture slot (Cloudflare, within the daily allowance), stored and returned for a
 * person to pick (`drawCard` with `aiPhotoUrl`). One by default (`count` up to 3): each uses some of the
 * account's daily allowance, so the screen makes another only when the last one is not right, keeping
 * the earlier ones to choose from. The piece is not changed.
 */
export async function aiPhotoOptions(site, contentId, input = {}, actor) {
  const { kit } = await getKit(site);
  const template = input.template === 'plain' || CARD_TEMPLATES[input.template] ? input.template : 'poster';
  if (!['plain', 'photo', 'poster'].includes(template)) throw new HttpError(400, 'AI photos go with "Brand poster", "Photo with headline" or "Photo only".');
  const count = Math.min(OPTIONS_MAX, Math.max(1, Number.parseInt(input.count, 10) || 1));
  const row = await contentStore.items.get(site.id, contentId);
  if (!row) throw new HttpError(404, 'Content not found');
  const spec = specFor(row.platform, row.format);
  const media = row.media ?? [];
  const slot = media[mediaPosition(media, input.index)] ?? { type: 'image', description: '', aspectRatio: '', altText: '' };
  const size = sizeFor(SIZES[slot.aspectRatio] ? slot.aspectRatio : slot.type === 'thumbnail' ? '16:9' : spec?.aspect);
  const typed = clean(input.subject, 300, 'What the photo shows');
  const subject = photoSubjectFor(slot, String(input.heading ?? '').trim(), row, typed);
  const box = photoBoxFor(template, kit, size);

  const made = await Promise.allSettled(Array.from({ length: count }, () => cloudflarePhoto(subject, { aspect: size.aspect, box, setting: kit.setting, people: typed ? 'allow' : 'auto' })));
  const options = [];
  for (const result of made) {
    if (result.status !== 'fulfilled') continue;
    const info = imageInfo(result.value);
    const buffer = info?.format === 'jpg' ? result.value : (await convertToJpeg(result.value, { mime: MIME[info?.format] ?? 'image/png', width: info?.width, height: info?.height })).buffer;
    const stored = await storeBuffer(buffer, { name: 'ai-photo-option.jpg', format: 'jpg' });
    await recordSpend(site, { contentId, kind: 'photo', provider: 'cloudflare', model: config.media.cloudflareImageModel, units: 1, costUsd: 0 }, actor);
    options.push({ url: stored.url, width: stored.width, height: stored.height });
  }
  // Nothing made: the reason from the first refusal (the day's allowance, the token)
  if (!options.length) throw made.find((result) => result.status === 'rejected')?.reason ?? new HttpError(502, 'Cloudflare made no photo.');
  return { options, subject, model: config.media.cloudflareImageModel, today: await freePhotosToday() };
}

export async function drawCard(site, contentId, input = {}, actor) {
  const { kit } = await getKit(site);
  const template = input.template === 'plain' || CARD_TEMPLATES[input.template] ? input.template : 'bold';
  // The photo: a stock one chosen by id (free), or one made by AI for this piece: free through Cloudflare
  // ('free-ai', within its daily allowance) or premium through fal.ai ('ai', paid)
  // A free AI option already made and picked (`aiPhotoUrl`, one of our stored files) counts as a free AI photo
  const chosen = input.aiPhotoUrl ? storedOption(input.aiPhotoUrl) : null;
  const freeAi = input.photoSource === 'free-ai' || Boolean(chosen);
  const aiPhotoWanted = input.photoSource === 'ai' || freeAi;
  if ((template === 'plain' || template === 'photo') && !input.photoId && !aiPhotoWanted) throw new HttpError(400, 'Choose a photo first.');
  if (aiPhotoWanted && !['plain', 'photo', 'poster'].includes(template)) throw new HttpError(400, 'An AI photo goes with "Brand poster", "Photo with headline" or "Photo only".');
  const heading = template === 'plain' ? '' : clean(input.heading, 160, 'The headline');
  const body = template === 'plain' ? '' : clean(input.body, 300, 'The text under the headline');
  // The poster's sticker ("DM PAWS for a quote"): short, on the photo's corner
  const badge = template === 'poster' ? clean(input.badge, 40, 'The sticker') : '';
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
      const size = sizeFor(SIZES[slot.aspectRatio] ? slot.aspectRatio : slot.type === 'thumbnail' ? '16:9' : template === 'designed' ? designAspect(spec.aspect) : spec.aspect);
      if (template === 'designed') {
        // The whole design by AI, its words checked, the logo and footer stamped by code (designed.js)
        const typed = clean(input.subject, 300, 'What the picture shows');
        const designed = await designImage(site, contentId, { kit, assets: await assetsFor(kit), heading, sub: body, subject: photoSubjectFor(slot, heading, row, typed), theme: pieceTheme(row), post: pieceText(row), direction: row.brief?.theme ?? '', blend: row.brief?.blend ?? '', size, ...(await historyFor(site, contentId)), onDrawn: (design) => keepDesignOption(site, contentId, design, { kind: 'card', index: position, heading, body }) }, actor);
        made = await storeBuffer(designed.buffer, { name: 'designed-card.jpg', format: 'jpg', ...size });
        const item = {
          ...stripAttachment(slot),
          aspectRatio: slot.aspectRatio || size.aspect,
          altText: slot.altText || [heading, body].filter(Boolean).join('. ').slice(0, 300),
          ...made,
          drawn: { template, heading, body, photo: 'ai', model: designed.model, checked: true, format: designed.format, lettering: designed.lettering ?? 'ai', ...(designed.notes?.length ? { notes: designed.notes } : {}), ...(designed.labels?.length ? { labels: designed.labels } : {}), ...(designed.story ? { story: designed.story } : {}), ...(designed.brief ? { brief: designed.brief } : {}) },
          credit: { source: 'AI', model: designed.model },
          aiGenerated: true,
        };
        return position === media.length ? [...media, item] : media.map((entry, i) => (i === position ? item : entry));
      }
      let photo;
      if (chosen) {
        // One of the free AI options made for this piece, picked by a person (already made and logged)
        const buffer = await readStored(chosen);
        if (!buffer) throw new HttpError(410, 'That photo option is gone. Make the options again.');
        const info = imageInfo(buffer);
        photo = { buffer, ai: true, photo: { id: null, user: null, pageUrl: null, tags: '', width: info?.width, height: info?.height } };
      } else if (aiPhotoWanted) {
        // What the camera should see, made at the shape it is shown in (the poster's photo frame)
        const typed = clean(input.subject, 300, 'What the photo shows');
        const prompt = photoSubjectFor(slot, heading, row, typed);
        const people = typed ? 'allow' : 'auto';
        const box = photoBoxFor(template, kit, size);
        let buffer;
        if (freeAi) {
          buffer = await cloudflarePhoto(prompt, { aspect: size.aspect, box, setting: kit.setting, people });
          // Free, but logged: what was made, and with which model
          await recordSpend(site, { contentId, kind: 'photo', provider: 'cloudflare', model: config.media.cloudflareImageModel, units: 1, costUsd: 0 }, actor);
        } else {
          // Estimated and checked against the month's budget before fal.ai is asked; recorded once it is made
          const cost = prices().photo;
          await assertBudget(site, cost, 'An AI photo');
          buffer = await aiPhoto(prompt, { aspect: size.aspect, box, setting: kit.setting, people });
          await recordSpend(site, { contentId, kind: 'photo', provider: 'fal', model: config.media.falImageModel, units: 1, costUsd: cost }, actor);
        }
        const info = imageInfo(buffer);
        photo = { buffer, ai: true, photo: { id: null, user: null, pageUrl: null, tags: '', width: info?.width, height: info?.height } };
      } else photo = await photoFor(input.photoId);
      const aiModel = freeAi ? config.media.cloudflareImageModel : config.media.falImageModel;
      let stored;
      if (template === 'plain') {
        const info = imageInfo(photo.buffer);
        stored =
          info?.format === 'jpg'
            ? await storeBuffer(photo.buffer, { name: photo.ai ? 'ai-photo.jpg' : `pixabay-${photo.photo.id}.jpg`, format: 'jpg' })
            : await storeBuffer((await convertToJpeg(photo.buffer, { mime: MIME[info?.format] ?? 'image/png', width: info?.width ?? photo.photo.width, height: info?.height ?? photo.photo.height })).buffer, { name: photo.ai ? 'ai-photo.jpg' : `pixabay-${photo.photo.id}.jpg`, format: 'jpg' });
      } else {
        const html = cardHtml({ kit, template, heading, body, badge, size, assets: await assetsFor(kit, photo?.buffer) });
        stored = await storeBuffer(await renderJpeg(html, size), { name: `${template}-card.jpg`, format: 'jpg', ...size });
      }
      made = stored;
      const item = {
        ...stripAttachment(slot),
        aspectRatio: slot.aspectRatio || (template === 'plain' ? '' : size.aspect),
        altText: slot.altText || [heading, body].filter(Boolean).join('. ').slice(0, 300) || photo?.photo.tags || '',
        ...stored,
        drawn: { template, heading, body, ...(badge ? { badge } : {}), ...(photo?.ai ? { photo: 'ai', model: aiModel } : photo ? { photo: photo.photo.id } : {}) },
        // An AI photo is marked as such: Meta and YouTube ask for AI-made realistic media to be labelled
        ...(photo?.ai ? { credit: { source: 'AI', model: aiModel }, aiGenerated: true } : photo ? { credit: { source: 'Pixabay', user: photo.photo.user, pageUrl: photo.photo.pageUrl } } : {}),
      };
      return position === media.length ? [...media, item] : media.map((entry, i) => (i === position ? item : entry));
    },
    actor,
    {
      action: 'marketing.content.visuals',
      describe: () => ({ summary: `Drew a ${made.width}×${made.height} ${template === 'designed' ? 'AI-designed card (premium, checked)' : template === 'plain' ? (aiPhotoWanted ? 'AI photo' : 'stock photo') : `${template} card`}${aiPhotoWanted ? (freeAi ? ' (free AI photo)' : ' (AI photo, premium)') : ''} for`, details: { kind: 'card', template, index: position, photo: aiPhotoWanted ? (freeAi ? 'free-ai' : 'ai') : input.photoId ?? null } }),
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
