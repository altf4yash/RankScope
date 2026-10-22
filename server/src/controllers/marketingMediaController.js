import { aiPhotoOptions, uploadMusic, drawCard, drawSlides, drawStory, getKit, previewKit, saveKit, suggestPhotos, uploadLogo, useDesignOption } from '../services/marketing/media/index.js';
import { photoPreview, searchPhotos } from '../services/marketing/media/pixabay.js';
import { startVideo, videoJob } from '../services/marketing/video/index.js';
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

  /** POST /content/:contentId/design-options/:optionId/use: a kept AI design (paid for, passed or not) goes on the piece */
  async useDesignOption(req, res) {
    const site = await findSite(req.params.id);
    res.json({ content: await useDesignOption(site, req.params.contentId, { optionId: req.params.optionId }, req.actor) });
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
