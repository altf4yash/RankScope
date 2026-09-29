import { publishedArticle, publishedArticles } from '../services/publish/index.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';

/**
 * `/api/public/*` — the content API the website's build reads.
 *
 * Deliberately different from the rest of the API:
 *   * **Read-only and unauthenticated.** It serves only what has been published, which is public by
 *     definition. Nothing here can reach a draft, a score, a competitor or a cost.
 *   * **CORS open.** The build fetches server-side, but a browser preview should work too, and there
 *     is nothing here worth protecting from a cross-origin read.
 *   * **Cacheable.** A build fetches once; a short cache protects us from a rebuild loop.
 *
 * If RankScope is behind Apache Basic auth (it is, on the Shree server), this prefix needs an
 * exception or the website's build cannot reach it.
 */

const CACHE_SECONDS = 60;

function publicHeaders(res) {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Cache-Control', `public, max-age=${CACHE_SECONDS}`);
}

/** Sites are addressed by id or by domain, so a build config can use the readable one. */
async function findSite(idOrDomain) {
  const byId = await siteStore.get(idOrDomain);
  if (byId) return byId;
  const byDomain = await siteStore.findByDomain(String(idOrDomain).toLowerCase().replace(/^www\./, ''));
  if (byDomain) return byDomain;
  throw new HttpError(404, 'Site not found');
}

export const publicContentController = {
  /** GET /api/public/sites/:site/articles */
  async articles(req, res) {
    const site = await findSite(req.params.site);
    const articles = await publishedArticles(site);
    publicHeaders(res);
    res.json({
      site: site.domain,
      count: articles.length,
      // A build can log this, and compare it between runs to see whether content actually changed
      generatedAt: new Date().toISOString(),
      articles,
    });
  },

  /** GET /api/public/sites/:site/articles/:slug */
  async article(req, res) {
    const site = await findSite(req.params.site);
    const article = await publishedArticle(site, req.params.slug);
    if (!article) throw new HttpError(404, 'Article not found');
    publicHeaders(res);
    res.json({ article });
  },
};
