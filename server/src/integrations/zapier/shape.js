/**
 * Publishing through Zapier, as pure functions: which piece can go where, the exact Zapier action call
 * for it, and reading the answer. No I/O, so every rule is unit-tested.
 *
 * The actions and their parameters are Zapier's own, read from `inspect_zapier_actions` on
 * 2026-10-03, and are the same ones the senior's reference app (Postroom) calls:
 *   Facebook Pages      page_stream (post, up to 10 photos), page_video
 *   Instagram Business  publish_media_v2 (1–10 photos: post or carousel), publish_video (Reel)
 *   YouTube             upload_video
 */

export const APPS = {
  facebook: { selectedApi: 'FacebookV2CLIAPI', label: 'Facebook Page', network: 'facebook_page' },
  instagram: { selectedApi: 'InstagramBusinessCLIAPI', label: 'Instagram Business', network: 'instagram_business' },
  youtube: { selectedApi: 'YouTubeV4CLIAPI', label: 'YouTube channel', network: 'youtube_channel' },
};

export const ACTIONS = {
  facebookPost: { selected_api: 'FacebookV2CLIAPI', action: 'page_stream', tool_name: 'facebook_pages_create_page_post' },
  facebookVideo: { selected_api: 'FacebookV2CLIAPI', action: 'page_video', tool_name: 'facebook_pages_create_page_video' },
  instagramPhotos: { selected_api: 'InstagramBusinessCLIAPI', action: 'publish_media_v2', tool_name: 'instagram_for_business_publish_photo_s' },
  instagramVideo: { selected_api: 'InstagramBusinessCLIAPI', action: 'publish_video', tool_name: 'instagram_for_business_publish_video' },
  youtubeVideo: { selected_api: 'YouTubeV4CLIAPI', action: 'upload_video', tool_name: 'youtube_upload_video' },
};

/** The dynamic list a channel is chosen from, per app: which action and which of its fields. */
export const CHANNEL_SOURCES = {
  facebook: { tool_name: 'facebook_pages_create_page_post', enum_property: 'page' },
  instagram: { tool_name: 'instagram_for_business_publish_photo_s', enum_property: 'instagramPageId' },
};

// Formats each network accepts, from the action help texts
const FACEBOOK_IMAGE = new Set(['jpg', 'png', 'gif', 'bmp', 'tiff']);
const INSTAGRAM_IMAGE = new Set(['jpg', 'png', 'gif', 'bmp']);
const FACEBOOK_IMAGE_BYTES = 4 * 1024 * 1024;

const images = (media) => (media ?? []).filter((item) => item?.url && item.kind !== 'video' && item.width && item.height);
const videos = (media) => (media ?? []).filter((item) => item?.url && item.kind === 'video');

const tagsOf = (list) => (list ?? []).filter(Boolean).map((tag) => `#${String(tag).replace(/^#+/, '')}`).join(' ');
const join = (...parts) => parts.flat().filter((part) => part != null && String(part).trim()).join('\n\n');

/**
 * The text that is posted, which is not always the stored copy: a Reel's stored text is its shooting
 * script, a carousel's includes the slide text that lives on the images. `caption` (the spec's
 * `checkText`, which the quality review measures) is used when the engine supplies it.
 */
export const captionOf = (post) => String(post.caption ?? post.text ?? '').trim();

/** YouTube's title and description for a long video or a Short. Pure. */
export function youtubeFields(post) {
  const body = post.body ?? {};
  const title = String((post.format === 'short' ? body.title : body.titles?.[0]) || post.title || '').slice(0, 100);
  const description = post.format === 'short' ? join(body.caption, body.cta, tagsOf(body.hashtags)) : join(body.description, body.cta, tagsOf(body.hashtags));
  return { title, description: description || captionOf(post), tags: (body.tags ?? []).slice(0, 30) };
}

/**
 * Can Zapier post this piece to this channel? Pure. Refusals carry a reason the screen shows; the
 * piece can always be posted by hand instead.
 */
export function supports(piece, channel) {
  const platform = channel?.platform;
  const pictures = images(piece.media);
  const clips = videos(piece.media);
  const isVideoFormat = ['reel', 'video', 'short'].includes(piece.format);

  if (piece.format === 'story') return { ok: false, reason: 'Stories cannot be posted through Zapier.' };

  if (platform === 'facebook') {
    if (isVideoFormat) return clips.length ? { ok: true } : { ok: false, reason: 'attach the video (a public link) first.' };
    if (!['post', 'carousel'].includes(piece.format)) return { ok: false, reason: `a Facebook ${piece.format} is not something Zapier can post.` };
    if (pictures.length > 10) return { ok: false, reason: 'at most 10 photos go in one Facebook post.' };
    const wrong = pictures.find((item) => item.format && !FACEBOOK_IMAGE.has(item.format));
    if (wrong) return { ok: false, reason: `Facebook does not take ${wrong.format} images; use JPEG or PNG.` };
    const large = pictures.find((item) => item.size > FACEBOOK_IMAGE_BYTES);
    if (large) return { ok: false, reason: 'Facebook photos must be under 4 MB.' };
    return { ok: true };
  }

  if (platform === 'instagram') {
    if (isVideoFormat) return clips.length ? { ok: true } : { ok: false, reason: 'attach the video (a public link) first.' };
    if (!['post', 'carousel'].includes(piece.format)) return { ok: false, reason: `an Instagram ${piece.format} is not something Zapier can post.` };
    if (!pictures.length) return { ok: false, reason: 'Instagram needs an image. Attach one first.' };
    if (piece.format === 'carousel' && pictures.length < 2) return { ok: false, reason: 'a carousel needs at least two attached images.' };
    if (pictures.length > 10) return { ok: false, reason: 'at most 10 images go in one Instagram post.' };
    const wrong = pictures.find((item) => item.format && !INSTAGRAM_IMAGE.has(item.format));
    if (wrong) return { ok: false, reason: `Instagram does not take ${wrong.format} images; use JPEG or PNG.` };
    return { ok: true };
  }

  if (platform === 'youtube') {
    if (!['video', 'short'].includes(piece.format)) return { ok: false, reason: 'YouTube takes videos only.' };
    if (!clips.length) return { ok: false, reason: 'attach the video (a public link) first.' };
    if (!youtubeFields(piece).title) return { ok: false, reason: 'it needs a title.' };
    return { ok: true };
  }

  return { ok: false, reason: `${platform ?? 'this platform'} is not connected through Zapier yet.` };
}

/**
 * The `execute_zapier_write_action` arguments for a post. Pure.
 *
 * @param {object} post    the engine's post: `{ platform, format, caption, text, title, body, media, channel }`
 * @param {object} channel `{ platform, details: { targetId, connectionId } }`
 */
export function buildCall(post, channel) {
  const caption = captionOf(post);
  const pictures = images(post.media).slice(0, 10).map((item) => item.url);
  const clip = videos(post.media)[0]?.url ?? null;
  const target = channel.details?.targetId;
  const connection = channel.details?.connectionId ? { connection_id: channel.details.connectionId } : {};
  const isVideo = ['reel', 'video', 'short'].includes(post.format);

  if (channel.platform === 'facebook') {
    if (isVideo) return { ...ACTIONS.facebookVideo, ...connection, params: { page: target, source: clip, description: caption, ...(post.body?.title ? { title: post.body.title } : {}) } };
    return { ...ACTIONS.facebookPost, ...connection, params: { page: target, message: caption, ...(pictures.length ? { source: pictures } : {}) } };
  }
  if (channel.platform === 'instagram') {
    const text = caption.slice(0, 2200);
    if (isVideo) return { ...ACTIONS.instagramVideo, ...connection, params: { video: clip, caption: text, instagramPageId: target } };
    return { ...ACTIONS.instagramPhotos, ...connection, params: { media: pictures, caption: text, instagramPageId: target } };
  }
  if (channel.platform === 'youtube') {
    const { title, description, tags } = youtubeFields(post);
    return {
      ...ACTIONS.youtubeVideo,
      ...connection,
      params: { title, description, video: clip, ...(tags.length ? { tags } : {}), privacy_status: 'public', made_for_kids: false },
    };
  }
  throw new Error(`No Zapier action for ${channel.platform}`);
}

/** The first `id` in a Zapier answer, wherever it sits (`results[0].id`, `id`, …). Pure. */
function findId(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 4) return null;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findId(entry, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (value.id != null && ['string', 'number'].includes(typeof value.id)) return String(value.id);
  for (const key of ['results', 'result', 'data', 'output']) {
    const found = findId(value[key], depth + 1);
    if (found) return found;
  }
  return null;
}

/** Zapier's error text, when its answer is a failure. Pure. */
function findError(json, text) {
  if (json && typeof json === 'object') {
    const status = String(json.status ?? json.execution?.status ?? '').toLowerCase();
    if (json.error) return typeof json.error === 'string' ? json.error : json.error.message ?? JSON.stringify(json.error).slice(0, 300);
    if (json.errors?.length) return json.errors.map((entry) => entry.message ?? String(entry)).join('; ');
    if (['error', 'failed', 'failure', 'halted'].includes(status)) return json.message ?? json.execution?.message ?? `Zapier reported ${status}`;
  }
  if (!json && /\b(error|failed)\b/i.test(text ?? '') && !/\bsuccess\b/i.test(text ?? '')) return String(text).slice(0, 300);
  return null;
}

/** A post's public link from its id, where the network's id makes one. Pure. */
export function postUrl(platform, id) {
  if (!id) return null;
  if (platform === 'facebook') return `https://www.facebook.com/${id}`;
  if (platform === 'youtube') return `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
  // Instagram returns a media id, not the shortcode a link needs
  return null;
}

/**
 * Reads a tool call's result: `{ ok, id, url, error }`. Pure.
 *
 * @param {{ isError: boolean, text: string, json: any }} result from the MCP client
 */
export function readResult(result, platform) {
  const error = result.isError ? String(result.text || 'Zapier reported an error').slice(0, 500) : findError(result.json, result.text);
  if (error) return { ok: false, id: null, url: null, error };
  const id = findId(result.json);
  return { ok: true, id, url: postUrl(platform, id), error: null };
}

/**
 * Options from `inspect_zapier_actions` with an `enum_property`: `[{ value, label }]`. The shape is
 * walked loosely (as Postroom does), since Zapier nests the list differently across actions. Pure.
 */
export function readEnumOptions(json) {
  const options = [];
  const walk = (value) => {
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (entry && typeof entry === 'object' && ('value' in entry || 'key' in entry || 'id' in entry) && ('label' in entry || 'name' in entry || 'sample' in entry)) {
          options.push({ value: String(entry.value ?? entry.key ?? entry.id), label: String(entry.label ?? entry.name ?? entry.sample) });
        } else walk(entry);
      }
    } else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  walk(json);
  const seen = new Set();
  return options.filter((option) => (seen.has(option.value) ? false : seen.add(option.value)));
}

/** Connections from `list_zapier_connections`: `[{ id, label }]`. Pure. */
export function readConnections(json) {
  const list = json?.connections ?? json?.results ?? json?.data ?? (Array.isArray(json) ? json : []);
  return (Array.isArray(list) ? list : [])
    .map((entry) => ({ id: String(entry.connection_id ?? entry.id ?? ''), label: String(entry.title ?? entry.label ?? entry.name ?? 'YouTube channel') }))
    .filter((entry) => entry.id);
}
