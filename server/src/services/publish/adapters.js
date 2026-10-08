import { createHmac } from 'node:crypto';
import { config } from '../../config/index.js';
import { siteStore } from '../../store/siteStore.js';
import { HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { assertPublicUrl } from '../../utils/ssrf.js';
import { recordEvent } from '../audit/index.js';
import { isVaultConfigured, open, seal } from '../vault/index.js';
import { revalidateSite } from './revalidate.js';

/**
 * Phase 11b: how each site receives what it publishes. One interface, four ways, chosen per site in
 * `site.publish.adapter` (Site → Publishing). The pipeline calls `deliverPublish` / `deliverWithdraw`
 * and never knows which one a site uses.
 *
 *   content-api  The website pulls published articles from /api/public (Phase 11a) and is pinged to
 *                refresh. The article is recorded first, then the ping: a failed ping only delays it.
 *   webhook      We POST the article to an endpoint the site exposes, signed with a shared secret.
 *   github       We commit the article (JSON or Markdown) to the site's repository; its build deploys it.
 *   manual       Nothing is sent: the article is recorded and downloaded, and someone adds it by hand.
 *
 * For the push methods (webhook, github) the push must succeed before anything is marked published:
 * an article we call "live" that the website never received is the failure this exists to prevent.
 * Secrets (the webhook's signing secret, the GitHub token) are sealed in `sites.publish_secret` and
 * opened only here, for the one call.
 */

const TIMEOUT_MS = 15_000;
const SLUG = /^[a-z0-9][a-z0-9-]{0,150}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const GITHUB_API = 'https://api.github.com';

export const ADAPTERS = {
  'content-api': {
    id: 'content-api',
    label: 'Content API',
    description: 'The website reads published articles from this app (/api/public) and is pinged to refresh.',
    pull: true,
    secretLabel: 'Ping token',
    fields: [
      { key: 'pingUrl', label: 'Ping address', type: 'url', hint: 'The renderer\'s refresh endpoint. Empty: the one in Settings → Marketing, if any; with neither, the site refreshes on its own within a minute.' },
    ],
  },
  webhook: {
    id: 'webhook',
    label: 'Webhook',
    description: 'This app POSTs each article to an endpoint on the website, signed with a shared secret.',
    pull: false,
    secretLabel: 'Signing secret',
    secretRequired: true,
    fields: [{ key: 'url', label: 'Endpoint', type: 'url', required: true, hint: 'Receives { event: "publish" | "withdraw" | "test", site, slug, article } as JSON, signed in X-RankScope-Signature.' }],
  },
  github: {
    id: 'github',
    label: 'GitHub',
    description: 'This app commits each article to the website\'s repository; its build and deploy do the rest.',
    pull: false,
    secretLabel: 'Access token',
    secretRequired: true,
    fields: [
      { key: 'repo', label: 'Repository', type: 'text', required: true, hint: 'owner/name, e.g. tommyandfurry/website. A fine-grained token with "Contents: read and write" on it.' },
      { key: 'branch', label: 'Branch', type: 'text', placeholder: 'main' },
      { key: 'path', label: 'Folder', type: 'text', placeholder: 'content/blog', hint: 'Each article is <folder>/<slug>.json (or .md).' },
      { key: 'format', label: 'File format', type: 'select', options: ['json', 'markdown'] },
    ],
  },
  manual: {
    id: 'manual',
    label: 'By hand',
    description: 'Nothing is sent. Publishing records the article; download it and add it to the website yourself.',
    pull: false,
    fields: [],
  },
};

export const DEFAULT_ADAPTER = 'content-api';

/** The site's publish method and its settings (no secret). Pure. */
export function adapterFor(site) {
  const stored = site?.publish?.adapter ?? {};
  const adapter = ADAPTERS[stored.type] ?? ADAPTERS[DEFAULT_ADAPTER];
  return { adapter, settings: stored.type === adapter.id ? stored : { type: adapter.id } };
}

/** Checks what was typed for a method. Throws an Error with a message for the screen. Pure. */
export function cleanAdapterSettings(type, input = {}) {
  const adapter = ADAPTERS[type];
  if (!adapter) throw new Error(`The publish method is one of ${Object.keys(ADAPTERS).join(', ')}.`);
  const out = { type };
  for (const field of adapter.fields) {
    const raw = String(input[field.key] ?? '').trim();
    if (!raw) {
      if (field.required) throw new Error(`${field.label} is needed for ${adapter.label}.`);
      continue;
    }
    if (field.type === 'url') {
      let url;
      try {
        url = new URL(raw);
      } catch {
        throw new Error(`${field.label}: that is not a web address.`);
      }
      if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error(`${field.label}: the address starts with https://.`);
      out[field.key] = url.toString();
    } else if (field.type === 'select') {
      if (!field.options.includes(raw)) throw new Error(`${field.label} is one of ${field.options.join(', ')}.`);
      out[field.key] = raw;
    } else if (field.key === 'repo') {
      if (!REPO.test(raw)) throw new Error('Repository is owner/name, e.g. tommyandfurry/website.');
      out.repo = raw;
    } else if (field.key === 'path') {
      const path = raw.replace(/^\/+|\/+$/g, '');
      if (path.split('/').some((part) => part === '..' || part === '.')) throw new Error('Folder cannot contain "." or "..".');
      out.path = path;
    } else {
      out[field.key] = raw.slice(0, 200);
    }
  }
  return out;
}

/** The headers a webhook receiver checks: HMAC-SHA256 of "<timestamp>.<body>" with the shared secret. Pure. */
export function signature(secret, timestamp, body) {
  return `sha256=${createHmac('sha256', String(secret)).update(`${timestamp}.${body}`).digest('hex')}`;
}

const yamlString = (value) => JSON.stringify(String(value ?? ''));

/**
 * The article as a Markdown file with front matter, for a static site that builds from Markdown.
 * Strings are written JSON-quoted, which YAML reads as double-quoted strings, so a title with a
 * colon or a quote cannot break the front matter. Pure.
 */
export function articleMarkdown(article, bodyMarkdown) {
  const lines = ['---', `title: ${yamlString(article.title)}`, `slug: ${yamlString(article.slug)}`, `description: ${yamlString(article.description)}`];
  lines.push(`date: ${yamlString(article.publishedAt)}`, `updated: ${yamlString(article.updatedAt)}`);
  if (article.topic) lines.push(`topic: ${yamlString(article.topic)}`);
  if (article.category) lines.push(`category: ${yamlString(article.category)}`);
  if (article.cover?.src) lines.push('cover:', `  src: ${yamlString(article.cover.src)}`, `  alt: ${yamlString(article.cover.alt)}`);
  if (article.keywords?.length) lines.push('keywords:', ...article.keywords.map((word) => `  - ${yamlString(word)}`));
  if (article.summary?.length) lines.push('summary:', ...article.summary.map((line) => `  - ${yamlString(line)}`));
  if (article.faqs?.length) lines.push('faqs:', ...article.faqs.flatMap((faq) => [`  - q: ${yamlString(faq.q)}`, `    a: ${yamlString(faq.a)}`]));
  lines.push('---', '');
  // The H1 is the page's title, which the front matter already carries
  const body = String(bodyMarkdown ?? '').replace(/^#\s+.*\n+/, '');
  return `${lines.join('\n')}\n${body.trim()}\n`;
}

/** Where an article lives in the repository. Pure. */
export function githubFilePath(settings, slug) {
  if (!SLUG.test(String(slug))) throw new Error(`"${slug}" is not a usable file name.`);
  const folder = settings.path ?? 'content/blog';
  return `${folder ? `${folder}/` : ''}${slug}.${settings.format === 'markdown' ? 'md' : 'json'}`;
}

// ---------------------------------------------------------------------------------------------------
// Secrets

const secretContext = (site) => `site-publish:${site.id}`;

async function secretFor(site) {
  const sealed = await siteStore.getPublishSecret(site.id);
  if (!sealed) return null;
  try {
    return open(sealed, secretContext(site));
  } catch (err) {
    throw new HttpError(409, `The saved publishing secret could not be read (${err.message}). Save it again under Site → Publishing.`);
  }
}

// ---------------------------------------------------------------------------------------------------
// Delivery

async function send(url, init) {
  try {
    return await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    throw new HttpError(502, `Could not reach ${new URL(url).host}: ${err.name === 'TimeoutError' ? 'it did not answer in time' : err.message}`);
  }
}

async function webhook(site, settings, secret, event, payload) {
  await assertPublicUrl(settings.url).catch((err) => {
    throw new HttpError(400, `The webhook address is not allowed: ${err.message}`);
  });
  const body = JSON.stringify({ event, site: site.domain, ...payload });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const res = await send(settings.url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'user-agent': 'RankScope-Publisher',
      'x-rankscope-event': event,
      'x-rankscope-timestamp': timestamp,
      'x-rankscope-signature': signature(secret, timestamp, body),
    },
    body,
  });
  if (res.status >= 300) {
    const text = await res.text().catch(() => '');
    throw new HttpError(502, `The website's endpoint answered ${res.status}${text ? `: ${text.slice(0, 200)}` : ''}. Nothing was marked as ${event === 'withdraw' ? 'withdrawn' : 'published'}.`);
  }
  const answer = await res.json().catch(() => ({}));
  return { ok: true, url: typeof answer.url === 'string' ? answer.url : null, message: `Sent to ${new URL(settings.url).host}` };
}

async function github(settings, token, path, init = {}) {
  const res = await send(`${GITHUB_API}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'RankScope-Publisher',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function githubError(status, data, what) {
  if (status === 401) return new HttpError(502, 'GitHub refused the token. Check it under Site → Publishing.');
  if (status === 403 || status === 404) return new HttpError(502, `GitHub would not let the token ${what} (${status}). It needs "Contents: read and write" on that repository, and the repository and branch must exist.`);
  return new HttpError(502, `GitHub answered ${status} while trying to ${what}${data?.message ? `: ${data.message}` : ''}.`);
}

/** The blob sha of a file, or null when it does not exist: GitHub needs it to replace or delete. */
async function githubSha(settings, token, file) {
  const branch = settings.branch || 'main';
  const { status, data } = await github(settings, token, `/repos/${settings.repo}/contents/${file.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(branch)}`);
  if (status === 404) return null;
  if (status !== 200) throw githubError(status, data, 'read the repository');
  return data.sha ?? null;
}

async function githubCommit(settings, token, file, { content, message }) {
  const branch = settings.branch || 'main';
  const sha = await githubSha(settings, token, file);
  const path = `/repos/${settings.repo}/contents/${file.split('/').map(encodeURIComponent).join('/')}`;
  if (content == null) {
    if (!sha) return { ok: true, url: null, message: `${file} was already gone from ${settings.repo}` };
    const { status, data } = await github(settings, token, path, { method: 'DELETE', body: JSON.stringify({ message, sha, branch }) });
    if (status !== 200) throw githubError(status, data, 'delete the file');
    return { ok: true, url: null, message: `Deleted ${file} from ${settings.repo}@${branch}`, ref: data.commit?.sha ?? null };
  }
  const body = { message, content: Buffer.from(content).toString('base64'), branch, ...(sha ? { sha } : {}) };
  const { status, data } = await github(settings, token, path, { method: 'PUT', body: JSON.stringify(body) });
  if (status !== 200 && status !== 201) throw githubError(status, data, 'write the file');
  return { ok: true, url: data.content?.html_url ?? null, message: `Committed ${file} to ${settings.repo}@${branch}`, ref: data.commit?.sha ?? null };
}

/**
 * Sends a publish the site's way. For content-api it runs after the article is recorded (the website
 * pulls it); for the others before, and a failure throws so nothing is marked published.
 *
 * @returns {Promise<{ method, ok, message, url?, ref?, revalidated? }>}
 */
export async function deliverPublish(site, { article, draft }) {
  const { adapter, settings } = adapterFor(site);
  const secret = await secretFor(site);
  switch (adapter.id) {
    case 'content-api': {
      const revalidated = await revalidateSite(site, 'published', { url: settings.pingUrl, token: secret });
      return { method: adapter.id, ok: true, revalidated, message: revalidated?.ok ? 'The website was told to refresh' : 'The website picks it up on its next refresh' };
    }
    case 'webhook':
      return { method: adapter.id, ...(await webhook(site, settings, secret, 'publish', { slug: article.slug, article })) };
    case 'github': {
      const file = githubFilePath(settings, article.slug);
      const content = settings.format === 'markdown' ? articleMarkdown(article, draft?.markdown) : `${JSON.stringify(article, null, 2)}\n`;
      return { method: adapter.id, ...(await githubCommit(settings, secret, file, { content, message: `Publish "${article.title}" (RankScope)` })) };
    }
    default:
      return { method: adapter.id, ok: true, message: 'Nothing was sent: download the article and add it to the website.' };
  }
}

/** Takes an article off the website the site's way. Push methods throw on failure, so it stays live here. */
export async function deliverWithdraw(site, publication) {
  const { adapter, settings } = adapterFor(site);
  const secret = await secretFor(site);
  switch (adapter.id) {
    case 'content-api': {
      const revalidated = await revalidateSite(site, 'withdrawn', { url: settings.pingUrl, token: secret });
      return { method: adapter.id, ok: true, revalidated, message: revalidated?.ok ? 'The website was told to refresh' : 'The website drops it on its next refresh' };
    }
    case 'webhook':
      return { method: adapter.id, ...(await webhook(site, settings, secret, 'withdraw', { slug: publication.slug })) };
    case 'github': {
      const file = githubFilePath(settings, publication.slug);
      return { method: adapter.id, ...(await githubCommit(settings, secret, file, { content: null, message: `Withdraw "${publication.article?.title ?? publication.slug}" (RankScope)` })) };
    }
    default:
      return { method: adapter.id, ok: true, message: 'Nothing was sent: remove the article from the website by hand.' };
  }
}

/** Is the push method ready to use? Pure over the settings; the secret's presence is passed in. */
export function readiness(adapter, settings, hasSecret) {
  if (adapter.secretRequired && !hasSecret) return `${adapter.label} needs its ${adapter.secretLabel.toLowerCase()}.`;
  const missing = adapter.fields.find((field) => field.required && !settings[field.key]);
  return missing ? `${adapter.label} needs its ${missing.label.toLowerCase()}.` : null;
}

/** Refuses a push publish before anything is built when the method is not set up. */
export async function assertReady(site) {
  const { adapter, settings } = adapterFor(site);
  const problem = readiness(adapter, settings, Boolean(await siteStore.getPublishSecret(site.id)));
  if (problem) throw new HttpError(409, `${problem} Set it up under Site → Publishing.`);
  return adapter;
}

// ---------------------------------------------------------------------------------------------------
// The Site → Publishing card

export async function publishSettings(site) {
  const { adapter, settings } = adapterFor(site);
  const hasSecret = Boolean(await siteStore.getPublishSecret(site.id));
  return {
    current: { ...settings, type: adapter.id },
    hasSecret,
    problem: readiness(adapter, settings, hasSecret),
    // Content API: the App settings ping applies when the site sets none of its own
    globalPing: Boolean(config.revalidate.url),
    vault: isVaultConfigured(),
    adapters: Object.values(ADAPTERS).map(({ id, label, description, fields, secretLabel = null, secretRequired = false, pull }) => ({ id, label, description, fields, secretLabel, secretRequired, pull })),
  };
}

/**
 * Saves a site's publish method. `secret`: a string replaces it, `null` removes it, absent keeps it.
 * Switching method drops the old secret: a GitHub token must not be sent to a webhook by mistake.
 */
export async function savePublishSettings(site, body = {}, actor) {
  let settings;
  try {
    settings = cleanAdapterSettings(String(body.type ?? ''), body.settings ?? {});
  } catch (err) {
    throw new HttpError(400, err.message);
  }
  const before = adapterFor(site).adapter.id;
  const switching = before !== settings.type;
  if (typeof body.secret === 'string' && body.secret.trim()) {
    if (!isVaultConfigured()) throw new HttpError(409, 'VAULT_KEY is not set in server/.env, so the secret cannot be stored safely.');
    const secret = body.secret.trim();
    if (secret.length < 8 || /\s/.test(secret)) throw new HttpError(400, 'Paste the whole secret (8 or more characters, no spaces).');
    await siteStore.setPublishSecret(site.id, seal(secret, secretContext(site)));
  } else if (body.secret === null || switching) {
    await siteStore.setPublishSecret(site.id, null);
  }
  const updated = await siteStore.update(site.id, { publish: { ...(site.publish ?? {}), adapter: settings } });
  recordEvent({ actor, siteId: site.id, action: 'site.publish.settings', entityType: 'site', entityId: site.id, summary: `Publishing set to ${ADAPTERS[settings.type].label}`, details: { type: settings.type, secretChanged: typeof body.secret === 'string' || body.secret === null || switching } });
  return publishSettings(updated ?? site);
}

/** Proves the method works without publishing anything. */
export async function testPublishSettings(site, actor) {
  const { adapter, settings } = adapterFor(site);
  const secret = await secretFor(site);
  const problem = readiness(adapter, settings, Boolean(secret));
  if (problem) throw new HttpError(409, problem);
  let result;
  switch (adapter.id) {
    case 'content-api': {
      const revalidated = await revalidateSite(site, 'test', { url: settings.pingUrl, token: secret });
      result = revalidated?.skipped
        ? { ok: true, message: 'No ping address: the website refreshes on its own within a minute. Articles are served at /api/public.' }
        : { ok: Boolean(revalidated?.ok), message: revalidated?.ok ? 'The website answered the ping.' : `The ping failed: ${revalidated?.error}` };
      break;
    }
    case 'webhook':
      result = await webhook(site, settings, secret, 'test', { slug: null });
      result.message = `${result.message}: the endpoint accepted a test event.`;
      break;
    case 'github': {
      const { status, data } = await github(settings, secret, `/repos/${settings.repo}`);
      if (status !== 200) throw githubError(status, data, 'see the repository');
      if (data.permissions && !data.permissions.push) throw new HttpError(502, 'The token can read the repository but not write to it.');
      const branch = settings.branch || 'main';
      const found = await github(settings, secret, `/repos/${settings.repo}/branches/${encodeURIComponent(branch)}`);
      if (found.status !== 200) throw githubError(found.status, found.data, `find the "${branch}" branch`);
      result = { ok: true, message: `The token can write to ${settings.repo}@${branch}.` };
      break;
    }
    default:
      result = { ok: true, message: 'By hand: nothing to test. Published articles can be downloaded from the pipeline.' };
  }
  recordEvent({ actor, siteId: site.id, action: 'site.publish.test', entityType: 'site', entityId: site.id, summary: `Tested ${adapter.label} publishing: ${result.ok ? 'worked' : 'failed'}` });
  if (!result.ok) logger.warn(`Publish: ${site.domain} test of ${adapter.id} failed: ${result.message}`);
  return result;
}
