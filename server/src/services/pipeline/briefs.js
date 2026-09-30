/**
 * Turns a Phase 9 gap into a writing brief.
 *
 * This is the whole of "the agent picks its own topic": Phase 9 already ranks what is worth writing
 * and why, so choosing is a read from that queue, not a fresh judgement call. What this module adds
 * is the evidence — the query we lose, where we rank for it today, who gets cited instead, and which
 * of their pages to read first — so the generator is briefed with facts rather than a bare topic
 * string. A brief without evidence produces the generic article every competitor already has.
 *
 * Pure: queue item in, brief out. No model call, no store.
 */

import { focusNote, focusStanceOf, textOfGap } from '../competitors/focus.js';

/** Which format answers which kind of gap. A missing page type needs a page, not a blog post. */
const FORMAT_BY_KIND = { page: 'page', topic: 'blog', query: 'blog' };

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

/** Sentence-case a query without destroying an acronym ("IRDAI" must survive). */
const asTitle = (text) => {
  const trimmed = clean(text);
  return trimmed ? trimmed[0].toUpperCase() + trimmed.slice(1) : trimmed;
};

/**
 * Keywords for a brief, primary first.
 *
 * The gap itself is the primary keyword: for a query gap it is the exact phrase we lose, which is the
 * only phrase whose ranking we can later check. Secondary keywords come from the site's categories so
 * the copy stays in the right product line.
 */
function keywordsFor(item, site, focus) {
  // A page gap has no target phrase — "you have no pricing page" is not a keyword. Forcing one from
  // the site's categories made a pricing page get "Motor" as its primary keyword and then fail
  // `keyword-in-title` for not being about motor insurance. With none given, the analyzer detects the
  // page's real keyword from its title and H1, which is the right answer here.
  if (item.kind === 'page') return [];

  const primary = clean(item.kind === 'query' ? item.detail.query : item.detail.topic);
  const category = item.kind === 'query' ? item.detail.category : null;
  // With a focus set, the focus category is the *only* secondary. Carrying the others through put
  // "Motor" on a dog-versus-cat page, which is the opposite of what narrowing is for.
  const categories = focus?.category ? [focus.category] : (site.categories ?? []).slice(0, 2);
  return [primary, category, ...categories]
    .map(clean)
    .filter((keyword, index, all) => keyword && all.indexOf(keyword) === index)
    .slice(0, 5);
}

/**
 * The evidence block, rendered into the prompt and stored on the draft.
 *
 * Kept as data rather than a prose paragraph so the UI can show it as a table and Phase 11 can check,
 * later, whether the thing we wrote for actually moved.
 */
function evidenceFor(item) {
  const detail = item.detail ?? {};
  if (item.kind === 'query') {
    return {
      targetQuery: detail.query,
      category: detail.category ?? null,
      googlePosition: detail.position ?? null,
      googleImpressions: detail.impressions ?? 0,
      googleClicks: detail.clicks ?? 0,
      // Read by the engine and passed over: we lost on content, not on discovery
      nearMiss: Boolean(detail.nearMiss),
      citedInstead: detail.competitors ?? [],
      competitorPages: [],
    };
  }
  if (item.kind === 'page') {
    return {
      targetQuery: null,
      pageType: detail.type,
      mustContain: detail.needs,
      coverage: detail.coverage ?? null,
      citedInstead: (detail.competitors ?? []).map((entry) => entry.domain),
      // The actual URLs to read before writing ours
      competitorPages: (detail.competitors ?? []).map((entry) => entry.example).filter(Boolean),
    };
  }
  return {
    targetQuery: null,
    topic: detail.topic,
    competitorPageCount: detail.pages ?? 0,
    coverage: detail.coverage ?? null,
    citedInstead: (detail.competitors ?? []).map((entry) => entry.domain),
    competitorPages: [],
  };
}

/**
 * @param {object} item  a `buildQueue()` entry: `{ kind, title, detail, priority, reasons }`
 * @param {object} site  the site row (name, industry, audience, categories)
 * @param {object|null} focus the site's focus category, when it has one
 * @returns {object} a brief ready for `generateContent`, plus the evidence and the reasoning
 */
export function briefFromGap(item, site, focus = null) {
  const format = FORMAT_BY_KIND[item.kind] ?? 'blog';
  const keywords = keywordsFor(item, site, focus);
  const evidence = evidenceFor(item);
  // `applyFocus` already worked this out for the queue; recomputing keeps the brief correct when a
  // caller passes a bare gap that never went through the queue
  const stance = item.focus ?? focusStanceOf(textOfGap(item), focus);

  const topic =
    item.kind === 'page'
      ? `A ${item.detail.label} page for ${site.name}`
      : asTitle(item.kind === 'query' ? item.detail.query : item.detail.topic);

  return {
    kind: item.kind,
    format,
    topic,
    keywords,
    audience: site.audience ?? null,
    pageType: item.kind === 'page' ? item.detail.type : null,
    priority: item.priority,
    // Why this and not something else — stored so the choice is auditable months later
    rationale: item.reasons ?? [],
    evidence,
    // Which side of the focus this gap fell on, carried onto the draft so a reviewer can see why a
    // page was written the way it was months later
    focus: focus?.category ? { category: focus.category, stance } : null,
    notes: [notesFor(item, evidence), focusNote(stance, focus, site.name)].filter(Boolean).join(' '),
  };
}

/**
 * The evidence as instructions the model will actually act on.
 *
 * Written as constraints rather than background: "three competitors are cited for this and we are
 * not" is context a model will nod at and ignore, while "answer the question in the first 60 words
 * because that is the block an engine lifts" changes the output.
 */
function notesFor(item, evidence) {
  const lines = [];

  if (item.kind === 'query') {
    lines.push(
      `This page exists to win one question: "${evidence.targetQuery}". Answer that exact question in the` +
        ' first 60 words, in the words a person would use to ask it.',
    );
    if (evidence.googleImpressions) {
      lines.push(
        `Google already shows us for this ${evidence.googleImpressions} times at position ` +
          `${evidence.googlePosition ?? 'unknown'}, so the demand is real and the page is not good enough.`,
      );
    }
    if (evidence.nearMiss) {
      lines.push(
        'An answer engine already reads our site for this question and cites someone else. Assume our existing' +
          ' page is thin rather than undiscovered: be more specific and more complete than a general overview.',
      );
    }
    if (evidence.citedInstead?.length) {
      lines.push(`The answer currently cites ${evidence.citedInstead.join(', ')}. Be more directly useful than they are.`);
    }
  }

  if (item.kind === 'page') {
    lines.push(`This is a ${item.detail.label} page. It must contain: ${evidence.mustContain}`);
    if (evidence.competitorPages?.length) {
      lines.push(
        `Competitors with this page: ${evidence.competitorPages.join(', ')}. Cover what a buyer needs, do not` +
          ' imitate their structure, and never copy their wording.',
      );
    }
  }

  if (item.kind === 'topic') {
    lines.push(
      `Competitors cover "${evidence.topic}" across ${evidence.competitorPageCount} pages and we do not cover it` +
        ' at all. Write the single best page on it rather than a shallow overview.',
    );
  }

  return lines.join(' ');
}

/**
 * Every gap that does not already have a draft, in queue order.
 *
 * Matching is on the gap's own text rather than an id because the queue is rebuilt from scratch on
 * every report — a gap has no stable identity, only a stable description.
 *
 * Both "what would the agent write next" and "what else could I pick" must come from this list. When
 * only the first answer was filtered, an already-drafted gap kept appearing as a suggestion chip, and
 * clicking it wrote the same page a second time.
 */
export function pickableGaps(queue, taken = []) {
  const seen = new Set(
    taken.map((entry) => `${entry.kind}:${clean(entry.topic ?? entry.title).toLowerCase()}`),
  );
  return queue.filter((item) => !seen.has(`${item.kind}:${clean(gapKey(item)).toLowerCase()}`));
}

/** The single next gap to write. */
export const pickNextGap = (queue, taken = []) => pickableGaps(queue, taken)[0] ?? null;

/** The key `pickNextGap` matches on, so callers store the same thing they later compare. */
export const gapKey = (item) =>
  item.kind === 'page' ? item.detail.type : item.kind === 'query' ? item.detail.query : item.detail.topic;
