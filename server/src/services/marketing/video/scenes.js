import { logger } from '../../../utils/logger.js';
import { config } from '../../../config/index.js';
import { cloudflarePhoto, isCloudflareConfigured } from '../media/cloudflare.js';
import { concreteWords, FALLBACK_SUBJECT, isConcrete, photoSubject, subjectOfText } from '../media/photoPrompt.js';
import { downloadPhoto, searchClips, searchPhotos } from '../media/pixabay.js';
import { convertToJpeg } from '../media/render.js';
import { recordSpend } from '../premium/index.js';
import { imageInfo } from '../publishing/media.js';
import { storeBuffer } from '../publishing/uploads.js';
import { MOTIONS } from './compose.js';

/**
 * What each scene of a video shows, chosen automatically when the video is made (nobody has to check it).
 *
 * Found live (2026-10-09): scenes got stock clips unrelated to their line (a tailor for "veterinary
 * estimate", a bird for "claim"), because a clip was taken when its tags named even one searched word and
 * the searches fell back to the bare category ("dog"). Each scene now gets, in this order:
 *
 *   stock       a Pixabay clip whose tags name most of the scene's own words (`isStrongMatch`)
 *   stockPhoto  a Pixabay photo matching the scene's own words (far more photos than videos), moved slowly
 *   photo       a free AI photo made for that scene's line (Cloudflare, the photographer's brief), moved;
 *               only when the brand kit's photos are "free AI photos" (`autoPhotoSource: 'free-ai'`)
 *   stockPhoto  a Pixabay photo of what the whole piece is about (`pieceSubject`), for a line naming nothing
 *   borrowed    a clip or photo that matched a nearby scene and is unused, else the nearest scene's picture
 *               again (`borrowFromNeighbours`): the same piece, so on topic
 *   backdrop    the brand background, only when the whole piece found nothing; never a loosely matching clip
 *
 * Pixabay allows ~100 calls a minute: photos are searched only for scenes without a clip, the second
 * orientation only when the first found too few, and downloads go one at a time with a retry on 429.
 * A storyboard a person checked was tried and removed on 2026-10-09: the app is meant to run on its own.
 */

// Words that say how a scene is shot or laid out, not what is in it (found live: "two neutral plan cards"
// matched a dandelion clip tagged "two bunches", "plant")
const STOP = new Set([
  'and', 'the', 'with', 'for', 'from', 'into', 'over', 'their', 'your', 'his', 'her', 'its', 'our', 'of', 'at', 'in', 'on', 'to', 'by', 'beside', 'near', 'while',
  'one', 'two', 'three', 'four', 'five', 'neutral', 'blurred', 'printed', 'simple', 'clean', 'generic', 'visible', 'highlighted', 'close', 'top', 'down', 'shot', 'view', 'scene',
  'show', 'shows', 'showing', 'display', 'displays', 'displaying', 'contain', 'contains', 'containing', 'sit', 'sits', 'sitting', 'lie', 'lies', 'lying', 'point', 'points',
  'pointing', 'hold', 'holds', 'holding', 'read', 'reads', 'reading', 'titled', 'labelled', 'labeled', 'text', 'words', 'card', 'cards',
]);
const CANDIDATES = 6;
const PHOTO_CONCURRENCY = 3;

/** The words a search is about (not "the", "two", "displays"…). Pure. */
const keyWords = (query) => String(query ?? '').toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2 && !STOP.has(word));

/**
 * The share of a search's key words a clip's (or photo's) tags name, as whole words ("plan" is not
 * "plant"; a plural counts), 0 to 1. Pure.
 */
export function wordFit(clip, query) {
  const words = keyWords(query);
  if (!words.length) return 0;
  const tags = new Set(String(clip?.tags ?? '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  const named = words.filter((word) => tags.has(word) || tags.has(`${word}s`) || (word.endsWith('s') && tags.has(word.slice(0, -1)))).length;
  return named / words.length;
}

/**
 * Whether stock footage is about the scene: its tags name at least two thirds of the scene's own search
 * words (the one word, for a one-word search). One shared word ("dog") is not enough. Pure.
 */
export function isStrongMatch(clip, query) {
  const words = keyWords(query);
  if (!words.length) return false;
  const fit = wordFit(clip, query);
  return words.length === 1 ? fit === 1 : fit >= 2 / 3;
}

/**
 * Clips ranked best first for a search: those whose tags name more of the searched words (Pixabay's own
 * order is popularity, which put a dentist's chair first for "dog veterinarian"), then the frame's
 * orientation, then length. Pure.
 */
export function rankClips(clips, query, frame) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const vertical = frame.height > frame.width;
  const score = (clip) => {
    const tags = clip.tags.toLowerCase();
    return words.filter((word) => tags.includes(word)).length * 10 + (vertical === clip.height > clip.width ? 3 : 0) + Math.min(clip.seconds, 20) / 20;
  };
  return [...clips].sort((a, b) => score(b) - score(a));
}

/** What a scene's photo shows: the writer's camera prompt, else its filmed line or voiceover cleaned, else `fallback`. Pure. */
export function sceneSubject(scene, fallback = FALLBACK_SUBJECT) {
  if (scene.photo) return scene.photo;
  return [photoSubject(scene.visual), photoSubject(scene.narration)].find(isConcrete) ?? fallback;
}

/**
 * What the whole piece is about, for a scene whose own line names nothing to photograph ("Read exclusions
 * carefully"): the first scene that does ("a dog owner beside their dog"), else what the script is about ("dog insurance" → a happy dog at home, else a calm conversation). Found
 * live: five scenes of one Reel fell back to the generic conversation and got business stock photos. Pure.
 */
export function pieceSubject(plan) {
  for (const scene of plan.scenes) {
    const found = [scene.photo, photoSubject(scene.visual), photoSubject(scene.narration)].find((text) => text && isConcrete(text));
    if (found) return found;
  }
  return subjectOfText([plan.title, ...plan.scenes.map((scene) => scene.narration)].join(' '));
}

const withMatch = (item, query) => ({ ...item, strong: isStrongMatch(item, query), fit: Number(wordFit(item, query).toFixed(2)) });

/** Stock clips a scene could use, best first, each marked strong or not. */
async function clipsFor(scene, frame, search) {
  const seen = new Map();
  for (const query of scene.queries.slice(0, 3)) {
    const found = await search(query).catch((err) => {
      logger.warn(`video scenes: footage search "${query}" failed: ${err.message}`);
      return [];
    });
    for (const clip of found) if (clip.seconds >= 3 && !seen.has(clip.id)) seen.set(clip.id, clip);
  }
  const primary = scene.queries[0] ?? scene.visual ?? '';
  return rankClips([...seen.values()], primary, frame)
    .slice(0, CANDIDATES)
    .map((clip) => withMatch(clip, primary));
}

/**
 * Stock photos a scene could use instead of a clip, best first: searched by the scene's own words and by
 * what its photo should show ("woman beagle home"), or what the piece is about when its line names nothing.
 * `own` marks a photo matching the scene itself.
 */
async function photosFor(scene, frame, photoSearch, fallback) {
  const seen = new Map();
  const orientation = frame.height > frame.width ? 'vertical' : 'horizontal';
  const own = concreteWords(sceneSubject(scene, '')).join(' ');
  const subject = own || concreteWords(fallback).join(' ');
  const queries = [...scene.queries.slice(0, 2), subject].filter(Boolean);
  for (const shape of [orientation, 'all']) {
    if (shape === 'all' && seen.size >= CANDIDATES) break;
    for (const query of queries) {
      const found = await photoSearch(query, { orientation: shape }).catch(() => ({ photos: [] }));
      for (const photo of found.photos ?? []) if (!seen.has(photo.id)) seen.set(photo.id, photo);
    }
  }
  const primary = scene.queries[0] ?? scene.visual ?? '';
  return [...seen.values()]
    .map((photo) => {
      const ownMatch = isStrongMatch(photo, primary) || (own ? isStrongMatch(photo, own) : false);
      return { id: photo.id, tags: photo.tags, strong: ownMatch || (subject ? isStrongMatch(photo, subject) : false), own: ownMatch, fit: Math.max(wordFit(photo, primary), subject ? wordFit(photo, subject) : 0) };
    })
    .sort((a, b) => b.fit - a.fit)
    .slice(0, CANDIDATES);
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const asJpeg = async (bytes) => {
  const info = imageInfo(bytes);
  return info?.format === 'jpg' ? bytes : (await convertToJpeg(bytes, { mime: info?.format === 'png' ? 'image/png' : 'image/webp', width: info?.width, height: info?.height })).buffer;
};

/** A stock photo, downloaded (retried when Pixabay says to slow down) and kept with our media. */
async function stockPhoto(candidate, photoDownload) {
  let bytes;
  for (let attempt = 1; ; attempt += 1) {
    try {
      ({ buffer: bytes } = await photoDownload(candidate.id));
      break;
    } catch (err) {
      if (attempt >= 3 || !/429|slow down/i.test(err.message)) throw err;
      await wait(2000 * attempt);
    }
  }
  const stored = await storeBuffer(await asJpeg(bytes), { name: `pixabay-${candidate.id}.jpg`, format: 'jpg' });
  return { kind: 'stockPhoto', image: { url: stored.url }, photoId: candidate.id };
}

/** A free AI photo for a scene, made at the video's shape, kept with our media and logged ($0). */
async function aiPhoto(site, contentId, scene, frame, kit, subject, actor) {
  const stored = await storeBuffer(await asJpeg(await cloudflarePhoto(subject, { box: frame, setting: kit.setting })), { name: `scene-${scene.index + 1}.jpg`, format: 'jpg' });
  await recordSpend(site, { contentId, kind: 'photo', provider: 'cloudflare', model: config.media.cloudflareImageModel, units: 1, costUsd: 0 }, actor);
  return { kind: 'photo', image: { url: stored.url } };
}

/** Runs `work` over `items`, at most `limit` at a time. */
async function inBatches(items, limit, work) {
  for (let at = 0; at < items.length; at += limit) await Promise.all(items.slice(at, at + limit).map(work));
}

/**
 * What every scene of `plan` shows, in the order described above. Returns one entry per scene:
 * `{ index, pick, clips, motion }`, `pick` being `{ kind: 'stock', clip }`, `{ kind: 'stockPhoto' | 'photo',
 * image: { url } }` or `{ kind: 'backdrop' }`, and `clips` the scene's other matching clips (a long scene
 * shows several). `search`, `photoSearch` and `photoDownload` are the engine's (stubbed in tests).
 */
export async function pickScenes(site, contentId, plan, kit, actor, { search = searchClips, photoSearch = searchPhotos, photoDownload = downloadPhoto } = {}) {
  const used = new Set();
  const fallback = pieceSubject(plan);
  const scenes = [];
  for (const scene of plan.scenes) {
    const clips = await clipsFor(scene, plan.frame, search);
    const strong = clips.find((clip) => clip.strong && !used.has(clip.id));
    if (strong) used.add(strong.id);
    // Photos only for scenes without a matching clip: fewer calls against Pixabay's limit
    const photos = strong ? [] : await photosFor(scene, plan.frame, photoSearch, fallback);
    scenes.push({ index: scene.index, pick: strong ? { kind: 'stock', clip: strong } : null, clips: clips.filter((clip) => clip.strong), photos, motion: MOTIONS[scene.index % MOTIONS.length] });
  }

  // A stock photo for each scene still without a picture, each used once, one download at a time; a photo
  // that will not download gives way to the scene's next one. `ownOnly` first, the piece's subject last.
  const usedPhotos = new Set();
  const withStockPhotos = (ownOnly) =>
    inBatches(scenes.filter((entry) => !entry.pick), 1, async (entry) => {
      const choices = entry.photos.filter((photo) => photo.strong && (!ownOnly || photo.own) && !usedPhotos.has(photo.id)).slice(0, 3);
      for (const photo of choices) {
        usedPhotos.add(photo.id);
        entry.pick = await stockPhoto(photo, photoDownload).catch((err) => {
          logger.warn(`video scenes: scene ${entry.index + 1} stock photo ${photo.id}: ${err.message}`);
          return null;
        });
        if (entry.pick) return;
      }
    });
  await withStockPhotos(true);

  if (kit.autoPhotoSource === 'free-ai' && isCloudflareConfigured()) {
    await inBatches(scenes.filter((entry) => !entry.pick), PHOTO_CONCURRENCY, async (entry) => {
      const scene = plan.scenes.find((item) => item.index === entry.index);
      entry.pick = await aiPhoto(site, contentId, scene, plan.frame, kit, sceneSubject(scene, fallback), actor).catch((err) => {
        logger.warn(`video scenes: scene ${entry.index + 1} AI photo for ${contentId}: ${err.message}`);
        return null;
      });
    });
  }
  // No AI photo (the day's allowance used up, or none set up): a stock photo of what the piece is about
  await withStockPhotos(false);
  await borrowFromNeighbours(scenes, usedPhotos, photoDownload);
  for (const entry of scenes) if (!entry.pick) entry.pick = { kind: 'backdrop' };
  return scenes;
}

/** Other scenes, nearest first (the one before, the one after, then further out). Pure. */
export function nearestFirst(scenes, entry) {
  return scenes.filter((other) => other !== entry).sort((a, b) => Math.abs(a.index - entry.index) - Math.abs(b.index - entry.index) || a.index - b.index);
}

/**
 * A scene that still has nothing gets footage from the same piece rather than the bare brand background
 * (found live, 2026-10-14: a Reel showed only the background for 14 seconds, its line "four quick text cards:
 * valid licence, no intoxication…" naming nothing to film). In order: a clip that matched a nearby scene and
 * is not used, a photo that matched a nearby scene and is not used, then the nearest scene's own picture again
 * (a still moves differently in each scene). Every one matched a scene of this piece, so it is on topic.
 */
async function borrowFromNeighbours(scenes, usedPhotos, photoDownload) {
  const usedClipIds = () => new Set(scenes.flatMap((entry) => (entry.pick?.kind === 'stock' ? [entry.pick.clip.id] : [])));
  for (const entry of scenes.filter((item) => !item.pick)) {
    const near = nearestFirst(scenes, entry);
    const taken = usedClipIds();
    const clip = near.flatMap((other) => other.clips ?? []).find((candidate) => candidate.strong && !taken.has(candidate.id));
    if (clip) {
      entry.pick = { kind: 'stock', clip, borrowed: true };
      continue;
    }
    for (const photo of near.flatMap((other) => (other.photos ?? []).filter((candidate) => candidate.strong && !usedPhotos.has(candidate.id))).slice(0, 3)) {
      usedPhotos.add(photo.id);
      entry.pick = await stockPhoto(photo, photoDownload).catch((err) => {
        logger.warn(`video scenes: scene ${entry.index + 1} borrowed photo ${photo.id}: ${err.message}`);
        return null;
      });
      if (entry.pick) break;
    }
    if (entry.pick) continue;
    // Stills first: the same photo with another camera move reads as a new shot; a clip again is a repeat
    const again = near.find((other) => other.pick?.image) ?? near.find((other) => other.pick?.kind === 'stock');
    if (again) entry.pick = { ...again.pick, borrowed: true };
  }
}
