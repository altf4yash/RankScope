import { HttpError } from '../utils/errors.js';
import { frequenciesFor, taskById } from '../services/automation/schedule.js';

/**
 * Per-site automation settings, and what the site has actually spent this month.
 *
 * The spend figure is a sum over what was really charged — `drafts.cost_usd` and
 * `visibility_sweeps.cost_usd` — rather than a running total this table keeps. A counter would drift
 * the first time a run failed halfway, and a budget that drifts is worse than no budget.
 */

const parseJson = (value, fallback) => {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

const toIso = (value) => (value ? new Date(value).toISOString() : null);
const toSql = (iso) => new Date(iso).toISOString().slice(0, 23).replace('T', ' ');

const rowToAutomation = (row) =>
  row && {
    siteId: row.site_id,
    schedules: parseJson(row.schedules, {}),
    monthlyBudgetUsd: row.monthly_budget_usd == null ? null : Number(row.monthly_budget_usd),
    paused: Boolean(row.paused),
    lastRunAt: parseJson(row.last_run_at, {}),
    updatedAt: toIso(row.updated_at),
  };

const EMPTY = { schedules: {}, monthlyBudgetUsd: null, paused: false, lastRunAt: {} };

/** Validates a settings payload from the API. Every field is optional; absent means unchanged. */
export function parseAutomationInput(body = {}) {
  const patch = {};

  if (body.schedules !== undefined) {
    if (!body.schedules || typeof body.schedules !== 'object' || Array.isArray(body.schedules)) {
      throw new HttpError(400, '"schedules" must be an object of { taskId: frequency }');
    }
    const schedules = {};
    for (const [id, frequency] of Object.entries(body.schedules)) {
      if (!taskById(id)) throw new HttpError(400, `Unknown task "${id}"`);
      if (!frequenciesFor(taskById(id)).includes(frequency)) {
        throw new HttpError(400, `"${id}" must be one of ${frequenciesFor(taskById(id)).join(', ')}`);
      }
      schedules[id] = frequency;
    }
    patch.schedules = schedules;
  }

  if (body.monthlyBudgetUsd !== undefined) {
    if (body.monthlyBudgetUsd === null || body.monthlyBudgetUsd === '') {
      patch.monthlyBudgetUsd = null;
    } else {
      const budget = Number(body.monthlyBudgetUsd);
      if (!Number.isFinite(budget) || budget < 0) throw new HttpError(400, '"monthlyBudgetUsd" must be a positive number or null');
      if (budget > 10_000) throw new HttpError(400, '"monthlyBudgetUsd" must be at most 10000');
      patch.monthlyBudgetUsd = Number(budget.toFixed(2));
    }
  }

  if (body.paused !== undefined) patch.paused = Boolean(body.paused);
  return patch;
}

class MemoryAutomationStore {
  #rows = new Map();

  async get(siteId) {
    return this.#rows.get(siteId) ?? { siteId, ...EMPTY, updatedAt: null };
  }

  async set(siteId, patch) {
    const current = await this.get(siteId);
    const row = { ...current, ...patch, siteId, updatedAt: new Date().toISOString() };
    this.#rows.set(siteId, row);
    return row;
  }

  async markRun(siteId, taskId, at = new Date().toISOString()) {
    const current = await this.get(siteId);
    return this.set(siteId, { lastRunAt: { ...current.lastRunAt, [taskId]: at } });
  }

  /** No spend history without MySQL, so the cap is inert rather than wrong. */
  async spendSince() {
    return 0;
  }
}

class MySqlAutomationStore {
  #pool;

  constructor(pool) {
    this.#pool = pool;
  }

  async get(siteId) {
    const [rows] = await this.#pool.execute('SELECT * FROM site_automation WHERE site_id = ?', [siteId]);
    return rowToAutomation(rows[0]) ?? { siteId, ...EMPTY, updatedAt: null };
  }

  async set(siteId, patch) {
    const current = await this.get(siteId);
    const next = { ...current, ...patch };
    const now = new Date().toISOString();

    await this.#pool.execute(
      `INSERT INTO site_automation (site_id, schedules, monthly_budget_usd, paused, last_run_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE schedules = VALUES(schedules), monthly_budget_usd = VALUES(monthly_budget_usd),
                               paused = VALUES(paused), last_run_at = VALUES(last_run_at),
                               updated_at = VALUES(updated_at)`,
      [
        siteId,
        JSON.stringify(next.schedules ?? {}),
        next.monthlyBudgetUsd,
        next.paused ? 1 : 0,
        JSON.stringify(next.lastRunAt ?? {}),
        toSql(now),
        toSql(now),
      ],
    );
    return { ...next, siteId, updatedAt: now };
  }

  async markRun(siteId, taskId, at = new Date().toISOString()) {
    const current = await this.get(siteId);
    return this.set(siteId, { lastRunAt: { ...current.lastRunAt, [taskId]: at } });
  }

  /**
   * What this site has actually been charged since `from`, across every paid feature.
   *
   * Two sources: the AI spend ledger (every model call, migration 020) and the visibility sweeps (they call
   * Perplexity directly). Both hold the provider's own reported cost, and neither loses a row when the thing
   * a call produced is deleted, so deleting a piece never gives budget back.
   */
  async spendSince(siteId, fromIso) {
    const from = toSql(fromIso);
    const [[ledger], [sweeps]] = await Promise.all([
      // A missing table (a failed migration) counts as nothing spent rather than breaking the budget check
      this.#pool
        .execute('SELECT COALESCE(SUM(cost_usd), 0) AS total FROM ai_spend WHERE site_id = ? AND created_at >= ?', [siteId, from])
        .then(([rows]) => rows, () => [{ total: 0 }]),
      this.#pool
        .execute('SELECT COALESCE(SUM(cost_usd), 0) AS total FROM visibility_sweeps WHERE site_id = ? AND started_at >= ?', [siteId, from])
        .then(([rows]) => rows),
    ]);
    return [ledger, sweeps].reduce((sum, row) => sum + Number(row.total ?? 0), 0);
  }
}

let active = new MemoryAutomationStore();

/** Called by `initStore()` once it knows whether MySQL won. */
export function useMySqlAutomation(pool) {
  active = new MySqlAutomationStore(pool);
}

export const automationStore = {
  get: (siteId) => active.get(siteId),
  set: (siteId, patch) => active.set(siteId, patch),
  markRun: (siteId, taskId, at) => active.markRun(siteId, taskId, at),
  spendSince: (siteId, from) => active.spendSince(siteId, from),
};

export { MemoryAutomationStore, MySqlAutomationStore };
