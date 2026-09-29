import { draftStore } from '../../store/draftStore.js';
import { publicationStore } from '../../store/publicationStore.js';
import { HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { toArticle } from './toArticle.js';

/**
 * Phase 11: putting an approved draft on the website.
 *
 * Publishing writes a snapshot into `publications`; the website's build reads it from the public
 * content API and prerenders it to static HTML. Nothing here touches the site directly — the worst a
 * bug in this file can do is make the next build serve the wrong article, never break the live site.
 *
 * **The gate does not move.** Only an `approved` draft can be published, and a draft still carrying
 * unresolved placeholders is refused outright. Insurance is YMYL content: shipping a page that says
 * "[add the broker licence number]" is precisely the failure this pipeline exists to prevent.
 */

/** Warnings that block rather than inform. Everything else is advice for the reviewer. */
const isBlocking = (warning) => warning.startsWith('unresolved placeholder') || warning.includes('placeholder(s) in the copy');

/**
 * Turns a draft into the payload the website will serve, without storing anything.
 * The Publish button calls this first so a person sees exactly what would go live.
 */
export async function previewPublication(site, draftId, options = {}) {
  const draft = await draftStore.get(site.id, draftId);
  if (!draft) throw new HttpError(404, 'Draft not found');

  const { article, warnings } = toArticle(draft, { publish: site.publish ?? {}, ...options });
  return {
    draft: { id: draft.id, title: draft.title, status: draft.status, scores: draft.scores },
    article,
    warnings,
    blocking: warnings.filter(isBlocking),
    publishable: draft.status === 'approved',
  };
}

/**
 * @param {object} site
 * @param {string} draftId
 * @param {object} [options] `{ cover, publishedAt, force }`
 */
export async function publishDraft(site, draftId, { force = false, ...options } = {}) {
  const draft = await draftStore.get(site.id, draftId);
  if (!draft) throw new HttpError(404, 'Draft not found');

  // `published` is allowed as well as `approved`: that draft already passed the gate, so pushing it
  // again — after a config change, or an edit — bypasses no review. `draft` and `rejected` do not.
  if (draft.status !== 'approved' && draft.status !== 'published') {
    throw new HttpError(
      409,
      `Only an approved draft can be published; this one is "${draft.status}". Review it first.`,
    );
  }

  const { article, warnings } = toArticle(draft, { publish: site.publish ?? {}, ...options });
  const blocking = warnings.filter(isBlocking);
  if (blocking.length && !force) {
    throw new HttpError(
      409,
      `This draft still contains facts the generator refused to invent: ${blocking.join(' ')} ` +
        'Fill them in, or publish again with force=true if they are genuinely resolved.',
    );
  }
  if (!article.slug) throw new HttpError(422, 'The draft has no slug, so it has no URL to publish at');

  const publication = await publicationStore.upsert({
    siteId: site.id,
    draftId: draft.id,
    slug: article.slug,
    article,
    warnings,
  });

  await draftStore.update(site.id, draft.id, { status: 'published' });

  logger.info(
    `Publish: ${site.domain} /blog/${article.slug} (${article.body.length} blocks, ${article.faqs.length} FAQs)` +
      (warnings.length ? ` · ${warnings.length} warning(s)` : ''),
  );
  return { publication, warnings };
}

/** Takes an article off the site. The next build stops emitting its route. */
export async function withdrawPublication(site, publicationId) {
  const publication = await publicationStore.get(site.id, publicationId);
  if (!publication) throw new HttpError(404, 'Publication not found');
  if (publication.status === 'withdrawn') return publication;

  const withdrawn = await publicationStore.setStatus(site.id, publicationId, 'withdrawn');
  if (publication.draftId) {
    await draftStore.update(site.id, publication.draftId, { status: 'approved' }).catch(() => {});
  }
  logger.info(`Publish: ${site.domain} withdrew /blog/${publication.slug}`);
  return withdrawn;
}

/**
 * What the website's build fetches. Only the article payload — publication bookkeeping (draft id,
 * warnings, internal ids) stays on our side of the wall.
 */
export async function publishedArticles(site) {
  const rows = await publicationStore.list(site.id, { status: 'live' });
  return rows.map((row) => row.article);
}

export async function publishedArticle(site, slug) {
  const row = await publicationStore.getBySlug(site.id, slug);
  return row && row.status === 'live' ? row.article : null;
}

/** The publish view for the pipeline screen: what is live, with its warnings. */
export async function buildPublishReport(site) {
  const rows = await publicationStore.list(site.id, { status: null });
  return {
    live: rows.filter((row) => row.status === 'live').length,
    withdrawn: rows.filter((row) => row.status === 'withdrawn').length,
    publications: rows.map((row) => ({
      id: row.id,
      draftId: row.draftId,
      slug: row.slug,
      status: row.status,
      title: row.article?.title ?? null,
      topic: row.article?.topic ?? null,
      warnings: row.warnings ?? [],
      publishedAt: row.publishedAt,
      updatedAt: row.updatedAt,
    })),
  };
}
