import { auditStore } from '../../store/auditStore.js';
import { logger } from '../../utils/logger.js';

/**
 * The audit trail, as every other module uses it.
 *
 * Who did what, to what, on which platform, and how it ended. Three kinds of actor: a person (from the
 * proxy-authenticated request), an agent (the drafting agent, the brand-suggestion agent…) and the
 * scheduler. An agent acting because a person pressed a button is recorded as that person, with the
 * agent named alongside — "Dev2 asked the brand agent for suggestions" — so responsibility is never lost.
 *
 * Writing an event must never break the thing being audited, so `recordEvent` cannot throw. And an
 * audit row must never become the place a secret leaks to, so details are redacted on the way in.
 */

export const SYSTEM_ACTOR = Object.freeze({ type: 'system', id: null, username: null, name: 'scheduler' });

/** An agent acting on its own (a scheduled run), as opposed to on a person's behalf. */
export const agentActor = (name) => ({ type: 'agent', id: null, username: null, name });

const SECRET_KEY = /pass(word)?|secret|token|api[-_]?key|authorization|cookie|credential|private[-_]?key/i;
const MAX_STRING = 2000;
const MAX_DEPTH = 6;

/**
 * Deep copy with secret-looking keys blanked and long strings cut.
 *
 * Matching on key names is blunt on purpose: an over-redacted audit row costs a little context, an
 * under-redacted one puts an OAuth refresh token in a table every admin can read.
 */
export function redact(value, depth = 0) {
  if (value == null) return value;
  if (typeof value === 'string') return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  if (typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH) return '[nested]';
  if (Array.isArray(value)) return value.slice(0, 100).map((entry) => redact(entry, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, SECRET_KEY.test(key) ? '[redacted]' : redact(entry, depth + 1)]),
  );
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * The fields that actually changed, with their old and new values.
 *
 * Stored instead of two full snapshots: "voice.bannedTerms went from [] to ['guaranteed']" is the line
 * someone reading the trail needs, and it stays small however large the record is.
 *
 * @param {object|null} before
 * @param {object} after
 * @param {string[]} fields which keys to compare
 */
export function diffFields(before, after, fields) {
  return fields
    .filter((field) => !same(before?.[field], after?.[field]))
    .map((field) => ({ field, before: before?.[field] ?? null, after: after?.[field] ?? null }));
}

/** The actor columns for an event, from `req.actor` or one of the constants above. */
export function actorColumns(actor) {
  const resolved = actor ?? SYSTEM_ACTOR;
  return {
    actorType: resolved.type === 'anonymous' ? 'user' : resolved.type,
    actorId: resolved.id ?? null,
    actorName: resolved.username ?? resolved.name ?? null,
  };
}

/**
 * Records one event. Never throws, never rejects.
 *
 * @param {object} event
 * @param {object} event.actor        `req.actor`, `SYSTEM_ACTOR` or `agentActor(name)`
 * @param {string} event.action       dotted verb: "brand.profile.update"
 * @param {string} [event.siteId]
 * @param {string} [event.agent]      the agent involved, when a person triggered it
 * @param {string} [event.entityType]
 * @param {string} [event.entityId]
 * @param {string} [event.platform]
 * @param {string} [event.summary]    one line a person can read in a timeline
 * @param {object} [event.details]    redacted before storage
 * @param {Error|string} [event.error] marks the event as failed
 */
export async function recordEvent({ actor, error = null, details = null, summary = null, ...event }) {
  try {
    return await auditStore.append({
      ...actorColumns(actor),
      siteId: event.siteId ?? null,
      agent: event.agent ?? null,
      action: event.action,
      entityType: event.entityType ?? null,
      entityId: event.entityId == null ? null : String(event.entityId),
      platform: event.platform ?? null,
      summary: summary ? String(summary).slice(0, 500) : null,
      details: details == null ? null : redact(details),
      result: error ? 'error' : 'ok',
      error: error ? String(error.message ?? error).slice(0, 2000) : null,
    });
  } catch (err) {
    // The action already happened; failing it now because its log line could not be written would
    // be worse than a gap in the trail. The gap is logged instead.
    logger.warn(`Audit: could not record ${event.action}: ${err.message}`);
    return null;
  }
}

/** Events for a site, newest first. */
export const listEvents = (filters) => auditStore.list(filters);
