import { messagingStore } from '../../store/messagingStore.js';
import { HttpError } from '../../utils/errors.js';
import { recordEvent } from '../audit/index.js';
import { zoneTime } from './campaignRules.js';
import { messagingConnection, saveMessaging } from './index.js';

/**
 * The messaging learning loop (MS7), as the marketing one: code measures, code judges, a person decides.
 * From the messages already sent it counts, per template, per two-hour block and per channel, how many were
 * delivered, read and answered (a message from the same number within 48 hours). A finding needs enough
 * messages behind it and a clear gap; it may propose a change (sending hours, a better version of a template),
 * which happens only when a person accepts it. No model is asked for a number.
 */

export const MIN_SENT = 30;
const REPLY_WINDOW_MS = 48 * 3600_000;
const OUTBOUND_PURPOSES = new Set(['campaign', 'journey', 'missed-call', 'details', 'reply', 'test', 'advisor-alert', 'callback-reminder', 'calling']);
const DELIVERED = new Set(['delivered', 'read']);
const BLOCKS = [10, 12, 14, 16, 18, 20];

const rate = (part, whole) => (whole ? Number((part / whole).toFixed(4)) : 0);
const pct = (value) => `${Math.round(value * 1000) / 10}%`;

function bucket() {
  return { sent: 0, delivered: 0, read: 0, replied: 0 };
}

function finish(b) {
  return { ...b, deliveredRate: rate(b.delivered, b.sent), readRate: rate(b.read, b.sent), replyRate: rate(b.replied, b.sent) };
}

/**
 * The numbers: `{ overall, templates, blocks, channels, journeySteps }`. Advisor messages go to the brand's own
 * people, so they are left out; so are failed and unclear sends. Pure.
 */
export function measure(outbound = [], inbound = [], { timeZone = 'Asia/Kolkata' } = {}) {
  const repliesBy = new Map();
  for (const message of inbound) {
    if (!repliesBy.has(message.number)) repliesBy.set(message.number, []);
    repliesBy.get(message.number).push(new Date(message.createdAt).getTime());
  }
  const overall = bucket();
  const templates = new Map();
  const blocks = new Map(BLOCKS.map((from) => [from, bucket()]));
  const channels = new Map();
  const journeySteps = new Map();
  const add = (map, key, fresh = bucket) => {
    if (!map.has(key)) map.set(key, fresh());
    return map.get(key);
  };
  for (const message of outbound) {
    if (message.direction !== 'outbound' || !['sent', 'delivered', 'read'].includes(message.status)) continue;
    if (['advisor-alert', 'callback-reminder'].includes(message.purpose) || !OUTBOUND_PURPOSES.has(message.purpose ?? 'calling')) continue;
    const at = new Date(message.createdAt).getTime();
    const replied = (repliesBy.get(message.number) ?? []).some((time) => time > at && time - at <= REPLY_WINDOW_MS);
    const hits = [overall, add(templates, `${message.channel}:${message.template ?? 'reply'}`), add(channels, message.channel)];
    const { hour } = zoneTime(new Date(message.createdAt), timeZone);
    const block = BLOCKS.filter((from) => hour >= from).at(-1);
    if (block != null && hour < 22) hits.push(blocks.get(block));
    if (String(message.ref ?? '').startsWith('journey:')) hits.push(add(journeySteps, String(message.ref).split(':').slice(1, 3).join(':')));
    for (const b of hits) {
      b.sent += 1;
      if (DELIVERED.has(message.status)) b.delivered += 1;
      if (message.status === 'read') b.read += 1;
      if (replied) b.replied += 1;
    }
  }
  const out = (map) => Object.fromEntries([...map.entries()].map(([key, b]) => [key, finish(b)]));
  return { overall: finish(overall), templates: out(templates), blocks: out(blocks), channels: out(channels), journeySteps: out(journeySteps) };
}

/**
 * What the numbers say, as findings `[{ kind, subject, words, evidence, proposal }]`. A finding needs `MIN_SENT`
 * messages on each side and a clear gap (half or less, or one and a half times or more, and 3 points). Pure.
 */
export function findingsFrom(stats, { minSent = MIN_SENT, sendingHours = { from: 10, to: 21 }, journeyNames = {} } = {}) {
  const out = [];
  const base = stats.overall;
  if (base.sent < minSent) return out;

  for (const [key, b] of Object.entries(stats.templates)) {
    if (b.sent < minSent || key.endsWith(':reply')) continue;
    const [channel, name] = key.split(':');
    const label = `${channel === 'sms' ? 'SMS' : 'WhatsApp'} template "${name}"`;
    if (base.replyRate >= 0.04 && b.replyRate <= base.replyRate / 2 && base.replyRate - b.replyRate >= 0.03) {
      out.push({
        kind: 'template',
        subject: name,
        words: `${label} gets a reply from ${pct(b.replyRate)} of people, against ${pct(base.replyRate)} for your messages overall (${b.sent} sent). A clearer reason to answer, or a question at the end, usually helps: draft a new version in Templates.`,
        evidence: { template: b, overall: base },
        proposal: { action: 'draft-template', value: { channel, name } },
      });
    } else if (channel === 'whatsapp' && base.readRate >= 0.3 && b.readRate <= base.readRate / 2 && b.deliveredRate >= 0.8) {
      out.push({
        kind: 'template',
        subject: name,
        words: `${label} is delivered but read by only ${pct(b.readRate)} (overall ${pct(base.readRate)}): its first line is what people see in the chat list. Draft a version that says the point first.`,
        evidence: { template: b, overall: base },
        proposal: { action: 'draft-template', value: { channel, name } },
      });
    } else if (b.replyRate >= base.replyRate * 1.5 && b.replyRate - base.replyRate >= 0.03) {
      out.push({ kind: 'template', subject: name, words: `${label} works best: ${pct(b.replyRate)} reply, against ${pct(base.replyRate)} overall. Use it, or its style, for similar messages.`, evidence: { template: b, overall: base }, proposal: null });
    }
    if (b.sent >= minSent && b.deliveredRate < 0.7) {
      out.push({ kind: 'template', subject: `${name}-delivery`, words: `Only ${pct(b.deliveredRate)} of ${label} were delivered. Check the failure reasons in Messages: numbers that are not on WhatsApp, or Meta limiting marketing messages to people who rarely engage.`, evidence: { template: b }, proposal: null });
    }
  }

  const measured = Object.entries(stats.blocks).filter(([, b]) => b.sent >= minSent).map(([from, b]) => ({ from: Number(from), ...b }));
  if (measured.length >= 2) {
    const sorted = [...measured].sort((a, b) => b.replyRate - a.replyRate);
    const best = sorted[0];
    const worst = sorted.at(-1);
    if (best.replyRate >= worst.replyRate * 1.5 && best.replyRate - worst.replyRate >= 0.03) {
      // Propose the blocks doing at least as well as overall, as one window inside the allowed hours
      const good = measured.filter((b) => b.replyRate >= base.replyRate).map((b) => b.from).sort((a, b) => a - b);
      const from = Math.max(10, good[0] ?? best.from);
      const to = Math.min(21, (good.at(-1) ?? best.from) + 2);
      const window = { from, to: Math.max(to, from + 2) };
      // Hours that already match are not worth a line: nothing to do
      if (window.from !== sendingHours.from || window.to !== sendingHours.to) {
        out.push({
          kind: 'hours',
          subject: 'sending hours',
          words: `Messages sent ${best.from}:00–${best.from + 2}:00 get a reply from ${pct(best.replyRate)} of people; ${worst.from}:00–${worst.from + 2}:00 only ${pct(worst.replyRate)}. Send campaigns and journeys ${window.from}:00–${window.to}:00.`,
          evidence: { blocks: measured },
          proposal: { action: 'set-hours', value: window },
        });
      }
    }
  }

  const { whatsapp, sms } = stats.channels;
  if (whatsapp?.sent >= minSent && sms?.sent >= minSent) {
    const [high, low, highName, lowName] = whatsapp.replyRate >= sms.replyRate ? [whatsapp, sms, 'WhatsApp', 'SMS'] : [sms, whatsapp, 'SMS', 'WhatsApp'];
    if (high.replyRate >= low.replyRate * 1.5 && high.replyRate - low.replyRate >= 0.03) {
      out.push({ kind: 'channel', subject: 'channel', words: `${highName} gets a reply from ${pct(high.replyRate)} of people, ${lowName} ${pct(low.replyRate)}. Prefer ${highName} where both can reach someone.`, evidence: { whatsapp, sms }, proposal: null });
    }
  }

  for (const [key, b] of Object.entries(stats.journeySteps)) {
    if (b.sent < minSent) continue;
    const [journeyId, step] = key.split(':');
    if (b.replyRate < 0.01 && Number(step) > 1) {
      out.push({ kind: 'journey', subject: key, words: `Step ${step} of the journey "${journeyNames[journeyId] ?? 'a journey'}" has almost no replies (${b.sent} sent). Consider removing it or waiting longer before it: extra messages nobody answers wear down the number's quality rating.`, evidence: { step: b }, proposal: null });
    }
  }
  return out;
}

/**
 * The scheduler's task (`messaginglearn`): measures, replaces the open findings with today's, and keeps what
 * people accepted or dismissed. Returns `{ text }` or `{ skip }`.
 */
export async function runMessagingLearning(site) {
  const [outbound, inbound, journeys, { settings }] = await Promise.all([
    messagingStore.messages.find({ siteId: site.id, direction: 'outbound' }),
    messagingStore.messages.find({ siteId: site.id, direction: 'inbound' }),
    messagingStore.journeys.find({ siteId: site.id }),
    messagingConnection(site),
  ]);
  const { getProfile } = await import('../calling/index.js');
  const timeZone = (await getProfile(site).catch(() => null))?.timeZone ?? 'Asia/Kolkata';
  const stats = measure(outbound, inbound, { timeZone });
  if (stats.overall.sent < MIN_SENT) return { skip: `fewer than ${MIN_SENT} messages to learn from yet (${stats.overall.sent})` };
  const found = findingsFrom(stats, { sendingHours: settings.sendingHours, journeyNames: Object.fromEntries(journeys.map((journey) => [journey.id, journey.name])) });

  const existing = await messagingStore.findings.find({ siteId: site.id });
  const decided = new Set(existing.filter((row) => ['accepted', 'dismissed'].includes(row.status)).map((row) => `${row.kind}:${row.subject}:${JSON.stringify(row.proposal)}`));
  for (const row of existing.filter((item) => item.status === 'open')) await messagingStore.findings.update(site.id, row.id, { status: 'outdated' });
  let added = 0;
  for (const finding of found) {
    // A person already decided on this exact proposal: do not ask again
    if (finding.proposal && decided.has(`${finding.kind}:${finding.subject}:${JSON.stringify(finding.proposal)}`)) continue;
    await messagingStore.findings.insert({ siteId: site.id, ...finding, status: 'open' });
    added += 1;
  }
  return { text: `measured ${stats.overall.sent} messages: ${added} finding${added === 1 ? '' : 's'}${added ? ' on Messaging → Learning' : ''}` };
}

/** The numbers and the open findings for the screen. */
export async function getLearning(site) {
  const [outbound, inbound, findings] = await Promise.all([
    messagingStore.messages.find({ siteId: site.id, direction: 'outbound' }),
    messagingStore.messages.find({ siteId: site.id, direction: 'inbound' }),
    messagingStore.findings.find({ siteId: site.id }),
  ]);
  const { getProfile } = await import('../calling/index.js');
  const timeZone = (await getProfile(site).catch(() => null))?.timeZone ?? 'Asia/Kolkata';
  const sorted = findings.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return {
    stats: measure(outbound, inbound, { timeZone }),
    minSent: MIN_SENT,
    open: sorted.filter((row) => row.status === 'open'),
    decided: sorted.filter((row) => ['accepted', 'dismissed'].includes(row.status)).slice(0, 20),
  };
}

/** A person accepts a finding: its change is made (sending hours), or it is marked done (a new template draft). */
export async function decideFinding(site, id, { accept }, actor = null) {
  const finding = await messagingStore.findings.get(site.id, id);
  if (!finding) throw new HttpError(404, 'Finding not found.');
  if (finding.status !== 'open') throw new HttpError(409, `This finding is ${finding.status}.`);
  if (accept && finding.proposal?.action === 'set-hours') await saveMessaging(site, { sendingHours: finding.proposal.value }, actor);
  const saved = await messagingStore.findings.update(site.id, id, { status: accept ? 'accepted' : 'dismissed', decidedBy: actor?.username ?? actor?.name ?? null, decidedAt: new Date().toISOString() });
  recordEvent({ actor, siteId: site.id, action: `messaging.learning.${accept ? 'accept' : 'dismiss'}`, entityType: 'messaging_finding', entityId: id, summary: `${accept ? 'Accepted' : 'Dismissed'}: ${finding.words.slice(0, 160)}` });
  return saved;
}
