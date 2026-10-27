import { config } from '../config/index.js';
import { logger } from '../utils/logger.js';
import { jobStore as memoryStore } from './jobStore.js';
import { MySqlJobStore, createPool } from './mysqlJobStore.js';
import { useMySqlAudit } from './auditStore.js';
import { useMySqlAutomation } from './automationStore.js';
import { useMySqlMarketing } from './marketingStore.js';
import { useMySqlPlanning } from './planningStore.js';
import { useMySqlContent } from './contentStore.js';
import { useMySqlPublishing } from './publishingStore.js';
import { useMySqlMetrics } from './metricsStore.js';
import { useMySqlLearning } from './learningStore.js';
import { useMySqlUsers } from './userStore.js';
import { useMySqlAccounts } from './accountStore.js';
import { useMySqlSettings } from './settingsStore.js';
import { useMySqlAlerts } from './alertStore.js';
import { useMySqlBrandKits } from './brandKitStore.js';
import { useMySqlMediaSpend } from './mediaSpendStore.js';
import { useMySqlAiSpend } from './aiSpendStore.js';
import { useMySqlOffpage } from './offpageStore.js';
import { useMySqlInbox } from './inboxStore.js';
import { useMySqlAssistant } from './assistantStore.js';
import { useMySqlCalling } from './callingStore.js';
import { useMySqlMessaging } from './messagingStore.js';
import { useMySqlCompetitors } from './competitorStore.js';
import { useMySqlDrafts } from './draftStore.js';
import { useMySqlFocus } from './focusStore.js';
import { useMySqlPublications } from './publicationStore.js';
import { useMySqlGsc } from './gscStore.js';
import { useMySqlPageSpeed } from './pagespeedStore.js';
import { useMySqlSites } from './siteStore.js';
import { useMySqlVisibility } from './visibilityStore.js';

/**
 * Chooses the crawl job store at boot.
 *
 * MySQL when `DATABASE_URL` is set and reachable, otherwise the in-memory store. The fallback is
 * deliberate: a developer without MySQL running should still get a working app, just one that forgets
 * its crawls on restart. The log line says plainly which one won, because "my crawls disappeared"
 * has exactly one cause and it should never be a mystery.
 */

let active = memoryStore;
let kind = 'memory';
let pool = null;

/** Credentials must never reach a log line. */
function redactUrl(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.username ? `${parsed.username}@` : ''}${parsed.host}${parsed.pathname}`;
  } catch {
    return '<unparseable DATABASE_URL>';
  }
}

/**
 * Connects the configured store. Safe to call once at startup; never throws.
 * @returns {Promise<{ kind: 'mysql' | 'memory', error?: string }>}
 */
export async function initStore() {
  const url = config.database.url;
  if (!url) {
    logger.info('Store: in-memory (no DATABASE_URL set). Crawls are lost on restart.');
    return { kind };
  }

  try {
    pool = await createPool(url);
    active = new MySqlJobStore(pool);
    // Jobs, sites and Search Console data share one pool
    useMySqlSites(pool);
    useMySqlGsc(pool);
    useMySqlPageSpeed(pool);
    useMySqlVisibility(pool);
    useMySqlAutomation(pool);
    useMySqlCompetitors(pool);
    useMySqlDrafts(pool);
    useMySqlFocus(pool);
    useMySqlPublications(pool);
    useMySqlUsers(pool);
    useMySqlAccounts(pool);
    useMySqlSettings(pool);
    useMySqlAlerts(pool);
    useMySqlBrandKits(pool);
    useMySqlMediaSpend(pool);
    useMySqlAiSpend(pool);
    useMySqlOffpage(pool);
    useMySqlInbox(pool);
    useMySqlAssistant(pool);
    useMySqlCalling(pool);
    useMySqlMessaging(pool);
    useMySqlAudit(pool);
    useMySqlMarketing(pool);
    useMySqlPlanning(pool);
    useMySqlContent(pool);
    useMySqlPublishing(pool);
    useMySqlMetrics(pool);
    useMySqlLearning(pool);
    kind = 'mysql';
    logger.info(`Store: MySQL at ${redactUrl(url)}`);
    return { kind };
  } catch (err) {
    // ECONNREFUSED means the server is down; ER_ACCESS_DENIED_ERROR means it is up and the
    // credentials in DATABASE_URL were rejected. Saying which saves a long debugging detour.
    const hint =
      err.code === 'ECONNREFUSED'
        ? 'nothing is listening there — is the MySQL service running?'
        : err.code === 'ER_ACCESS_DENIED_ERROR'
          ? 'the server is up but rejected the credentials in DATABASE_URL'
          : err.code === 'ER_BAD_DB_ERROR'
            ? 'the server is up but that database does not exist yet'
            : err.message;
    logger.warn(`Store: MySQL at ${redactUrl(url)} unavailable (${err.code ?? 'error'}: ${hint}). Using in-memory instead.`);
    return { kind, error: err.message };
  }
}

export async function closeStore() {
  if (pool) {
    await pool.end().catch(() => {});
    pool = null;
  }
}

export const storeKind = () => kind;

/**
 * The store every caller uses. A proxy rather than a direct export so that `initStore()` can swap the
 * implementation after modules have already imported it — the alternative is threading the store
 * through every constructor, which the in-memory version never needed.
 */
export const jobStore = {
  create: (fields) => active.create(fields),
  get: (id) => active.get(id),
  list: () => active.list(),
  update: (id, patch) => active.update(id, patch),
  remove: (id) => active.remove(id),
  /** MySQL only; the in-memory store has no history worth charting. */
  history: (siteId, limit) => (typeof active.history === 'function' ? active.history(siteId, limit) : Promise.resolve([])),
};
