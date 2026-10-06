import { draftStore } from '../../store/draftStore.js';
import { publicationStore } from '../../store/publicationStore.js';
import { HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { applyFills, placeholderFields, unfilledTokens } from '../pipeline/placeholders.js';
import { scoreDraft, storedScores } from '../pipeline/scoreDraft.js';
import { articleUrlFor, checkLater } from './liveCheck.js';
import { adapterFor, assertReady, deliverPublish, deliverWithdraw } from './adapters.js';
import { toMarkdown } from '../content/index.js';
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

/**
 * What blocks publishing, as a mechanical check rather than a judgement.
 *
 * An unfilled token would ship as the literal text "[[licence-number]]" on a live insurance page.
 * Reading the token out of the copy — rather than trusting the generator's own list — means a fact
 * it forgot to declare still blocks, which is the case that would otherwise reach the site.
 */
/** How long after a publish or withdrawal the website is first checked. */
const LIVE_CHECK_SOON_MS = 10_000;
const LIVE_CHECK_LATER_MS = 90_000;

const blockingFor = (content) =>
  unfilledTokens(content).map((id) => `"${id}" has not been filled in`);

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
    blocking: blockingFor(draft.content ?? {}),
    // The fill-in form: one field per fact the generator would not invent
    placeholders: placeholderFields(draft.content ?? {}),
    publishable: draft.status === 'approved' || draft.status === 'published',
  };
}

/**
 * Substitutes a reviewer's answers into the draft and re-scores it.
 *
 * Re-scoring matters: real figures are exactly what GEO's `statistics` rule grades, so filling the
 * facts usually moves the score, and the reviewer should see that before approving rather than after.
 */
export async function fillPlaceholders(site, draftId, fills) {
  const draft = await draftStore.get(site.id, draftId);
  if (!draft) throw new HttpError(404, 'Draft not found');
  if (draft.status === 'published') {
    throw new HttpError(409, 'This draft is live. Withdraw it first, or edit and republish deliberately.');
  }

  const { content, applied, remaining } = applyFills(draft.content ?? {}, fills);
  if (!applied.length) throw new HttpError(400, 'None of those answers matched a placeholder in this draft');

  const scores = scoreDraft(content, { targetKeyword: draft.brief?.keywords?.[0] ?? null, author: site.name });
  const updated = await draftStore.update(site.id, draftId, {
    content,
    markdown: toMarkdown(draft.format, content),
    // The rewrite's record belongs to how the draft was written, not to this fill, so it carries over
    scores: storedScores(scores, { revision: draft.scores?.revision ?? null }),
  });

  logger.info(`Publish: ${site.domain} filled ${applied.length} fact(s) on "${draft.title}", ${remaining.length} left`);
  return { draft: updated, applied, remaining, placeholders: placeholderFields(content) };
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
  const blocking = blockingFor(draft.content ?? {});
  if (blocking.length && !force) {
    throw new HttpError(
      409,
      `This draft still has ${blocking.length} unfilled fact(s) — ${blocking.join(', ')}. ` +
        'They would appear on the page as literal [[tokens]]. Fill them in on the draft first.',
    );
  }
  if (!article.slug) throw new HttpError(422, 'The draft has no slug, so it has no URL to publish at');

  // Phase 11b: the site's own way. A push method (webhook, GitHub) sends first and throws on failure,
  // so an article the website never received is never recorded as published
  const adapter = await assertReady(site);
  const pushed = adapter.pull ? null : await deliverPublish(site, { article, draft });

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

  // Content API: recorded first (the website pulls it), then the best-effort ping
  const delivery = pushed ?? (await deliverPublish(site, { article, draft }));
  // Then look at the real page. A renderer that took the ping serves it at once; one that did not
  // refreshes within a minute or so, and a pushed article waits on the site's own build
  if (adapter.id !== 'manual') checkLater(site, publication.id, delivery.revalidated?.ok ? LIVE_CHECK_SOON_MS : LIVE_CHECK_LATER_MS);
  return { publication, warnings, revalidated: delivery.revalidated ?? null, delivery, url: articleUrlFor(site, publication.slug) };
}

/** Takes an article off the site. The renderer stops serving its route as soon as it refreshes. */
export async function withdrawPublication(site, publicationId) {
  const publication = await publicationStore.get(site.id, publicationId);
  if (!publication) throw new HttpError(404, 'Publication not found');
  if (publication.status === 'withdrawn') return publication;

  // A push method takes it off the website first; if that fails it stays live here, which is true
  const { adapter } = adapterFor(site);
  const pushed = adapter.pull ? null : await deliverWithdraw(site, publication);
  const withdrawn = await publicationStore.setStatus(site.id, publicationId, 'withdrawn');
  if (publication.draftId) {
    await draftStore.update(site.id, publication.draftId, { status: 'approved' }).catch(() => {});
  }
  logger.info(`Publish: ${site.domain} withdrew /blog/${publication.slug}`);
  const delivery = pushed ?? (await deliverWithdraw(site, publication));
  if (adapter.id !== 'manual') checkLater(site, publicationId, delivery.revalidated?.ok ? LIVE_CHECK_SOON_MS : LIVE_CHECK_LATER_MS);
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
    // Published here AND confirmed on the website by the last check: the number that matters
    onWebsite: rows.filter((row) => row.status === 'live' && row.live?.status === 'live').length,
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
      url: articleUrlFor(site, row.slug),
      // The last look at the real page; null until the first check has run
      liveCheck: row.live ?? null,
    })),
  };
}
