import { requestReply } from '../../../integrations/n8n/index.js';
import { contentStore } from '../../../store/contentStore.js';
import { inboxStore } from '../../../store/inboxStore.js';
import { metricsStore } from '../../../store/metricsStore.js';
import { publishingStore } from '../../../store/publishingStore.js';
import { HttpError } from '../../../utils/errors.js';
import { logger } from '../../../utils/logger.js';
import { generateJson, isAiConfigured } from '../../ai/aiClient.js';
import { describeProviderError } from '../../ai/providers.js';
import { recordEvent } from '../../audit/index.js';
import { brandDigest, buildBrandContext } from '../brand/context.js';
import { planFollowups, updateLead } from '../leads/index.js';
import { connectionContext } from '../publishing/connections.js';
import { HUMAN_STYLE } from '../tools/style.js';
import { commentFromPayload, postLink, readComment, tidyReply } from './rules.js';

/**
 * The Inbox (M10): what people say to the brand, answered by the agent and approved by a person.
 *
 *   in      comments come back with the daily n8n collection (`ingestComments`), or are pushed by a
 *           workflow (the `comment` hook); each is read by code for risk first (`rules.js`)
 *   draft   one AI call drafts replies for a batch: a public reply, a private follow-up for a message,
 *           and for a high-risk one an escalation note only (the agent never answers a legal threat)
 *   out     a person approves the words and the reply is posted through n8n, or copied and marked
 *           replied by hand where the workflow cannot post it. Nothing is ever posted without a person.
 *
 * Leads that arrive unqualified are qualified here too (`qualifyNewLeads`), so the pipeline is scored
 * without anyone pasting a message into a tool.
 */

export const REPLIES_FEATURE = 'replies';
const DRAFT_BATCH = 10;
const DRAFTABLE = ['facebook', 'instagram', 'youtube', 'linkedin', 'x', 'google_business'];
const actorName = (actor) => actor?.username ?? actor?.name ?? null;

async function n8nConnection(site) {
  return (await publishingStore.connections.find({ siteId: site.id, connector: 'n8n' }))[0] ?? null;
}

/** Why replies cannot be posted from here (null when they can): they can still be copied and marked replied. */
export function sendBlocker(connection) {
  if (!connection || connection.status !== 'connected') return 'n8n is not connected';
  if (!connection.settings?.n8n?.features?.includes(REPLIES_FEATURE)) return 'the n8n workflow cannot post replies yet: rebuild it (Publishing → Rebuild the workflow in n8n)';
  return null;
}

// ---------------------------------------------------------------------------------------------------
// In

/**
 * Adds comments not seen before. Spam is set aside at once (no draft, no cost). Returns how many were new.
 * @param {object[]} comments `{ platform, id|externalId, postId, contentId, account, author, text|message, at|receivedAt, channel }`
 */
export async function ingestComments(site, comments = [], source = 'collect') {
  const existing = await inboxStore.find({ siteId: site.id });
  const seen = new Set(existing.map((row) => `${row.platform}:${row.externalId}`));
  let added = 0;
  for (const comment of comments) {
    const externalId = String(comment.externalId ?? comment.id ?? '').slice(0, 190);
    const message = String(comment.message ?? comment.text ?? '').trim();
    if (!comment.platform || !externalId || !message || seen.has(`${comment.platform}:${externalId}`)) continue;
    const read = readComment(message);
    await inboxStore.insert({
      siteId: site.id,
      platform: comment.platform,
      externalId,
      postId: comment.postId ?? null,
      contentId: comment.contentId ?? null,
      account: comment.account ?? null,
      channel: comment.channel ?? 'comment',
      author: comment.author ?? null,
      message: message.slice(0, 2000),
      receivedAt: comment.at ?? comment.receivedAt ?? null,
      source,
      status: read.spam ? 'dismissed' : 'new',
      risk: read.risk,
      flags: read.flags,
    });
    seen.add(`${comment.platform}:${externalId}`);
    added += 1;
  }
  return added;
}

/** A comment a workflow pushed to the `comment` hook. */
export async function ingestHookComment(site, payload = {}) {
  const row = commentFromPayload(payload);
  if (!row.platform || !row.message) return 0;
  // A pushed comment without an id gets one from its text and time, so a retried push is not doubled
  const externalId = row.externalId ?? `hook-${Buffer.from(`${row.author}|${row.message}|${row.receivedAt}`).toString('base64url').slice(0, 60)}`;
  return ingestComments(site, [{ ...row, externalId }], 'hook');
}

// ---------------------------------------------------------------------------------------------------
// The list

const HOUR = 3_600_000;
const youtubeCache = new Map(); // video id -> { at, title, thumbnail }

/**
 * A YouTube video's title and thumbnail from YouTube's public oEmbed (free, no key; a video posted outside the app is
 * not one of our pieces, so its title is nowhere else). Cached a day, a miss an hour; never throws.
 */
async function youtubeDetails(id) {
  const hit = youtubeCache.get(id);
  if (hit && Date.now() - hit.at < (hit.title ? 24 * HOUR : HOUR)) return hit;
  let found = { at: Date.now(), title: null, thumbnail: null };
  try {
    const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`, { signal: AbortSignal.timeout(5000) });
    if (res.ok) {
      const data = await res.json();
      const thumbnail = String(data.thumbnail_url ?? '');
      found = { at: Date.now(), title: String(data.title ?? '').trim().slice(0, 200) || null, thumbnail: thumbnail.startsWith('https://i.ytimg.com/') ? thumbnail : null };
    }
  } catch (err) {
    logger.warn(`Inbox: no title for YouTube video ${id} (${err.message})`);
  }
  youtubeCache.set(id, found);
  return found;
}

/**
 * Which post each comment is on (the user, 2026-10-27: a YouTube comment did not say which video): our piece when the
 * comment is on one we published (its title, link and id to open), else the platform's own link (`postLink`), with a
 * YouTube video's title and thumbnail. At most 20 videos looked up per list.
 */
async function postsOf(site, rows) {
  const pieces = await contentStore.items.find({ siteId: site.id, status: ['published', 'partially_published'] }, { fields: ['id', 'title', 'platform', 'externalId', 'publishedUrl'] });
  const byId = new Map(pieces.map((piece) => [piece.id, piece]));
  const byExternal = new Map(pieces.filter((piece) => piece.externalId).map((piece) => [`${piece.platform}:${piece.externalId}`, piece]));
  const ours = (row) => (row.contentId && byId.get(row.contentId)) || (row.postId && byExternal.get(`${row.platform}:${row.postId}`)) || null;
  const videos = [...new Set(rows.filter((row) => row.platform === 'youtube' && !ours(row) && postLink('youtube', row.postId)).map((row) => row.postId))].slice(0, 20);
  const details = new Map(await Promise.all(videos.map(async (id) => [id, await youtubeDetails(id)])));
  return (row) => {
    const piece = ours(row);
    if (piece) return { contentId: piece.id, title: piece.title, url: piece.publishedUrl || postLink(row.platform, row.postId), thumbnail: null };
    const url = postLink(row.platform, row.postId);
    if (!url && !row.postId) return null;
    const video = row.platform === 'youtube' ? details.get(row.postId) : null;
    return { contentId: null, title: video?.title ?? null, url, thumbnail: video?.thumbnail ?? null };
  };
}

/** The Inbox, newest first, each with the post it is on, and whether replies can be posted from here. */
export async function listInbox(site, { status = null } = {}) {
  const [rows, connection] = await Promise.all([inboxStore.find({ siteId: site.id, ...(status ? { status } : {}) }), n8nConnection(site)]);
  const all = await inboxStore.find({ siteId: site.id });
  const counts = Object.fromEntries(['new', 'drafted', 'sent', 'replied', 'dismissed', 'failed'].map((key) => [key, all.filter((row) => row.status === key).length]));
  const postOf = await postsOf(site, rows);
  return {
    items: rows.sort((a, b) => String(b.receivedAt ?? b.createdAt).localeCompare(String(a.receivedAt ?? a.createdAt))).map((row) => ({ ...row, post: postOf(row) })),
    counts,
    sendBlocker: sendBlocker(connection),
  };
}

async function find(site, id) {
  const row = await inboxStore.get(site.id, id);
  if (!row) throw new HttpError(404, 'Not in the inbox');
  return row;
}

// ---------------------------------------------------------------------------------------------------
// Draft

const STR = { type: 'string' };
const DRAFT_SCHEMA = {
  type: 'object',
  properties: {
    replies: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: STR, reply: STR, privateReply: STR, escalation: STR },
        required: ['id', 'reply', 'privateReply', 'escalation'],
      },
    },
  },
  required: ['replies'],
};

/**
 * Drafts replies for new comments (or the ones named), one AI call per batch of ten.
 * @returns {Promise<{ drafted: number, costUsd: number|null }>}
 */
export async function draftReplies(site, { ids = null, limit = DRAFT_BATCH } = {}, actor = null) {
  if (!isAiConfigured()) throw new HttpError(409, 'No AI provider is configured, so replies cannot be drafted.');
  const rows = (await inboxStore.find({ siteId: site.id }))
    .filter((row) => (ids ? ids.includes(row.id) : row.status === 'new') && DRAFTABLE.includes(row.platform) && row.status !== 'sent' && row.status !== 'replied')
    .slice(0, Math.min(limit, 30));
  if (!rows.length) return { drafted: 0, costUsd: null };

  const context = await buildBrandContext(site);
  const facts = (context.brand?.facts ?? []).filter((fact) => fact.verifiedAt).map((fact) => `${fact.label}: ${fact.value}`);
  let drafted = 0;
  let costUsd = 0;
  for (let i = 0; i < rows.length; i += DRAFT_BATCH) {
    const batch = rows.slice(i, i + DRAFT_BATCH);
    const prompt = [
      brandDigest(context),
      '',
      HUMAN_STYLE,
      '',
      '# Task: reply to these comments and messages, as the brand',
      `Verified facts you may use: ${facts.join('; ') || 'none'}. Never state any other fact, price, policy term or promise.`,
      'For each item: `reply` is the public reply (1 to 3 short sentences, in the language they wrote in, warm and specific to what they said; answer a question only with the verified facts or the brand digest, else offer to help in a message). `privateReply` is the follow-up to send by direct message when the conversation should move there (a complaint, personal details, a quote), else "". `escalation` is a note for a person when the agent should not handle it (marked high risk), else "".',
      'High risk (a legal threat or abuse): reply only with a short, calm holding line or "" and write the escalation note. Medium (a complaint): acknowledge, never argue or blame, move it to a private conversation. Praise: thank them briefly. Never ask for policy numbers, ID numbers or payment details in public.',
      '',
      ...batch.map((row) => `- id ${row.id} | ${row.platform} ${row.channel} from ${row.author ?? 'someone'} | risk ${row.risk} (${(row.flags ?? []).join(', ') || 'none'}) | "${row.message.slice(0, 600)}"`),
    ].join('\n');
    try {
      const generated = await generateJson({
        label: 'marketing:inbox:draft',
        system: 'You answer comments and messages for a small business. Be human, brief and accurate; never invent facts.',
        schema: DRAFT_SCHEMA,
        prompt,
        spend: { siteId: site.id, feature: 'inbox' },
      });
      costUsd += generated.usage?.cost?.total_cost ?? 0;
      const byId = new Map((generated.data?.replies ?? []).map((reply) => [String(reply.id), reply]));
      for (const row of batch) {
        const answer = byId.get(row.id);
        if (!answer) continue;
        await inboxStore.update(site.id, row.id, {
          reply: tidyReply(answer.reply, { allowed: [site.domain] }) || null,
          privateReply: tidyReply(answer.privateReply, { allowed: [site.domain], max: 900 }) || null,
          escalation: String(answer.escalation ?? '').trim() || (row.risk === 'high' ? 'High risk: a person should handle this.' : null),
          status: 'drafted',
          draftedAt: new Date().toISOString(),
          error: null,
        });
        drafted += 1;
      }
    } catch (err) {
      logger.warn(`Inbox: drafting for ${site.domain} failed: ${err.message}`);
      throw new HttpError(502, `Replies could not be drafted: ${describeProviderError(err).message}`);
    }
  }
  recordEvent({ actor, agent: 'marketing-inbox', siteId: site.id, action: 'marketing.inbox.draft', entityType: 'site', entityId: site.id, summary: `Drafted ${drafted} repl${drafted === 1 ? 'y' : 'ies'}`, details: { costUsd } });
  return { drafted, costUsd: costUsd || null };
}

// ---------------------------------------------------------------------------------------------------
// Out

/** A person edits the drafted words before approving them. */
export async function updateDraft(site, id, body = {}, actor) {
  await find(site, id);
  const patch = {};
  if (body.reply !== undefined) patch.reply = String(body.reply ?? '').slice(0, 2000) || null;
  if (body.privateReply !== undefined) patch.privateReply = String(body.privateReply ?? '').slice(0, 2000) || null;
  const updated = await inboxStore.update(site.id, id, { ...patch, status: 'drafted' });
  recordEvent({ actor, siteId: site.id, action: 'marketing.inbox.edit', entityType: 'marketing_inbox', entityId: id, summary: 'Edited a reply' });
  return updated;
}

/**
 * Posts the approved reply through n8n. Claimed with compare-and-set so two clicks post once. A failure
 * is kept with its reason and never retried on its own: a timeout may mean the reply was posted.
 */
export async function sendReply(site, id, body = {}, actor) {
  const row = await find(site, id);
  const text = String(body.text ?? row.reply ?? '').trim();
  if (!text) throw new HttpError(400, 'Write the reply first.');
  const connection = await n8nConnection(site);
  const blocker = sendBlocker(connection);
  if (blocker) throw new HttpError(409, `This reply cannot be posted from here: ${blocker}. Copy it and mark it replied instead.`);
  if (!['facebook', 'instagram', 'youtube'].includes(row.platform)) throw new HttpError(409, `Replies on ${row.platform} are not posted automatically yet: copy it and mark it replied.`);

  if (!['new', 'drafted', 'failed'].includes(row.status)) throw new HttpError(409, 'This one was already handled.');
  const claimed = await inboxStore.updateIf(site.id, id, { status: row.status }, { status: 'sending', reply: text });
  if (!claimed) throw new HttpError(409, 'This one was already handled.');
  const context = await connectionContext(site, connection);
  try {
    const answer = await requestReply(context, { platform: row.platform, target: row.externalId, account: row.account, text, kind: 'reply' });
    const result = Array.isArray(answer) ? answer[0] : answer;
    if (!result?.ok) throw new Error(result?.error ?? 'The workflow did not post the reply.');
    const sent = await inboxStore.update(site.id, id, { status: 'sent', sentAt: new Date().toISOString(), sentBy: actorName(actor), sentId: result.externalId ?? null, error: null });
    recordEvent({ actor, siteId: site.id, action: 'marketing.inbox.send', entityType: 'marketing_inbox', entityId: id, platform: row.platform, summary: `Replied to ${row.author ?? 'a comment'} on ${row.platform}` });
    return sent;
  } catch (err) {
    const message = /timeout|aborted|ECONNRESET|socket/i.test(err.message) ? `${err.message}. It may have been posted: check the platform before sending again.` : err.message;
    await inboxStore.update(site.id, id, { status: 'failed', error: message.slice(0, 500) });
    throw new HttpError(502, `The reply was not posted: ${message}`);
  }
}

/** Replied by hand on the platform. */
export async function markReplied(site, id, actor) {
  const row = await find(site, id);
  const updated = await inboxStore.update(site.id, id, { status: 'replied', sentAt: new Date().toISOString(), sentBy: actorName(actor) });
  recordEvent({ actor, siteId: site.id, action: 'marketing.inbox.replied', entityType: 'marketing_inbox', entityId: id, platform: row.platform, summary: `Marked replied: ${row.author ?? 'a comment'} on ${row.platform}` });
  return updated;
}

/** Needs no reply (spam, a like, already handled elsewhere). */
export async function dismiss(site, id, actor) {
  await find(site, id);
  const updated = await inboxStore.update(site.id, id, { status: 'dismissed' });
  recordEvent({ actor, siteId: site.id, action: 'marketing.inbox.dismiss', entityType: 'marketing_inbox', entityId: id, summary: 'Dismissed an inbox item' });
  return updated;
}

// ---------------------------------------------------------------------------------------------------
// The first comment on our own post (Engagement Loop's pinned comment)

/**
 * Posts the first comment on a piece we published, through the same n8n reply step. The person approved
 * the words by pressing the button; pinning it is left to them (no platform API pins a comment).
 */
export async function postFirstComment(site, { contentId, platform, text }, actor) {
  if (!String(text ?? '').trim()) throw new HttpError(409, 'There is no comment to post.');
  const connection = await n8nConnection(site);
  const blocker = sendBlocker(connection);
  if (blocker) throw new HttpError(409, `The comment cannot be posted from here: ${blocker}. Copy it and post it by hand.`);
  if (!['facebook', 'instagram', 'youtube'].includes(platform)) throw new HttpError(409, `Comments on ${platform} are not posted automatically yet: copy it and post it by hand.`);
  const [deliveries, channels] = await Promise.all([publishingStore.deliveries.find({ siteId: site.id, contentId, status: 'published' }), publishingStore.channels.find({ siteId: site.id })]);
  const channelById = new Map(channels.map((channel) => [channel.id, channel]));
  const delivery = deliveries.find((row) => row.externalId && channelById.get(row.channelId)?.platform === platform);
  if (!delivery) throw new HttpError(409, `This piece has no published ${platform} post to comment on.`);
  const account = channelById.get(delivery.channelId)?.details?.targetId ?? null;
  const context = await connectionContext(site, connection);
  const answer = await requestReply(context, { platform, target: delivery.externalId, account, text: String(text).trim(), kind: 'comment' });
  const result = Array.isArray(answer) ? answer[0] : answer;
  if (!result?.ok) throw new HttpError(502, `The comment was not posted: ${result?.error ?? 'the workflow did not post it'}.`);
  recordEvent({ actor, siteId: site.id, action: 'marketing.inbox.comment', entityType: 'marketing_content', entityId: contentId, platform, summary: `Posted the first comment on a ${platform} post` });
  return { externalId: result.externalId ?? null };
}

// ---------------------------------------------------------------------------------------------------
// Leads

/** Leads that arrived with a message and have not been scored yet. */
export async function unqualifiedLeads(site) {
  const leads = await metricsStore.leads.find({ siteId: site.id });
  return leads
    .filter((lead) => !lead.optedOut && !lead.intent && (lead.activity ?? []).some((entry) => entry.dir === 'in' && entry.text))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

/**
 * Scores new leads with the Lead Qualifier and writes the result onto each lead (segment, intent, need,
 * next message, red flags). A hot lead also gets its follow-ups planned. Imported lazily: the toolkit
 * imports this module's neighbours, and a static import would be circular.
 */
export async function qualifyNewLeads(site, { limit = 10 } = {}, actor = null) {
  const { runTool } = await import('../tools/index.js');
  const leads = (await unqualifiedLeads(site)).slice(0, limit);
  const done = [];
  for (const lead of leads) {
    const message = [...(lead.activity ?? [])].reverse().find((entry) => entry.dir === 'in' && entry.text)?.text;
    try {
      const run = await runTool(site, 'qualify', { platform: ['facebook', 'instagram', 'linkedin', 'x', 'youtube', 'google_business'].includes(lead.platform) ? lead.platform : 'instagram', message, handle: lead.contact || lead.name }, actor);
      const out = run.output ?? {};
      await updateLead(
        site,
        lead.id,
        {
          segment: out.segment || lead.segment || null,
          intent: out.intent || 'warm',
          need: out.need || lead.need || null,
          nextStep: out.nextMessage?.text || lead.nextStep || null,
          notes: [lead.notes, out.redFlags?.length ? `Handle with care: ${out.redFlags.join('; ')}` : null].filter(Boolean).join('\n') || null,
        },
        actor,
      );
      if (out.intent === 'hot') await planFollowups(site, lead.id, actor).catch((err) => logger.warn(`Inbox: follow-ups for a hot lead not planned: ${err.message}`));
      done.push(lead.name);
    } catch (err) {
      logger.warn(`Inbox: qualifying lead ${lead.id} failed: ${err.message}`);
    }
  }
  return { qualified: done.length, names: done, waiting: Math.max(0, (await unqualifiedLeads(site)).length) };
}

/** The scheduler's `inbox` task: draft replies for new comments and score new leads. */
export async function runInbox(site, actor) {
  const drafted = await draftReplies(site, { limit: 20 }, actor).catch((err) => ({ drafted: 0, error: err.message }));
  const leads = await qualifyNewLeads(site, { limit: 10 }, actor);
  if (!drafted.drafted && !leads.qualified) return drafted.error ? `nothing drafted: ${drafted.error}` : 'nothing new in the inbox';
  return `drafted ${drafted.drafted} repl${drafted.drafted === 1 ? 'y' : 'ies'}, qualified ${leads.qualified} lead(s)`;
}
