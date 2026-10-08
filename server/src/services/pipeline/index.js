import { competitorStore } from '../../store/competitorStore.js';
import { draftStore } from '../../store/draftStore.js';
import { focusStore } from '../../store/focusStore.js';
import { focusContext } from '../competitors/focus.js';
import { jobStore } from '../../store/index.js';
import { HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { isAiConfigured } from '../ai/aiClient.js';
import { buildGapReport } from '../competitors/index.js';
import { generateContent } from '../content/index.js';
import { briefFromGap, gapKey, pickNextGap, pickableGaps } from './briefs.js';
import { combinedScore, revisionNotes, scoreDraft, shouldRevise, storedScores } from './scoreDraft.js';
import { fixesForPage } from './technicalFixes.js';

/**
 * Phase 10: the autonomous content pipeline.
 *
 * The agent picks its own topic from the Phase 9 gap queue, writes against a brief carrying real
 * evidence, scores what it wrote with our own rules, and puts it in a review queue. It does not
 * publish, and this module has no code that could.
 *
 * **Guardrail — insurance is YMYL content.** Google holds money/health/insurance pages to a higher
 * accuracy bar, and a wrong statement about what a policy covers carries real liability. A draft is
 * created as `draft` and only a person moves it to `approved`. Relaxing that is a Phase 11 decision
 * and is not reversible after publication.
 */

/** A draft scoring below this is queued but flagged: the agent wrote something it should not ship. */
const WEAK_DRAFT_SCORE = 60;


// ---------------------------------------------------------------------------------------------------
// Choosing

/**
 * What the agent would write next, and why — without writing it.
 *
 * Separate from `generateDraft` so the UI can show the choice before anyone spends a model call on
 * it, and so "why this?" is answerable without generating anything.
 */
export async function nextUp(site) {
  const [report, taken, focus] = await Promise.all([
    buildGapReport(site),
    draftStore.takenTopics(site.id),
    focusStore.get(site.id).then((row) => focusContext(row, site)),
  ]);
  const item = pickNextGap(report.queue, taken);

  // The queue is rebuilt from the gap report on every request, so a gap has no id — its position is
  // how a caller names one. `queueIndex` is carried on every entry so the client never has to guess it.
  const indexed = report.queue.map((entry, queueIndex) => ({ ...entry, queueIndex }));
  const chosen = item ? indexed[report.queue.indexOf(item)] : null;

  // Everything still worth writing: `pickNextGap` takes the first of these. The alternatives are the
  // rest of the *same* list, not the raw queue — offering a gap that already has a draft is how a
  // second pricing page got written, since the chip looked like a fresh suggestion.
  const open = new Set(
    pickableGaps(indexed, taken).map((entry) => entry.queueIndex),
  );

  return {
    baseline: report.baseline,
    counts: report.counts,
    focus: report.focus ?? null,
    queueSize: report.queue.length,
    alreadyDrafted: taken.length,
    // null when every gap already has a draft, or when there are no gaps yet
    next: chosen && { ...chosen, brief: briefFromGap(item, site, focus) },
    alternatives: indexed
      .filter((entry) => open.has(entry.queueIndex) && entry.queueIndex !== chosen?.queueIndex)
      .slice(0, 10)
      .map(({ kind, title, priority, reasons, queueIndex, focus: stance }) => ({
        kind,
        title,
        priority,
        reasons,
        queueIndex,
        // Which side of the focus this one fell on, so a chip can show it
        focus: stance ?? 'neutral',
      })),
  };
}

// ---------------------------------------------------------------------------------------------------
// Writing

/** One paid attempt: write it, then grade it with the page rules and the voice rules. */
async function write(site, brief, { tone, length, revision = null }) {
  const generated = await generateContent({
    format: brief.format,
    topic: brief.topic,
    keywords: brief.keywords,
    audience: brief.audience,
    tone,
    length,
    notes: brief.notes,
    pageType: brief.pageType,
    author: site.name,
    jobId: null,
    pageId: null,
    // Only set on a second pass, and it carries the first attempt and its faults
    revision,
  }, { spend: { siteId: site.id, feature: 'draft' } });

  return {
    generated,
    // Scored before it reaches the queue, with the same rules a live page gets
    scores: scoreDraft(generated.content, {
      targetKeyword: brief.keywords[0] ?? null,
      author: site.name,
    }),
  };
}

/**
 * Writes one draft and puts it in the review queue.
 *
 * `queueIndex` picks a specific gap from the current queue; omitting it means "whatever the agent
 * would pick", which is the one-click path. Either way the gap is turned into a brief first, so the
 * evidence stored on the draft is identical for both.
 *
 * A weak first attempt gets exactly one rewrite, and only if the rewrite scores better does it win.
 * `revise: false` turns that off, since it is a second paid call.
 */
export async function generateDraft(site, { queueIndex = null, tone = 'professional', length = 'medium', revise = true } = {}) {
  if (!isAiConfigured()) {
    throw new HttpError(503, 'Writing drafts needs an AI provider. Add an API key for the AI provider in Settings → AI.');
  }

  const report = await buildGapReport(site);
  if (!report.queue.length) {
    throw new HttpError(
      400,
      'No gaps to write for yet. Discover competitors and crawl at least two of them, then try again.',
    );
  }

  let item;
  if (queueIndex != null) {
    item = report.queue[queueIndex];
    if (!item) throw new HttpError(404, `No gap at position ${queueIndex}`);
  } else {
    item = pickNextGap(report.queue, await draftStore.takenTopics(site.id));
    if (!item) throw new HttpError(409, 'Every gap in the queue already has a draft. Review those first.');
  }

  const brief = briefFromGap(item, site, focusContext(await focusStore.get(site.id), site));
  let attempt = await write(site, brief, { tone, length });
  const paid = [attempt.generated.costUsd];
  let revision = null;

  // The rewrite. Its instructions are our own rule messages verbatim — "28 of 31 sentences are 17–23
  // words" is something a model can act on, where "make it sound more human" is not.
  const notes = revisionNotes(attempt.scores);

  if (revise && shouldRevise(attempt.scores, notes)) {
    const second = await write(site, brief, {
      tone,
      length,
      revision: { previous: attempt.generated.markdown, notes },
    });
    paid.push(second.generated.costUsd);

    const improved = combinedScore(second.scores) > combinedScore(attempt.scores);
    revision = {
      notes,
      applied: improved,
      before: { overall: attempt.scores.overall, voice: attempt.scores.voice.score },
      after: { overall: second.scores.overall, voice: second.scores.voice.score },
    };
    // A rewrite can land worse than what it replaced. When it does, the first attempt is what queues.
    if (improved) attempt = second;
  }

  const { generated, scores } = attempt;
  const costs = paid.filter((cost) => cost != null);

  const draft = await draftStore.create({
    siteId: site.id,
    kind: brief.kind,
    format: brief.format,
    title: generated.content.title ?? brief.topic,
    // The gap's own key, so `pickNextGap` will not choose it again
    topic: gapKey(item),
    brief,
    content: generated.content,
    markdown: generated.markdown,
    // `voice` and the rewrite's record ride inside the scores blob rather than getting columns of
    // their own: there is no migration runner here, so a new feature adds tables, never columns.
    scores: storedScores(scores, { revision }),
    priority: item.priority,
    provider: generated.provider,
    model: generated.model,
    // Both calls, when there were two: a rewrite that is invisible in the spend is a rewrite nobody
    // can decide to turn off
    costUsd: costs.length ? Number(costs.reduce((total, cost) => total + cost, 0).toFixed(5)) : null,
  });

  logger.info(
    `Pipeline: ${site.domain} drafted "${draft.title}" (${brief.kind}/${brief.format}), ` +
      `SEO ${scores.seo.score} AEO ${scores.aeo.score} GEO ${scores.geo.score} voice ${scores.voice.score}` +
      (revision ? `, rewritten (${revision.applied ? 'kept' : 'discarded'})` : '') +
      (draft.costUsd ? `, $${draft.costUsd.toFixed(4)}` : ''),
  );

  return { ...draft, weak: (scores.overall ?? 0) < WEAK_DRAFT_SCORE };
}

// ---------------------------------------------------------------------------------------------------
// Reviewing

const REVIEWABLE = new Set(['approved', 'rejected', 'draft']);

/**
 * Moves a draft through the queue.
 *
 * `published` is deliberately not settable here: nothing in Phase 10 can publish, and allowing the
 * status to be set by hand would make the queue lie about what is live.
 */
export async function reviewDraft(site, draftId, { status, notes = null }) {
  if (!REVIEWABLE.has(status)) {
    throw new HttpError(400, `"status" must be one of ${[...REVIEWABLE].join(', ')}`);
  }
  const draft = await draftStore.get(site.id, draftId);
  if (!draft) throw new HttpError(404, 'Draft not found');
  if (draft.status === 'published') throw new HttpError(409, 'A published draft cannot be moved back');

  return draftStore.update(site.id, draftId, {
    status,
    reviewNotes: notes ? String(notes).slice(0, 2000) : draft.reviewNotes,
    reviewedAt: status === 'draft' ? null : new Date().toISOString(),
  });
}

/** The review queue plus the counts the screen leads with. */
export async function buildQueueReport(site) {
  const drafts = await draftStore.list(site.id, { limit: 200 });
  const counts = { draft: 0, approved: 0, rejected: 0, published: 0 };
  for (const draft of drafts) counts[draft.status] = (counts[draft.status] ?? 0) + 1;

  const spend = drafts.reduce((total, draft) => total + (draft.costUsd ?? 0), 0);
  return {
    configured: isAiConfigured(),
    counts,
    // What the queue has cost so far: every draft is a paid call, and that should never be invisible
    costUsd: Number(spend.toFixed(4)),
    drafts,
  };
}

// ---------------------------------------------------------------------------------------------------
// Technical fixes

/**
 * Applicable code for the issues on our own site's newest crawl.
 *
 * Reads the crawl rather than re-running one: the fixes are derived from what the extractor already
 * captured, so this is free and instant.
 */
export async function buildFixReport(site) {
  const history = await jobStore.history(site.id, 20);
  const jobId = history.at(-1)?.jobId ?? null;
  if (!jobId) return { job: null, pages: [] };

  const job = await jobStore.get(jobId);
  if (!job?.analysis) return { job: null, pages: [] };

  // Per-page issues live under each pillar's `pages` array, keyed by pageId
  const issuesByPage = new Map();
  for (const pillar of ['seo', 'aeo', 'geo']) {
    for (const pageResult of job.analysis[pillar]?.pages ?? []) {
      const list = issuesByPage.get(pageResult.pageId) ?? [];
      list.push(...pageResult.issues);
      issuesByPage.set(pageResult.pageId, list);
    }
  }

  const pages = [];
  for (const page of job.pages ?? []) {
    if (page.error) continue;
    const fixes = fixesForPage(page, issuesByPage.get(page.id) ?? []);
    if (fixes.length) {
      pages.push({ pageId: page.id, url: page.finalUrl || page.url, title: page.meta?.title ?? null, fixes });
    }
  }

  return {
    job: { id: job.id, url: job.url, finishedAt: job.finishedAt ?? job.createdAt },
    totalFixes: pages.reduce((total, page) => total + page.fixes.length, 0),
    // Paste-ready vs "needs a human sentence first", so the split is visible before anyone starts
    readyToPaste: pages.reduce((total, page) => total + page.fixes.filter((fix) => !fix.needsWriting).length, 0),
    pages,
  };
}

/** Competitors with a usable profile, for the "who to beat" line on the pipeline screen. */
export async function competitorContext(site) {
  const rows = await competitorStore.list(site.id);
  return rows
    .filter((row) => row.status === 'tracked' && row.kind === 'competitor' && row.profile)
    .slice(0, 5)
    .map((row) => ({ domain: row.domain, cited: row.cited, scores: row.profile.scores }));
}
