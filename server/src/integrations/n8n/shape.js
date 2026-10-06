/**
 * n8n, as pure functions: what the app sends a workflow, what it accepts back, and what n8n may push
 * in. No I/O.
 *
 * The contract is deliberately small and plain JSON, so a workflow can be built in n8n's editor
 * without code: a Webhook node (Header Auth on `X-RankScope-Secret`), a Switch on `platform`, the
 * platform's own node, and a "Respond to Webhook" node returning `{ ok, externalId, url }`.
 */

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
    if (targetId && !/^[A-Za-z0-9:._-]{1,190}$/.test(targetId)) return { error: `Account ${index + 1}: the ID may contain only letters, numbers and : . _ -` };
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

/**
 * Can the workflow be handed this piece? Pure. The workflow owns the platform rules; this only refuses
 * what no network accepts (a Reel with no video, an Instagram post with nothing to show).
 */
export function supports(piece, channel) {
  const videoFormat = ['reel', 'short', 'video'].includes(piece.format);
  const hasMedia = (piece.media ?? []).some((item) => item?.url);
  // What the starter workflow cannot post is refused here, at scheduling, rather than at publishing time
  if (piece.format === 'story') return { ok: false, reason: 'Stories are posted by hand.' };
  if (channel?.platform === 'x' && (hasMedia || (piece.body?.thread ?? []).filter(Boolean).length)) return { ok: false, reason: 'the n8n workflow posts single text posts to X; threads and posts with images go by hand.' };
  if (channel?.platform === 'linkedin' && attached(piece.media, 'video').length) return { ok: false, reason: 'the n8n workflow posts text and images to LinkedIn; video goes by hand for now.' };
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
  if (answer.ok === true) return { state: 'published', externalId: answer.externalId ? String(answer.externalId) : null, url: safeUrl(answer.url) };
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

/** Validates a late publish result (a workflow that answered `accepted` earlier). Pure. */
export function parseResult(payload = {}) {
  const idempotencyKey = String(payload.idempotencyKey ?? '');
  if (!/^[a-f0-9]{64}$/.test(idempotencyKey)) return { error: 'idempotencyKey is missing (send back the one the publish event carried).' };
  if (payload.ok === true) return { idempotencyKey, ok: true, externalId: payload.externalId ? String(payload.externalId).slice(0, 190) : null, url: safeUrl(payload.url) };
  return { idempotencyKey, ok: false, error: String(payload.error ?? 'The workflow reported a failure without a reason.').slice(0, 500) };
}
