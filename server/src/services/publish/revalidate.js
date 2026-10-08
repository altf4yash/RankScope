import { config } from '../../config/index.js';
import { logger } from '../../utils/logger.js';

/**
 * Telling the website that what it is publishing has changed.
 *
 * The site's blog renderer holds the published list in memory for a minute at a time. That is fine
 * on its own — a new article appears within the minute — but "I pressed Publish and it is there"
 * is the behaviour this was built for, so publishing pings the renderer to drop its cache.
 *
 * Deliberately best-effort. The renderer refreshes on its own timer regardless, so a failed ping
 * delays an article by up to a minute and nothing worse. It must never fail a publish: the article
 * is already saved, and a 500 here would tell the reviewer their publish did not work when it did.
 */

/** A ping that hangs must not hold a publish response open. */
const TIMEOUT_MS = 5000;

/**
 * @param {object} site the site whose content changed, for the log line
 * @param {string} reason 'published' | 'withdrawn' | 'test'
 * @param {object} [own] the site's own ping (Site → Publishing, content-api): `{ url, token }`. Without
 *   an address of its own, the App settings ping is used, with the site's token if it set one.
 */
export async function revalidateSite(site, reason, own = {}) {
  const url = own.url || config.revalidate.url;
  const token = own.url ? own.token : own.token || config.revalidate.token;
  if (!url) return { skipped: 'no blog renderer ping address (Site → Publishing, or Settings → Marketing)' };

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ site: site.domain, reason }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`the site answered ${res.status}`);

    const body = await res.json().catch(() => ({}));
    logger.info(`Revalidate: ${site.domain} ${reason} — the site now serves ${body.articles ?? '?'} article(s)`);
    return { ok: true, articles: body.articles ?? null };
  } catch (err) {
    // A warning, not an error: the renderer picks the change up on its next refresh anyway
    logger.warn(`Revalidate: could not tell the site about ${reason} (${err.message}); it will refresh on its own`);
    return { ok: false, error: err.message };
  }
}
