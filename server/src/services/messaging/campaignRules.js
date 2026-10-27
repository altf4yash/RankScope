import { createHash } from 'node:crypto';
import { toMsisdn } from './rules.js';

/**
 * Bulk campaigns' rules, all pure: who is in the audience and who is left out (and why), what each person's
 * template is filled with, when sending may happen, how many a run and a day, what it costs, and the hash
 * an approval is bound to. The model has no part in a campaign: a person chooses an approved template and an
 * audience, code decides everything else.
 */

/** Sending hours in the brand's zone: no campaign message before 10:00 or after 21:00 (TRAI's window for promotional SMS, kept for all). */
export const SENDING_HOURS = { from: 10, to: 21 };
/** At most this many a scheduler run (every 15 minutes) per site: 240 an hour, gentle on the number's quality rating. */
export const PER_RUN = 60;
/** Below the number's Meta tier (2,000 people a day for a new number) unless a manager sets another. */
export const DEFAULT_DAILY_LIMIT = 1000;
/** ₹ per message, editable in Settings: WhatsApp utility as measured on the account, the rest MSG91's list price. */
export const DEFAULT_PRICES = { whatsappUtility: 0.115, whatsappMarketing: 0.88, sms: 0.25 };
export const MAX_LIST_ROWS = 10_000;

export const SOURCES = ['enquiries', 'conversations', 'list'];
export const VARIABLE_SOURCES = ['name', 'category', 'column', 'text'];

/** A pasted or uploaded list (CSV or one number a line) as rows `{ phone, name, …columns }`. Pure. */
export function parseList(text) {
  const lines = String(text ?? '')
    .replace(/^﻿/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, MAX_LIST_ROWS + 1);
  if (!lines.length) return { rows: [], columns: [] };
  const split = (line) => {
    const out = [];
    let cell = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"' && line[i + 1] === '"' && quoted) {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = !quoted;
      else if ((ch === ',' || ch === '\t' || ch === ';') && !quoted) {
        out.push(cell.trim());
        cell = '';
      } else cell += ch;
    }
    out.push(cell.trim());
    return out;
  };
  const first = split(lines[0]);
  const hasHeader = first.some((cell) => /[a-z]/i.test(cell) && !toMsisdn(cell));
  const columns = hasHeader ? first.map((cell, index) => cell.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `column_${index + 1}`) : ['phone', ...first.slice(1).map((_, index) => `column_${index + 2}`)];
  const phoneAt = Math.max(0, columns.findIndex((name) => /^(phone|mobile|number|whatsapp|contact|msisdn|phone_number|mobile_number)$/.test(name)));
  const nameAt = columns.findIndex((name) => /^(name|full_name|customer_name|first_name)$/.test(name));
  const rows = (hasHeader ? lines.slice(1) : lines).slice(0, MAX_LIST_ROWS).map((line) => {
    const cells = split(line);
    const row = Object.fromEntries(columns.map((name, index) => [name, cells[index] ?? '']));
    return { ...row, phone: cells[phoneAt] ?? '', name: nameAt >= 0 ? cells[nameAt] ?? '' : row.name ?? '' };
  });
  return { rows, columns };
}

/**
 * The audience from candidate rows `{ phone, name, … }`: numbers made 91 + 10 digits, each number once, and
 * every left-out row with why: not a mobile, a repeat, opted out. Returns `{ recipients, excluded }`. Pure.
 */
export function buildAudience(rows = [], { optedOut = new Set() } = {}) {
  const recipients = [];
  const excluded = { invalid: 0, duplicate: 0, optedOut: 0 };
  const seen = new Set();
  for (const row of rows) {
    const number = toMsisdn(row.phone);
    if (!number) {
      excluded.invalid += 1;
      continue;
    }
    if (seen.has(number)) {
      excluded.duplicate += 1;
      continue;
    }
    seen.add(number);
    if (optedOut.has(number)) {
      excluded.optedOut += 1;
      continue;
    }
    const { phone, ...fields } = row;
    recipients.push({ number, name: String(row.name ?? '').trim().slice(0, 190) || null, fields });
  }
  return { recipients, excluded };
}

const firstName = (name) => String(name ?? '').trim().split(/\s+/)[0] ?? '';

/**
 * The values one person's template is filled with, from the campaign's variable map. A name that is missing
 * reads "there" ("Hi there"); another missing value leaves the person out (`missing`), never "undefined" or
 * an empty slot. Returns `{ params }` or `{ missing }`. Pure.
 */
export function paramsFor(recipient, variableMap = []) {
  const params = [];
  for (const [index, entry] of variableMap.entries()) {
    let value = '';
    if (entry?.source === 'name') value = firstName(recipient.name) || 'there';
    else if (entry?.source === 'category') value = recipient.fields?.category ?? '';
    else if (entry?.source === 'column') value = recipient.fields?.[entry.value] ?? '';
    else if (entry?.source === 'text') value = entry.value ?? '';
    value = String(value).replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!value) return { missing: index + 1 };
    params.push(value);
  }
  return { params };
}

/** Checks a variable map against the template's variable count. Returns words, or null. Pure. */
export function variableMapProblem(variableMap = [], count = 0) {
  if (variableMap.length !== count) return `The template has ${count} variable${count === 1 ? '' : 's'}: say what fills each one.`;
  for (const [index, entry] of variableMap.entries()) {
    if (!VARIABLE_SOURCES.includes(entry?.source)) return `Say what fills variable ${index + 1}.`;
    if ((entry.source === 'text' || entry.source === 'column') && !String(entry.value ?? '').trim()) return `Variable ${index + 1} needs ${entry.source === 'text' ? 'its text' : 'a column of the list'}.`;
  }
  return null;
}

/** The hour and minute in a zone now, without a date library. Pure. */
export function zoneTime(now = new Date(), timeZone = 'Asia/Kolkata') {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(now)).map((part) => [part.type, part.value]));
  return { hour: Number(parts.hour), minute: Number(parts.minute), day: `${parts.year}-${parts.month}-${parts.day}` };
}

/** May campaign messages go now? Pure. */
export function withinSendingHours(now = new Date(), timeZone = 'Asia/Kolkata', hours = SENDING_HOURS) {
  const { hour } = zoneTime(now, timeZone);
  return hour >= hours.from && hour < hours.to;
}

/** How many to send this run: the per-run cap, within what the day has left. Pure. */
export function batchSize({ sentToday = 0, dailyLimit = DEFAULT_DAILY_LIMIT, perRun = PER_RUN } = {}) {
  return Math.max(0, Math.min(perRun, dailyLimit - sentToday));
}

/** ₹ per message for a campaign. Pure. */
export function priceOf({ channel, category }, prices = DEFAULT_PRICES) {
  if (channel === 'sms') return prices.sms ?? DEFAULT_PRICES.sms;
  return String(category).toUpperCase() === 'MARKETING' ? (prices.whatsappMarketing ?? DEFAULT_PRICES.whatsappMarketing) : (prices.whatsappUtility ?? DEFAULT_PRICES.whatsappUtility);
}

/** What a campaign costs: `{ perMessage, costInr, days }`, `days` at the daily limit. Pure. */
export function estimateCost({ channel, category, recipients }, { prices = DEFAULT_PRICES, dailyLimit = DEFAULT_DAILY_LIMIT } = {}) {
  const perMessage = priceOf({ channel, category }, prices);
  return { perMessage, costInr: Number((recipients * perMessage).toFixed(2)), days: Math.max(1, Math.ceil(recipients / Math.max(1, dailyLimit))) };
}

/**
 * What an approval is bound to: the template, its variable map, the audience definition and the consent note.
 * Any change after approval makes a new hash, so the campaign stops until someone approves it again. Pure.
 */
export function campaignHash(campaign) {
  const bound = {
    channel: campaign.channel,
    templateName: campaign.templateName,
    templateRef: campaign.templateRef ?? null,
    language: campaign.language ?? null,
    category: campaign.category ?? null,
    variableMap: campaign.variableMap ?? [],
    audience: campaign.audience ?? {},
    consentNote: campaign.consentNote ?? null,
  };
  return createHash('sha256').update(JSON.stringify(bound)).digest('hex');
}
