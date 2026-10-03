import * as cheerio from 'cheerio';
import { publicationStore } from '../../store/publicationStore.js';
import { describeFetchError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { httpGet } from '../crawler/httpClient.js';

/**
 * Is a published article actually on the website?
 *
 * Publishing stores a snapshot that the website's renderer reads; it does not prove the renderer
 * picked it up, that a build succeeded, or that a withdrawn article has gone. The only honest answer
 * is to fetch the real URL and look at it, which is what this does — after a publish, once a day from
 * the scheduler, and whenever someone presses "Check now".
 *
 * A 200 alone is not "live". A single-page app answers 200 for every path and renders a not-found
 * screen in the browser, so the page must also show the article's title before it counts.
 */

/** live | mismatch | missing | removed | still_live | error */
export const LIVE_STATES = ['live', 'mismatch', 'missing', 'removed', 'still_live', 'error'];

const TIMEOUT_MS = 15_000;

/**
 * Where the website serves an article.
 *
 * `site.publish.articleUrl` is a template ("https://insurance.example.com/blog/{slug}") for a site
 * whose blog lives somewhere unusual. Without one, the article sits at `/blog/{slug}` on the site's
 * real origin, which is the crawl start URL when the content lives on a subdomain.
 */
export function articleUrlFor(site, slug) {
  const publish = site?.publish ?? {};
  const safeSlug = encodeURIComponent(String(slug ?? ''));
  if (typeof publish.articleUrl === 'string' && publish.articleUrl.includes('{slug}')) {
    return publish.articleUrl.replace('{slug}', safeSlug);
  }
  const base = publish.siteUrl || site?.crawlDefaults?.startUrl || `https://${site?.domain}`;
  return `${new URL(base).origin}/blog/${safeSlug}`;
}

/** Letters and digits only, so "Pet insurance &amp; claims" and "Pet Insurance & Claims |" compare equal. */
const normalize = (text) =>
  String(text ?? '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * Does this HTML show the article with this title?
 *
 * Looks where a title would be (the document title, the H1, Open Graph) and then anywhere in the body.
 * Containment both ways, because sites append their name ("Title | Brand") and sometimes trim long ones.
 */
export function pageShowsArticle(html, title) {
  const wanted = normalize(title);
  if (!wanted || !html) return false;

  const $ = cheerio.load(html);
  const candidates = [
    $('title').first().text(),
    $('meta[property="og:title"]').attr('content'),
    ...$('h1')
      .map((_i, el) => $(el).text())
      .get(),
  ]
    .map(normalize)
    .filter((text) => text.length >= 8);

  if (candidates.some((text) => text.includes(wanted) || wanted.includes(text))) return true;
  return normalize($('body').text()).includes(wanted);
}

/**
 * The verdict, from what the fetch saw. Pure.
 *
 * @param {object} params
 * @param {'live'|'withdrawn'} params.expected what our side says the article is
 * @param {number|null} params.httpStatus
 * @param {boolean} params.showsArticle
 * @param {string|null} [params.networkError]
 */
export function judgeLiveness({ expected, httpStatus, showsArticle, networkError = null }) {
  if (networkError) {
    return { status: 'error', detail: `Could not reach the website: ${networkError}` };
  }
  const ok = httpStatus >= 200 && httpStatus < 300;
  const gone = httpStatus === 404 || httpStatus === 410;

  if (expected === 'withdrawn') {
    if (ok && showsArticle) {
      return {
        status: 'still_live',
        detail: 'Withdrawn here, but the website still serves it. It disappears when the site next refreshes or rebuilds.',
      };
    }
    if (gone || ok) return { status: 'removed', detail: 'Withdrawn and no longer on the website.' };
    return { status: 'error', detail: `The website answered ${httpStatus}, so whether it is gone is unknown.` };
  }

  if (ok && showsArticle) return { status: 'live', detail: 'On the website and showing this article.' };
  if (ok) {
    return {
      status: 'mismatch',
      detail:
        'The URL answers, but the page does not show this article. The site may not have rebuilt yet, or it ' +
        'only renders articles in the browser, which search engines and AI crawlers may not see.',
    };
  }
  if (gone) {
    return { status: 'missing', detail: 'Not on the website yet. It appears once the site refreshes or rebuilds.' };
  }
  return { status: 'error', detail: `The website answered ${httpStatus}.` };
}

/**
 * Fetches one publication's URL and stores the verdict on it.
 * @returns {Promise<object>} the check: `{ status, url, httpStatus, detail, checkedAt }`
 */
export async function checkPublication(site, publication) {
  const url = articleUrlFor(site, publication.slug);
  const title = publication.article?.title ?? publication.slug;
  let check;

  try {
    const response = await httpGet(url, { accept: 'text/html', timeoutMs: TIMEOUT_MS });
    check = {
      url,
      httpStatus: response.status,
      ...judgeLiveness({
        expected: publication.status,
        httpStatus: response.status,
        showsArticle: pageShowsArticle(response.body, title),
      }),
    };
  } catch (err) {
    check = { url, httpStatus: null, ...judgeLiveness({ expected: publication.status, networkError: describeFetchError(err) }) };
  }

  check.checkedAt = new Date().toISOString();
  await publicationStore.setLiveCheck(site.id, publication.id, check);
  logger.info(`Live check: ${site.domain} ${url} — ${check.status}${check.httpStatus ? ` (${check.httpStatus})` : ''}`);
  return check;
}

/**
 * Checks every publication of a site, one at a time — this is someone else's server, usually a
 * handful of URLs, and nobody is waiting on more than a few seconds.
 */
export async function checkAllPublications(site) {
  const rows = await publicationStore.list(site.id, { status: null });
  const results = [];
  for (const row of rows) {
    results.push({ publicationId: row.id, slug: row.slug, ...(await checkPublication(site, row)) });
  }
  return results;
}

/**
 * A check a little after a publish or withdrawal, once the site has had time to notice.
 *
 * Fire-and-forget and unref'd: it must never hold a response open or keep a shutting-down process
 * alive, and a failure only means the badge says "not checked" until the next check.
 */
export function checkLater(site, publicationId, delayMs) {
  const timer = setTimeout(async () => {
    try {
      const publication = await publicationStore.get(site.id, publicationId);
      if (publication) await checkPublication(site, publication);
    } catch (err) {
      logger.warn(`Live check: ${site.domain} ${publicationId} failed: ${err.message}`);
    }
  }, delayMs);
  timer.unref();
}
