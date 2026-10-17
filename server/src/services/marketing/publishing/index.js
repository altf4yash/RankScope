import { currentMediaUrl } from './uploads.js';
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
import { approvalHolds, check, isNamedPerson, label } from '../approval/rules.js';
import { specFor } from '../content/platforms.js';
import { connectionContext } from './connections.js';
import { explainPublishError } from './explain.js';
import { isValidDate, isValidTime, zonedToUtc } from './time.js';

/**
 * The publishing engine: approved pieces out to the world, and an honest record of how that went.
 *
 * One approved piece goes to **one or more destinations** (several Facebook Pages, LinkedIn profiles…),
 * each a **delivery** with its own state, time, post id, link and failure. The piece's own status is the
 * summary of its deliveries (`summarize`), so one account failing neither blocks nor repeats the others.
 *
 *   * Only an approved piece whose content still matches its approval hash is ever handed to a
 *     connector, checked again for every delivery as it is claimed. One approval covers every destination.
 *   * Claims are compare-and-set (`updateIf`) on the piece and on each delivery, so a tick and a person,
 *     or two ticks, cannot both send the same post.
 *   * Every call is an attempt row keyed by `sha256(piece | approved hash | channel)`, one key per
 *     delivery. A retry first adopts an earlier success under the same key instead of posting twice.
 *   * A connector that holds time (posting by hand) gets the post with its time; for one that cannot (n8n), this
 *     app holds the delivery and the automation tick publishes it when due. An ambiguous failure
 *     (timeout, 500) is never retried automatically: the post may exist.
 */

/** A post is checked this long after its time, to give the service a moment to publish it. */
const STATUS_GRACE_MS = 5 * 60_000;
/** Automatic retries of a retryable failure; after that a person decides. */
const MAX_AUTO_RETRIES = 3;
/** A claim (status `publishing`) with no answer recorded after this long was interrupted by a restart. */
const STALE_CLAIM_MS = 10 * 60_000;
/** How long a workflow that answered "accepted" has to report back before a person is asked to check. */
const CALLBACK_WAIT_MS = 60 * 60_000;
/** Scheduling needs this much lead time, or the service may refuse a time already in its past. */
const MIN_LEAD_MS = 2 * 60_000;
/** Destinations per piece: every account a business has on one platform, with room to spare. */
const MAX_DESTINATIONS = 25;

const PUBLISHING_AGENT = agentActor('publishing-agent');
const actorName = (actor) => actor?.username ?? actor?.name ?? null;

/**
 * Pure. Stable for one approval of one piece to one channel; a new approval or channel is a new post.
 * `round` counts the posts of it there that were taken down: posting it again is a new post, which an
 * earlier success under the old key must not stand in for.
 */
export function idempotencyKey(contentId, approvedHash, channelId, round = 0) {
  return createHash('sha256').update(`${contentId}|${approvedHash}|${channelId ?? 'manual'}${round ? `|again:${round}` : ''}`).digest('hex');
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

export async function timezoneFor(site) {
  const profile = (await marketingStore.getProfile(site.id)) ?? emptyProfile(site.id);
  return timezoneOf(profile, marketOf(profile, config.visibility.country));
}

/**
 * Where a piece is going: a connected channel, or by hand when there is no channel.
 *
 * Everything that can make the destination unusable is checked here, before anything is claimed:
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
  if (!verdict.ok) throw new HttpError(400, `${connector.label} cannot post this to "${channel.name}": ${verdict.reason} Post it by hand instead.`);
  return { connector, channel, connection };
}

function postFrom(row, channel, key, publishAt) {
  const spec = specFor(row.platform, row.format);
  return {
    idempotencyKey: key,
    contentId: row.id,
    platform: row.platform,
    format: row.format,
    title: row.title,
    text: row.text ?? '',
    // What is actually posted: a Reel's stored text is its shooting script and a carousel's includes the
    // slides, which live on the images. `checkText` is the spec's posted caption (what the review measures)
    caption: spec?.checkText ? spec.checkText(row.body ?? {}) : row.text ?? '',
    body: row.body ?? {},
    // Our own media at today's public address (a link made on a laptop, or under an older domain, still works)
    media: (row.media ?? []).map((item) => (item.url ? { ...item, url: currentMediaUrl(item.url) } : item)),
    hashtags: row.hashtags ?? [],
    publishAt: publishAt ?? row.publishAt,
    channel: channel && { externalId: channel.externalId, name: channel.name, network: channel.network, details: channel.details },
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

// ---------------------------------------------------------------------------------------------------
// Deliveries and the piece's summary

const OPEN = ['scheduled', 'publishing'];

/**
 * The piece's status, as the summary of its deliveries. Pure.
 *
 *   any sending → publishing; else any waiting → scheduled; else any published → published (a failed
 *   destination is reported, and can be retried on its own); else all failed → publish_failed;
 *   no deliveries → approved.
 *
 * A post taken down on the platform (`removed`) is history, like a cancelled one: when every post of a
 * piece was taken down, it is approved again and can be published again.
 */
export function summarize(deliveries) {
  const active = deliveries.filter((delivery) => delivery.status !== 'cancelled' && delivery.status !== 'removed');
  if (!active.length) return { status: 'approved', error: null, externalId: null, publishedUrl: null, publishedAt: null };
  const by = (status) => active.filter((delivery) => delivery.status === status);
  const published = by('published').sort((a, b) => String(a.publishedAt).localeCompare(String(b.publishedAt)));
  const failed = by('publish_failed');
  const open = active.filter((delivery) => OPEN.includes(delivery.status));

  let status;
  if (by('publishing').length) status = 'publishing';
  else if (by('scheduled').length) status = 'scheduled';
  else if (published.length) status = 'published';
  else status = 'publish_failed';

  // A platform's raw answer (JSON in a string) becomes its short reason on the piece; a message that is
  // already in words stays as it is. Each delivery keeps the original
  const help = failed.length ? explainPublishError(failed[0].error) : null;
  const reason = failed.length ? (help?.platformSays ? help.title : failed[0].error) : null;
  const error = failed.length
    ? failed.length === active.length
      ? reason
      : `${published.length} of ${active.length} destination${active.length === 1 ? '' : 's'} posted, ${failed.length} failed: ${reason}`
    : null;
  const first = published[0] ?? null;
  const nextAt = open.map((delivery) => delivery.publishAt).filter(Boolean).sort()[0] ?? null;
  return {
    status,
    error,
    channelId: first?.channelId ?? active[0].channelId ?? null,
    externalId: first?.externalId ?? null,
    publishedUrl: first?.publishedUrl ?? null,
    publishedAt: published.at(-1)?.publishedAt ?? null,
    ...(nextAt ? { publishAt: nextAt } : {}),
  };
}

export async function deliveriesOf(site, contentId) {
  const rows = await publishingStore.deliveries.find({ siteId: site.id, contentId });
  return rows.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

/** Writes the deliveries' summary onto the piece. The deliveries are the truth; the piece is the view. */
async function refresh(site, contentId) {
  const summary = summarize(await deliveriesOf(site, contentId));
  return contentStore.items.update(site.id, contentId, summary);
}

/**
 * Closes a piece's deliveries that have not gone out (waiting or failed): used when its content changes
 * after a failure, or it is unscheduled. Published ones are history and stay.
 */
export async function cancelOpenDeliveries(site, contentId, { statuses = ['scheduled', 'publish_failed'] } = {}) {
  for (const delivery of await deliveriesOf(site, contentId)) {
    if (statuses.includes(delivery.status)) await publishingStore.deliveries.update(site.id, delivery.id, { status: 'cancelled' });
  }
}

/** Claims one delivery for sending, or null when it is no longer in the expected state. */
const claimDelivery = (site, delivery, from) => publishingStore.deliveries.updateIf(site.id, delivery.id, { status: from }, { status: 'publishing', error: null });

/**
 * Sends a claimed delivery (status `publishing`) to its connector and records the outcome on it and as
 * an attempt, then refreshes the piece. Never throws for a service failure: the delivery ends
 * `publish_failed` with the reason.
 */
async function deliver(site, row, delivery, target, action, actor) {
  const key = delivery.idempotencyKey;

  // An earlier attempt under this key already succeeded (we crashed before saving it): adopt it
  const done = (await publishingStore.attempts.find({ siteId: site.id, contentId: row.id, idempotencyKey: key, result: 'ok' })).find(
    (attempt) => (attempt.action === 'schedule' || attempt.action === 'publish') && attempt.externalId,
  );
  if (done) {
    const status = done.action === 'publish' ? 'published' : 'scheduled';
    await publishingStore.deliveries.update(site.id, delivery.id, { status, externalId: done.externalId, publishedUrl: done.externalUrl ?? null, publishedAt: status === 'published' ? done.createdAt : null, error: null });
    return refresh(site, row.id);
  }

  const where = target.channel ? `"${target.channel.name}" via ${target.connector.label}` : 'by hand';
  try {
    const context = target.connection ? await connectionContext(site, target.connection) : {};
    const post = postFrom(row, target.channel, key, delivery.publishAt);
    const out = action === 'schedule' ? await target.connector.schedule(context, post) : await target.connector.publishNow(context, post);
    await recordAttempt(site, row, { target, action, key, result: 'ok', externalId: out.externalId ?? null, externalUrl: out.url ?? null, response: out.response ?? null, actor });

    const published = out.state === 'published';
    const status = action === 'schedule' ? 'scheduled' : published ? 'published' : 'publishing';
    await publishingStore.deliveries.update(site.id, delivery.id, {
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
      summary: action === 'schedule' ? `Scheduled "${row.title}" on ${where}` : `${published ? 'Published' : 'Sent'} "${row.title}" to ${where}`,
      details: { channelId: target.channel?.id ?? null, deliveryId: delivery.id, externalId: out.externalId ?? null, publishAt: delivery.publishAt },
    });
  } catch (raw) {
    const err = raw instanceof ConnectorError ? raw : new ConnectorError(raw.message, classifyNetworkError(raw));
    const message = describeFailure(err, target);
    await recordAttempt(site, row, { target, action, key, result: 'error', retryable: err.retryable, error: message, response: err.details, actor });
    await publishingStore.deliveries.update(site.id, delivery.id, { status: 'publish_failed', error: message });
    recordEvent({
      actor,
      siteId: site.id,
      action: action === 'schedule' ? 'marketing.content.schedule' : 'marketing.content.publish',
      entityType: 'marketing_content',
      entityId: row.id,
      platform: row.platform,
      summary: `Could not ${action === 'schedule' ? 'schedule' : 'publish'} "${row.title}" to ${where}`,
      error: message,
      details: { deliveryId: delivery.id },
    });
    logger.warn(`Publishing: ${site.domain} ${row.id} → ${target.channel?.name ?? 'manual'} ${action} failed: ${err.message}`);
  }
  return refresh(site, row.id);
}

/** Destinations from a request: `channelIds` (null = by hand), or the older single `channelId`. Pure. */
export function destinationsFrom(body = {}) {
  const raw = Array.isArray(body.channelIds) ? body.channelIds : body.channelId !== undefined ? [body.channelId] : [null];
  const list = [...new Set(raw.map((id) => (id ? String(id) : null)))];
  if (!list.length) throw new HttpError(400, 'Choose at least one destination.');
  if (list.length > MAX_DESTINATIONS) throw new HttpError(400, `At most ${MAX_DESTINATIONS} destinations at once.`);
  return list;
}

/** Resolves every destination first, so nothing is claimed when one of them cannot take the piece. */
async function resolveAll(site, row, channelIds) {
  const targets = [];
  const problems = [];
  for (const channelId of channelIds) {
    try {
      targets.push(await resolveTarget(site, row, channelId));
    } catch (err) {
      problems.push(err.message);
    }
  }
  if (problems.length) throw new HttpError(400, problems.join(' '));
  return targets;
}

/** Claims the piece itself for a new set of deliveries, or refuses because it changed since it was checked. */
async function claimPiece(site, row, patch) {
  const claimed = await contentStore.items.updateIf(site.id, row.id, { status: row.status, version: row.version, approvedHash: row.approvedHash }, { ...patch, error: null });
  if (!claimed) throw new HttpError(409, 'This piece changed a moment ago. Reload and try again.');
  return claimed;
}

async function newDelivery(site, row, target, { status, publishAt, actor }) {
  const channelId = target.channel?.id ?? null;
  const round = (await deliveriesOf(site, row.id)).filter((delivery) => delivery.status === 'removed' && (delivery.channelId ?? null) === channelId).length;
  return publishingStore.deliveries.insert({
    siteId: site.id,
    contentId: row.id,
    channelId,
    connector: target.connector.id,
    status,
    publishAt,
    idempotencyKey: idempotencyKey(row.id, row.approvedHash, channelId, round),
    createdBy: actorName(actor),
  });
}

const listNames = (targets) => targets.map((target) => (target.channel ? target.channel.name : 'by hand')).join(', ');

/**
 * Schedules an approved piece to one or more destinations at one time.
 *
 * @param {object} body `{ channelIds?: (string|null)[], channelId?, date?, time? }` — null means by hand;
 *   date and time default to the calendar's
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
    const past = new Date(publishAt).getTime() <= Date.now();
    throw new HttpError(
      400,
      past
        ? `${date} ${time} (${timezone}) has already passed. Pick a later time, or publish it now.`
        : `${date} ${time} (${timezone}) is less than ${MIN_LEAD_MS / 60_000} minutes away. Pick a time at least ${MIN_LEAD_MS / 60_000} minutes ahead, or publish it now.`,
    );
  }

  const targets = await resolveAll(site, row, destinationsFrom(body));
  const cannot = targets.find((target) => !target.connector.capabilities.schedule && !target.connector.capabilities.publishNow);
  if (cannot) throw new HttpError(400, `${cannot.connector.label} can neither schedule nor publish.`);

  const claimed = await claimPiece(site, row, { status: 'scheduled', scheduledDate: date, scheduledTime: time, timezone, publishAt, externalId: null });
  // A re-schedule after a failure replaces the destinations that did not go out
  await cancelOpenDeliveries(site, row.id);

  for (const target of targets) {
    // A service that holds time gets the post now; for the others (n8n, by hand) this app holds it
    if (target.connector.capabilities.schedule && target.channel) {
      const delivery = await newDelivery(site, claimed, target, { status: 'publishing', publishAt, actor });
      await deliver(site, claimed, delivery, target, 'schedule', actor);
    } else {
      await newDelivery(site, claimed, target, { status: 'scheduled', publishAt, actor });
    }
  }
  recordEvent({
    actor,
    siteId: site.id,
    action: 'marketing.content.schedule',
    entityType: 'marketing_content',
    entityId: row.id,
    platform: row.platform,
    summary: `Scheduled "${row.title}" for ${date} ${time} (${timezone}) to ${listNames(targets)}`,
    details: { destinations: targets.length, publishAt },
  });
  return refresh(site, row.id);
}

/** Publishes an approved piece to one or more connected destinations straight away, one after another. */
export async function publishNow(site, id, body = {}, actor) {
  const row = await find(site, id);
  enforce('schedule', row);
  const channelIds = destinationsFrom(body);
  if (channelIds.includes(null)) throw new HttpError(400, 'Posting by hand cannot be done "now"; schedule it, then mark it posted.');
  const targets = await resolveAll(site, row, channelIds);
  const cannot = targets.find((target) => !target.connector.capabilities.publishNow);
  if (cannot) throw new HttpError(400, `${cannot.connector.label} cannot publish immediately.`);

  const publishAt = new Date().toISOString();
  const claimed = await claimPiece(site, row, { status: 'publishing', publishAt, externalId: null });
  await cancelOpenDeliveries(site, row.id);
  for (const target of targets) {
    const delivery = await newDelivery(site, claimed, target, { status: 'publishing', publishAt, actor });
    await deliver(site, claimed, delivery, target, 'publish', actor);
  }
  return refresh(site, row.id);
}

/**
 * Takes destinations that have not gone out off the schedule: all of them, or one (`deliveryId`). One
 * held at a service is cancelled there first. What was published stays published.
 */
export async function unschedule(site, id, actorOrBody, maybeActor) {
  // (site, id, actor) is the older call; (site, id, { deliveryId }, actor) picks one destination
  const [body, actor] = maybeActor !== undefined || (actorOrBody && 'deliveryId' in actorOrBody) ? [actorOrBody ?? {}, maybeActor] : [{}, actorOrBody];
  const row = await find(site, id);
  const open = (await deliveriesOf(site, id)).filter((delivery) => ['scheduled', 'publish_failed'].includes(delivery.status) && (!body.deliveryId || delivery.id === body.deliveryId));
  if (!open.length) throw new HttpError(409, body.deliveryId ? 'That destination is not waiting or failed.' : 'Nothing is scheduled to take off.');

  for (const delivery of open) {
    if (delivery.status === 'scheduled' && delivery.externalId && delivery.channelId) {
      const target = await resolveTarget(site, row, delivery.channelId).catch(() => null);
      if (!target) throw new HttpError(409, 'The account it was scheduled on is not connected. Delete the post in the publishing service, then unschedule here.');
      if (!target.connector.capabilities.cancel) throw new HttpError(409, `${target.connector.label} cannot cancel posts. Delete it there, then unschedule here.`);
      try {
        await target.connector.cancel(await connectionContext(site, target.connection), delivery.externalId);
        await recordAttempt(site, row, { target, action: 'cancel', key: delivery.idempotencyKey, result: 'ok', externalId: delivery.externalId, actor });
      } catch (raw) {
        const err = raw instanceof ConnectorError ? raw : new ConnectorError(raw.message, classifyNetworkError(raw));
        await recordAttempt(site, row, { target, action: 'cancel', key: delivery.idempotencyKey, result: 'error', error: err.message, response: err.details, actor });
        throw new HttpError(502, `${target.connector.label} did not cancel it: ${err.message} It is still scheduled.`);
      }
    }
    await publishingStore.deliveries.updateIf(site.id, delivery.id, { status: delivery.status }, { status: 'cancelled' });
  }
  const updated = await refresh(site, id);
  recordEvent({ actor, siteId: site.id, action: 'marketing.content.unschedule', entityType: 'marketing_content', entityId: id, platform: row.platform, summary: `Took ${open.length} destination(s) of "${row.title}" off the schedule` });
  return updated;
}

/**
 * Tries failed destinations again (all of them, or one `deliveryId`): back on the schedule if their time
 * is still ahead and this app holds it, otherwise published now.
 */
export async function retry(site, id, actorOrBody, maybeActor) {
  const [body, actor] = maybeActor !== undefined || (actorOrBody && 'deliveryId' in actorOrBody) ? [actorOrBody ?? {}, maybeActor] : [{}, actorOrBody];
  const row = await find(site, id);
  if (!approvalHolds(row)) throw new HttpError(409, 'The piece has changed since it was approved. It needs approving again.');
  const failed = (await deliveriesOf(site, id)).filter((delivery) => delivery.status === 'publish_failed' && (!body.deliveryId || delivery.id === body.deliveryId));
  if (!failed.length) throw new HttpError(409, 'Only a destination whose publishing failed can be retried.');

  for (const delivery of failed) {
    let target;
    try {
      target = await resolveTarget(site, row, delivery.channelId);
    } catch (err) {
      await publishingStore.deliveries.update(site.id, delivery.id, { error: err.message });
      continue;
    }
    if (!delivery.channelId) continue; // by hand: mark it posted instead
    const ahead = delivery.publishAt && new Date(delivery.publishAt).getTime() > Date.now() + MIN_LEAD_MS;
    const { schedule, publishNow: canPublish } = target.connector.capabilities;
    if (ahead && !schedule) {
      await publishingStore.deliveries.updateIf(site.id, delivery.id, { status: 'publish_failed' }, { status: 'scheduled', error: null, externalId: null });
      continue;
    }
    const action = ahead || !canPublish ? 'schedule' : 'publish';
    if (action === 'schedule' && !ahead) {
      await publishingStore.deliveries.update(site.id, delivery.id, { error: 'Its time has passed. Take it off and schedule it again.' });
      continue;
    }
    const claimed = await claimDelivery(site, delivery, 'publish_failed');
    if (claimed) await deliver(site, row, claimed, target, action, actor);
  }
  return refresh(site, id);
}

/**
 * A person posted it themselves (or confirmed a service did): record where it went. `deliveryId` picks
 * the destination when there is more than one waiting by hand or failed.
 */
export async function markPublished(site, id, body = {}, actor) {
  const row = await find(site, id);
  if (!isNamedPerson(actor)) throw new HttpError(403, 'Marking a piece as posted needs a named person.');
  if (!approvalHolds(row)) throw new HttpError(409, 'The piece has changed since it was approved.');
  const url = body.url ? String(body.url).trim() : '';
  if (url && !/^https?:\/\/\S+$/i.test(url)) throw new HttpError(400, 'The link must start with http:// or https://');
  if (url.length > 1000) throw new HttpError(400, 'That link is too long.');

  const candidates = (await deliveriesOf(site, id)).filter(
    (delivery) => (delivery.status === 'scheduled' && !delivery.channelId) || delivery.status === 'publish_failed',
  );
  const delivery = body.deliveryId ? candidates.find((entry) => entry.id === body.deliveryId) : candidates.length === 1 ? candidates[0] : null;
  if (!delivery) {
    throw new HttpError(candidates.length ? 400 : 409, candidates.length ? 'Choose which destination was posted.' : 'Only a piece waiting to be posted by hand, or one that failed, can be marked as posted.');
  }
  const updated = await publishingStore.deliveries.updateIf(site.id, delivery.id, { status: delivery.status }, { status: 'published', publishedAt: new Date().toISOString(), publishedUrl: url || null, error: null });
  if (!updated) throw new HttpError(409, 'This piece changed a moment ago. Reload and try again.');
  const target = { connector: manualConnector, channel: delivery.channelId ? await publishingStore.channels.get(site.id, delivery.channelId) : null };
  await recordAttempt(site, row, { target, action: 'manual', key: delivery.idempotencyKey, result: 'ok', externalUrl: url || null, actor });
  recordEvent({ actor, siteId: site.id, action: 'marketing.content.posted', entityType: 'marketing_content', entityId: id, platform: row.platform, summary: `Marked "${row.title}" as posted${target.channel ? ` on "${target.channel.name}"` : ''}${url ? ` (${url})` : ''}`, details: { url: url || null, deliveryId: delivery.id } });
  return refresh(site, id);
}

// ---------------------------------------------------------------------------------------------------
// Posts taken down on the platform

/** One delivery of a piece in the given state, by id, or the only one when there is just one. */
async function pickDelivery(site, id, deliveryId, status, missing) {
  const candidates = (await deliveriesOf(site, id)).filter((delivery) => delivery.status === status);
  const delivery = deliveryId ? candidates.find((entry) => entry.id === deliveryId) : candidates.length === 1 ? candidates[0] : null;
  if (!delivery) throw new HttpError(candidates.length && !deliveryId ? 400 : 409, candidates.length && !deliveryId ? 'Choose which destination.' : missing);
  return delivery;
}

const channelName = async (site, delivery) => (delivery.channelId ? (await publishingStore.channels.get(site.id, delivery.channelId))?.name ?? 'the account' : 'by hand');

/** Published → removed, compare-and-set; recorded as an attempt and in the audit trail. False when it was not published any more. */
async function takeDown(site, row, delivery, actor, note) {
  const updated = await publishingStore.deliveries.updateIf(site.id, delivery.id, { status: 'published' }, { status: 'removed', error: note });
  if (!updated) return false;
  const channel = delivery.channelId ? await publishingStore.channels.get(site.id, delivery.channelId) : null;
  const target = { connector: getConnector(delivery.connector) ?? manualConnector, channel };
  await recordAttempt(site, row, { target, action: 'removed', key: delivery.idempotencyKey, result: 'ok', externalId: delivery.externalId ?? null, externalUrl: delivery.publishedUrl ?? null, error: note, actor });
  recordEvent({ actor, siteId: site.id, action: 'marketing.content.removed', entityType: 'marketing_content', entityId: row.id, platform: row.platform, summary: `"${row.title}" was taken down${channel ? ` on "${channel.name}"` : ''}: ${note}`, details: { deliveryId: delivery.id, externalId: delivery.externalId ?? null, url: delivery.publishedUrl ?? null } });
  return true;
}

/**
 * A person says a post is no longer on the platform (deleted there, or removed by the platform). Works for
 * every platform, including those the results check cannot read (LinkedIn, X, posted by hand).
 */
export async function markRemoved(site, id, body = {}, actor) {
  const row = await find(site, id);
  if (!isNamedPerson(actor)) throw new HttpError(403, 'Marking a post as taken down needs a named person.');
  const delivery = await pickDelivery(site, id, body.deliveryId, 'published', 'Only a published post can be marked as taken down.');
  if (!(await takeDown(site, row, delivery, actor, `Marked as taken down by ${actorName(actor)}.`))) throw new HttpError(409, 'This piece changed a moment ago. Reload and try again.');
  return refresh(site, id);
}

/**
 * The results check found posts gone: the platform answered "does not exist" for them. `found` comes from
 * `postsGone` (each `{ platform, externalId }`), which counts only answers that cannot be a sign-in problem.
 * Returns how many deliveries were marked.
 */
export async function markRemovedPosts(site, found, deliveries) {
  let marked = 0;
  const touched = new Set();
  for (const gone of found) {
    const delivery = deliveries.find((entry) => entry.status === 'published' && String(entry.externalId) === String(gone.externalId));
    if (!delivery) continue;
    const row = await contentStore.items.get(site.id, delivery.contentId);
    if (!row) continue;
    const where = gone.platform === 'youtube' ? 'YouTube' : gone.platform === 'instagram' ? 'Instagram' : 'Facebook';
    if (await takeDown(site, row, delivery, PUBLISHING_AGENT, `${where} says the post no longer exists (checked when results were collected). Deleted there?`)) {
      marked += 1;
      touched.add(row.id);
    }
  }
  for (const contentId of touched) await refresh(site, contentId);
  return marked;
}

/** "It is still live": undoes a mark that was wrong. Refused once it was posted there again. */
export async function restoreRemoved(site, id, body = {}, actor) {
  const row = await find(site, id);
  if (!isNamedPerson(actor)) throw new HttpError(403, 'This needs a named person.');
  if (!approvalHolds(row)) throw new HttpError(409, 'The piece has changed since it was posted, so it cannot be marked live as it is now.');
  const delivery = await pickDelivery(site, id, body.deliveryId, 'removed', 'Only a post marked as taken down can be marked live again.');
  const again = (await deliveriesOf(site, id)).some((entry) => (entry.channelId ?? null) === (delivery.channelId ?? null) && !['cancelled', 'removed'].includes(entry.status));
  if (again) throw new HttpError(409, 'It was already sent there again. Take that one off first if it should not go out.');
  const updated = await publishingStore.deliveries.updateIf(site.id, delivery.id, { status: 'removed' }, { status: 'published', error: null });
  if (!updated) throw new HttpError(409, 'This piece changed a moment ago. Reload and try again.');
  recordEvent({ actor, siteId: site.id, action: 'marketing.content.restored', entityType: 'marketing_content', entityId: id, platform: row.platform, summary: `Marked "${row.title}" as still live on ${await channelName(site, delivery)}`, details: { deliveryId: delivery.id } });
  return refresh(site, id);
}

/**
 * Posts a taken-down destination again, now (or as due by hand). A new delivery with a new key, so the old
 * post's success cannot stand in for it; the taken-down one stays as history.
 */
export async function republish(site, id, body = {}, actor) {
  const row = await find(site, id);
  if (!['approved', 'published'].includes(row.status)) throw new HttpError(409, `Wait until it is not ${label(row.status)}, then post it again.`);
  if (!approvalHolds(row)) throw new HttpError(409, 'The piece has changed since it was approved. It needs approving again.');
  const removed = await pickDelivery(site, id, body.deliveryId, 'removed', 'Only a post that was taken down can be posted again.');
  const target = await resolveTarget(site, row, removed.channelId);
  if (target.channel && !target.connector.capabilities.publishNow) throw new HttpError(400, `${target.connector.label} cannot publish immediately. Schedule it instead.`);
  // Claimed on the removed row (a note that it went again), so two people pressing at once post once
  const note = `${removed.error ?? 'Taken down.'} Posted again by ${actorName(actor) ?? 'someone'}.`;
  const claimed = await publishingStore.deliveries.updateIf(site.id, removed.id, { status: 'removed', error: removed.error ?? null }, { error: note.slice(0, 2000) });
  if (!claimed) throw new HttpError(409, 'It is being posted again already. Reload to see it.');

  const now = new Date().toISOString();
  if (!target.channel) {
    await newDelivery(site, row, target, { status: 'scheduled', publishAt: now, actor });
  } else {
    const delivery = await newDelivery(site, row, target, { status: 'publishing', publishAt: now, actor });
    await deliver(site, row, delivery, target, 'publish', actor);
  }
  return refresh(site, id);
}

// ---------------------------------------------------------------------------------------------------
// The automation pass: confirm, recover, retry

async function confirm(site, row, delivery, now = new Date()) {
  const target = await resolveTarget(site, row, delivery.channelId).catch(() => null);
  if (!target) return null;
  if (!target.connector.capabilities.status) {
    // Nothing to ask (n8n reports back on its own). A post still waiting an hour later is not left
    // "publishing" forever: it may or may not have gone out, so a person checks
    if (delivery.status !== 'publishing' || now.getTime() - new Date(delivery.updatedAt).getTime() < CALLBACK_WAIT_MS) return null;
    const message = `${target.connector.label} did not report back within an hour. Check the workflow's executions before retrying, or it could post twice.`;
    await publishingStore.deliveries.updateIf(site.id, delivery.id, { status: 'publishing' }, { status: 'publish_failed', error: message });
    return 'failed';
  }
  try {
    const result = await target.connector.status(await connectionContext(site, target.connection), delivery.externalId, { network: target.channel.network });
    if (result.state === 'published') {
      await publishingStore.deliveries.update(site.id, delivery.id, { status: 'published', publishedAt: new Date().toISOString(), publishedUrl: result.url ?? delivery.publishedUrl ?? null, error: null });
      await recordAttempt(site, row, { target, action: 'status', key: delivery.idempotencyKey, result: 'ok', externalId: delivery.externalId, externalUrl: result.url ?? null, actor: PUBLISHING_AGENT });
      recordEvent({ actor: PUBLISHING_AGENT, siteId: site.id, action: 'marketing.content.published', entityType: 'marketing_content', entityId: row.id, platform: row.platform, summary: `"${row.title}" is live on ${target.channel.name}`, details: { url: result.url ?? null } });
      return 'published';
    }
    if (result.state === 'failed') {
      const message = `${target.connector.label} could not publish it: ${result.error ?? 'no reason given'}`;
      await publishingStore.deliveries.update(site.id, delivery.id, { status: 'publish_failed', error: message });
      await recordAttempt(site, row, { target, action: 'status', key: delivery.idempotencyKey, result: 'error', externalId: delivery.externalId, error: message, actor: PUBLISHING_AGENT });
      recordEvent({ actor: PUBLISHING_AGENT, siteId: site.id, action: 'marketing.content.publish', entityType: 'marketing_content', entityId: row.id, platform: row.platform, summary: `"${row.title}" failed to publish on ${target.channel.name}`, error: message });
      return 'failed';
    }
    return null;
  } catch (err) {
    // A status check that fails changes nothing; the next tick asks again
    logger.warn(`Publishing: status check for ${delivery.id} failed: ${err.message}`);
    return null;
  }
}

/**
 * Publishes one held delivery whose time has come. The approval is checked again on the piece as it is
 * claimed; a destination that stopped working fails with the reason instead of staying due forever.
 */
async function dispatchHeld(site, row, delivery) {
  let target;
  try {
    target = await resolveTarget(site, row, delivery.channelId);
  } catch (err) {
    await publishingStore.deliveries.updateIf(site.id, delivery.id, { status: 'scheduled' }, { status: 'publish_failed', error: `Not published at its time: ${err.message}` });
    return 'failed';
  }
  if (target.connector.capabilities.schedule || !approvalHolds(row)) return null;
  const claimed = await claimDelivery(site, delivery, 'scheduled');
  if (!claimed) return null; // someone else got there first
  await deliver(site, row, claimed, target, 'publish', PUBLISHING_AGENT);
  const after = await publishingStore.deliveries.get(site.id, delivery.id);
  return after.status === 'published' ? 'published' : after.status === 'publish_failed' ? 'failed' : 'sent';
}

/**
 * One pass for one site, run by the automation tick. Returns a summary line, or `{ skip }` when nothing
 * is scheduled, sending or failed — so an idle site is not logged every fifteen minutes.
 */
export async function runPublishing(site, { now = new Date() } = {}) {
  const deliveries = await publishingStore.deliveries.find({ siteId: site.id, status: ['scheduled', 'publishing', 'publish_failed'] });
  if (!deliveries.length) return { skip: 'nothing scheduled' };

  const pieces = new Map();
  const pieceOf = async (contentId) => {
    if (!pieces.has(contentId)) pieces.set(contentId, await contentStore.items.get(site.id, contentId));
    return pieces.get(contentId);
  };
  const touched = new Set();
  const counts = { published: 0, sent: 0, failed: 0, retried: 0, recovered: 0, due: 0 };

  for (const delivery of deliveries) {
    const row = await pieceOf(delivery.contentId);
    if (!row) continue;
    const time = delivery.publishAt ? new Date(delivery.publishAt).getTime() : null;

    if (delivery.status === 'scheduled' && !delivery.channelId) {
      // Posting by hand: nothing to do but say it is due
      if (time != null && time <= now.getTime()) counts.due += 1;
      continue;
    }

    if (delivery.status === 'scheduled' && !delivery.externalId) {
      // Held here because the connector cannot hold a time (n8n): publish it once it is due
      if (time == null || time > now.getTime()) continue;
      const outcome = await dispatchHeld(site, row, delivery);
      if (outcome) {
        counts[outcome] += 1;
        touched.add(row.id);
      }
      continue;
    }

    if (OPEN.includes(delivery.status) && delivery.externalId) {
      if (delivery.status === 'scheduled' && time != null && time + STATUS_GRACE_MS > now.getTime()) continue;
      const outcome = await confirm(site, row, delivery, now);
      if (outcome) {
        counts[outcome] += 1;
        touched.add(row.id);
      }
      continue;
    }

    if (delivery.status === 'publishing' && !delivery.externalId && now.getTime() - new Date(delivery.updatedAt).getTime() > STALE_CLAIM_MS) {
      // Claimed, then the process died before the service answered: the post may or may not exist
      await publishingStore.deliveries.updateIf(site.id, delivery.id, { status: 'publishing' }, {
        status: 'publish_failed',
        error: 'Publishing was interrupted (the server restarted). It may have reached the publishing service: check there before retrying.',
      });
      counts.recovered += 1;
      touched.add(row.id);
      continue;
    }

    if (delivery.status === 'publish_failed' && delivery.channelId) {
      const attempts = (await publishingStore.attempts.find({ siteId: site.id, contentId: row.id, idempotencyKey: delivery.idempotencyKey }))
        .filter((attempt) => attempt.action === 'schedule' || attempt.action === 'publish')
        .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
      const last = attempts.at(-1);
      const failures = attempts.filter((attempt) => attempt.result === 'error').length;
      if (!last?.retryable || failures > MAX_AUTO_RETRIES) continue;
      try {
        await retry(site, row.id, { deliveryId: delivery.id }, PUBLISHING_AGENT);
        const after = await publishingStore.deliveries.get(site.id, delivery.id);
        if (after.status !== 'publish_failed') counts.retried += 1;
        touched.add(row.id);
      } catch (err) {
        logger.warn(`Publishing: automatic retry of ${delivery.id} refused: ${err.message}`);
      }
    }
  }

  for (const contentId of touched) await refresh(site, contentId);
  const parts = Object.entries(counts).filter(([, count]) => count).map(([name, count]) => `${count} ${name === 'due' ? 'due to post by hand' : name}`);
  return parts.length ? parts.join(', ') : { skip: 'nothing due yet' };
}

/**
 * A workflow reporting the outcome of a post it accepted earlier (`POST /api/hooks/n8n/:siteId/result`).
 *
 * The idempotency key names exactly one delivery of one approval: a report for a destination that is no
 * longer waiting changes nothing, and a repeated report of a published one is accepted and ignored.
 *
 * @param {object} result from `parseResult`: `{ idempotencyKey, ok, externalId?, url?, error? }`
 */
export async function applyPublishResult(site, result, { connector = 'n8n' } = {}) {
  const delivery = (await publishingStore.deliveries.find({ siteId: site.id, idempotencyKey: result.idempotencyKey })).find((entry) => entry.status !== 'cancelled');
  if (!delivery) return { applied: false, reason: 'No delivery has that idempotency key.' };
  if (delivery.status === 'published') return { applied: false, reason: 'Already recorded as published.' };
  if (delivery.status !== 'publishing') return { applied: false, reason: `That destination is ${delivery.status} and no longer waiting for this result.` };
  const row = await contentStore.items.get(site.id, delivery.contentId);
  if (!row) return { applied: false, reason: 'The piece no longer exists.' };

  const channel = delivery.channelId ? await publishingStore.channels.get(site.id, delivery.channelId) : null;
  const target = { connector: getConnector(connector) ?? { id: connector, label: connector }, channel };
  const where = channel ? ` on ${channel.name}` : '';
  if (result.ok) {
    await publishingStore.deliveries.updateIf(site.id, delivery.id, { status: 'publishing' }, {
      status: 'published',
      externalId: result.externalId ?? delivery.externalId,
      publishedUrl: result.url ?? null,
      publishedAt: new Date().toISOString(),
      error: null,
    });
    await recordAttempt(site, row, { target, action: 'status', key: result.idempotencyKey, result: 'ok', externalId: result.externalId, externalUrl: result.url, actor: PUBLISHING_AGENT });
    recordEvent({ actor: PUBLISHING_AGENT, siteId: site.id, action: 'marketing.content.published', entityType: 'marketing_content', entityId: row.id, platform: row.platform, summary: `"${row.title}" is live${where} (reported by ${target.connector.label})`, details: { url: result.url ?? null } });
  } else {
    await publishingStore.deliveries.updateIf(site.id, delivery.id, { status: 'publishing' }, { status: 'publish_failed', error: `${target.connector.label}: ${result.error}` });
    await recordAttempt(site, row, { target, action: 'status', key: result.idempotencyKey, result: 'error', error: result.error, actor: PUBLISHING_AGENT });
    recordEvent({ actor: PUBLISHING_AGENT, siteId: site.id, action: 'marketing.content.publish', entityType: 'marketing_content', entityId: row.id, platform: row.platform, summary: `"${row.title}" failed to publish${where} (reported by ${target.connector.label})`, error: result.error });
  }
  await refresh(site, row.id);
  return { applied: true, contentId: row.id };
}

/** A delivery as the screens show it: with its channel's name. */
export async function describeDeliveries(site, deliveries) {
  const channels = new Map((await publishingStore.channels.find({ siteId: site.id })).map((channel) => [channel.id, channel]));
  return deliveries
    .filter((delivery) => delivery.status !== 'cancelled')
    .map((delivery) => {
      const channel = delivery.channelId ? channels.get(delivery.channelId) : null;
      return {
        ...delivery,
        channel: channel ? { id: channel.id, name: channel.name, network: channel.network, platform: channel.platform, connector: channel.connector, label: channel.details?.label ?? null } : null,
        dueByHand: delivery.status === 'scheduled' && !delivery.channelId && delivery.publishAt != null && new Date(delivery.publishAt).getTime() <= Date.now(),
        // Why it failed and what to do, in words (null when the message is not one we recognise)
        help: delivery.status === 'publish_failed' && delivery.error ? explainPublishError(delivery.error, { platform: channel?.platform }) : null,
      };
    });
}

/** Approved, scheduled, failed and published pieces, soonest first, each with its destinations. */
export async function publishingQueue(site) {
  const rows = await contentStore.items.find(
    { siteId: site.id, status: ['approved', 'scheduled', 'publishing', 'publish_failed', 'published'] },
    { fields: CONTENT_LIST_FIELDS },
  );
  const all = await publishingStore.deliveries.find({ siteId: site.id });
  const described = await describeDeliveries(site, all);
  const byContent = new Map();
  for (const delivery of described) byContent.set(delivery.contentId, [...(byContent.get(delivery.contentId) ?? []), delivery]);
  return rows
    .map((row) => {
      const deliveries = byContent.get(row.id) ?? [];
      return {
        ...row,
        deliveries,
        // Older screens read one channel: the first destination
        channel: deliveries[0]?.channel ?? null,
        dueByHand: deliveries.some((delivery) => delivery.dueByHand),
        failedDeliveries: deliveries.filter((delivery) => delivery.status === 'publish_failed').length,
      };
    })
    .sort((a, b) => String(a.publishAt ?? a.scheduledDate ?? '9999').localeCompare(String(b.publishAt ?? b.scheduledDate ?? '9999')));
}

export { MAX_AUTO_RETRIES };
