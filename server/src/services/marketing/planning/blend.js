import { termsForCategory } from '../../competitors/focus.js';

/**
 * Which posts of a plan also carry the brand's reference category (the senior's proposal, 2026-10-22: a motor or
 * health post should still carry the pet brand a set share of the time). Code decides, not the model, so the share is
 * exact: among the posts not already about the category, `share`% are picked, spread evenly through the plan by date.
 * Deterministic over the whole plan, so the same posts are picked when a plan is written in batches. Works for any
 * business: the category's words come from its label (termsForCategory), never a fixed list. Pure.
 *
 * @param {object[]} items  the plan's items `{ id, title, scheduledDate, status, ideaId }`
 * @param {object[]} ideas  the plan's ideas `{ id, title, angle, opportunity }`
 * @returns {Set<string>} the ids of the items that carry the category
 */
export function blendPicks(items, ideas, { category = null, share = 0 } = {}) {
  if (!category || !(share > 0)) return new Set();
  const terms = termsForCategory(category);
  const about = (text) => {
    const lower = ` ${String(text ?? '').toLowerCase()} `;
    return terms.some((term) => new RegExp(`(^|[^a-z])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?([^a-z]|$)`).test(lower));
  };
  const ideaById = new Map((ideas ?? []).map((idea) => [idea.id, idea]));
  const others = (items ?? [])
    .filter((item) => item.status !== 'cancelled')
    .filter((item) => {
      const idea = ideaById.get(item.ideaId);
      return !about([item.title, idea?.title, idea?.angle, idea?.opportunity?.title].filter(Boolean).join(' '));
    })
    .sort((a, b) => String(a.scheduledDate ?? '').localeCompare(String(b.scheduledDate ?? '')) || String(a.id).localeCompare(String(b.id)));
  const target = Math.round((others.length * Math.min(100, share)) / 100);
  const picks = new Set();
  for (let index = 0; index < target; index += 1) picks.add(others[Math.floor(((index + 0.5) * others.length) / target)].id);
  return picks;
}
