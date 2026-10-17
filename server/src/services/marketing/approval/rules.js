import { createHash } from 'node:crypto';

/**
 * The approval engine's rules, as pure functions: what a piece's hash is, and which action may happen
 * from which state. The service in `index.js` applies them; nothing else decides.
 *
 *   generating → draft | pending_approval            (the content engine)
 *   pending_approval → approved | rejected           (a named person)
 *   approved → scheduled                             (only while the content still matches its approval)
 *   approved → pending_approval                      (approval withdrawn)
 *   scheduled → publishing → published | publish_failed
 *   scheduled → approved                             (unscheduled; cancelled at the service)
 *   publish_failed → scheduled                       (retry, same approval)
 *   scheduled | publish_failed → published           (posted by hand and marked)
 *   published → approved                             (every post of it was taken down on the platform)
 *
 * Any edit or regeneration of a piece that is not yet scheduled sends it back through the AI review,
 * which leaves it `draft` or `pending_approval`: an approval never survives a change to what was approved.
 */

export const STATUSES = [
  'generating',
  'draft',
  'failed',
  'pending_approval',
  'approved',
  'rejected',
  'scheduled',
  'publishing',
  'published',
  'publish_failed',
];

/** States in which the piece is committed to going out (or has): no edits, no regeneration, no delete. */
export const LOCKED = new Set(['scheduled', 'publishing', 'published']);

/**
 * JSON with object keys sorted at every depth, so two equal pieces always hash the same however their
 * keys happen to be ordered after a round trip through MySQL's JSON column.
 */
export function canonicalJson(value) {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

/**
 * What an approval is bound to: everything that would reach the audience.
 *
 * The rendered `text` is included as well as the body. It is derived from the body today, but if the
 * renderer ever changes, a piece approved under the old rendering must not publish under the new one.
 * Status, dates and costs are not content and are left out, so scheduling does not void an approval.
 */
export function contentHash(row) {
  const payload = {
    platform: row.platform,
    format: row.format,
    title: row.title ?? null,
    body: row.body ?? null,
    text: row.text ?? null,
    media: row.media ?? [],
    hashtags: row.hashtags ?? [],
  };
  return createHash('sha256').update(canonicalJson(payload)).digest('hex');
}

/** Does the approval still cover the piece as it is now? */
export const approvalHolds = (row) => Boolean(row.approvedHash) && row.approvedHash === contentHash(row);

const ok = { ok: true };
const no = (reason, code = 409) => ({ ok: false, reason, code });

/** Whoever approves must be a named person; the proxy-less "anonymous" is not one. */
export function isNamedPerson(actor) {
  return actor?.type === 'user' && Boolean(actor.username);
}

/**
 * May this action happen to this piece now?
 *
 * @param {string} action approve | reject | withdraw | schedule | unschedule | retry | markPublished | edit | regenerate | delete
 * @param {object} row    the content row
 * @param {object} [context] `{ actor, expectedHash }`
 * @returns {{ ok: true } | { ok: false, reason: string, code: number }}
 */
export function check(action, row, { actor = null, expectedHash = null } = {}) {
  const { status } = row;

  switch (action) {
    case 'approve': {
      if (!isNamedPerson(actor)) return no('Approving needs a named person. Sign in through the proxy (or set IDENTITY_DEV_USER locally).', 403);
      if (status !== 'pending_approval') return no(`Only a piece pending approval can be approved; this one is ${label(status)}.`);
      if (!row.quality?.passed) return no('This piece does not pass the AI review. Fix the items marked "fail" first.');
      if (row.platform === 'blog' || row.format === 'article') return no('Articles are approved in the content pipeline’s review queue.');
      if (expectedHash && expectedHash !== contentHash(row)) return no('The piece changed while you were reviewing it. Reload and review the current version.');
      return ok;
    }
    case 'reject': {
      if (!isNamedPerson(actor)) return no('Rejecting needs a named person.', 403);
      if (!['pending_approval', 'approved', 'draft'].includes(status)) return no(`A piece that is ${label(status)} cannot be rejected.`);
      return ok;
    }
    case 'withdraw': {
      if (!isNamedPerson(actor)) return no('Withdrawing an approval needs a named person.', 403);
      if (status !== 'approved') return no(status === 'scheduled' ? 'Unschedule it first.' : 'Only an approved piece can have its approval withdrawn.');
      return ok;
    }
    case 'schedule': {
      if (!['approved', 'publish_failed'].includes(status)) return no(`Only an approved piece can be scheduled; this one is ${label(status)}.`);
      if (!approvalHolds(row)) return no('The piece has changed since it was approved. It needs approving again.');
      return ok;
    }
    case 'unschedule':
      return status === 'scheduled' || status === 'publish_failed' ? ok : no(`Only a scheduled piece can be unscheduled; this one is ${label(status)}.`);
    case 'retry': {
      if (status !== 'publish_failed') return no('Only a piece whose publishing failed can be retried.');
      if (!approvalHolds(row)) return no('The piece has changed since it was approved. It needs approving again.');
      return ok;
    }
    case 'markPublished': {
      if (!isNamedPerson(actor)) return no('Marking a piece as posted needs a named person.', 403);
      if (!['scheduled', 'publish_failed'].includes(status)) return no(`Only a scheduled piece can be marked as posted; this one is ${label(status)}.`);
      if (!approvalHolds(row)) return no('The piece has changed since it was approved.');
      return ok;
    }
    case 'edit':
    case 'regenerate': {
      if (status === 'generating') return no('Wait for this piece to finish writing.');
      if (status === 'published') return no('A published piece is not changed. Repurpose it, or write a new one.');
      if (LOCKED.has(status)) return no('Unschedule it first. A scheduled piece is exactly what was approved.');
      return ok;
    }
    case 'delete': {
      if (status === 'publishing') return no('It is being published right now.');
      if (status === 'scheduled') return no('Unschedule it first, so the service does not post it anyway.');
      return ok;
    }
    default:
      return no(`Unknown action "${action}".`, 400);
  }
}

const LABELS = {
  generating: 'still being written',
  draft: 'not passing the AI review',
  failed: 'failed to write',
  pending_approval: 'pending approval',
  approved: 'approved',
  rejected: 'rejected',
  scheduled: 'scheduled',
  publishing: 'being published',
  published: 'published',
  publish_failed: 'failed to publish',
};

export const label = (status) => LABELS[status] ?? status;
