/**
 * n8n, as pure functions: what the app sends a workflow, what it accepts back, and what n8n may push
 * in. No I/O.
 *
 * The contract is deliberately small and plain JSON, so a workflow can be built in n8n's editor
 * without code: a Webhook node (Header Auth on `X-RankScope-Secret`), a Switch on `platform`, the
 * platform's own node, and a "Respond to Webhook" node returning `{ ok, externalId, url }`.
 */

import { currentMediaUrl, isPrivateLink } from '../../services/marketing/publishing/uploads.js';

export const SECRET_HEADER = 'x-rankscope-secret';
export const CONTRACT_VERSION = 1;

/** Platforms a workflow can be told it handles, with how they are labelled. */
export const N8N_PLATFORMS = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  x: 'X',
  youtube: 'YouTube',
  google_business: 'Google Business Profile',
};

/** Validates what a person typed when connecting. Pure. Returns `{ settings, secret }` or `{ error }`. */
export function parseConnectRequest(body = {}) {
  const webhookPath = String(body.webhookPath ?? '').trim();
  if (!/^\/webhook(-test)?\/[A-Za-z0-9/_-]{1,200}$/.test(webhookPath)) {
    return { error: 'The webhook path is the part after your n8n address, like /webhook/rankscope-publish.' };
  }
  const secret = String(body.secret ?? '').trim();
  if (secret.length < 24 || /\s/.test(secret)) return { error: 'The secret must be at least 24 characters with no spaces. Use "Generate".' };
  // Accounts (several per platform), or the older list of platforms (one account each)
  const raw = Array.isArray(body.accounts) && body.accounts.length
    ? body.accounts
    : [...new Set(Array.isArray(body.platforms) ? body.platforms : [])].map((platform) => ({ platform, name: body.names?.[platform] }));
  const parsed = parseAccounts(raw);
  if (parsed.error) return parsed;
  return { settings: { webhookPath, accounts: parsed.accounts }, secret };
}

const MAX_ACCOUNTS = 40;
/** A Google Business Profile location: `accounts/1/locations/2`, or the short `1:2`. */
const GBP_LOCATION = /^(accounts\/\d{1,30}\/locations\/\d{1,30}|\d{1,30}:\d{1,30})$/;

/**
 * Validates a list of accounts the workflow posts to. Pure.
 *
 * An account is a platform, the name people know it by, and the platform's own id for it (a Facebook
 * Page id, an Instagram account id, a LinkedIn organisation id…). The id is what the workflow posts to;
 * it may be left empty for a platform with one account, where the workflow knows where to post.
 *
 * @returns {{ accounts: { platform, name, targetId }[] } | { error: string }}
 */
export function parseAccounts(list = []) {
  if (!Array.isArray(list) || !list.length) return { error: 'Add at least one account the workflow posts to.' };
  if (list.length > MAX_ACCOUNTS) return { error: `At most ${MAX_ACCOUNTS} accounts.` };
  const accounts = [];
  const seen = new Set();
  for (const [index, entry] of list.entries()) {
    const platform = String(entry?.platform ?? '');
    if (!N8N_PLATFORMS[platform]) return { error: `Account ${index + 1}: "${platform}" is not a platform the workflow can post to.` };
    const targetId = String(entry?.targetId ?? '').trim() || null;
    // A Google Business Profile location is a path (accounts/<id>/locations/<id>); every other id is one word
    if (targetId && platform === 'google_business' && !GBP_LOCATION.test(targetId)) {
      return { error: `Account ${index + 1}: a Google Business Profile ID is accounts/<account id>/locations/<location id> (or <account id>:<location id>).` };
    }
    if (targetId && platform !== 'google_business' && !/^[A-Za-z0-9:._-]{1,190}$/.test(targetId)) return { error: `Account ${index + 1}: the ID may contain only letters, numbers and : . _ -` };
    const key = `${platform}:${targetId ?? ''}`;
    if (seen.has(key)) return { error: `${N8N_PLATFORMS[platform]} ${targetId ? `"${targetId}"` : 'without an ID'} is listed twice.` };
    seen.add(key);
    const name = String(entry?.name ?? '').trim().slice(0, 120) || (targetId ? `${N8N_PLATFORMS[platform]} ${targetId}` : N8N_PLATFORMS[platform]);
    accounts.push({ platform, name, targetId });
  }
  // With several accounts on one platform, the workflow can only tell them apart by their ids
  for (const platform of new Set(accounts.map((account) => account.platform))) {
    const same = accounts.filter((account) => account.platform === platform);
    if (same.length > 1 && same.some((account) => !account.targetId)) {
      return { error: `With more than one ${N8N_PLATFORMS[platform]} account, each needs its ID so the workflow knows where to post.` };
    }
  }
  return { accounts };
}

/** The accounts a connection holds; an older connection stored only platforms. Pure. */
export const accountsOf = (settings = {}) =>
  settings.accounts?.length
    ? settings.accounts
    : (settings.platforms ?? []).map((platform) => ({ platform, name: settings.names?.[platform] || N8N_PLATFORMS[platform], targetId: null }));

/**
 * The channels a connection offers: one per account. Pure. An account without an id keeps the older
 * channel id (`n8n:<platform>`), so a site connected before accounts existed keeps its channel.
 */
export function channelsFrom(settings = {}) {
  return accountsOf(settings).map((account) => ({
    externalId: account.targetId ? `n8n:${account.platform}:${account.targetId}` : `n8n:${account.platform}`,
    platform: account.platform,
    network: 'n8n',
    name: account.name,
    details: { label: `${N8N_PLATFORMS[account.platform]} via n8n`, targetId: account.targetId },
  }));
}

const attached = (media, kind) => (media ?? []).filter((item) => item?.url && (kind === 'video' ? item.kind === 'video' : item.kind !== 'video'));

/** Platforms that fetch our media from the internet themselves (a link to this computer fails on their side). */
const FETCH_BY_LINK = { facebook: 'Facebook', instagram: 'Instagram', google_business: 'Google' };
/** The buttons a Google Business Profile post can carry (CALL needs no link). */
export const GBP_BUTTONS = ['BOOK', 'ORDER', 'SHOP', 'LEARN_MORE', 'SIGN_UP', 'CALL'];

/**
 * Can the workflow be handed this piece? Pure. The workflow owns the platform rules; this only refuses
 * what no network accepts (a Reel with no video, an Instagram post with nothing to show).
 */
export function supports(piece, channel) {
  const videoFormat = ['reel', 'short', 'video'].includes(piece.format);
  const hasMedia = (piece.media ?? []).some((item) => item?.url);
  // Facebook, Instagram and Google download the media themselves, from the internet: a link to this
  // computer (the app running on a laptop) fails on their side with an unhelpful 403, so say why here instead
  if (FETCH_BY_LINK[channel?.platform]) {
    const local = (piece.media ?? []).find((item) => item?.url && isPrivateLink(currentMediaUrl(item.url)));
    if (local) {
      return {
        ok: false,
        reason: `${FETCH_BY_LINK[channel.platform]} downloads the ${local.kind === 'video' ? 'video' : 'picture'} from the internet, but it is on this computer (${new URL(currentMediaUrl(local.url)).host}). Publish from the deployed server, or attach a public link.`,
      };
    }
  }
  // A Story is its frames (drawn images) or one vertical video; a sticker is added by hand in the app if wanted
  if (piece.format === 'story') {
    if (!['facebook', 'instagram'].includes(channel?.platform)) return { ok: false, reason: 'Stories are posted to Facebook and Instagram only.' };
    if (!attached(piece.media, 'video').length && !attached(piece.media, 'image').length) return { ok: false, reason: 'draw the Story frames (or attach a vertical video) first.' };
    return { ok: true };
  }
  if (channel?.platform === 'x' && (hasMedia || (piece.body?.thread ?? []).filter(Boolean).length)) return { ok: false, reason: 'the n8n workflow posts single text posts to X; threads and posts with images go by hand.' };
  // Formats the workflow has no step for are refused here, at scheduling, rather than failing at the hour
  if (channel?.platform === 'google_business') {
    if (attached(piece.media, 'video').length) return { ok: false, reason: 'Google Business Profile posts take a photo, not a video: attach a photo, or post it by hand.' };
    if (piece.body?.button && !GBP_BUTTONS.includes(String(piece.body.button).trim().toUpperCase())) return { ok: false, reason: `the button must be one of ${GBP_BUTTONS.join(', ')} (it is "${piece.body.button}").` };
    return { ok: true };
  }
  if (channel?.platform === 'linkedin' && piece.format === 'article') return { ok: false, reason: 'LinkedIn articles are written in LinkedIn\'s own editor (its API cannot create them); post it by hand.' };
  // LinkedIn is told a video's size before it is uploaded: a linked video whose size was not given cannot go
  if (channel?.platform === 'linkedin' && attached(piece.media, 'video').length && !attached(piece.media, 'video')[0].size) {
    return { ok: false, reason: 'LinkedIn needs the video\'s file size: upload the video or make it in RankScope (a link whose size is unknown cannot be posted).' };
  }
  if (videoFormat && !attached(piece.media, 'video').length) return { ok: false, reason: 'attach the video (a public link) first.' };
  if (channel?.platform === 'youtube' && !videoFormat) return { ok: false, reason: 'YouTube takes videos only.' };
  if (channel?.platform === 'instagram' && !(piece.media ?? []).some((item) => item?.url)) return { ok: false, reason: 'Instagram needs an image or a video. Attach one first.' };
  if (piece.format === 'carousel' && attached(piece.media, 'image').length < 2) return { ok: false, reason: 'a carousel needs at least two attached images.' };
  return { ok: true };
}

/**
 * The publish event a workflow receives. Pure. Everything a platform node needs, already decided:
 * the caption that is posted (not a Reel's script), the media links, and where to report back if the
 * workflow answers later rather than at once.
 */
export function publishEvent({ post, channel, site, callbackUrl }) {
  const body = post.body ?? {};
  return {
    version: CONTRACT_VERSION,
    event: 'publish',
    idempotencyKey: post.idempotencyKey,
    contentId: post.contentId ?? null,
    site: { id: site?.id ?? null, domain: site?.domain ?? null, name: site?.name ?? null },
    platform: post.platform,
    format: post.format,
    channel: { name: channel?.name ?? null },
    // Which of the business's accounts on this platform: the workflow posts to `account.targetId`
    account: { name: channel?.name ?? null, targetId: channel?.details?.targetId ?? null },
    title: body.title ?? body.titles?.[0] ?? post.title ?? null,
    // The video's bytes: LinkedIn is told the size before the upload starts
    videoSize: attached(post.media, 'video')[0]?.size ?? null,
    // A long YouTube video's custom thumbnail, its picture (a Short shows a frame of the video instead)
    thumbnail: post.platform === 'youtube' && post.format === 'video' ? attached(post.media, 'image')[0]?.url ?? null : null,
    // A LinkedIn carousel goes as one PDF document made from its slides (`post.document`, set at publish time)
    document: post.document ? { url: post.document.url, title: String(body.slides?.[0]?.heading || post.title || 'Document').slice(0, 200), pages: post.document.pages ?? null } : null,
    // Google Business Profile: the button and where it leads
    button: post.platform === 'google_business' && body.button ? String(body.button).trim().toUpperCase() : null,
    link: post.link ?? (site?.domain ? `https://${site.domain}` : null),
    caption: String(post.caption ?? post.text ?? '').trim(),
    description: post.platform === 'youtube' ? body.description ?? null : null,
    tags: body.tags ?? [],
    hashtags: post.hashtags ?? [],
    images: attached(post.media, 'image').map((item) => ({ url: item.url, width: item.width ?? null, height: item.height ?? null, altText: item.altText ?? null })),
    video: attached(post.media, 'video')[0]?.url ?? null,
    thread: post.platform === 'x' ? body.thread ?? [] : [],
    callbackUrl,
  };
}

/**
 * Reads a workflow's answer to a publish event. Pure.
 *   `{ ok: true, externalId?, url? }`  published
 *   `{ accepted: true }`               the workflow will call back (a slow upload)
 *   `{ ok: false, error }`             refused
 */
export function readPublishResponse(json) {
  if (!json || typeof json !== 'object') return { error: 'The workflow answered without JSON. End it with a "Respond to Webhook" node returning { ok, externalId, url }.' };
  const answer = Array.isArray(json) ? json[0] ?? {} : json;
  // `warning`: it went out, but a step after it did not (a YouTube thumbnail the channel may not set)
  if (answer.ok === true) return { state: 'published', externalId: answer.externalId ? String(answer.externalId) : null, url: safeUrl(answer.url), warning: answer.warning ? String(answer.warning).slice(0, 500) : null };
  if (answer.accepted === true) return { state: 'pending', externalId: null, url: null };
  return { error: String(answer.error ?? 'The workflow did not say the post went out (no ok: true).').slice(0, 500) };
}

function safeUrl(value) {
  const text = String(value ?? '').trim();
  return /^https?:\/\/\S{3,990}$/i.test(text) ? text : null;
}

const count = (value) => {
  if (value == null || value === '') return null;
  const number = Number(String(value).replace(/,/g, ''));
  return Number.isFinite(number) && number >= 0 ? Math.round(number) : null;
};

/** YouTube's monetisation figures, kept in `extra` on the day's row. */
export const EXTRA_FIGURES = ['watchHours12m', 'shortsViews90d', 'uploads90d'];

const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? '')) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

/**
 * Validates a metrics push. Pure. Accepts account-level numbers per platform and day, and per-post
 * numbers keyed by the post's id or link. Rows that do not make sense are listed, not guessed at.
 *
 * @returns {{ accounts: object[], posts: object[], problems: string[] }}
 */
export function parseMetrics(payload = {}, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const problems = [];
  const accounts = [];
  const posts = [];
  const known = (platform) => Boolean(N8N_PLATFORMS[platform]);

  for (const [index, row] of (Array.isArray(payload.accounts) ? payload.accounts : []).slice(0, 100).entries()) {
    if (!known(row?.platform)) {
      problems.push(`accounts[${index}]: unknown platform "${row?.platform}"`);
      continue;
    }
    const date = row.date ?? today;
    if (!isDate(date)) {
      problems.push(`accounts[${index}]: date must be YYYY-MM-DD`);
      continue;
    }
    // Figures only some platforms have, which the monetisation thresholds need
    const extra = Object.fromEntries(EXTRA_FIGURES.map((key) => [key, count(row[key])]).filter(([, value]) => value != null));
    accounts.push({
      platform: row.platform,
      metricDate: date,
      followers: count(row.followers),
      views: count(row.views),
      likes: count(row.likes),
      comments: count(row.comments),
      shares: count(row.shares),
      watchMinutes: count(row.watchMinutes),
      ...(Object.keys(extra).length ? { extra } : {}),
    });
  }

  for (const [index, row] of (Array.isArray(payload.posts) ? payload.posts : []).slice(0, 500).entries()) {
    if (!known(row?.platform)) {
      problems.push(`posts[${index}]: unknown platform "${row?.platform}"`);
      continue;
    }
    const externalId = row.externalId != null ? String(row.externalId).slice(0, 190) : null;
    const url = safeUrl(row.url);
    if (!externalId && !url && !row.contentId) {
      problems.push(`posts[${index}]: needs externalId, url or contentId`);
      continue;
    }
    posts.push({
      platform: row.platform,
      contentId: row.contentId ? String(row.contentId).slice(0, 36) : null,
      externalId,
      url,
      views: count(row.views),
      likes: count(row.likes),
      comments: count(row.comments),
      shares: count(row.shares),
      watchMinutes: count(row.watchMinutes),
    });
  }

  if (!accounts.length && !posts.length) problems.push('Nothing to record: send "accounts" and/or "posts".');
  return { accounts, posts, problems };
}

/** The platforms the workflow's metrics branch reads (LinkedIn needs the Community Management API first). */
export const MEASURED_PLATFORMS = ['facebook', 'instagram', 'youtube'];
/** Posts are measured for this long after they go out, newest first, at most this many per run. */
export const MEASURE_DAYS = 30;
export const MEASURE_MAX_POSTS = 60;

/**
 * What a metrics run asks the workflow for. Pure. `accounts` are the connection's accounts; `deliveries`
 * its published deliveries; `channels` map a delivery to its account. Only what the workflow can read
 * goes in: measured platforms, posts with a platform id, published in the last MEASURE_DAYS.
 */
export function metricsRequest({ accounts = [], deliveries = [], channels = [], formats = {}, now = new Date() }) {
  const since = now.getTime() - MEASURE_DAYS * 86_400_000;
  const channelById = new Map(channels.map((channel) => [channel.id, channel]));
  const posts = deliveries
    .filter((delivery) => delivery.status === 'published' && delivery.externalId && delivery.publishedAt && new Date(delivery.publishedAt).getTime() >= since)
    // A Story is gone after a day, and is not read like a post
    .filter((delivery) => formats[delivery.contentId] !== 'story')
    .map((delivery) => ({ delivery, channel: channelById.get(delivery.channelId) }))
    .filter(({ channel }) => channel && MEASURED_PLATFORMS.includes(channel.platform))
    .sort((a, b) => new Date(b.delivery.publishedAt) - new Date(a.delivery.publishedAt))
    .slice(0, MEASURE_MAX_POSTS)
    .map(({ delivery, channel }) => ({
      platform: channel.platform,
      externalId: String(delivery.externalId),
      contentId: delivery.contentId,
      account: channel.details?.targetId ?? null,
    }));
  return {
    accounts: accounts.filter((account) => MEASURED_PLATFORMS.includes(account.platform) && account.targetId).map(({ platform, name, targetId }) => ({ platform, name, targetId })),
    posts,
  };
}

/**
 * Reads the workflow's answer to a metrics run. Pure. Accounts come back one per Page or channel; the
 * dashboard keeps one row per platform and day, so a platform's accounts are added up (two Pages'
 * followers are the brand's followers on Facebook). Errors the workflow met are kept as words.
 */
export function readMetricsAnswer(answer, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const body = Array.isArray(answer) ? answer[0] : answer;
  if (!body || typeof body !== 'object' || (!Array.isArray(body.accounts) && !Array.isArray(body.posts))) {
    return { accounts: [], posts: [], errors: ['The workflow did not answer the metrics run. Rebuild it in n8n (Publishing → Rebuild the workflow in n8n).'] };
  }
  const totals = new Map();
  for (const row of body.accounts ?? []) {
    if (!MEASURED_PLATFORMS.includes(row?.platform)) continue;
    const sum = totals.get(row.platform) ?? { platform: row.platform, date: today };
    for (const key of ['followers', 'views', 'likes', 'comments', 'shares', 'watchMinutes']) {
      const value = count(row[key]);
      if (value != null) sum[key] = (sum[key] ?? 0) + value;
    }
    totals.set(row.platform, sum);
  }
  const posts = (body.posts ?? []).filter((row) => MEASURED_PLATFORMS.includes(row?.platform) && row.externalId);
  const errors = (Array.isArray(body.errors) ? body.errors : []).map((error) => String(error).slice(0, 300)).slice(0, 20);
  // A rebuilt workflow returns each account's live profile beside its numbers (M10: Social Profile SEO)
  const text = (value, max = 3000) => (value == null || value === '' ? null : String(value).slice(0, max));
  const profiles = (body.accounts ?? [])
    .filter((row) => MEASURED_PLATFORMS.includes(row?.platform) && row.profile && typeof row.profile === 'object')
    .map((row) => ({
      platform: row.platform,
      targetId: String(row.targetId ?? ''),
      ...Object.fromEntries(['name', 'username', 'bio', 'description', 'website', 'phone', 'email', 'category', 'address', 'link', 'keywords'].map((key) => [key, text(row.profile[key])])),
    }));
  // New comments on the brand's posts (a rebuilt workflow), for the Inbox
  const comments = (Array.isArray(body.comments) ? body.comments : [])
    .filter((row) => MEASURED_PLATFORMS.includes(row?.platform) && row.id && String(row.text ?? '').trim())
    .slice(0, 300)
    .map((row) => ({ platform: row.platform, id: String(row.id).slice(0, 190), postId: row.postId ? String(row.postId).slice(0, 190) : null, contentId: row.contentId ?? null, account: row.account ? String(row.account) : null, author: text(row.author, 120), text: String(row.text).trim().slice(0, 2000), at: text(row.at, 40) }));
  // Which accounts answered at all: a post's "does not exist" counts only when its own account was read
  const answered = (body.accounts ?? []).filter((row) => MEASURED_PLATFORMS.includes(row?.platform) && row.targetId != null).map((row) => ({ platform: row.platform, targetId: String(row.targetId) }));
  return { accounts: [...totals.values()], posts, profiles, comments, errors, answered };
}

/** The workflow's words for a post the platform says does not exist (METRICS_ANSWER_CODE writes them). */
const GONE_ERROR = /^(Facebook|Instagram) post (\S+): not found \(deleted\?\)$|^YouTube video (\S+): not found \(deleted\?\)$/;

/**
 * The posts a metrics run found gone, from its error lines. Pure.
 *
 * Facebook answers a missing permission with the same words as a deleted post ("does not exist, cannot be
 * loaded due to missing permissions"), so a Facebook or Instagram post counts only when its own account
 * was read in the same run: the sign-in worked, so the post itself is what is missing. YouTube leaves a
 * deleted video out of an answer that otherwise worked, which is never a sign-in problem.
 *
 * @param {{ errors: string[], answered: {platform,targetId}[], posts: {platform,externalId,account}[] }} run
 * @returns {{ platform: string, externalId: string }[]}
 */
export function postsGone({ errors = [], answered = [], posts = [] }) {
  const read = new Set(answered.map((row) => `${row.platform}|${row.targetId}`));
  const out = [];
  for (const line of errors) {
    const match = GONE_ERROR.exec(String(line));
    if (!match) continue;
    const platform = match[1] ? match[1].toLowerCase() : 'youtube';
    const externalId = match[2] ?? match[3];
    const asked = posts.find((post) => post.platform === platform && String(post.externalId) === externalId);
    if (!asked) continue;
    if (platform !== 'youtube' && !(asked.account && read.has(`${platform}|${asked.account}`))) continue;
    out.push({ platform, externalId });
  }
  return out;
}

/** Validates a late publish result (a workflow that answered `accepted` earlier). Pure. */
export function parseResult(payload = {}) {
  const idempotencyKey = String(payload.idempotencyKey ?? '');
  if (!/^[a-f0-9]{64}$/.test(idempotencyKey)) return { error: 'idempotencyKey is missing (send back the one the publish event carried).' };
  if (payload.ok === true) return { idempotencyKey, ok: true, externalId: payload.externalId ? String(payload.externalId).slice(0, 190) : null, url: safeUrl(payload.url) };
  return { idempotencyKey, ok: false, error: String(payload.error ?? 'The workflow reported a failure without a reason.').slice(0, 500) };
}

