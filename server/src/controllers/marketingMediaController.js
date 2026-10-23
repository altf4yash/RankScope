import { aiPhotoOptions, uploadMusic, drawCard, drawSlides, drawStory, getKit, jpegForUploads, previewKit, saveKit, suggestPhotos, uploadLogo, useDesignOption } from '../services/marketing/media/index.js';
import { makeManualVideo, manualUpload, removeSceneClip, storeFromLink, uploadSceneClip, writeManualPrompts } from '../services/marketing/media/manual.js';
import { storeUpload } from '../services/marketing/publishing/uploads.js';
import { addReference, listReferences, removeReference } from '../services/marketing/media/references.js';
import { photoPreview, searchPhotos } from '../services/marketing/media/pixabay.js';
import { startVideo, stopVideo, useVideoOption, videoJob } from '../services/marketing/video/index.js';
import { recordEvent } from '../services/audit/index.js';
import { premiumStatus } from '../services/marketing/premium/index.js';
import { musicSourceFor } from '../services/marketing/video/music.js';
import { elevenVoices } from '../services/marketing/premium/eleven.js';
import { siteStore } from '../store/siteStore.js';
import { contentStore } from '../store/contentStore.js';
import { autoMedia } from '../services/marketing/media/auto.js';
import { HttpError } from '../utils/errors.js';

/** `/api/sites/:id/marketing` media studio (M8): the brand kit, stock photos, drawn slides and cards. */

async function findSite(id) {
  const site = await siteStore.get(id);
  if (!site) throw new HttpError(404, 'Site not found');
  return site;
}

export const marketingMediaController = {
  /** POST /content/:contentId/auto-media: the media agent again, now ("Try again now" on a piece it could not finish) */
  async autoMedia(req, res) {
    const site = await findSite(req.params.id);
    if (!(await contentStore.items.get(site.id, req.params.contentId))) throw new HttpError(404, 'Content not found');
    await autoMedia(site, req.params.contentId);
    const row = await contentStore.items.get(site.id, req.params.contentId);
    res.json({ mediaAgent: row?.mediaAgent ?? null, media: row?.media ?? [] });
  },

  /** GET /brand-kit */
  async kit(req, res) {
    res.json(await getKit(await findSite(req.params.id)));
  },

  /** PUT /brand-kit `{ colors?, fonts?, footer?, handle?, logo?: null }` */
  async saveKit(req, res) {
    res.json(await saveKit(await findSite(req.params.id), req.body ?? {}, req.actor));
  },

  /** POST /brand-kit/music?mood=&source=&licence= — an audio track as the body (its Content-Type; the name in X-File-Name) */
  async uploadMusic(req, res) {
    const site = await findSite(req.params.id);
    const query = (key) => (typeof req.query[key] === 'string' ? req.query[key] : '');
    res.json(await uploadMusic(site, req, { declaredType: req.get('content-type') ?? '', name: req.get('x-file-name'), mood: query('mood') || 'warm', source: query('source'), licenceUrl: query('licence') }, req.actor));
  },

  /** POST /brand-kit/logo — the image itself as the body (its Content-Type; the name in X-File-Name) */
  async uploadLogo(req, res) {
    const site = await findSite(req.params.id);
    res.json(await uploadLogo(site, req, { declaredType: req.get('content-type') ?? '', name: req.get('x-file-name') }, req.actor));
  },

  /** GET /brand-kit/references — the agency posts this brand chose as its design standard, each with its recipe */
  async references(req, res) {
    const site = await findSite(req.params.id);
    res.json({ references: await listReferences(site) });
  },

  /** POST /brand-kit/references — a reference design as the body (a picture), read once into its recipe (~2¢) */
  async addReference(req, res) {
    const site = await findSite(req.params.id);
    const upload = () => storeUpload(req, { declaredType: req.get('content-type') ?? '', name: req.get('x-file-name'), toJpeg: jpegForUploads });
    res.status(201).json({ reference: await addReference(site, upload, req.actor) });
  },

  /** POST /brand-kit/references/link `{ url }` — a reference design dragged in from another tab, fetched by its link */
  async addReferenceLink(req, res) {
    const site = await findSite(req.params.id);
    res.status(201).json({ reference: await addReference(site, () => storeFromLink(req.body?.url), req.actor) });
  },

  /** DELETE /brand-kit/references/:refId */
  async removeReference(req, res) {
    const site = await findSite(req.params.id);
    res.json({ references: await removeReference(site, req.params.refId, req.actor) });
  },

  /** POST /brand-kit/preview `{ kit?, template?, aspect? }` — a sample card as image/jpeg (nothing stored) */
  async preview(req, res) {
    const site = await findSite(req.params.id);
    const jpeg = await previewKit(site, req.body?.kit ?? null, { template: req.body?.template, aspect: req.body?.aspect });
    res.set('Cache-Control', 'no-store').type('image/jpeg').send(jpeg);
  },

  /** GET /media/photos?q=&orientation=&page= — Pixabay search (previews only) */
  async photos(req, res) {
    await findSite(req.params.id);
    res.json(await searchPhotos(req.query.q, { orientation: req.query.orientation, page: req.query.page }));
  },

  /** GET /media/photos/:photoId/preview — a search result's preview, through this server (Pixabay refuses other sites) */
  async photoPreview(req, res) {
    await findSite(req.params.id);
    const { buffer, type } = await photoPreview(req.params.photoId);
    res.set('Cache-Control', 'private, max-age=86400').type(type).send(buffer);
  },

  /** GET /content/:contentId/photos?index= — stock photos suggested for the piece's picture, best first */
  async suggestPhotos(req, res) {
    const site = await findSite(req.params.id);
    res.json(await suggestPhotos(site, req.params.contentId, { index: req.query.index }));
  },

  /** GET /premium — premium media: which services are set up, this month's budget and spend, the prices */
  async premium(req, res) {
    res.json(await premiumStatus(await findSite(req.params.id)));
  },

  /** GET /premium/voices — the ElevenLabs voices the account can use */
  async premiumVoices(req, res) {
    await findSite(req.params.id);
    res.json({ voices: await elevenVoices() });
  },

  /** POST /content/:contentId/video `{ voice?, captions?, hook?, music? }` — start making the piece's video (Reel, Short, YouTube); answers the job */
  async startVideo(req, res) {
    const site = await findSite(req.params.id);
    const choice = (key) => (typeof req.body?.[key] === 'boolean' ? req.body[key] : undefined);
    res.status(202).json({ job: await startVideo(site, req.params.contentId, req.actor, { voice: choice('voice'), captions: choice('captions'), hook: choice('hook'), music: choice('music') }) });
  },

  /** DELETE /content/:contentId/video — stop the video being made (the Stop button); answers the job */
  async stopVideo(req, res) {
    const site = await findSite(req.params.id);
    const row = await contentStore.items.get(site.id, req.params.contentId);
    if (!row) throw new HttpError(404, 'Content not found');
    const job = stopVideo(row.id);
    recordEvent({ actor: req.actor, siteId: site.id, action: 'marketing.content.video-stop', entityType: 'marketing_content', entityId: row.id, platform: row.platform, summary: `Stopped making the video for "${row.title}"` });
    res.json({ job });
  },

  /** GET /content/:contentId/video — the latest video job for the piece (null when none), and the kit's default voice choice */
  async videoJob(req, res) {
    const site = await findSite(req.params.id);
    const { kit, voiceBlocked } = await getKit(site);
    const premium = await premiumStatus(site);
    const eleven = premium.elevenlabs && premium.budgetUsd > 0;
    const fal = premium.fal && premium.budgetUsd > 0;
    res.json({
      job: videoJob(req.params.contentId),
      // Why the kit's voice cannot speak (null when it can): the voiceover is off until it is set up
      voiceBlocked,
      defaults: { voice: kit.videoVoice !== false && !voiceBlocked, captions: kit.videoCaptions !== false || Boolean(voiceBlocked && kit.videoVoice !== false), hook: Boolean(kit.videoHookClip) && premium.fal && premium.budgetUsd > 0, music: Boolean(musicSourceFor(kit, undefined, { eleven, fal })) },
      // What ticking "Background music" would use: the free library, fal.ai or ElevenLabs (paid), or nothing yet ('missing')
      music: { source: musicSourceFor(kit, true, { eleven, fal }), tracks: (kit.music ?? []).length },
      premium: { ...premium, voiceProvider: kit.voice?.provider ?? 'google' },
    });
  },

  /** POST /content/:contentId/visuals/ai-options `{ index?, template?, heading?, count? }`: free AI photos to pick one from */
  async aiPhotoOptions(req, res) {
    const site = await findSite(req.params.id);
    res.json(await aiPhotoOptions(site, req.params.contentId, req.body ?? {}, req.actor));
  },

  /** POST /content/:contentId/manual-prompts: the Manual tab's prompts for making the piece's media by hand (one AI call) */
  async manualPrompts(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await writeManualPrompts(site, req.params.contentId, req.actor) });
  },

  /** POST /content/:contentId/manual/:index/upload?brand=1 — a hand-made picture or video as the body; brand adds the logo and contact strip */
  async manualUpload(req, res) {
    const site = await findSite(req.params.id);
    const upload = () => storeUpload(req, { declaredType: req.get('content-type') ?? '', name: req.get('x-file-name'), toJpeg: jpegForUploads });
    res.json({ content: await manualUpload(site, req.params.contentId, req.params.index, { brand: req.query.brand === '1' }, req.actor, upload) });
  },

  /** POST /content/:contentId/manual/:index/link `{ url, brand? }` — a picture dragged in from another tab, fetched by its link */
  async manualLink(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await manualUpload(site, req.params.contentId, req.params.index, { brand: req.body?.brand === true }, req.actor, () => storeFromLink(req.body?.url)) });
  },

  /** POST /content/:contentId/manual/scene/:number/upload — a person's own clip for one scene of the video (the body) */
  async manualSceneUpload(req, res) {
    const site = await findSite(req.params.id);
    const upload = () => storeUpload(req, { declaredType: req.get('content-type') ?? '', name: req.get('x-file-name') });
    res.json({ content: await uploadSceneClip(site, req.params.contentId, req.params.number, req.actor, upload) });
  },

  /** DELETE /content/:contentId/manual/scene/:number — the scene goes back to stock footage or a picture */
  async manualSceneRemove(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await removeSceneClip(site, req.params.contentId, req.params.number, req.actor) });
  },

  /** POST /content/:contentId/manual/video — join the person's clips into the finished video (voice, captions, logo, music) */
  async manualVideo(req, res) {
    const site = await findSite(req.params.id);
    res.status(202).json({ job: await makeManualVideo(site, req.params.contentId, req.actor) });
  },

  /** POST /content/:contentId/design-options/:optionId/use: a kept AI design (paid for, passed or not) goes on the piece */
  async useDesignOption(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await useDesignOption(site, req.params.contentId, { optionId: req.params.optionId }, req.actor) });
  },

  /** POST /content/:contentId/video/use `{ optionId }` (a kept earlier video) or `{ mediaIndex }` (one of the piece's own extra videos): it becomes the piece's video */
  async useVideo(req, res) {
    const site = await findSite(req.params.id);
    const optionId = typeof req.body?.optionId === 'string' ? req.body.optionId : null;
    const mediaIndex = Number.isInteger(req.body?.mediaIndex) ? req.body.mediaIndex : null;
    if (!optionId && mediaIndex === null) throw new HttpError(400, 'Choose the video to use.');
    res.json({ content: await useVideoOption(site, req.params.contentId, { optionId, mediaIndex }, req.actor) });
  },

  /** POST /content/:contentId/visuals `{ kind: 'slides' | 'story', photoId? }` or `{ kind: 'card', index?, template, heading, body, photoId? }` */
  async visuals(req, res) {
    const site = await findSite(req.params.id);
    const body = req.body ?? {};
    const content =
      body.kind === 'slides'
        ? await drawSlides(site, req.params.contentId, { photoId: body.photoId ?? null }, req.actor)
        : body.kind === 'story'
          ? await drawStory(site, req.params.contentId, { photoId: body.photoId ?? null }, req.actor)
          : await drawCard(site, req.params.contentId, body, req.actor);
    res.json({ content });
  },
};
