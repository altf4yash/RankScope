import { agentActor, recordEvent } from '../../audit/index.js';
import { logger } from '../../../utils/logger.js';
import { contentStore } from '../../../store/contentStore.js';
import { marketingStore } from '../../../store/marketingStore.js';
import { hasVideoScript } from '../video/plan.js';
import { startVideo, videoJob } from '../video/index.js';
import { drawCard, drawSlides, drawStory, getKit, suggestPhotos } from './index.js';
import { isPixabayConfigured } from './pixabay.js';
import { isCloudflareConfigured } from './cloudflare.js';
import { isDesignReady } from './designed.js';

/**
 * The media agent: as soon as the content agent has written a piece that passed its review, it makes the
 * piece's pictures or video, so the piece reaches the approval queue ready to publish in one click.
 * The free paths (code-drawn images, stock photos and footage, free AI photos when the brand kit's
 * `autoPhotoSource` asks for them, the kit's voice when it can speak, else captions only), and the one premium
 * path the kit can choose: AI-designed posts and carousels (`autoPhotoSource: 'designed'`, within the monthly
 * budget, every word checked, falling back to the free paths); the brand kit's
 * "make media automatically" switch turns it off. Failures are never thrown: each attempt is recorded on
 * the piece (`mediaAgent`, shown with its media), and the scheduler's `media` task retries what a restart
 * or a passing failure left undone (`catchUpMedia`). The piece can always be finished by hand.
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

/**
 * A short line for under a designed card's headline ("Pet insurance for happier, healthier tomorrows." on the agency
 * posts), taken from the piece's own approved copy, never written here: the first sentence of 25–90 characters
 * after the headline's that has no hashtag, link or list mark and is no part of a required disclaimer. '' when none
 * fits. Pure.
 */
export function cardSubline(row, { heading = cardHeadline(row), disclaimers = [] } = {}) {
  const body = row?.body ?? {};
  const text = String(body.caption || body.text || body.body || '');
  const norm = (value) => String(value ?? '').toLowerCase().replace(/\s+/g, ' ').replace(/[“”"‘’'…]/g, '').trim();
  const head = norm(heading).replace(/\.+$/, '');
  const fine = norm(disclaimers.join(' '));
  return (
    text
      .split(/(?<=[.?!])\s+|\n+/)
      .map((sentence) => sentence.replace(/\s+/g, ' ').trim())
      .find((sentence) => {
        const plain = norm(sentence);
        return (
          sentence.length >= 25 &&
          sentence.length <= 90 &&
          /^[\p{L}\p{N}]/u.test(sentence) &&
          !/[#@]|https?:|www\./i.test(sentence) &&
          !(head && (plain.includes(head) || head.includes(plain.replace(/[.?!]+$/, '')))) &&
          !(fine && fine.includes(plain.replace(/[.?!]+$/, '')))
        );
      }) ?? ''
  );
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

/** Whether a piece already has what the media agent would make for it. Pure. */
export function hasPlannedMedia(row, kind = plannedMedia(row)) {
  const made = (row.media ?? []).filter((item) => item.url);
  if (kind === 'video') return made.some((item) => item.kind === 'video');
  if (kind === 'slides' || kind === 'story') return made.length > 0;
  // A card is planned only while an image slot is still empty
  return kind !== 'card';
}

const MINUTE = 60_000;
const BOOT_AT = Date.now();
/** How often the media agent tries one piece before leaving it to a person. */
export const MAX_ATTEMPTS = 3;

/**
 * Whether the scheduler should (re)try a piece's media: it waits for approval without the media the agent
 * makes, and the agent never tried (written before it existed, or a restart lost the job), its job was lost
 * mid-way (still "working" after 45 minutes), or it failed fewer than MAX_ATTEMPTS times, the last over an
 * hour ago. A piece the agent finished is left alone: a person removed what it made. Pure.
 */
export function mediaDue(row, { now = Date.now(), running = false, bootAt = 0 } = {}) {
  if (row.status !== 'pending_approval' || running) return false;
  const kind = plannedMedia(row);
  if (!kind || hasPlannedMedia(row, kind)) return false;
  const state = row.mediaAgent;
  if (!state?.status) return true;
  const at = Date.parse(state.at) || 0;
  const age = now - at;
  // Jobs live in memory: one marked before this server started died with the last one
  if (state.status === 'working') return at < bootAt || age > 45 * MINUTE;
  if (state.status === 'failed') return (state.attempts ?? 1) < MAX_ATTEMPTS && age > 60 * MINUTE;
  return false;
}

const WORDS = { video: 'the video', slides: 'the slides', story: 'the Story frames', card: 'the picture' };

/** Records the agent's attempt on the piece (shown with its media), and a failure in the audit trail. */
async function mark(site, contentId, state) {
  const at = new Date().toISOString();
  await contentStore.items.update(site.id, contentId, { mediaAgent: { ...state, at } }).catch((err) => logger.warn(`media agent: ${contentId}: ${err.message}`));
  if (state.status === 'failed') {
    recordEvent({
      actor: ACTOR,
      siteId: site.id,
      action: 'marketing.media.auto',
      entityType: 'marketing_content',
      entityId: contentId,
      summary: `Could not make ${WORDS[state.kind] ?? 'the media'}: ${state.note}`,
      details: { kind: state.kind, attempts: state.attempts },
    });
  }
}

export async function autoMedia(site, contentId) {
  let state = null;
  try {
    const { kit } = await getKit(site);
    if (kit.autoMedia === false) return null;
    const row = await contentStore.items.get(site.id, contentId);
    if (!row || row.status !== 'pending_approval') return null;
    const kind = plannedMedia(row);
    if (!kind) return null;
    state = { status: 'working', kind, note: null, attempts: (row.mediaAgent?.attempts ?? 0) + 1 };
    await mark(site, contentId, state);
    const notes = [];
    // A card with a free AI photo when the brand kit asks for one; any refusal (the day's allowance used up,
    // Cloudflare down) falls back to the stock photo, so a piece never waits on it
    const card = async (input) => {
      // An AI-designed post when the brand kit asks for one (premium, checked word by word); one that fails its
      // checks, or no budget left, falls back to the free AI photo and then the stock photo
      if (kit.autoPhotoSource === 'designed' && isDesignReady() && input.template !== 'photo') {
        try {
          // A line under the headline from the piece's own copy, as on the agency posts (never a disclaimer)
          const disclaimers = (await marketingStore.getProfile(site.id).catch(() => null))?.compliance?.disclaimers ?? [];
          return await drawCard(site, contentId, { ...input, body: input.body || cardSubline(row, { heading: input.heading, disclaimers }), template: 'designed' }, ACTOR);
        } catch (err) {
          logger.warn(`media agent: AI design for ${contentId}: ${err.message}; using the brand poster`);
          notes.push(`No AI design (${err.message.replace(/\.$/, '')}), so the brand poster was used`);
        }
      }
      if (['free-ai', 'designed'].includes(kit.autoPhotoSource) && isCloudflareConfigured()) {
        try {
          return await drawCard(site, contentId, { ...input, template: input.template ?? 'poster', photoSource: 'free-ai' }, ACTOR);
        } catch (err) {
          logger.warn(`media agent: free AI photo for ${contentId}: ${err.message}; using a stock photo`);
          notes.push(`No free AI photo (${err.message.replace(/\.$/, '')}), so a stock photo was used`);
        }
      }
      const photoId = await firstPhoto(input.index);
      // The brand poster works without a photo too; a thumbnail's photo style falls back to the bold card
      const template = (photo) => (input.template === 'photo' && !photo ? 'bold' : input.template ?? 'poster');
      try {
        return await drawCard(site, contentId, { ...input, template: template(photoId), photoId }, ACTOR);
      } catch (err) {
        // Found live: Pixabay refused the download (429) while a video was searching it at the same time
        if (!photoId) throw err;
        notes.push(`The stock photo would not download (${err.message.replace(/\.$/, '')}), so it was drawn without one`);
        return drawCard(site, contentId, { ...input, template: template(null), photoId: null }, ACTOR);
      }
    };
    const firstPhoto = async (index) => (isPixabayConfigured() ? ((await suggestPhotos(site, contentId, { index }).catch(() => ({ photos: [] }))).photos[0]?.id ?? null) : null);
    if (kind === 'video') {
      // The thumbnail first: it is quick, and the video job reads the piece again when it ends
      const index = row.platform === 'youtube' && row.format === 'video' ? thumbnailIndex(row) : null;
      if (index !== null) {
        await card({ index, template: 'photo', heading: thumbnailHeadline(row), body: '' }).catch((err) => logger.warn(`media agent: thumbnail for ${contentId}: ${err.message}`));
      }
      // The video renders in the background: its outcome is recorded when it ends
      const started = state;
      return await startVideo(site, contentId, ACTOR, {
        onFinish: (job) =>
          mark(site, contentId, job.status === 'done'
            ? { ...started, status: 'done', note: job.voiceSkipped ? `Made without a voice: ${job.voiceSkipped}` : null }
            // A person pressed Stop: not a failure, and the media task does not make it again
            : job.status === 'stopped'
              ? { ...started, status: 'stopped', note: 'Stopped by a person' }
              : { ...started, status: 'failed', note: job.error }),
      });
    }
    let made = null;
    if (kind === 'slides') {
      made = await drawSlides(site, contentId, { designed: kit.autoPhotoSource === 'designed' && isDesignReady() }, ACTOR);
      if (made?.notes?.length) notes.push(`Drawn by code instead of AI: ${made.notes.join('; ')}`);
    }
    if (kind === 'story') made = await drawStory(site, contentId, { photoId: await firstPhoto(undefined) }, ACTOR);
    if (kind === 'card') {
      const index = row.media.findIndex((item) => !item.url && IMAGE_SLOT.test(item.type ?? ''));
      // A free AI photo, or the stock photo a person would be offered first (the best tag match for the slot)
      made = await card({ index, heading: cardHeadline(row), body: '' });
    }
    await mark(site, contentId, { ...state, status: 'done', note: notes.join('; ') || null });
    return made;
  } catch (err) {
    logger.warn(`media agent: ${site.domain} piece ${contentId}: ${err.message}`);
    if (state) await mark(site, contentId, { ...state, status: 'failed', note: err.message });
    return null;
  }
}

/**
 * The scheduler's `media` task: makes the media for pieces waiting for approval that the agent never made
 * (see `mediaDue`), at most `limit` a run (a video takes a minute or more, one at a time). Returns
 * `{ skip }` when there is nothing to do, else a line for the log.
 */
export async function catchUpMedia(site, { limit = 2, now = Date.now() } = {}) {
  const { kit } = await getKit(site);
  if (kit.autoMedia === false) return { skip: 'automatic media is off in the brand kit' };
  const waiting = await contentStore.items.find({ siteId: site.id, status: 'pending_approval' });
  const due = waiting
    .filter((row) => mediaDue(row, { now, bootAt: BOOT_AT, running: ['queued', 'running'].includes(videoJob(row.id)?.status) }))
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .slice(0, limit);
  if (!due.length) return { skip: 'every piece waiting for approval has its media' };
  for (const row of due) await autoMedia(site, row.id);
  return { text: `made the media for ${due.length} piece(s) waiting for approval (a video finishes in the background)` };
}
