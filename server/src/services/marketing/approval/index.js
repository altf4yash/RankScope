import { contentStore } from '../../../store/contentStore.js';
import { publishingStore } from '../../../store/publishingStore.js';
import { HttpError } from '../../../utils/errors.js';
import { recordEvent } from '../../audit/index.js';
import { check, contentHash } from './rules.js';

/**
 * The approval engine.
 *
 * Any signed-in person may approve (decided 2026-10-03); an anonymous request may not, because an
 * approval with no name behind it is not an approval. Every decision is stored with the version and
 * the hash of what was decided on, and the piece carries the hash of its current approval — the
 * publishing engine refuses anything whose content no longer matches it.
 *
 * Approvals are compare-and-set on the piece's status and version: two people pressing Approve and
 * Reject at the same moment cannot both win, and an approval of version 3 cannot land on version 4.
 */

const MAX_NOTE = 1000;

const note = (value) => {
  const text = String(value ?? '').trim();
  return text ? text.slice(0, MAX_NOTE) : null;
};

async function find(site, id) {
  const row = await contentStore.items.get(site.id, id);
  if (!row) throw new HttpError(404, 'Content not found');
  return row;
}

function enforce(action, row, context) {
  const verdict = check(action, row, context);
  if (!verdict.ok) throw new HttpError(verdict.code, verdict.reason);
}

/** Applies a decision only if the piece is still in the state (and version) it was checked in. */
async function decide(site, row, patch) {
  const updated = await contentStore.items.updateIf(site.id, row.id, { status: row.status, version: row.version }, patch);
  if (!updated) throw new HttpError(409, 'Someone else changed this piece a moment ago. Reload and look again.');
  return updated;
}

async function remember(site, row, decision, hash, text, actor) {
  await publishingStore.approvals.insert({
    siteId: site.id,
    contentId: row.id,
    version: row.version,
    contentHash: hash,
    decision,
    note: text,
    actorId: actor?.id ?? null,
    actorName: actor?.username ?? actor?.name ?? 'unknown',
  });
}

/**
 * Approves the piece as it is now.
 *
 * `expectedHash` is the hash the reviewer's screen showed. If the piece changed after the screen
 * loaded (a teammate's edit, a regeneration finishing), the approval is refused rather than applied
 * to something the approver never saw.
 */
export async function approve(site, id, body = {}, actor) {
  const row = await find(site, id);
  enforce('approve', row, { actor, expectedHash: body.expectedHash ?? null });
  const hash = contentHash(row);
  const text = note(body.note);
  const updated = await decide(site, row, {
    status: 'approved',
    approvalStatus: 'approved',
    approvedHash: hash,
    approvedVersion: row.version,
    approvedBy: actor.username,
    approvedAt: new Date().toISOString(),
    reviewNote: text,
    error: null,
  });
  await remember(site, row, 'approved', hash, text, actor);
  recordEvent({
    actor,
    siteId: site.id,
    action: 'marketing.content.approve',
    entityType: 'marketing_content',
    entityId: id,
    platform: row.platform,
    summary: `Approved "${row.title}" (version ${row.version})`,
    details: { version: row.version, hash, note: text },
  });
  return updated;
}

/** Rejects it, with the reason — a rejection nobody can act on is just a dead end. */
export async function reject(site, id, body = {}, actor) {
  const row = await find(site, id);
  enforce('reject', row, { actor });
  const text = note(body.note);
  if (!text) throw new HttpError(400, 'Say why it is rejected, so whoever picks it up knows what to change.');
  const hash = contentHash(row);
  const updated = await decide(site, row, {
    status: 'rejected',
    approvalStatus: 'rejected',
    approvedHash: null,
    approvedVersion: null,
    approvedBy: null,
    approvedAt: null,
    reviewNote: text,
  });
  await remember(site, row, 'rejected', hash, text, actor);
  recordEvent({
    actor,
    siteId: site.id,
    action: 'marketing.content.reject',
    entityType: 'marketing_content',
    entityId: id,
    platform: row.platform,
    summary: `Rejected "${row.title}": ${text}`,
    details: { version: row.version, hash, note: text },
  });
  return updated;
}

/** Takes an approval back before the piece is scheduled; it waits for approval again. */
export async function withdraw(site, id, body = {}, actor) {
  const row = await find(site, id);
  enforce('withdraw', row, { actor });
  const text = note(body.note);
  const updated = await decide(site, row, {
    status: 'pending_approval',
    approvalStatus: 'pending',
    approvedHash: null,
    approvedVersion: null,
    approvedBy: null,
    approvedAt: null,
    reviewNote: text,
  });
  await remember(site, row, 'withdrawn', contentHash(row), text, actor);
  recordEvent({
    actor,
    siteId: site.id,
    action: 'marketing.content.withdraw',
    entityType: 'marketing_content',
    entityId: id,
    platform: row.platform,
    summary: `Withdrew the approval of "${row.title}"${text ? `: ${text}` : ''}`,
  });
  return updated;
}

/** The decisions on one piece, newest first. */
export async function approvalHistory(site, id) {
  const rows = await publishingStore.approvals.find({ siteId: site.id, contentId: id });
  return rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

/**
 * The fields that void an approval. Spread into any update that changes what the audience would see.
 * The reviewer's note is kept: after a rejection, it is the instruction for the edit.
 */
export const CLEAR_APPROVAL = Object.freeze({
  approvedHash: null,
  approvedVersion: null,
  approvedBy: null,
  approvedAt: null,
});
