import { Readable } from 'node:stream';
import { config } from '../../../config/index.js';
import { contentStore } from '../../../store/contentStore.js';
import { marketingStore } from '../../../store/marketingStore.js';
import { HttpError } from '../../../utils/errors.js';
import { logger } from '../../../utils/logger.js';
import { generateJson, isAiConfigured, nonSearchingProvider } from '../../ai/aiClient.js';
import { recordEvent } from '../../audit/index.js';
import { mediaPosition, setMedia, stripAttachment } from '../content/index.js';
import { specFor } from '../content/platforms.js';
import { mediaFile, readStored, storeBuffer, storeUpload } from '../publishing/uploads.js';
import { assertPublicUrl } from '../../../utils/ssrf.js';
import { hasVideoScript } from '../video/plan.js';
import { mediaSeconds } from '../video/ffmpeg.js';
import { startVideo } from '../video/index.js';
import { cardHeadline, cardSubline, thumbnailHeadline, thumbnailIndex } from './auto.js';
import { briefProblem, designPrompt, designWords, EXAMPLE_BRIEFS, FRIGHTENING, occasionOf, pieceText, pieceTheme, reservedSentence, shapeWords, stampBrand } from './designed.js';
import { assetsFor, designAspect, getKit, jpegForUploads } from './index.js';
import { listReferences } from './references.js';
import { sizeFor, SIZES } from './kit.js';
import { designLayout } from './templates.js';

/**
 * The Manual tab (the user, 2026-10-22: when the result of the APIs we use is not liked, anyone should be able to make
 * the picture or the video themselves): polished prompts for each picture, slide and video scene of a piece, to paste
 * into a free AI tool, and an upload that puts the result in the right place, with the brand's logo, contact strip and
 * a slide's approved text added by code if asked. The prompts follow the art director's rules (the exact words to
 * letter, nothing frightening, no brand names, room for the logo); code checks each one and falls back to its own
 * template. One AI call per piece, written on request and kept with it (`manualPrompts`).
 */

const IMAGE_SLOT = /image|graphic|photo|thumbnail|slide|carousel/i;
const VIDEO_SLOT = /video|reel|short|clip|footage/i;
const squash = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
const ratioOf = (value, fallback) => (SIZES[value] ? value : SIZES[fallback] ? fallback : '4:5');

/**
 * How long a scene runs in the finished video, so a person makes the clip that long: its voice line read aloud
 * (about 15 characters a second, the engine's own estimate), never less than the script planned. Found 2026-10-23:
 * clips made at the planned 3–4 s sat under 4–5 s lines and had to be slowed. Pure.
 */
export function sceneSeconds(scene) {
  const planned = Number(scene?.seconds) || 0;
  const line = squash(scene?.voiceover ?? scene?.narration);
  const spoken = line ? Math.round(line.length / 15 + 0.4) : 0;
  return Math.max(planned, spoken) || null;
}

/**
 * What a person can make by hand for a piece, in order: `{ id, kind (image | slide | video), index (its media slot),
 * title, ratio, heading, sub, body, counter, scenes }`. A video script is one video (and a long video's thumbnail),
 * a carousel one picture per slide, a post one picture per image slot (the first carries the headline). Pure.
 */
export function manualJobs(row, { aspect = '4:5', videoAspect = '9:16' } = {}) {
  const body = row?.body ?? {};
  const media = row?.media ?? [];
  const jobs = [];
  if (hasVideoScript(row)) {
    const found = media.findIndex((item) => item.kind === 'video' || (!item.url && VIDEO_SLOT.test(item.type ?? '')));
    // `planIndex` is the scene's index in the video engine's plan (video/plan.js): a scene is its own index; a long
    // video's chapters come after the engine's title scene (index 0), and only chapters with a script count
    const fromScenes = body.scenes?.length > 0;
    const scenes = (fromScenes ? body.scenes : (body.chapters ?? []).filter((chapter) => chapter?.script).map((chapter) => ({ visual: chapter.broll || chapter.heading, voiceover: chapter.script, onScreenText: chapter.heading })))
      .map((scene, number) => ({ number: number + 1, planIndex: fromScenes ? number : number + 1, seconds: sceneSeconds(scene), visual: squash(scene.visual), voiceover: squash(scene.voiceover ?? scene.narration), onScreenText: squash(scene.onScreenText), photo: squash(scene.photo) }));
    jobs.push({ id: 'video', kind: 'video', index: found >= 0 ? found : media.length, title: 'The video', ratio: ratioOf(videoAspect, '9:16'), scenes });
    const thumb = row.platform === 'youtube' && row.format === 'video' ? thumbnailIndex(row) : null;
    if (thumb !== null && thumb !== undefined) jobs.push({ id: 'thumbnail', kind: 'image', index: thumb, title: 'Thumbnail', ratio: '16:9', heading: thumbnailHeadline(row), sub: '' });
    return jobs;
  }
  const slides = (body.slides ?? []).filter((slide) => slide?.heading || slide?.body);
  if (row?.format === 'carousel' && slides.length >= 2) {
    return slides.map((slide, index) => ({
      id: `slide-${index + 1}`,
      kind: 'slide',
      index,
      title: `Slide ${index + 1} of ${slides.length}`,
      ratio: ratioOf(aspect, '4:5'),
      heading: squash(slide.heading),
      sub: '',
      body: squash(slide.body),
      counter: `${index + 1}/${slides.length}`,
    }));
  }
  let first = true;
  media.forEach((item, index) => {
    if (item.kind === 'video' || !(IMAGE_SLOT.test(item.type ?? '') || item.kind === 'image')) return;
    jobs.push({ id: `image-${index + 1}`, kind: 'image', index, title: first ? 'Post picture' : `Picture ${jobs.length + 1}`, ratio: ratioOf(item.aspectRatio, aspect), heading: first ? cardHeadline(row) : '', sub: '', description: squash(item.description) });
    first = false;
  });
  return jobs;
}

/** The art director's answer for the Manual tab. */
export const MANUAL_SCHEMA = {
  type: 'object',
  properties: {
    look: { type: 'string', description: 'One sentence: the shared look of every picture and clip (setting, light, colours, how the hero looks), so they belong together' },
    images: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, prompt: { type: 'string', description: 'The full design brief in labelled sections, one per line, like the examples' } }, required: ['id', 'prompt'] } },
    scenes: { type: 'array', items: { type: 'object', properties: { number: { type: 'number' }, prompt: { type: 'string' } }, required: ['number', 'prompt'] } },
  },
  required: ['look', 'images', 'scenes'],
};

const onlyWords = (words) =>
  words.length
    ? `These are the only words in the image, each spelled exactly: ${words.map((word) => `"${word}"`).join(', ')}. No other words, letters, numbers, logos or watermarks.`
    : 'No words, letters, numbers, logos or watermarks anywhere in the image.';

/** A picture's final prompt: the art director's (if it passes code's checks) else code's template, closed by code's rules. */
function imagePrompt(job, written, { kit, theme, brand, layout, size }) {
  const words = designWords({ heading: job.heading, sub: job.sub });
  const ratioLine = `Aspect ratio ${job.ratio} (${shapeWords(size.width, size.height)}, ${size.width}×${size.height}).`;
  const problem = written ? briefProblem(written, { words, brand }) : 'no prompt';
  if (problem && words.length) {
    // The code template carries its own rules (room for the logo, the only words)
    return { prompt: `${designPrompt({ kit, heading: job.heading, sub: job.sub, subject: job.description ?? '', theme, size, setting: kit.setting, layout })} ${ratioLine}`, words, written: false };
  }
  if (problem) {
    return { prompt: `A premium, bright, real photograph for a social media post about: ${squash(theme).slice(0, 300)}. One clear subject, big and close, warm natural light. ${reservedSentence(layout, { corner: 'top-right' })} ${onlyWords([])} ${ratioLine}`, words, written: false };
  }
  // Kept in its labelled sections, one per line: the shape ChatGPT and Gemini draw an agency's post from
  return { prompt: [written, reservedSentence(layout, { corner: 'top-right' }), onlyWords(words), ratioLine].filter(Boolean).join('\n'), words, written: true };
}

/** A video scene's final prompt for a clip tool: no words in the clip (captions are added in the editor). */
function scenePrompt(scene, written, { ratio, look }) {
  const safe = written && !FRIGHTENING.test(written) ? squash(written) : null;
  const base = safe ?? `${squash(look)} ${scene.photo || scene.visual || 'A calm, warm everyday moment'}`.trim();
  return `${base} ${ratio === '9:16' ? 'Vertical 9:16' : `${ratio}`} video clip${scene.seconds ? `, about ${Math.min(10, Math.max(3, Math.round(scene.seconds)))} seconds` : ''}, smooth camera movement, photorealistic. No text, captions, logos or watermarks.`;
}

/**
 * Writes the Manual tab's prompts for a piece (one AI call, about a cent or two) and keeps them with it. Returns the
 * updated piece. 409 when the piece has nothing to make or no AI provider is set up.
 */
export async function writeManualPrompts(site, contentId, actor) {
  const row = await contentStore.items.get(site.id, contentId);
  if (!row) throw new HttpError(404, 'Content not found');
  if (!isAiConfigured()) throw new HttpError(409, 'Writing prompts needs an AI provider (Settings → AI).');
  const spec = specFor(row.platform, row.format);
  const jobs = manualJobs(row, { aspect: designAspect(spec?.aspect), videoAspect: spec?.aspect });
  if (!jobs.length) throw new HttpError(409, 'This piece has no picture or video to make.');
  const [{ kit }, profile, references] = await Promise.all([getKit(site), marketingStore.getProfile(site.id), listReferences(site)]);
  const disclaimers = profile?.compliance?.disclaimers ?? [];
  for (const job of jobs) if (job.kind === 'image' && job.heading && job.id !== 'thumbnail') job.sub = cardSubline(row, { heading: job.heading, disclaimers });
  const theme = pieceTheme(row);
  const occasion = occasionOf(`${theme}`);
  const pictures = jobs.filter((job) => job.kind !== 'video');
  const video = jobs.find((job) => job.kind === 'video');

  let data = null;
  try {
    ({ data } = await generateJson({
      system:
        'You are the creative director of the best social media design studio in the world. You write the prompts a person pastes into a free AI tool (ChatGPT, Gemini or Ideogram for pictures; Google Flow or Kling for video clips) to make a premium, scroll-stopping post. Your prompts are concrete and visual, like the examples you are shown.',
      prompt: [
        `The post: ${squash(pieceText(row)).slice(0, 1500)}`,
        `Brand colours: ${kit.colors.primary} (main), ${kit.colors.accent} (accent), ${kit.colors.dark} (dark), ${kit.colors.light} (light).`,
        kit.setting ? `Country: ${kit.setting}.` : '',
        row.brief?.theme ? `The person's theme for this post (every picture and clip follows it): ${squash(row.brief.theme)}` : '',
        row.brief?.blend ? `Also show ${squash(row.brief.blend)} (the brand's reference category) naturally, without changing what the post is about.` : '',
        occasion ? `Occasion: ${occasion.name} (touches such as ${occasion.decor}).` : '',
        references.length ? `This brand's reference designs, the standard to match (agency posts it chose; each is its design system, not its subject or words); follow the one that fits this post best: ${references.map((entry, index) => `${index + 1}. [${entry.name}] ${squash(entry.recipe).slice(0, 1400)}`).join(' ')}` : '',
        pictures.length ? 'Pictures to write (one prompt each, same look across them):' : '',
        ...pictures.map((job) => `- ${job.id}: ${job.title}, ${job.ratio}${job.heading ? `; letter exactly "${job.heading}"` : '; no words'}${job.sub ? ` and under it exactly "${job.sub}"` : ''}${job.body ? '; a white text card with the slide\'s text is added over the lower third later, so keep every word and the main face above it' : ''}${job.description ? `; the writer's idea: ${job.description.slice(0, 200)}` : ''}.`),
        pictures.length ? 'A small logo is added in the top-right corner and a contact strip along the bottom edge later: keep those quiet.' : '',
        video ? `Video clips to write (${video.ratio}), one prompt per scene, for a clip tool; the same people or pet described the same way in every scene so they match; no words in the clips (captions are added in the editor):` : '',
        ...(video?.scenes ?? []).map((scene) => `- scene ${scene.number}${scene.seconds ? ` (${scene.seconds}s)` : ''}: on screen ${scene.visual || '(not described)'}; the voice says "${scene.voiceover.slice(0, 200)}"`),
        'Rules:',
        '- Write each picture prompt as a senior designer\'s brief in labelled sections, one per line, like the examples: Canvas & format; Main visual (who or what, doing what, the camera angle, how big); Light & colour (golden hour and cinematic for a festival, bright airy daylight for tips; the brand colours); Composition (where the headline block and the hero sit, the calm areas, depth of field); Typography (the exact words in quotes, the type style such as an elegant serif or a bold geometric sans, weights, colours, line breaks, a short divider with a small icon); Decorative details; Mood & finish.',
        '- Show the post\'s point at a glance: the relatable moment, or a prop that names the topic; the hero big and close, bright warm light.',
        '- Never mention harm, injury, blood, an accident or anything frightening, not even to exclude it.',
        '- At most two animals, or one person with one animal; write "exactly one" for each one shown.',
        '- Quote only the words given above, each exactly; never ask for other words, numbers, logos or brand names. Do not name the brand or any company.',
        '- Describe places in plain words; never give percentages or split the picture into bands.',
        'Examples of the standard for pictures:',
        ...EXAMPLE_BRIEFS.slice(0, references.length ? 1 : 2).map((example, index) => `${index + 1}. ${example.prompt}`),
      ]
        .filter(Boolean)
        .join('\n'),
      schema: MANUAL_SCHEMA,
      provider: nonSearchingProvider(),
      label: 'media:manual-prompts',
      spend: { siteId: site.id, feature: 'media', entityType: 'marketing_content', entityId: contentId },
    }));
  } catch (err) {
    // Code's own prompts still help a person: never leave the tab empty
    logger.warn(`Manual prompts for ${contentId}: the AI call failed (${err.message}); code's prompts are used`);
  }

  const look = squash(data?.look).slice(0, 300);
  let setAside = 0;
  const items = jobs.map((job) => {
    if (job.kind === 'video') {
      // A clip a person already uploaded stays with its scene when the prompts are written again, but only while the
      // scene is the same: after a rewrite (8 scenes to 5) scene 3 may show something else, and its old clip would not fit
      const before = ((row.manualPrompts?.items ?? []).find((item) => item.kind === 'video')?.scenes ?? []).filter((scene) => scene.clip);
      const same = (old, scene) => old.visual === scene.visual || (old.voiceover && old.voiceover === scene.voiceover);
      const keptClip = (scene) => before.find((old) => old.number === scene.number && same(old, scene))?.clip ?? null;
      const clips = job.scenes.map((scene) => ({ ...scene, prompt: scenePrompt(scene, (data?.scenes ?? []).find((entry) => Number(entry.number) === scene.number)?.prompt, { ratio: job.ratio, look }), ...(keptClip(scene) ? { clip: keptClip(scene) } : {}) }));
      setAside = before.length - clips.filter((scene) => scene.clip).length;
      return { id: job.id, kind: 'video', index: job.index, title: job.title, ratio: job.ratio, scenes: clips, voiceover: clips.map((scene) => scene.voiceover).filter(Boolean).join('\n') };
    }
    const size = sizeFor(job.ratio);
    const layout = designLayout(size, { logo: Boolean(kit.logo), footer: Boolean(kit.phone || kit.footer || kit.handle), panel: Boolean(job.body) });
    const written = String((data?.images ?? []).find((entry) => entry.id === job.id)?.prompt ?? '').split('\n').map(squash).filter(Boolean).join('\n');
    const { prompt, words } = imagePrompt(job, written, { kit, theme, brand: site.name, layout, size });
    return { id: job.id, kind: job.kind, index: job.index, title: job.title, ratio: job.ratio, prompt, words, body: job.body ?? '', counter: job.counter ?? '' };
  });
  const manualPrompts = { version: row.version ?? 1, at: new Date().toISOString(), look, items, written: Boolean(data), ...(setAside > 0 ? { setAside } : {}) };
  const updated = await contentStore.items.update(site.id, contentId, { manualPrompts });
  recordEvent({ actor, siteId: site.id, action: 'marketing.content.manual-prompts', entityType: 'marketing_content', entityId: contentId, platform: row.platform, summary: `Wrote ${items.length} prompt set(s) to make "${row.title}" by hand` });
  return updated;
}

const COPY_INSTEAD = 'Right-click the picture in the tool → Copy image, then click the upload box here and press Ctrl+V.';

/**
 * A picture dragged in from another tab arrives as its link: fetched here (every hop checked to be a public address,
 * the same caps and real-format check as an upload). Many AI tools keep their pictures behind a sign-in; those answer
 * with a way that always works (copy and paste). Returns what `storeUpload` returns.
 */
export async function storeFromLink(link) {
  let url;
  try {
    url = new URL(String(link ?? '').trim());
  } catch {
    throw new HttpError(400, `That is not a link to a picture. ${COPY_INSTEAD}`);
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new HttpError(400, `That picture cannot be fetched from its link. ${COPY_INSTEAD}`);
  let current = url.href;
  for (let hop = 0; hop <= 3; hop += 1) {
    try {
      await assertPublicUrl(current);
    } catch (err) {
      throw new HttpError(400, `That address cannot be used: ${err.message}`);
    }
    let res;
    try {
      res = await fetch(current, { redirect: 'manual', signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': config.crawler.userAgent, Accept: 'image/*' } });
    } catch (err) {
      throw new HttpError(400, `Could not fetch the picture (${err.cause?.code ?? err.message}). ${COPY_INSTEAD}`);
    }
    const next = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && next) {
      current = new URL(next, current).href;
      continue;
    }
    if (!res.ok) throw new HttpError(400, `${[401, 403].includes(res.status) ? 'That tool keeps its pictures private' : `The site answered ${res.status}`}. ${COPY_INSTEAD}`);
    const type = res.headers.get('content-type') ?? '';
    if (!/^image\//i.test(type)) throw new HttpError(400, `That link is a page, not a picture. ${COPY_INSTEAD}`);
    return storeUpload(Readable.fromWeb(res.body), { declaredType: type, name: 'from-a-link', toJpeg: jpegForUploads });
  }
  throw new HttpError(400, `The link redirected too many times. ${COPY_INSTEAD}`);
}

/** A carousel's media laid out one slide per slot, keeping what is already there (drawSlides lays them out the same way). */
function slidesLayout(row, media, ratio) {
  const slides = (row.body?.slides ?? []).filter((slide) => slide?.heading || slide?.body);
  if (media.length === slides.length && media.every((item) => item.type === 'slide')) return media;
  return slides.map((slide, index) =>
    media[index]?.type === 'slide' ? media[index] : { type: 'slide', description: slide.heading ?? '', aspectRatio: ratio, altText: [slide.heading, slide.body].filter(Boolean).join('. ').slice(0, 300) },
  );
}

/**
 * A person's own picture or video for one of the piece's slots (from the Manual tab). `brand`: put the logo, the
 * contact strip (and on a slide its approved text card and number) on a picture, placed by code (free). Through
 * setMedia, so an approved piece goes back for approval and the change is audited.
 */
export async function manualUpload(site, contentId, index, { brand = false } = {}, actor, upload) {
  const { kit } = await getKit(site);
  let job = null;
  let stored = null;
  return setMedia(
    site,
    contentId,
    async (row, spec) => {
      const jobs = manualJobs(row, { aspect: designAspect(spec?.aspect), videoAspect: spec?.aspect });
      job = jobs.find((entry) => entry.index === Number(index));
      if (!job) throw new HttpError(400, 'That is not one of the pictures or videos this piece needs.');
      const media = job.kind === 'slide' ? slidesLayout(row, row.media ?? [], job.ratio) : [...(row.media ?? [])];
      stored = await upload();
      if (job.kind === 'video' && stored.kind !== 'video') throw new HttpError(400, 'Upload the finished video here (MP4 or MOV).');
      if (job.kind !== 'video' && stored.kind !== 'image') throw new HttpError(400, 'Upload a picture here (JPEG, PNG or WebP).');
      let item = stored;
      if (brand && stored.kind === 'image') {
        const size = sizeFor(job.ratio);
        const buffer = await stampBrand({ kit, assets: await assetsFor(kit), size, raw: await readStored(stored.url), body: job.kind === 'slide' ? job.body : '', counter: job.kind === 'slide' ? job.counter : '' });
        item = await storeBuffer(buffer, { name: 'made-by-hand.jpg', format: 'jpg', ...size });
      }
      const position = job.kind === 'slide' ? job.index : mediaPosition(media, job.index, { adding: true });
      const slot = media[position] ?? { type: job.kind === 'video' ? 'video' : job.kind === 'slide' ? 'slide' : 'image', description: job.title, aspectRatio: job.ratio, altText: '' };
      const entry = {
        ...stripAttachment(slot),
        ...item,
        type: slot.type,
        aspectRatio: slot.aspectRatio || job.ratio,
        ...(item.kind === 'image' ? { drawn: { template: 'manual', heading: job.heading ?? '', branded: Boolean(brand), ...(job.kind === 'slide' ? { index: position } : {}) } } : {}),
        credit: { source: 'Made by hand' },
      };
      return position === media.length ? [...media, entry] : media.map((current, i) => (i === position ? entry : current));
    },
    actor,
    {
      action: 'marketing.content.attach',
      describe: () => ({
        summary: `Uploaded a hand-made ${stored?.kind === 'video' ? 'video' : `${job?.title?.toLowerCase() ?? 'picture'}${brand ? ' (logo and contact strip added)' : ''}`} to`,
        details: { kind: 'manual', index: job?.index ?? null, branded: Boolean(brand), url: stored?.url ?? null },
      }),
    },
  );
}

/** The piece and its Manual video item, or an HttpError: the prompts must be written first. */
async function videoItemOf(site, contentId) {
  const row = await contentStore.items.get(site.id, contentId);
  if (!row) throw new HttpError(404, 'Content not found');
  const items = row.manualPrompts?.items ?? [];
  const video = items.find((item) => item.kind === 'video');
  if (!video) throw new HttpError(409, 'Write the prompts on the Manual tab first: this piece has no video scenes there yet.');
  return { row, items, video };
}

/**
 * A person's own clip for one scene of the video (the Manual tab): stored, measured, and kept with the scene's
 * prompt until "Make my video" joins the clips (makeManualVideo). Not on the piece yet, so the approval is untouched.
 */
export async function uploadSceneClip(site, contentId, number, actor, upload) {
  const { row, items, video } = await videoItemOf(site, contentId);
  const scene = video.scenes.find((entry) => entry.number === Number(number));
  if (!scene) throw new HttpError(400, 'That is not one of this video’s scenes.');
  const stored = await upload();
  if (stored.kind !== 'video') throw new HttpError(400, 'Upload the scene’s video clip here (MP4, MOV or WebM).');
  const probe = await mediaSeconds(await mediaFile(stored.url.split('/').pop()));
  const clip = { url: stored.url, name: stored.name ?? null, seconds: probe?.seconds ?? null, width: probe?.width ?? null, height: probe?.height ?? null };
  const next = items.map((item) => (item === video ? { ...item, scenes: item.scenes.map((entry) => (entry === scene ? { ...entry, clip } : entry)) } : item));
  const updated = await contentStore.items.update(site.id, contentId, { manualPrompts: { ...row.manualPrompts, items: next } });
  recordEvent({ actor, siteId: site.id, action: 'marketing.content.manual-clip', entityType: 'marketing_content', entityId: contentId, platform: row.platform, summary: `Added a clip for scene ${scene.number} of "${row.title}"`, details: { scene: scene.number, url: stored.url, seconds: clip.seconds } });
  return updated;
}

/** Takes a scene's own clip off (the file stays on disk); the scene goes back to stock footage or a picture. */
export async function removeSceneClip(site, contentId, number, actor) {
  const { row, items, video } = await videoItemOf(site, contentId);
  const next = items.map((item) => (item === video ? { ...item, scenes: item.scenes.map((entry) => (entry.number === Number(number) ? { ...entry, clip: null } : entry)) } : item));
  const updated = await contentStore.items.update(site.id, contentId, { manualPrompts: { ...row.manualPrompts, items: next } });
  recordEvent({ actor, siteId: site.id, action: 'marketing.content.manual-clip', entityType: 'marketing_content', entityId: contentId, platform: row.platform, summary: `Removed the clip for scene ${number} of "${row.title}"` });
  return updated;
}

/**
 * "Make my video": the video engine joins the person's own clips in scene order (a scene without one gets stock
 * footage or a picture, as usual) and adds the voice, captions, logo, music and end card from the brand kit. One
 * job, like the agent's own videos; the finished video goes on the piece when it is done. Returns the job.
 */
export async function makeManualVideo(site, contentId, actor) {
  const { video } = await videoItemOf(site, contentId);
  const ownClips = {};
  for (const scene of video.scenes) {
    if (!scene.clip?.url) continue;
    const file = await mediaFile(scene.clip.url.split('/').pop());
    if (!file) continue;
    ownClips[scene.planIndex ?? scene.number - 1] = { file, width: scene.clip.width, height: scene.clip.height, seconds: scene.clip.seconds };
  }
  if (!Object.keys(ownClips).length) throw new HttpError(409, 'Add at least one scene clip first.');
  return startVideo(site, contentId, actor, { ownClips });
}
