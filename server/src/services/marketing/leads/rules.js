import { randomUUID } from 'node:crypto';
import { utcToZoned, zonedToUtc } from '../publishing/time.js';

/**
 * The leads pipeline, as pure functions: what a lead may hold, what logging a message does to it, and
 * when its follow-ups may be sent. No I/O.
 *
 * **The model suggests follow-ups; code decides when.** Every planned message is moved into the sending
 * window (10:00–21:00 in the brand's timezone), at most one a day, at most four in thirty days, and a
 * person who says STOP gets nothing more, ever. These are rules a person relies on, so they are not left
 * to a prompt.
 */

export const STAGES = ['new', 'contacted', 'qualified', 'won', 'lost'];
export const INTENTS = ['hot', 'warm', 'cold'];
export const CHANNELS = ['WhatsApp', 'Instagram DM', 'Facebook', 'LinkedIn', 'Phone call', 'Email', 'Website', 'In person'];
export const FOLLOWUP_STATUSES = ['pending', 'sent', 'skipped'];

/** Someone opting out, in the words people use. */
export const STOP = /\b(stop|unsubscribe|not interested|don'?t (message|contact|call)|no thanks|leave me alone)\b/i;

export const WINDOW = { start: 10, end: 21 };
export const MAX_FOLLOWUPS = 5;
export const MAX_PER_30_DAYS = 4;

const DAY_MS = 86_400_000;
const clean = (value, max) => {
  const text = String(value ?? '').trim();
  return text ? text.slice(0, max) : null;
};

/** A phone number as digits with its country code (India assumed for a 10-digit number). Pure. */
export function normalisePhone(value) {
  let digits = String(value ?? '').replace(/[^0-9]/g, '');
  if (!digits) return null;
  if (digits.length === 10) digits = `91${digits}`;
  else if (digits.length === 11 && digits.startsWith('0')) digits = `91${digits.slice(1)}`;
  return digits.length >= 11 && digits.length <= 15 ? `+${digits}` : null;
}

/**
 * Validates a lead from a person, a tool or n8n. Pure.
 *
 * @returns {{ lead: object } | { error: string }}
 */
export function parseLeadInput(body = {}, { partial = false } = {}) {
  const has = (key) => !partial || body[key] !== undefined;
  const lead = {};
  if (has('name')) {
    lead.name = clean(body.name, 190);
    if (!lead.name) return { error: 'Give the lead a name or handle.' };
  }
  if (has('contact')) lead.contact = clean(body.contact, 190);
  if (has('phone')) {
    const raw = clean(body.phone, 40);
    lead.phone = raw ? normalisePhone(raw) : null;
    if (raw && !lead.phone) return { error: 'That phone number does not look right (10 digits, or with the country code).' };
  }
  if (has('email')) {
    lead.email = clean(body.email, 190);
    if (lead.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(lead.email)) return { error: 'That email address does not look right.' };
  }
  if (has('platform')) lead.platform = clean(body.platform, 40);
  if (has('segment')) lead.segment = clean(body.segment, 190);
  if (has('intent')) {
    const intent = clean(body.intent, 10)?.toLowerCase() ?? null;
    if (intent && !INTENTS.includes(intent)) return { error: `Intent is one of ${INTENTS.join(', ')}.` };
    lead.intent = intent;
  }
  if (has('stage')) {
    const stage = body.stage ?? 'new';
    if (!STAGES.includes(stage)) return { error: `Stage is one of ${STAGES.join(', ')}.` };
    lead.stage = stage;
  }
  if (has('need')) lead.need = clean(body.need, 500);
  if (has('nextStep')) lead.nextStep = clean(body.nextStep, 4000);
  if (has('notes')) lead.notes = clean(body.notes, 4000);
  if (has('source')) lead.source = clean(body.source, 60);
  return { lead };
}

/** The earliest pending follow-up, or null. Pure. */
export const nextDueOf = (followups = []) =>
  followups
    .filter((followup) => followup.status === 'pending')
    .map((followup) => followup.due)
    .sort()[0] ?? null;

/**
 * What logging a message does to a lead. Pure.
 *
 * An incoming message: the 24-hour reply window opens, a "new" lead becomes "contacted", follow-ups that
 * were only for "no reply yet" are skipped, and the plan is marked stale. An incoming STOP opts the person
 * out: every pending follow-up is skipped and the lead is lost. An outgoing message is just recorded.
 *
 * @returns {object} a patch for the lead
 */
export function applyActivity(lead, entry, now = new Date()) {
  const at = now.toISOString();
  const record = { at, dir: entry.dir === 'in' ? 'in' : 'out', channel: clean(entry.channel, 40) ?? '', text: clean(entry.text, 2000) ?? '' };
  const patch = { activity: [...(lead.activity ?? []), record].slice(-100) };
  let followups = lead.followups ?? [];

  if (record.dir === 'in') {
    patch.lastInboundAt = at;
    if (STOP.test(record.text)) {
      patch.optedOut = true;
      patch.stage = 'lost';
      followups = followups.map((followup) => (followup.status === 'pending' ? { ...followup, status: 'skipped', note: 'They opted out.' } : followup));
    } else {
      followups = followups.map((followup) =>
        followup.status === 'pending' && /no (reply|response)|hasn'?t replied|didn'?t reply/i.test(followup.onlyIf ?? '') ? { ...followup, status: 'skipped', note: 'They replied.' } : followup,
      );
      patch.replanNeeded = true;
    }
  }
  if ((lead.stage ?? 'new') === 'new' && !patch.stage) patch.stage = 'contacted';
  patch.followups = followups;
  patch.nextDue = nextDueOf(followups);
  return patch;
}

/** Hour and day of an instant in the brand's timezone. Pure. */
function local(iso, timezone) {
  const { date, time } = utcToZoned(iso, timezone);
  return { date, hour: Number(time.slice(0, 2)), minute: Number(time.slice(3, 5)) };
}

const nextDate = (date) => new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);

/** An instant moved into the sending window: before 10:00 → 10:00; 21:00 or later → 10:00 next day. Pure. */
export function intoWindow(iso, timezone) {
  const { date, hour } = local(iso, timezone);
  if (hour < WINDOW.start) return zonedToUtc(date, `${String(WINDOW.start).padStart(2, '0')}:00`, timezone);
  if (hour >= WINDOW.end) return zonedToUtc(nextDate(date), `${String(WINDOW.start).padStart(2, '0')}:00`, timezone);
  return new Date(iso).toISOString();
}

/**
 * Turns the model's suggested follow-ups into dated, rule-abiding ones. Pure.
 *
 * @param {object[]} suggested `[{ inHours, time ("HH:MM" or ""), channel, purpose, message, onlyIf }]`
 * @param {object} options `{ now, timezone, sentBefore: ISO[] (messages already sent, for the 30-day cap) }`
 * @returns {{ followups: object[], dropped: string[] }}
 */
export function scheduleFollowups(suggested = [], { now = new Date(), timezone = 'Asia/Kolkata', sentBefore = [] } = {}) {
  const dropped = [];
  const followups = [];
  const usedDays = new Set();
  const windowStart = now.getTime() - 30 * DAY_MS;
  let recent = sentBefore.filter((at) => new Date(at).getTime() >= windowStart).length;
  let floor = now.getTime();

  for (const [index, step] of suggested.slice(0, MAX_FOLLOWUPS + 3).entries()) {
    const text = clean(step?.message, 2000);
    if (!text) continue;
    if (followups.length >= MAX_FOLLOWUPS) {
      dropped.push(`Step ${index + 1}: more than ${MAX_FOLLOWUPS} follow-ups.`);
      continue;
    }
    if (recent >= MAX_PER_30_DAYS) {
      dropped.push(`Step ${index + 1}: would be more than ${MAX_PER_30_DAYS} messages in 30 days.`);
      continue;
    }
    let due = now.getTime() + Math.max(0, Number(step?.inHours) || 0) * 3_600_000;
    const time = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(step?.time ?? '').trim());
    if (time) {
      const day = local(new Date(due).toISOString(), timezone).date;
      due = new Date(zonedToUtc(day, `${time[1].padStart(2, '0')}:${time[2]}`, timezone)).getTime();
      if (due < now.getTime()) due += DAY_MS;
    }
    due = Math.max(due, floor);
    let iso = intoWindow(new Date(due).toISOString(), timezone);
    // One message a day: a second one on the same local day moves to the next day's window
    while (usedDays.has(local(iso, timezone).date)) {
      const { date } = local(iso, timezone);
      iso = zonedToUtc(nextDate(date), `${String(WINDOW.start).padStart(2, '0')}:00`, timezone);
    }
    usedDays.add(local(iso, timezone).date);
    floor = new Date(iso).getTime() + 60_000;
    recent += 1;
    followups.push({
      id: randomUUID(),
      due: iso,
      channel: CHANNELS.find((channel) => channel.toLowerCase() === String(step?.channel ?? '').toLowerCase()) ?? 'WhatsApp',
      purpose: clean(step?.purpose, 200) ?? '',
      text,
      onlyIf: clean(step?.onlyIf, 200) ?? '',
      status: 'pending',
    });
  }
  return { followups, dropped };
}

/** Marks one follow-up sent, skipped or moved a day. Pure. */
export function changeFollowup(lead, followupId, change, { now = new Date(), timezone = 'Asia/Kolkata' } = {}) {
  const target = (lead.followups ?? []).find((followup) => followup.id === followupId);
  if (!target) return { error: 'That follow-up is not on this lead.' };
  if (target.status !== 'pending') return { error: 'That follow-up is already done.' };
  if (!['sent', 'skipped', 'snooze'].includes(change)) return { error: 'Mark it sent, skip it, or move it to tomorrow.' };
  if (change === 'sent' && lead.optedOut) return { error: 'This person opted out. Nothing more should be sent.' };

  const followups = (lead.followups ?? []).map((followup) => {
    if (followup.id !== followupId) return followup;
    if (change === 'snooze') return { ...followup, due: intoWindow(new Date(new Date(followup.due).getTime() + DAY_MS).toISOString(), timezone) };
    return { ...followup, status: change, doneAt: now.toISOString() };
  });
  const patch = { followups, nextDue: nextDueOf(followups) };
  if (change === 'sent') {
    patch.activity = [...(lead.activity ?? []), { at: now.toISOString(), dir: 'out', channel: target.channel, text: target.text }].slice(-100);
    if ((lead.stage ?? 'new') === 'new') patch.stage = 'contacted';
  }
  return { patch };
}

/** Follow-ups due by the end of today in the brand's timezone, soonest first. Pure. */
export function dueToday(leads = [], { now = new Date(), timezone = 'Asia/Kolkata' } = {}) {
  const today = local(now.toISOString(), timezone).date;
  const end = new Date(zonedToUtc(today, '23:59', timezone)).getTime() + 59_999;
  return leads
    .filter((lead) => !lead.optedOut)
    .flatMap((lead) =>
      (lead.followups ?? [])
        .filter((followup) => followup.status === 'pending' && new Date(followup.due).getTime() <= end)
        .map((followup) => ({ leadId: lead.id, leadName: lead.name, ...followup, late: new Date(followup.due).getTime() < now.getTime() })),
    )
    .sort((a, b) => a.due.localeCompare(b.due));
}

/** Is the 24-hour reply window (WhatsApp's free-form rule) open? Pure. */
export const replyWindowOpen = (lead, now = new Date()) => Boolean(lead.lastInboundAt) && now.getTime() - new Date(lead.lastInboundAt).getTime() < DAY_MS;

