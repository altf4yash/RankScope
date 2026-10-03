/**
 * Zoho Social's shapes, as pure functions: data centres, networks, what can be posted, the request
 * body, and reading the answers. No I/O here, so every rule below is unit-tested against the samples
 * in Zoho's own documentation (API v2, read 2026-10-03).
 */

/**
 * Data centres with both an accounts server and a Social API host documented. Zoho's docs list a UK
 * accounts server without a Social host, and a UAE Social host without an accounts server; neither is
 * offered until both halves are known.
 */
export const DATA_CENTRES = {
  com: { label: 'United States (zoho.com)', accounts: 'https://accounts.zoho.com', api: 'https://social.zoho.com', location: 'us' },
  eu: { label: 'Europe (zoho.eu)', accounts: 'https://accounts.zoho.eu', api: 'https://social.zoho.eu', location: 'eu' },
  in: { label: 'India (zoho.in)', accounts: 'https://accounts.zoho.in', api: 'https://social.zoho.in', location: 'in' },
  'com.au': { label: 'Australia (zoho.com.au)', accounts: 'https://accounts.zoho.com.au', api: 'https://social.zoho.com.au', location: 'au' },
  jp: { label: 'Japan (zoho.jp)', accounts: 'https://accounts.zoho.jp', api: 'https://social.zoho.jp', location: 'jp' },
  ca: { label: 'Canada (zohocloud.ca)', accounts: 'https://accounts.zohocloud.ca', api: 'https://social.zohocloud.ca', location: 'ca' },
  sa: { label: 'Saudi Arabia (zoho.sa)', accounts: 'https://accounts.zoho.sa', api: 'https://social.zoho.sa', location: 'sa' },
};

export const DEFAULT_DATA_CENTRE = 'in';

export const SCOPES = ['ZohoSocial.Organization.READ', 'ZohoSocial.Integration.READ', 'ZohoSocial.Publish.ALL', 'ZohoSocial.Media.ALL'];

/**
 * Which data centre the person's account really lives in, from the OAuth callback.
 *
 * The callback's `accounts-server` is only believed when it is one of the known servers: the token
 * exchange sends our client secret to that host, so an attacker-supplied value must never be used.
 */
export function dataCentreFromCallback({ accountsServer = null, location = null, fallback = DEFAULT_DATA_CENTRE } = {}) {
  if (accountsServer) {
    const normalized = String(accountsServer).replace(/\/+$/, '').toLowerCase();
    const match = Object.entries(DATA_CENTRES).find(([, dc]) => dc.accounts === normalized);
    if (match) return match[0];
  }
  if (location) {
    const match = Object.entries(DATA_CENTRES).find(([, dc]) => dc.location === String(location).toLowerCase());
    if (match) return match[0];
  }
  return DATA_CENTRES[fallback] ? fallback : DEFAULT_DATA_CENTRE;
}

/** Zoho's network codes → our platform ids. A network we do not write for maps to null. */
export const NETWORK_PLATFORM = {
  facebookpage: 'facebook',
  instagram: 'instagram',
  linkedinpage: 'linkedin',
  linkedinprofile: 'linkedin',
  twitter: 'x',
  googlemybusiness: 'google_business',
  youtube: 'youtube',
};

export const NETWORK_LABEL = {
  facebookpage: 'Facebook Page',
  twitter: 'X',
  linkedinprofile: 'LinkedIn Profile',
  linkedinpage: 'LinkedIn Page',
  instagram: 'Instagram',
  googlemybusiness: 'Google Business Profile',
  youtube: 'YouTube',
  pinterest: 'Pinterest',
  tiktok: 'TikTok',
  mastodon: 'Mastodon',
  threadsbyig: 'Threads',
  bluesky: 'Bluesky',
};

/**
 * Channels as the app stores them. A post is addressed to a network within a brand, not to a channel,
 * so two channels on one network cannot be told apart when posting — they are flagged, and refused.
 */
export function toChannels(data = []) {
  const perNetwork = new Map();
  for (const channel of data) perNetwork.set(channel.network, (perNetwork.get(channel.network) ?? 0) + 1);
  return data.map((channel) => ({
    externalId: String(channel.id),
    network: channel.network,
    platform: NETWORK_PLATFORM[channel.network] ?? null,
    name: channel.name ?? NETWORK_LABEL[channel.network] ?? channel.network,
    active: channel.status === 'token_active',
    details: {
      label: NETWORK_LABEL[channel.network] ?? channel.network,
      profileId: channel.profile_id ?? null,
      status: channel.status ?? null,
      imageUrl: channel.image_url ?? null,
      sharedNetwork: perNetwork.get(channel.network) > 1,
    },
  }));
}

const IMAGE_FORMATS = new Set(['post', 'carousel']);

/**
 * Can Zoho Social post this piece to this channel? Pure.
 *
 * The API uploads images only (no video upload), cannot thread on X, and addresses posts by network.
 * Anything it cannot do is refused here with a reason the screen shows, and is posted by hand instead.
 */
export function supports(piece, channel) {
  const network = channel?.network;
  if (!NETWORK_PLATFORM[network]) return { ok: false, reason: `${NETWORK_LABEL[network] ?? network} is not a platform the content engine writes for.` };
  if (channel.details?.status && channel.details.status !== 'token_active') {
    return { ok: false, reason: `the ${channel.details.label ?? network} channel needs reconnecting in Zoho Social.` };
  }
  if (channel.details?.sharedNetwork) {
    return { ok: false, reason: `this Zoho Social brand has more than one ${channel.details.label ?? network} channel, and the API would post to all of them.` };
  }
  if (network === 'youtube') return { ok: false, reason: 'videos cannot be uploaded through the Zoho Social API.' };
  if (!IMAGE_FORMATS.has(piece.format)) return { ok: false, reason: `a ${piece.format} needs a video or a format the API does not publish.` };
  if (piece.platform === 'x' && (piece.body?.thread ?? []).some((post) => String(post).trim())) {
    return { ok: false, reason: 'X threads cannot be posted through the Zoho Social API.' };
  }

  const images = (piece.media ?? []).filter((item) => item?.url && item.width && item.height);
  if (network === 'instagram' && !images.length) return { ok: false, reason: 'Instagram needs an image. Attach one first.' };
  if (piece.format === 'carousel' && images.length < 2) return { ok: false, reason: 'a carousel needs at least two attached images.' };
  if (images.length > 10) return { ok: false, reason: 'at most 10 images can go in one post.' };
  return { ok: true };
}

/**
 * The post text. The rendered copy is what was approved, with one exception: a Google Business
 * piece renders its button as "[Learn more]" for people copying it by hand, which would be posted
 * literally — that line is dropped, since the API's button needs a link the piece does not carry.
 */
export function messageFor(post) {
  const text = String(post.caption ?? post.text ?? '');
  if (post.platform === 'google_business') return text.replace(/\n*\[[^\]\n]{1,40}\]\s*$/, '').trim();
  return text.trim();
}

/**
 * The request body for Publish Post and Create Schedules (section 5.4 of the spec).
 *
 * @param {object} post   the engine's post (`messageFor` input plus `channel.network`)
 * @param {object} options `{ brandId, uploaded: [{ filePath, name, size, format, width, height, altText }], scheduleAt? }`
 */
export function buildPostBody(post, { brandId, uploaded = [], scheduleAt = null }) {
  const message = {
    channels: [{ network: post.channel.network, brand_id: String(brandId) }],
    message: messageFor(post),
    has_media: uploaded.length ? 'image' : 'none',
  };
  if (uploaded.length) {
    message.medias = uploaded.map((item) => ({
      file_path: item.filePath,
      name: item.name,
      size: item.size,
      type: 'image',
      format: item.format,
      width: item.width,
      height: item.height,
      ...(item.altText ? { alt_text: item.altText } : {}),
    }));
  }
  const body = { post: { messages: [message] } };
  if (scheduleAt) {
    body.post.schedule_time = new Date(scheduleAt).getTime();
    body.post.type = 'schedule';
  }
  return body;
}

/**
 * Reads a publish/schedule answer. HTTP 200 is not success: each targeted brand has its own
 * `success`. Returns `{ ok, postId, approvalNeeded, message }`.
 */
export function readPostResult(json, brandId) {
  const entries = Array.isArray(json?.data) ? json.data : [];
  const entry = entries.find((item) => String(item.brand_id) === String(brandId)) ?? entries[0];
  if (!entry) return { ok: false, postId: null, approvalNeeded: false, message: 'Zoho Social returned no result for this brand.' };
  return { ok: entry.success === true, postId: entry.post_id ? String(entry.post_id) : null, approvalNeeded: Boolean(entry.is_approval_needed), message: entry.message ?? null };
}

/**
 * Reads Get Publish Status for the one network a post went to:
 * `published` → published, `unpublished` → failed (with Zoho's error), anything else → still waiting.
 */
export function readPublishStatus(json, network) {
  const entries = Array.isArray(json?.data) ? json.data : [];
  const entry = entries.find((item) => item.network === network) ?? entries[0];
  if (!entry) return { state: 'pending' };
  if (entry.status === 'published') return { state: 'published', networkPostId: entry.post_id ?? null };
  if (entry.status === 'unpublished') return { state: 'failed', error: entry.error?.message ?? 'Zoho Social could not publish it.' };
  return { state: entry.status === 'scheduled' ? 'scheduled' : 'pending' };
}

/**
 * Turns an error body into `{ code, message, oauth }`. Zoho has two shapes: OAuth errors
 * (`{ error: { code, message: 'INVALID_OAUTHTOKEN' } }`) and business errors (`{ code, message }`).
 */
export function readError(json, status) {
  if (json?.error && typeof json.error === 'object' && json.error.message) {
    return { code: json.error.message, message: json.error.message, oauth: true };
  }
  if (typeof json?.error === 'string') return { code: json.error, message: json.error_description ?? json.error, oauth: true };
  return { code: json?.code ?? `HTTP_${status}`, message: json?.message ?? `Zoho Social answered ${status}`, oauth: false };
}

/** Plain-language versions of the errors a person can do something about. */
export const ERROR_HELP = {
  INVALID_OAUTHSCOPE: 'The connection is missing a permission. Reconnect Zoho Social.',
  INVALID_OAUTHTOKEN: 'Zoho Social no longer accepts the saved sign-in. Reconnect it.',
  API_NOT_ALLOWED: 'API access is turned off for this Zoho Social portal. Ask support@zohosocial.com to enable it.',
  PLAN_NOT_SUPPORTED: 'The Zoho Social plan does not allow this.',
  BRAND_NOT_FOUND: 'The Zoho Social brand was removed. Reconnect and choose a brand.',
  BRAND_NOT_ALLOWED: 'The connected Zoho Social user has no access to this brand.',
  CHANNEL_NOT_ALLOWED: 'The connected Zoho Social user may not post to this channel.',
  INSUFFICIENT_PERMISSION: 'The connected Zoho Social user lacks permission for this.',
  PORTAL_NOT_FOUND: 'The Zoho Social portal was not found. Reconnect.',
};
