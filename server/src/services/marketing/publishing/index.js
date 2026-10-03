import { createHash } from 'node:crypto';
import { config } from '../../../config/index.js';
import { contentStore, CONTENT_LIST_FIELDS } from '../../../store/contentStore.js';
import { marketingStore } from '../../../store/marketingStore.js';
import { publishingStore } from '../../../store/publishingStore.js';
import { HttpError } from '../../../utils/errors.js';
import { logger } from '../../../utils/logger.js';
import { ConnectorError, classifyNetworkError } from '../../../integrations/connector.js';
import { getConnector } from '../../../integrations/index.js';
import { manualConnector } from '../../../integrations/manual/index.js';
import { agentActor, recordEvent, redact } from '../../audit/index.js';
import { emptyProfile, marketOf, timezoneOf } from '../brand/profile.js';
import { DEFAULT_TIME } from '../planning/schedule.js';
import { approvalHolds, check } from '../approval/rules.js';
import { specFor } from '../content/platforms.js';
import { connectionContext } from './connections.js';
import { isValidDate, isValidTime, zonedToUtc } from './time.js';

/**
 * The publishing engine: approved pieces out to the world, and an honest record of how that went.
 *
 *   * Only an approved piece whose content still matches its approval hash is ever handed to a
 *     connector. The check runs on the row as it is claimed, not as it was when a button was drawn.
 *   * Claiming is compare-and-set (`updateIf`): status, version and approved hash must all still be
 *     what was checked, so a tick and a person, or two ticks, cannot both send the same post.
 *   * Every call is an attempt row with an idempotency key (piece + approved hash + channel). A retry
 *     first looks for an earlier successful attempt under the same key and adopts it instead of
 *     posting twice — which covers a crash between the service saying yes and our row saying so.
 *   * Exact timing is delegated: a scheduled post goes to the service with its time, and the
 *     automation tick only confirms it went out, and retries what failed for a passing reason.
 *     An ambiguous failure (timeout, 500) is never retried automatically: the post may exist.
 */

/** A post is checked this long after its time, to give the service a moment to publish it. */
const STATUS_GRACE_MS = 5 * 60_000;
/** Automatic retries of a retryable failure; after that a person decides. */
const MAX_AUTO_RETRIES = 3;
/** A claim (status `publishing`) with no answer recorded after this long was interrupted by a restart. */
const STALE_CLAIM_MS = 10 * 60_000;
/** Scheduling needs this much lead time, or the service may refuse a time already in its past. */
const MIN_LEAD_MS = 2 * 60_000;

const PUBLISHING_AGENT = agentActor('publishing-agent');
const actorName = (actor) => actor?.username ?? actor?.name ?? null;

/** Pure. Stable for one approval of one piece to one channel; a new approval or channel is a new post. */
export function idempotencyKey(contentId, approvedHash, channelId) {
  return createHash('sha256').update(`${contentId}|${approvedHash}|${channelId ?? 'manual'}`).digest('hex');
}

function enforce(action, row, context) {
  const verdict = check(action, row, context);
  if (!verdict.ok) throw new HttpError(verdict.code, verdict.reason);
}

async function find(site, id) {
  const row = await contentStore.items.get(site.id, id);
  if (!row) throw new HttpError(404, 'Content not found');
  return row;
}

async function timezoneFor(site) {
  const profile = (await marketingStore.getProfile(site.id)) ?? emptyProfile(site.id);
  return timezoneOf(profile, marketOf(profile, config.visibility.country));
}

/**
 * Where a piece is going: a connected channel, or by hand when no channel is given.
 *
 * Everything that can make the destination unusable is checked here, before the piece is claimed:
 * a disabled channel, a channel for a different platform, a disconnected account, a format the
 * service cannot post.
 */
export async function resolveTarget(site, row, channelId) {
  if (!channelId) return { connector: manualConnector, channel: null, connection: null };

  const channel = await publishingStore.channels.get(site.id, channelId);
  if (!channel) throw new HttpError(404, 'Channel not found. Sync the connection to refresh its channels.');
  if (!channel.enabled) throw new HttpError(409, `"${channel.name}" is turned off for publishing.`);
  if (channel.platform !== row.platform) {
    throw new HttpError(400, `"${channel.name}" is a ${channel.network ?? channel.platform ?? 'different'} account; this piece is for ${row.platform}.`);
  }
  const connection = await publishingStore.connections.get(site.id, channel.connectionId);
  if (!connection || connection.status !== 'connected') {
    throw new HttpError(409, 'That account is not connected any more. Reconnect it under Marketing → Publishing → Channels.');
  }
  const connector = getConnector(channel.connector);
  if (!connector) throw new HttpError(500, `No connector "${channel.connector}"`);
  const verdict = connector.supports(row, channel);
  if (!verdict.ok) throw new HttpError(400, `${connector.label} cannot post this: ${verdict.reason} Post it by hand instead.`);
  return { connector, channel, connection };
}

function postFrom(row, channel, key) {
  const spec = specFor(row.platform, row.format);
  return {
    idempotencyKey: key,
    platform: row.platform,
    format: row.format,
    title: row.title,
    text: row.text ?? '',
    // What is actually posted: a Reel's stored text is its shooting script and a carousel's includes the
    // slides, which live on the images. `checkText` is the spec's posted caption (what the review measures)
    caption: spec?.checkText ? spec.checkText(row.body ?? {}) : row.text ?? '',
    body: row.body ?? {},
    media: row.media ?? [],
    hashtags: row.hashtags ?? [],
    publishAt: row.publishAt,
    channel: channel && { externalId: channel.externalId, network: channel.network, details: channel.details },
  };
}

async function recordAttempt(site, row, { target, action, key, result, retryable = false, externalId = null, externalUrl = null, error = null, response = null, actor }) {
  const earlier = await publishingStore.attempts.find({ siteId: site.id, contentId: row.id, idempotencyKey: key, action });
  return publishingStore.attempts.insert({
    siteId: site.id,
    contentId: row.id,
    channelId: target.channel?.id ?? null,
    connector: target.connector.id,
    action,
    attempt: earlier.length + 1,
    idempotencyKey: key,
    result,
    retryable,
    externalId,
    externalUrl,
    error: error ? String(error).slice(0, 2000) : null,
    // Redacted like an audit row, and trimmed: this is a record of what happened, not a copy of the API
    response: response == null ? null : redact(response),
    actorName: actorName(actor),
  });
}

/** A failure as the person reading the history should see it. */
function describeFailure(err, target) {
  const service = target.connector.label;
  if (err.ambiguous) {
    return `${err.message} It may still have reached ${service}: check there before retrying, or it could post twice.`;
  }
  return err.message;
}

/**
 * Sends a claimed piece (status `publishing`) to its connector, and records the outcome on the piece
 * and as an attempt. Never throws for a service failure: the piece ends `publish_failed` with the reason.
 */
async function deliver(site, row, target, action, actor) {
  const key = idempotencyKey(row.id, row.approvedHash, target.channel?.id);

  // An earlier attempt under this key already succeeded (we crashed before saving it): adopt it
  const done = (await publishingStore.attempts.find({ siteId: site.id, contentId: row.id, idempotencyKey: key, result: 'ok' })).find(
    (attempt) => (attempt.action === 'schedule' || attempt.action === 'publish') && attempt.externalId,
  );
  if (done) {
    const status = done.action === 'publish' ? 'published' : 'scheduled';
    return contentStore.items.update(site.id, row.id, {
      status,
      externalId: done.externalId,
      publishedUrl: done.externalUrl ?? null,
      publishedAt: status === 'published' ? done.createdAt : null,
      error: null,
    });
  }

  try {
    const context = target.connection ? await connectionContext(site, target.connection) : {};
    const post = postFrom(row, target.channel, key);
    const out = action === 'schedule' ? await target.connector.schedule(context, post) : await target.connector.publishNow(context, post);
    await recordAttempt(site, row, { target, action, key, result: 'ok', externalId: out.externalId ?? null, externalUrl: out.url ?? null, response: out.response ?? null, actor });

    const published = out.state === 'published';
    const status = action === 'schedule' ? 'scheduled' : published ? 'published' : 'publishing';
    const updated = await contentStore.items.update(site.id, row.id, {
      status,
      externalId: out.externalId ?? null,
      publishedUrl: out.url ?? null,
      publishedAt: published ? new Date().toISOString() : null,
      error: null,
    });
    recordEvent({
      actor,
      agent: actor?.type === 'agent' ? null : 'publishing-agent',
      siteId: site.id,
      action: action === 'schedule' ? 'marketing.content.schedule' : 'marketing.content.publish',
      entityType: 'marketing_content',
      entityId: row.id,
      platform: row.platform,
      summary:
        action === 'schedule'
          ? `Scheduled "${row.title}" for ${row.scheduledDate} ${row.scheduledTime} (${row.timezone}) ${target.channel ? `on ${target.channel.name} via ${target.connector.label}` : 'to post by hand'}`
          : `${published ? 'Published' : 'Sent'} "${row.title}" to ${target.channel?.name ?? row.platform} via ${target.connector.label}`,
      details: { channelId: target.channel?.id ?? null, externalId: out.externalId ?? null, publishAt: row.publishAt },
    });
    return updated;
  } catch (raw) {
    const err = raw instanceof ConnectorError ? raw : new ConnectorError(raw.message, classifyNetworkError(raw));
    const message = describeFailure(err, target);
    await recordAttempt(site, row, { target, action, key, result: 'error', retryable: err.retryable, error: message, response: err.details, actor });
    const updated = await contentStore.items.update(site.id, row.id, { status: 'publish_failed', error: message });
    recordEvent({
      actor,
      siteId: site.id,
      action: action === 'schedule' ? 'marketing.content.schedule' : 'marketing.content.publish',
      entityType: 'marketing_content',
      entityId: row.id,
      platform: row.platform,
      summary: `Could not ${action === 'schedule' ? 'schedule' : 'publish'} "${row.title}" via ${target.connector.label}`,
      error: message,
    });
    logger.warn(`Publishing: ${site.domain} ${row.id} ${action} failed: ${err.message}`);
    return updated;
  }
}

/** Claims the piece for delivery, or refuses because it changed since it was checked. */
async function claim(site, row, patch) {
  const claimed = await contentStore.items.updateIf(
    site.id,
    row.id,
    { status: row.status, version: row.version, approvedHash: row.approvedHash },
    { ...patch, status: 'publishing', error: null },
  );
  if (!claimed) throw new HttpError(409, 'This piece changed a moment ago. Reload and try again.');
  return claimed;
}

/**
 * Schedules an approved piece: to a connected channel, or (no `channelId`) to post by hand.
 *
 * @param {object} body `{ channelId?, date?, time? }` — date and time default to the calendar's
 */
export async function schedulePiece(site, id, body = {}, actor) {
  const row = await find(site, id);
  enforce('schedule', row);

  const date = body.date ?? row.scheduledDate;
  const time = body.time ?? row.scheduledTime ?? DEFAULT_TIME[row.platform] ?? '10:00';
  if (!isValidDate(date)) throw new HttpError(400, 'Pick a date to publish it (YYYY-MM-DD).');
  if (!isValidTime(time)) throw new HttpError(400, 'Pick a time to publish it (HH:MM, 24-hour).');
  const timezone = await timezoneFor(site);
  const publishAt = zonedToUtc(date, time, timezone);
  if (new Date(publishAt).getTime() < Date.now() + MIN_LEAD_MS) {
    throw new HttpError(400, `${date} ${time} (${timezone}) is in the past or too soon. Pick a later time, or publish it now.`);
  }

  const target = await resolveTarget(site, row, body.channelId ?? null);
  const { schedule, publishNow: canPublish } = target.connector.capabilities;
  if (!schedule && !canPublish) throw new HttpError(400, `${target.connector.label} can neither schedule nor publish.`);

  const fields = { channelId: target.channel?.id ?? null, scheduledDate: date, scheduledTime: time, timezone, publishAt, externalId: null };
  if (!schedule) return hold(site, row, target, fields, actor);
  const claimed = await claim(site, row, fields);
  return deliver(site, claimed, target, 'schedule', actor);
}

/**
 * Scheduling for a connector that cannot hold a post until a time (Zapier): this app holds it, and
 * `runPublishing` publishes it when it is due. Nothing is sent now, so nothing can fail now.
 */
async function hold(site, row, target, fields, actor) {
  const when = { ...row, ...fields };
  const held = await contentStore.items.updateIf(
    site.id,
    row.id,
    { status: row.status, version: row.version, approvedHash: row.approvedHash },
    { ...fields, status: 'scheduled', error: null },
  );
  if (!held) throw new HttpError(409, 'This piece changed a moment ago. Reload and try again.');
  recordEvent({
    actor,
    siteId: site.id,
    action: 'marketing.content.schedule',
    entityType: 'marketing_content',
    entityId: row.id,
    platform: row.platform,
    summary: `Scheduled "${row.title}" for ${when.scheduledDate} ${when.scheduledTime} (${when.timezone}) on ${target.channel.name} via ${target.connector.label}`,
    details: { channelId: target.channel.id, publishAt: when.publishAt, heldBy: 'rankscope' },
  });
  return held;
}

/** Is this scheduled piece waiting in this app (rather than at the service) for its time? */
const isHeld = (row, connector) => row.status === 'scheduled' && row.channelId && !row.externalId && connector && !connector.capabilities.schedule;

/** Publishes an approved piece to a connected channel straight away. */
export async function publishNow(site, id, body = {}, actor) {
  const row = await find(site, id);
  enforce('schedule', row);
  if (!body.channelId) throw new HttpError(400, 'Choose the channel to publish to. To post it yourself, schedule it to post by hand.');
  const target = await resolveTarget(site, row, body.channelId);
  if (!target.connector.capabilities.publishNow) throw new HttpError(400, `${target.connector.label} cannot publish immediately.`);
  const claimed = await claim(site, row, { channelId: target.channel.id, publishAt: new Date().toISOString(), externalId: null });
  return deliver(site, claimed, target, 'publish', actor);
}

/** Takes a piece off the schedule (cancelling it at the service) and leaves it approved. */
export async function unschedule(site, id, actor) {
  const row = await find(site, id);
  enforce('unschedule', row);

  if (row.status === 'scheduled' && row.channelId && row.externalId) {
    const target = await resolveTarget(site, row, row.channelId).catch(() => null);
    if (!target) throw new HttpError(409, 'The account it was scheduled on is not connected. Delete the post in the publishing service, then unschedule here.');
    if (!target.connector.capabilities.cancel) throw new HttpError(409, `${target.connector.label} cannot cancel posts. Delete it there, then unschedule here.`);
    const key = idempotencyKey(row.id, row.approvedHash, row.channelId);
    try {
      await target.connector.cancel(await connectionContext(site, target.connection), row.externalId);
      await recordAttempt(site, row, { target, action: 'cancel', key, result: 'ok', externalId: row.externalId, actor });
    } catch (raw) {
      const err = raw instanceof ConnectorError ? raw : new ConnectorError(raw.message, classifyNetworkError(raw));
      await recordAttempt(site, row, { target, action: 'cancel', key, result: 'error', error: err.message, response: err.details, actor });
      throw new HttpError(502, `${target.connector.label} did not cancel it: ${err.message} It is still scheduled.`);
    }
  }

  const updated = await contentStore.items.updateIf(site.id, row.id, { status: row.status, version: row.version }, { status: 'approved', externalId: null, publishAt: null, error: null });
  if (!updated) throw new HttpError(409, 'This piece changed a moment ago. Reload and try again.');
  recordEvent({ actor, siteId: site.id, action: 'marketing.content.unschedule', entityType: 'marketing_content', entityId: id, platform: row.platform, summary: `Unscheduled "${row.title}"; it stays approved` });
  return updated;
}

/** Tries a failed piece again: scheduled again if its time is still ahead, otherwise published now. */
export async function retry(site, id, actor) {
  const row = await find(site, id);
  enforce('retry', row);
  const target = await resolveTarget(site, row, row.channelId);
  const ahead = row.publishAt && new Date(row.publishAt).getTime() > Date.now() + MIN_LEAD_MS;
  const { schedule, publishNow: canPublish } = target.connector.capabilities;
  // Still ahead and this app holds the time: back in the queue, nothing to send yet
  if (ahead && !schedule) return hold(site, row, target, { externalId: null }, actor);
  const action = ahead || !canPublish ? 'schedule' : 'publish';
  if (action === 'schedule' && !ahead) throw new HttpError(400, 'Its time has passed. Unschedule it and pick a new time.');
  const claimed = await claim(site, row, {});
  return deliver(site, claimed, target, action, actor);
}

/** A person posted it themselves (or confirmed a service did): record where it went. */
export async function markPublished(site, id, body = {}, actor) {
  const row = await find(site, id);
  enforce('markPublished', row, { actor });
  const url = body.url ? String(body.url).trim() : '';
  if (url && !/^https?:\/\/\S+$/i.test(url)) throw new HttpError(400, 'The link must start with http:// or https://');
  if (url.length > 1000) throw new HttpError(400, 'That link is too long.');

  const updated = await contentStore.items.updateIf(
    site.id,
    row.id,
    { status: row.status, version: row.version, approvedHash: row.approvedHash },
    { status: 'published', publishedAt: new Date().toISOString(), publishedUrl: url || null, error: null },
  );
  if (!updated) throw new HttpError(409, 'This piece changed a moment ago. Reload and try again.');
  const target = { connector: manualConnector, channel: row.channelId ? await publishingStore.channels.get(site.id, row.channelId) : null };
  await recordAttempt(site, row, { target, action: 'manual', key: idempotencyKey(row.id, row.approvedHash, row.channelId), result: 'ok', externalUrl: url || null, actor });
  recordEvent({ actor, siteId: site.id, action: 'marketing.content.posted', entityType: 'marketing_content', entityId: id, platform: row.platform, summary: `Marked "${row.title}" as posted${url ? ` (${url})` : ''}`, details: { url: url || null } });
  return updated;
}

// ---------------------------------------------------------------------------------------------------
// The automation pass: confirm, recover, retry

async function confirm(site, row) {
  const target = await resolveTarget(site, row, row.channelId).catch(() => null);
  if (!target?.connector.capabilities.status) return null;
  const key = idempotencyKey(row.id, row.approvedHash, row.channelId);
  try {
    const result = await target.connector.status(await connectionContext(site, target.connection), row.externalId, { network: target.channel.network });
    if (result.state === 'published') {
      await contentStore.items.update(site.id, row.id, { status: 'published', publishedAt: new Date().toISOString(), publishedUrl: result.url ?? row.publishedUrl ?? null, error: null });
      await recordAttempt(site, row, { target, action: 'status', key, result: 'ok', externalId: row.externalId, externalUrl: result.url ?? null, actor: PUBLISHING_AGENT });
      recordEvent({ actor: PUBLISHING_AGENT, siteId: site.id, action: 'marketing.content.published', entityType: 'marketing_content', entityId: row.id, platform: row.platform, summary: `"${row.title}" is live on ${target.channel.name}`, details: { url: result.url ?? null } });
      return 'published';
    }
    if (result.state === 'failed') {
      const message = `${target.connector.label} could not publish it: ${result.error ?? 'no reason given'}`;
      await contentStore.items.update(site.id, row.id, { status: 'publish_failed', error: message });
      await recordAttempt(site, row, { target, action: 'status', key, result: 'error', externalId: row.externalId, error: message, actor: PUBLISHING_AGENT });
      recordEvent({ actor: PUBLISHING_AGENT, siteId: site.id, action: 'marketing.content.publish', entityType: 'marketing_content', entityId: row.id, platform: row.platform, summary: `"${row.title}" failed to publish`, error: message });
      return 'failed';
    }
    return null;
  } catch (err) {
    // A status check that fails changes nothing; the next tick asks again
    logger.warn(`Publishing: status check for ${row.id} failed: ${err.message}`);
    return null;
  }
}

/**
 * Publishes one held piece whose time has come. The approval is checked again on the row as it is
 * claimed; a destination that stopped working fails the piece with the reason instead of leaving it
 * due forever.
 */
async function dispatchHeld(site, id) {
  const row = await contentStore.items.get(site.id, id);
  if (!row || row.status !== 'scheduled' || row.externalId) return null;
  let target;
  try {
    target = await resolveTarget(site, row, row.channelId);
  } catch (err) {
    await contentStore.items.updateIf(site.id, row.id, { status: 'scheduled' }, { status: 'publish_failed', error: `Not published at its time: ${err.message}` });
    return 'failed';
  }
  if (!isHeld(row, target.connector) || !approvalHolds(row)) return null;
  let claimed;
  try {
    claimed = await claim(site, row, {});
  } catch {
    return null; // someone else got there first
  }
  const out = await deliver(site, claimed, target, 'publish', PUBLISHING_AGENT);
  return out.status === 'published' ? 'published' : out.status === 'publish_failed' ? 'failed' : 'sent';
}

/**
 * One pass for one site, run by the automation tick. Returns a summary line, or `{ skip }` when there
 * is nothing scheduled, sending or failed — so an idle site is not logged every fifteen minutes.
 */
export async function runPublishing(site, { now = new Date() } = {}) {
  const rows = await contentStore.items.find({ siteId: site.id, status: ['scheduled', 'publishing', 'publish_failed'] }, { fields: [...CONTENT_LIST_FIELDS, 'approvedHash', 'version'] });
  if (!rows.length) return { skip: 'nothing scheduled' };

  const counts = { published: 0, sent: 0, failed: 0, retried: 0, recovered: 0, due: 0 };
  for (const row of rows) {
    const time = row.publishAt ? new Date(row.publishAt).getTime() : null;

    if (row.status === 'scheduled' && !row.channelId) {
      // Posting by hand: nothing to do but say it is due
      if (time != null && time <= now.getTime()) counts.due += 1;
      continue;
    }

    if (row.status === 'scheduled' && row.channelId && !row.externalId) {
      // Held here because the connector cannot hold a time (Zapier): publish it once it is due
      if (time == null || time > now.getTime()) continue;
      const outcome = await dispatchHeld(site, row.id);
      if (outcome) counts[outcome] += 1;
      continue;
    }

    if ((row.status === 'scheduled' || row.status === 'publishing') && row.externalId) {
      if (row.status === 'scheduled' && time != null && time + STATUS_GRACE_MS > now.getTime()) continue;
      const outcome = await confirm(site, await contentStore.items.get(site.id, row.id));
      if (outcome) counts[outcome] += 1;
      continue;
    }

    if (row.status === 'publishing' && !row.externalId && now.getTime() - new Date(row.updatedAt).getTime() > STALE_CLAIM_MS) {
      // Claimed, then the process died before the service answered: the post may or may not exist
      await contentStore.items.updateIf(site.id, row.id, { status: 'publishing' }, {
        status: 'publish_failed',
        error: 'Publishing was interrupted (the server restarted). It may have reached the publishing service: check there before retrying.',
      });
      counts.recovered += 1;
      continue;
    }

    if (row.status === 'publish_failed' && row.channelId) {
      const attempts = (await publishingStore.attempts.find({ siteId: site.id, contentId: row.id }))
        .filter((attempt) => attempt.action === 'schedule' || attempt.action === 'publish')
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
      const last = attempts.at(-1);
      const failures = attempts.filter((attempt) => attempt.result === 'error').length;
      if (!last?.retryable || failures > MAX_AUTO_RETRIES) continue;
      try {
        const updated = await retry(site, row.id, PUBLISHING_AGENT);
        if (updated.status !== 'publish_failed') counts.retried += 1;
      } catch (err) {
        logger.warn(`Publishing: automatic retry of ${row.id} refused: ${err.message}`);
      }
    }
  }

  const parts = Object.entries(counts).filter(([, count]) => count).map(([name, count]) => `${count} ${name === 'due' ? 'due to post by hand' : name}`);
  return parts.length ? parts.join(', ') : { skip: 'nothing due yet' };
}

/** Everything scheduled or published in a date range, for the calendar and the publishing queue. */
export async function publishingQueue(site) {
  const rows = await contentStore.items.find(
    { siteId: site.id, status: ['approved', 'scheduled', 'publishing', 'publish_failed', 'published'] },
    { fields: CONTENT_LIST_FIELDS },
  );
  const channels = await publishingStore.channels.find({ siteId: site.id });
  const byId = new Map(channels.map((channel) => [channel.id, channel]));
  return rows
    .map((row) => {
      const channel = row.channelId ? byId.get(row.channelId) : null;
      return {
        ...row,
        channel: channel ? { id: channel.id, name: channel.name, network: channel.network, connector: channel.connector } : null,
        dueByHand: row.status === 'scheduled' && !row.channelId && row.publishAt != null && new Date(row.publishAt).getTime() <= Date.now(),
      };
    })
    .sort((a, b) => String(a.publishAt ?? a.scheduledDate ?? '9999').localeCompare(String(b.publishAt ?? b.scheduledDate ?? '9999')));
}

export { MAX_AUTO_RETRIES };
