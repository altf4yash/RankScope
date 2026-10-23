import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { logger } from '../../../utils/logger.js';
import { HttpError } from '../../../utils/errors.js';
import { editableContent, mediaPosition, setMedia, stripAttachment } from '../content/index.js';
import { assetsFor, getKit, voiceServices } from '../media/index.js';
import { downloadClip, downloadPhoto, searchClips, searchPhotos } from '../media/pixabay.js';
import { renderJpeg, renderPng } from '../media/render.js';
import { cardHtml } from '../media/templates.js';
import { mediaDir, mediaFile, storeVideoFile } from '../publishing/uploads.js';
import { moodFor, MUSIC_NEGATIVE, musicPrompt, musicSourceFor, pickTrack } from './music.js';
import { backgroundArgs, concatList, fitClipArgs, joinArgs, MOTIONS, motionArgs, musicArgs, sceneArgs, silentTrackArgs } from './compose.js';
import { pickScenes } from './scenes.js';
import { ffmpeg, mediaSeconds, stopSignal, VideoStopped } from './ffmpeg.js';
import { placeFile, renderMotion, writeProject } from './hyperframes.js';
import { fillParts, MOTION_END_SECONDS, motionHtml, videoStyleFor } from './motion.js';
import { backdropHtml, captionHtml, kineticCaptionHtml, sceneOverlayHtml } from './overlays.js';
import { captionChunks, KINETIC_MAX_FRAMES, kineticFrames, readingSeconds, videoPlan } from './plan.js';
import { synthesize, voiceFor } from './tts.js';
import { aiClip, clipDuration, falMusic, isFalConfigured } from '../premium/fal.js';
import { DEFAULT_ELEVEN_VOICE, elevenMusic, elevenSpeak, isElevenConfigured } from '../premium/eleven.js';
import { assertBudget, estimateVideo, prices, recordSpend, voicePrice } from '../premium/index.js';
import { SARVAM_MODEL, sarvamSpeak } from '../premium/sarvam.js';
import { voiceBlocker } from '../media/kit.js';
import { config } from '../../../config/index.js';

/**
 * M8 video engine: a Reel, Short or YouTube video made from the approved script, for free.
 *
 *   1. each scene's words are spoken (Google Text-to-Speech) and the scene lasts as long as they take
 *   2. stock footage for what the scene says is filmed (Pixabay; a new clip every ~7 seconds), or the
 *      brand's backdrop when none is found
 *   3. the logo, the scene's on-screen line and timed captions are drawn over it (the brand kit)
 *   4. ffmpeg encodes each scene and joins them, with the end card (the call to action) last
 *   5. the MP4 is kept with the piece (an approved piece goes back for approval)
 *
 * A render takes from under a minute (a Reel) to several (a long video), so it runs in the background,
 * one at a time, and the screen polls its progress. Jobs live in memory: a restart forgets one in flight.
 */

const jobs = new Map(); // contentId -> job
let queue = Promise.resolve();
const CLIP_SECONDS = 7;
const END_CARD_SECONDS = 2.5;

const publicJob = (job) => (job ? { id: job.id, contentId: job.contentId, status: job.status, step: job.step, progress: job.progress, error: job.error, startedAt: job.startedAt, finishedAt: job.finishedAt, seconds: job.seconds ?? null, voice: job.voice, voiceSkipped: job.voiceSkipped ?? null, captions: job.captions, hook: job.hook, music: job.music, musicSource: job.musicSource ?? null, track: job.track ? { name: job.track.name, mood: job.track.mood } : null, estimateUsd: job.estimateUsd ?? 0, spentUsd: job.spentUsd ?? 0, style: job.style ?? null, styleFallback: job.styleFallback ?? null } : null);

/** The latest video job for a piece, or null. */
export const videoJob = (contentId) => publicJob(jobs.get(contentId));

/** For tests: replace the voice and the footage search (no network, no spend). */
let services = { synthesize, voiceCheck: voiceFor, voiceReady: voiceServices, searchClips, downloadClip, searchPhotos, downloadPhoto, elevenSpeak, sarvamSpeak, aiClip, elevenMusic, falMusic, renderMotion };
export function _useVideoServices(overrides) {
  // A test that stubs the voice never asks Google whether it can speak, and every voice is ready
  const stubbed = Boolean(overrides.synthesize);
  services = { synthesize, voiceCheck: stubbed ? async () => null : voiceFor, voiceReady: stubbed ? () => ({ google: true, sarvam: true, elevenlabs: true }) : voiceServices, searchClips, downloadClip, searchPhotos, downloadPhoto, elevenSpeak, sarvamSpeak, aiClip, elevenMusic, falMusic, renderMotion, ...overrides };
}

/**
 * Starts making the video for a piece. Returns the job at once; `videoJob` reports how it goes.
 * `voice`: spoken or silent; `captions`: the script shown as captions or not; premium `hook` (an AI clip for
 * the opening scene) and `music` (a background track). The brand kit's choices when not given; a premium
 * default applies only when its service is set up. Premium is estimated and checked against the month's
 * budget here, so an over-budget video is refused at once rather than failing half-way.
 */
export async function startVideo(site, contentId, actor, { voice, captions, hook, music, onFinish = null, ownClips = null } = {}) {
  const { row } = await editableContent(site, contentId);
  const plan = videoPlan(row, { categories: site.categories ?? [] });
  const running = jobs.get(contentId);
  if (running && ['queued', 'running'].includes(running.status)) return publicJob(running);
  const { kit } = await getKit(site);
  // The kit's voice speaks only when it can: one not set up (or a paid one with no budget left) is skipped,
  // and the video is captioned instead, until it is. A voice a person asks for by name must work or say why.
  const autoVoice = voice === undefined;
  let withVoice = autoVoice ? kit.videoVoice !== false : Boolean(voice);
  let voiceSkipped = withVoice ? voiceBlocker(kit, services.voiceReady()) : null;
  if (voiceSkipped && !autoVoice) throw new HttpError(409, `No voiceover: ${voiceSkipped}.`);
  if (voiceSkipped) withVoice = false;
  let withCaptions = captions === undefined ? kit.videoCaptions !== false : Boolean(captions);
  // A silent video without captions would say nothing
  if (voiceSkipped) withCaptions = true;
  // A person's own opening clip (the Manual tab) is the opening: no paid AI clip in its place
  const ownOpening = Boolean(ownClips?.[plan.scenes[0]?.index]);
  const withHook = ownOpening ? false : hook === undefined ? Boolean(kit.videoHookClip) && isFalConfigured() && kit.premiumMonthlyUsd > 0 : Boolean(hook);
  // Music: a track from the site's own library (free), or an original one by ElevenLabs (paid)
  const musicSource = musicSourceFor(kit, music, { eleven: isElevenConfigured() && kit.premiumMonthlyUsd > 0, fal: isFalConfigured() && kit.premiumMonthlyUsd > 0 });
  if (musicSource === 'missing') throw new HttpError(409, 'Background music needs tracks in the music library (Brand → Brand kit → Video → Music for videos), or the fal.ai or ElevenLabs key and a premium budget.');
  const withMusic = Boolean(musicSource);
  const paidMusic = musicSource === 'elevenlabs';
  const track = musicSource === 'library' ? pickTrack(kit.music, { mood: moodFor([row.title, ...plan.scenes.map((scene) => scene.narration)].join(' ')), key: contentId }) : null;
  if (withHook && !isFalConfigured()) throw new HttpError(409, 'The AI opening clip needs the fal.ai API key (Settings → Marketing → Media).');
  if (paidMusic && !isElevenConfigured()) throw new HttpError(409, 'Background music by ElevenLabs needs the ElevenLabs API key (Settings → Marketing → Media).');
  // A paid voice (ElevenLabs, Sarvam) counts against the month's premium budget; Google's is free
  const estimateWith = (spoken) => {
    const provider = spoken ? kit.voice?.provider ?? 'google' : null;
    const paidVoice = provider === 'elevenlabs' || provider === 'sarvam';
    const plannedSeconds = plan.scenes.reduce((sum, scene) => sum + (spoken ? Math.max(scene.seconds, scene.narration.length / 15) : readingSeconds(scene)), 0) + END_CARD_SECONDS;
    return estimateVideo({
      hookSeconds: withHook ? Number.parseInt(clipDuration(plan.scenes[0]?.seconds ?? 4), 10) : 0,
      musicSeconds: paidMusic ? plannedSeconds : 0,
      falMusic: musicSource === 'fal',
      voiceCharacters: paidVoice ? plan.scenes.reduce((sum, scene) => sum + scene.narration.length, 0) : 0,
    }, { ...prices(), voicePerThousandChars: voicePrice(provider) });
  };
  let estimateUsd = estimateWith(withVoice);
  if (estimateUsd > 0) {
    try {
      await assertBudget(site, estimateUsd, 'This video\'s premium options');
    } catch (err) {
      // Over the month's budget because of the paid voice: an automatic video goes without it
      const unvoiced = withVoice && autoVoice ? estimateWith(false) : null;
      if (unvoiced === null || unvoiced === estimateUsd) throw err;
      if (unvoiced > 0) await assertBudget(site, unvoiced, 'This video\'s premium options');
      voiceSkipped = `the paid voice is over this month's premium budget (${err.message})`;
      withVoice = false;
      withCaptions = true;
      estimateUsd = unvoiced;
    }
  }
  const job = { id: randomUUID(), contentId, status: 'queued', step: 'Waiting for the video before it', progress: 0, error: null, startedAt: new Date().toISOString(), finishedAt: null, voice: withVoice, autoVoice, voiceSkipped, captions: withCaptions, hook: withHook, music: withMusic, musicSource, track, estimateUsd, spentUsd: 0, onFinish, ownClips: ownClips ?? {}, abort: new AbortController() };
  jobs.set(contentId, job);
  // Every program the job starts reads its stop signal from here (ffmpeg.js `stopSignal`)
  queue = queue.then(() => stopSignal.run(job.abort.signal, () => run(job, site, contentId, plan, actor))).catch(() => {});
  return publicJob(job);
}

/** A finished video on a piece (not an empty video slot the script described). Pure. */
export const isFinishedVideo = (item) => item?.kind === 'video' && Boolean(item.url);

/** How many earlier videos a piece keeps to switch back to. */
export const VIDEO_OPTIONS_MAX = 6;

/** A finished video as a kept option: the file and how it was made. Pure. */
export const videoOption = (item) => ({
  id: randomUUID(),
  url: item.url,
  name: item.name ?? null,
  format: item.format ?? 'mp4',
  seconds: item.seconds ?? null,
  width: item.width ?? null,
  height: item.height ?? null,
  size: item.size ?? null,
  drawn: item.drawn ?? null,
  credit: item.credit ?? null,
  aiGenerated: Boolean(item.aiGenerated),
  at: new Date().toISOString(),
});

/** The fields that keep `videos` (taken off the piece) as options, newest first; none when there are none. Pure. */
export function keptVideos(row, videos, { without = null } = {}) {
  const earlier = (row.videoOptions ?? []).filter((option) => option.id !== without && !videos.some((video) => video.url === option.url));
  return videos.length || without ? { videoOptions: [...videos.map(videoOption), ...earlier].slice(0, VIDEO_OPTIONS_MAX) } : {};
}

/**
 * Puts a kept video back on the piece (`optionId`, from `videoOptions`) or makes one of the piece's own extra
 * videos its video (`mediaIndex`: pieces from before this fix may carry two); every other finished video becomes an
 * option. Through setMedia, so an approved piece goes back for approval.
 */
export async function useVideoOption(site, contentId, { optionId = null, mediaIndex = null } = {}, actor) {
  let chosen = null;
  return setMedia(
    site,
    contentId,
    async (row) => {
      const media = row.media ?? [];
      if (optionId) chosen = (row.videoOptions ?? []).find((option) => option.id === optionId);
      else if (isFinishedVideo(media[Number(mediaIndex)])) chosen = media[Number(mediaIndex)];
      if (!chosen) throw new HttpError(404, 'That video is not one of the videos made for this piece.');
      const others = media.filter((item) => isFinishedVideo(item) && item.url !== chosen.url);
      const first = media.findIndex(isFinishedVideo);
      const position = first === -1 ? mediaPosition(media, undefined) : first;
      const base = media[position] ?? { type: 'video', description: '', aspectRatio: chosen.width > chosen.height ? '16:9' : '9:16', altText: '' };
      const item = { ...stripAttachment(base), kind: 'video', url: chosen.url, name: chosen.name, format: chosen.format ?? 'mp4', seconds: chosen.seconds, width: chosen.width, height: chosen.height, size: chosen.size, drawn: chosen.drawn ?? null, ...(chosen.credit ? { credit: chosen.credit } : {}), ...(chosen.aiGenerated ? { aiGenerated: true } : {}) };
      const next = position === media.length ? [...media, item] : media.map((entry, i) => (i === position ? item : entry));
      return { media: next.filter((entry, i) => i === position || !isFinishedVideo(entry)), fields: keptVideos(row, others, { without: optionId }) };
    },
    actor,
    { action: 'marketing.content.video', describe: () => ({ summary: `Chose a${chosen?.seconds ? ` ${Math.round(chosen.seconds)}-second` : ''} kept video for`, details: { kind: 'video-option', option: optionId, mediaIndex } }) },
  );
}

/**
 * Stops the video being made for a piece (the Stop button): a queued one never starts, a running one ends at once
 * (its ffmpeg or HyperFrames process is killed) as `stopped`. What was paid for so far stays spent; the person's
 * clips and the piece are untouched. 409 when nothing is being made.
 */
export function stopVideo(contentId) {
  const job = jobs.get(contentId);
  if (!job || !['queued', 'running'].includes(job.status)) throw new HttpError(409, 'No video is being made for this piece.');
  job.abort.abort();
  job.step = 'Stopping';
  return publicJob(job);
}

/** For tests: wait until every queued video is finished. */
export const _videosSettled = () => queue;

// Clips are ranked and matched in scenes.js; kept exported here for the callers that had it
export { rankClips } from './scenes.js';

/** Records a premium call against the site's budget, and on the job for the screen. */
async function spend(job, site, contentId, actor, entry) {
  await recordSpend(site, { contentId, ...entry }, actor);
  job.spentUsd = Number(((job.spentUsd ?? 0) + entry.costUsd).toFixed(4));
}

function step(job, text, progress) {
  // Stopped between two steps (a download, a voice line): end here
  if (job.abort?.signal.aborted) throw new VideoStopped();
  job.step = text;
  job.progress = Math.max(job.progress, Math.min(99, Math.round(progress)));
}

/**
 * The Standard style (ffmpeg): each gathered scene framed, drawn over (logo, on-screen line, captions as
 * pictures) and encoded, then the end card, all joined. Returns `{ file, endSeconds }`.
 */
async function assembleStandard(job, work, gathered, { kit, assets, frame, plan }) {
  const total = gathered.length;
  const sceneFiles = [];
  for (const { index, scene, duration, audio, source } of gathered) {
    const share = (part) => 45 + ((index + part) / total) * 45;
    // The picture: footage as it is, a photo with a slow zoom or pan made the scene's exact length, or the backdrop
    let clips;
    if (source.kind === 'clips') clips = source.clips;
    else if (source.kind === 'still') {
      const moving = path.join(work, `motion-${index}.mp4`);
      await ffmpeg(motionArgs({ image: source.file, frame, seconds: duration, motion: source.motion, out: moving }));
      clips = [{ file: moving, width: frame.width, height: frame.height, seconds: duration }];
    } else {
      const file = path.join(work, `backdrop-${index}.png`);
      await writeFile(file, await renderPng(backdropHtml({ kit, frame, assets }), frame));
      clips = [{ file, still: true, seconds: duration }];
    }
    const background = path.join(work, `bg-${index}.mp4`);
    step(job, `Scene ${index + 1} of ${total}: framing`, share(0));
    await ffmpeg(backgroundArgs({ clips, frame, out: background }));

    // What is drawn over it
    step(job, `Scene ${index + 1} of ${total}: ${job.captions ? 'captions' : 'overlay'}`, share(0.35));
    const overlay = path.join(work, `overlay-${index}.png`);
    await writeFile(overlay, await renderPng(sceneOverlayHtml({ kit, frame, assets, onScreen: scene.onScreen, kind: scene.kind }), { ...frame, transparent: true }));
    const captions = [];
    const spokenFor = duration - (job.voice ? 0.4 : 0.3);
    // Vertical videos: word by word with the spoken word highlighted (kinetic), unless the kit chose the
    // box. Long landscape chapters keep the box: hundreds of word pictures per scene would be slow to encode
    const kinetic = job.captions && kit.videoCaptionStyle !== 'box' && frame.height > frame.width;
    const chunks = job.captions ? captionChunks(scene.narration, spokenFor, kinetic ? { maxWords: 4, maxChars: 26 } : {}) : [];
    const frames = kinetic ? kineticFrames(chunks) : [];
    if (kinetic && frames.length <= KINETIC_MAX_FRAMES) {
      for (const [n, word] of frames.entries()) {
        const file = path.join(work, `caption-${index}-${n}.png`);
        await writeFile(file, await renderPng(kineticCaptionHtml({ kit, frame, assets, words: word.words, active: word.active }), { ...frame, transparent: true }));
        captions.push({ file, start: word.start, end: word.end });
      }
    } else {
      for (const [n, chunk] of chunks.entries()) {
        const file = path.join(work, `caption-${index}-${n}.png`);
        await writeFile(file, await renderPng(captionHtml({ frame, assets, text: chunk.text }), { ...frame, transparent: true }));
        captions.push({ file, start: chunk.start, end: chunk.end });
      }
    }

    // The scene
    step(job, `Scene ${index + 1} of ${total}: encoding`, share(0.7));
    const out = path.join(work, `scene-${index}.mp4`);
    await ffmpeg(sceneArgs({ background, audio, overlays: [overlay], captions, duration, out }));
    sceneFiles.push(out);
  }

  // The end card: the call to action in the brand kit, silent
  step(job, 'End card', 92);
  const card = path.join(work, 'end.jpg');
  await writeFile(card, await renderJpeg(cardHtml({ kit, template: 'bold', heading: plan.cta || plan.title, body: '', size: frame, assets }), frame));
  const endBackground = path.join(work, 'bg-end.mp4');
  await ffmpeg(backgroundArgs({ clips: [{ file: card, still: true, seconds: END_CARD_SECONDS }], frame, out: endBackground }));
  const end = path.join(work, 'scene-end.mp4');
  await ffmpeg(sceneArgs({ background: endBackground, audio: null, duration: END_CARD_SECONDS, out: end }));
  sceneFiles.push(end);

  step(job, 'Joining the scenes', 95);
  const list = path.join(work, 'scenes.txt');
  await writeFile(list, concatList(sceneFiles));
  const file = path.join(work, 'video.mp4');
  await ffmpeg(joinArgs({ list, out: file }));
  return { file, endSeconds: END_CARD_SECONDS };
}

/**
 * The Motion style (HyperFrames): the gathered scenes laid out as one composition (motion.js) with their footage,
 * photos and voices placed in a project folder, rendered frame by frame in Chrome (hyperframes.js), given a
 * silent sound track when no voice gave it one. Returns `{ file, endSeconds }`; throws on any failure, and the
 * caller then assembles the Standard style from the same scenes.
 */
async function assembleMotion(job, work, gathered, { kit, assets, frame, plan }) {
  const dir = path.join(work, 'motion');
  await mkdir(path.join(dir, 'assets'), { recursive: true });
  step(job, 'Motion: laying out the scenes', 46);
  const scenes = [];
  let at = 0;
  for (const { index, scene, duration, audio, source } of gathered) {
    let media = { kind: 'backdrop' };
    if (source.kind === 'clips') {
      const placed = [];
      for (const [n, clip] of source.clips.entries()) {
        placed.push({ src: await placeFile(clip.file, dir, `s${index}-${n}${path.extname(clip.file)}`), length: clip.length || clip.seconds, landscape: clip.width > clip.height });
      }
      media = { kind: 'video', parts: fillParts(placed, duration) };
    } else if (source.kind === 'still') {
      media = { kind: 'image', src: await placeFile(source.file, dir, `s${index}${path.extname(source.file)}`), motion: source.motion };
    }
    // Captions word by word in Motion, always: they are animated, not drawn one picture per word
    const chunks = job.captions ? captionChunks(scene.narration, duration - (job.voice ? 0.4 : 0.3), { maxWords: 4, maxChars: 26 }) : [];
    const voice = audio ? await placeFile(audio, dir, `voice-${index}.wav`) : null;
    scenes.push({ start: at, duration, media, onScreen: scene.onScreen, chunks, voice });
    at += duration;
  }
  await writeProject(dir, motionHtml({ frame, kit, assets, scenes, end: { start: at, duration: MOTION_END_SECONDS, cta: plan.cta || plan.title } }));
  const rendered = path.join(work, 'motion.mp4');
  step(job, 'Motion: drawing the frames (takes several minutes)', 50);
  await services.renderMotion(dir, rendered, { onProgress: (pct) => step(job, `Motion: drawing the frames (${Math.round(pct)}%)`, 50 + pct * 0.44) });
  // A render with no voice has no sound track; the music mix and the platforms expect one
  if ((await mediaSeconds(rendered))?.audio) return { file: rendered, endSeconds: MOTION_END_SECONDS };
  const file = path.join(work, 'video.mp4');
  await ffmpeg(silentTrackArgs({ video: rendered, duration: at + MOTION_END_SECONDS, out: file }));
  return { file, endSeconds: MOTION_END_SECONDS };
}

async function run(job, site, contentId, plan, actor) {
  const work = path.join(mediaDir(), '.work', job.id);
  job.status = 'running';
  try {
    // Stopped while it waited in the queue
    if (job.abort?.signal.aborted) throw new VideoStopped();
    await mkdir(work, { recursive: true });
    const { kit } = await getKit(site);
    const assets = await assetsFor(kit);
    const frame = plan.frame;
    const total = plan.scenes.length;
    const usedClips = new Set();
    let characters = 0;
    const clipIds = [];
    let aiScenes = 0;
    const stockPhotos = [];
    // What each scene shows, chosen here: stock footage that matches the line, else a matching stock photo,
    // else a free AI photo of the line (when the kit chose free AI photos), else a photo of what the piece is
    // about, else the brand background
    step(job, 'Choosing the scenes', 3);
    // Google's voice can be set up (the service account) yet switched off (the Text-to-Speech API): asked once
    // here, so an automatic video goes without a voice instead of failing at its first scene
    if (job.voice && job.autoVoice && (kit.voice?.provider ?? 'google') === 'google') {
      try {
        await services.voiceCheck(kit.voice ?? {});
      } catch (err) {
        if (err?.status !== 409) throw err;
        job.voice = false;
        job.captions = true;
        job.voiceSkipped = err.message.replace(/\.$/, '');
      }
    }
    // Scenes with a person's own clip need no stock search (Pixabay allows ~100 calls a minute)
    const own = job.ownClips ?? {};
    const chosen = await pickScenes(site, contentId, { ...plan, scenes: plan.scenes.filter((scene) => !own[scene.index]) }, kit, actor, { search: services.searchClips, photoSearch: services.searchPhotos, photoDownload: services.downloadPhoto });
    // Motion (HyperFrames) for a vertical video when the kit chose it; Standard (ffmpeg) otherwise, and whenever a
    // Motion render fails: both assemble the same gathered scenes, so nothing is fetched or paid for twice
    job.style = videoStyleFor(kit, frame);

    // 1. Gather each scene: its words spoken (and so its length) and its picture
    const gathered = [];
    for (const [index, scene] of plan.scenes.entries()) {
      const share = (part) => 5 + ((index + part) / total) * 40;
      // 1. The words, and so the scene's length: as long as they take to say, or to read without a voice
      step(job, `Scene ${index + 1} of ${total}: ${job.voice ? 'voiceover' : 'timing'}`, share(0));
      let audio = null;
      // Silent and uncaptioned, a scene runs for the length the script planned
      let duration = job.voice ? scene.seconds : job.captions ? readingSeconds(scene) : scene.seconds;
      if (job.voice && scene.narration) {
        const provider = kit.voice?.provider ?? 'google';
        const spoken =
          provider === 'elevenlabs'
            ? await services.elevenSpeak(scene.narration, kit.voice.elevenVoiceId || DEFAULT_ELEVEN_VOICE)
            : provider === 'sarvam'
              ? await services.sarvamSpeak(scene.narration, kit.voice)
              : await services.synthesize(scene.narration, kit.voice);
        if (provider === 'elevenlabs' || provider === 'sarvam') {
          await spend(job, site, contentId, actor, { kind: 'voice', provider, model: provider === 'sarvam' ? SARVAM_MODEL : 'eleven_multilingual_v2', units: spoken.characters, costUsd: (spoken.characters / 1000) * voicePrice(provider) });
        }
        audio = path.join(work, `voice-${index}.wav`);
        await writeFile(audio, spoken.wav);
        duration = spoken.seconds + 0.4;
        characters += spoken.characters;
      }

      // 2. The picture chosen for the scene: a stock clip that matches it (more matching ones for a long
      // scene, a fresh one about every CLIP_SECONDS), a photo with a slow camera move, or the backdrop
      step(job, `Scene ${index + 1} of ${total}: footage`, share(0.5));
      const entry = chosen.find((item) => item.index === scene.index) ?? { pick: { kind: 'backdrop' }, clips: [] };
      const pick = entry.pick ?? { kind: 'backdrop' };
      const wanted = Math.max(1, Math.ceil(duration / CLIP_SECONDS));
      const picked = [];
      if (pick.kind === 'stock' && pick.clip) {
        picked.push(pick.clip);
        for (const clip of entry.clips ?? []) {
          if (picked.length >= wanted) break;
          if (clip.strong && clip.id !== pick.clip.id && !usedClips.has(clip.id)) picked.push(clip);
        }
        for (const clip of picked) usedClips.add(clip.id);
      }
      const stillFile = pick.image ? await mediaFile(String(pick.image.url).split('/').pop()) : null;
      // What the scene shows: footage (stock, or the AI opening clip), a still the camera moves over, or the backdrop
      let source;
      const mine = own[scene.index];
      if (mine) {
        // A person's own clip (the Manual tab): it takes the scene; voice, captions, logo and music are added as usual.
        // Fitted to the scene's length first (slow motion, then its last frame held), so it never plays twice
        const fitted = path.join(work, `own-${index}.mp4`);
        await ffmpeg(fitClipArgs({ file: mine.file, length: mine.seconds, seconds: duration, out: fitted }));
        source = { kind: 'clips', clips: [{ file: fitted, width: mine.width || frame.width, height: mine.height || frame.height, seconds: duration, length: duration }] };
      } else if (job.hook && index === 0) {
        // Premium: the opening scene's footage made by AI from what the scene says is filmed
        step(job, 'Scene 1: the AI opening clip (can take a few minutes)', share(0.6));
        const clipSeconds = Number.parseInt(clipDuration(duration), 10);
        const cost = clipSeconds * prices().clipPerSecond;
        await assertBudget(site, cost, 'The AI opening clip');
        const made = await services.aiClip(scene.photo || scene.visual || scene.onScreen || plan.title, path.join(work, 'clip-ai.mp4'), { aspect: frame.aspect, seconds: duration, setting: kit.setting });
        await spend(job, site, contentId, actor, { kind: 'clip', provider: 'fal', model: config.media.falVideoModel, units: made.seconds, costUsd: made.seconds * prices().clipPerSecond });
        source = { kind: 'clips', clips: [{ file: made.file, width: frame.width, height: frame.height, seconds: duration, length: made.seconds }] };
      } else if (picked.length) {
        const clips = [];
        for (const [n, clip] of picked.entries()) {
          const file = path.join(work, `clip-${index}-${n}.mp4`);
          await services.downloadClip(clip, file);
          // `seconds` is its share of the scene; `length` how long the clip itself runs
          clips.push({ file, width: clip.width, height: clip.height, seconds: duration / picked.length, length: clip.seconds });
          clipIds.push(clip.id);
        }
        source = { kind: 'clips', clips };
      } else if (stillFile) {
        source = { kind: 'still', file: stillFile, motion: entry.motion ?? MOTIONS[index % MOTIONS.length] };
        if (pick.kind === 'photo') aiScenes += 1;
        else if (pick.kind === 'stockPhoto' && pick.photoId) stockPhotos.push(pick.photoId);
      } else {
        source = { kind: 'backdrop' };
      }
      gathered.push({ index, scene, duration, audio, source });
      job.seconds = (job.seconds ?? 0) + duration;
    }

    // 2. Assemble: Motion when chosen, Standard otherwise or when Motion fails (the video is still made)
    const context = { kit, assets, frame, plan };
    let assembled = null;
    if (job.style === 'motion') {
      try {
        assembled = await assembleMotion(job, work, gathered, context);
      } catch (err) {
        logger.warn(`video ${contentId}: the Motion render failed, so it was made in the standard style: ${err.message}`);
        job.styleFallback = String(err.message).slice(0, 300);
        job.style = 'standard';
      }
    }
    if (!assembled) assembled = await assembleStandard(job, work, gathered, context);
    job.seconds = (job.seconds ?? 0) + assembled.endSeconds;
    let finished = assembled.file;

    // Music under the whole video: a library track (free; looped or trimmed to the length by the mix), an
    // original instrumental made by AI on fal.ai (premium, one 30-second track, looped), or one by ElevenLabs
    if (job.music) {
      step(job, 'Background music', 96);
      let trackFile = null;
      if (job.musicSource === 'library') {
        trackFile = await mediaFile(String(job.track?.url ?? '').split('/').pop());
        // Removed from the library since the video was asked for: the video is still made, without music
        if (!trackFile) {
          logger.warn(`video ${contentId}: the music track "${job.track?.name}" is gone; made without music`);
          job.music = false;
        }
      } else if (job.musicSource === 'fal') {
        const cost = prices().falMusicPerTrack;
        await assertBudget(site, cost, 'Background music');
        job.mood = moodFor([plan.title, ...plan.scenes.map((scene) => scene.narration)].join(' '));
        trackFile = path.join(work, 'music.wav');
        await writeFile(trackFile, await services.falMusic(musicPrompt(job.mood), { negative: MUSIC_NEGATIVE }));
        await spend(job, site, contentId, actor, { kind: 'music', provider: 'fal', model: config.media.falMusicModel, units: 1, costUsd: cost });
      } else {
        const cost = (Math.max(10, job.seconds) / 60) * prices().musicPerMinute;
        await assertBudget(site, cost, 'Background music');
        trackFile = path.join(work, 'music.mp3');
        const prompt = `Instrumental background music for a short social media video by ${site.name || site.domain}: warm, hopeful, light and modern, a steady gentle rhythm, no vocals, nothing distracting under a voice.`;
        await writeFile(trackFile, await services.elevenMusic(prompt, job.seconds));
        await spend(job, site, contentId, actor, { kind: 'music', provider: 'elevenlabs', model: 'music', units: job.seconds, costUsd: cost });
      }
      if (trackFile) {
        const mixed = path.join(work, 'video-music.mp4');
        await ffmpeg(musicArgs({ video: finished, music: trackFile, duration: job.seconds, voiced: job.voice, out: mixed }));
        finished = mixed;
      }
    }

    step(job, 'Saving', 98);
    const stored = await storeVideoFile(finished, { name: `${plan.title || 'video'}.mp4`.slice(0, 120), ...frame, seconds: Number(job.seconds.toFixed(1)) });
    let position = null;
    await setMedia(
      site,
      contentId,
      async (row) => {
        const media = row.media ?? [];
        // The piece's video is replaced, never added to (found 2026-10-23: a remade video sat beside the media agent's,
        // two videos on a Reel); else the slot the script described for it, else the first empty one, else a new one
        const current = media.findIndex(isFinishedVideo);
        const slot = media.findIndex((item) => !item.url && /video|reel|short/i.test(`${item.type} ${item.description}`));
        position = current !== -1 ? current : slot === -1 ? mediaPosition(media, undefined) : slot;
        const base = media[position] ?? { type: 'video', description: '', aspectRatio: frame.aspect, altText: '' };
        const item = {
          ...stripAttachment(base),
          type: base.type || 'video',
          aspectRatio: frame.aspect,
          ...stored,
          drawn: { template: 'video', style: job.style, ...(job.styleFallback ? { styleFallback: job.styleFallback } : {}), scenes: plan.scenes.length, seconds: stored.seconds, voice: job.voice ? kit.voice : null, ...(job.voiceSkipped ? { voiceSkipped: job.voiceSkipped } : {}), captions: job.captions, characters, clips: clipIds, photos: stockPhotos, aiScenes, ...(Object.keys(job.ownClips ?? {}).length ? { ownClips: Object.keys(job.ownClips).length } : {}), ...(job.music && job.musicSource === 'library' ? { music: { source: 'library', name: job.track.name, mood: job.track.mood, from: job.track.source || null, licenceUrl: job.track.licenceUrl || null } } : {}), ...(job.music && job.musicSource === 'fal' ? { music: { source: 'fal', model: config.media.falMusicModel, mood: job.mood, aiGenerated: true } } : {}), ...(job.hook || (job.music && ['elevenlabs', 'fal'].includes(job.musicSource)) || job.spentUsd ? { premium: { hook: job.hook, music: job.music && ['elevenlabs', 'fal'].includes(job.musicSource), costUsd: Number((job.spentUsd ?? 0).toFixed(4)) } } : {}) },
          // An AI-made clip is marked: Meta and YouTube ask for realistic AI media to be labelled
          ...(job.hook || aiScenes ? { aiGenerated: true } : {}),
          ...(clipIds.length || stockPhotos.length ? { credit: { source: 'Pixabay' } } : {}),
        };
        const next = position === media.length ? [...media, item] : media.map((entry, i) => (i === position ? item : entry));
        // Pieces written before the writer kept one video slot have one per scene: the video stands for them all.
        // A piece has one video: the one it had (and any extra one) is kept as an option to switch back to
        return {
          media: next.filter((entry, i) => i === position || (entry.url && !isFinishedVideo(entry)) || /thumbnail/i.test(`${entry.type ?? ''} ${entry.description ?? ''}`)),
          fields: keptVideos(row, media.filter(isFinishedVideo)),
        };
      },
      actor,
      { action: 'marketing.content.video', describe: () => ({ summary: `Made a ${Math.round(stored.seconds)}-second video for`, details: { scenes: plan.scenes.length, characters, clips: clipIds.length } }) },
    );
    job.status = 'done';
    job.progress = 100;
    job.step = 'Done';
  } catch (err) {
    if (err instanceof VideoStopped || job.abort?.signal.aborted) {
      job.status = 'stopped';
      job.step = 'Stopped';
      logger.info(`video ${job.id} for ${contentId} stopped by a person`);
    } else {
      job.status = 'failed';
      job.error = err instanceof HttpError ? err.message : `The video could not be made: ${err.message}`;
      logger.warn(`video ${job.id} for ${contentId} failed: ${err.message}`);
    }
  } finally {
    job.finishedAt = new Date().toISOString();
    await rm(work, { recursive: true, force: true }).catch(() => {});
    // The media agent records how its video went
    if (job.onFinish) await Promise.resolve(job.onFinish(publicJob(job))).catch((err) => logger.warn(`video ${job.id}: ${err.message}`));
  }
}
