/**
 * Shared rule engine + scoring for every analysis pillar (SEO now, AEO/GEO in Phase 3).
 *
 * A rule is { id, pillar, category, priority, title, check(subject, ctx), fix }.
 * check() returns { status: 'pass' | 'warn' | 'fail' | 'na', value?, message?, pages? }.
 */

export const PRIORITY_WEIGHTS = { high: 10, medium: 5, low: 2 };
export const PRIORITIES = ['high', 'medium', 'low'];

const STATUS_CREDIT = { pass: 1, warn: 0.5, fail: 0 };
const STATUS_ORDER = { fail: 0, warn: 1 };

/** Runs every rule against one subject (a page, or the whole job for site rules). Never throws. */
export function evaluateRules(rules, subject, ctx = {}) {
  return rules.map((rule) => {
    let result;
    try {
      result = rule.check(subject, ctx) ?? { status: 'na' };
    } catch (err) {
      result = { status: 'na', message: `Check could not run: ${err.message}` };
    }
    return {
      ruleId: rule.id,
      pillar: rule.pillar,
      category: rule.category,
      priority: rule.priority,
      title: rule.title,
      fix: rule.fix,
      value: null,
      message: null,
      ...result,
    };
  });
}

/** 0–100, or null when no rule applied. pass = full weight, warn = half, fail = 0, na excluded. */
export function computeScore(results) {
  let earned = 0;
  let possible = 0;
  for (const { status, priority } of results) {
    if (!(status in STATUS_CREDIT)) continue;
    const weight = PRIORITY_WEIGHTS[priority] ?? 0;
    possible += weight;
    earned += weight * STATUS_CREDIT[status];
  }
  return possible ? Math.round((100 * earned) / possible) : null;
}

export function gradeFor(score) {
  if (score == null) return null;
  if (score >= 90) return 'A';
  if (score >= 75) return 'B';
  if (score >= 60) return 'C';
  if (score >= 40) return 'D';
  return 'F';
}

export const isIssue = (result) => result.status === 'fail' || result.status === 'warn';

/** high → low, then fail before warn, then the widest-reaching first. */
export function compareIssues(a, b) {
  return (
    PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) ||
    STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
    (b.pageCount ?? 1) - (a.pageCount ?? 1)
  );
}

export function countByPriority(issues) {
  const counts = { high: 0, medium: 0, low: 0, total: issues.length };
  for (const issue of issues) counts[issue.priority] += 1;
  return counts;
}
