/**
 * The Messaging module's rules: numbers, settings, what a delivery report means, and who has opted out. Pure.
 *
 * The model never decides who gets a message or when; code does, here and in `index.js`. A number that
 * replied STOP gets nothing until it replies START, whoever asks.
 */

export const DEFAULT_OPT_OUT_WORDS = ['STOP', 'UNSUBSCRIBE', 'STOP ALL', 'बंद करें', 'बंद'];
export const DEFAULT_OPT_IN_WORDS = ['START', 'UNSTOP', 'SUBSCRIBE'];
/**
 * `autoDraft`: draft a reply as each message arrives (an AI call each, so off until someone turns it on;
 * "Draft a reply" works either way). `callbacks`: 'calling' books a call with the AI calling agent when a
 * customer asks to be called, 'off' leaves it to a person. `holdingReply`: what is drafted when the
 * knowledge has no answer ('' = the built-in line). `ctaUrls` / `ctaNumbers`: the links and call-back numbers
 * whitelisted on the DLT portal, exactly as written there; an SMS template may show only these.
 */
export const DEFAULT_SETTINGS = {
  whatsappNumber: '',
  whatsappLanguage: 'en',
  smsSender: '',
  optOutWords: DEFAULT_OPT_OUT_WORDS,
  autoDraft: false,
  callbacks: 'calling',
  holdingReply: '',
  ctaUrls: [],
  ctaNumbers: [],
  // Campaigns (MS5): at most this many a day across campaigns, and ₹ per message for the estimate
  dailyLimit: 1000,
  prices: { whatsappUtility: 0.115, whatsappMarketing: 0.88, sms: 0.25 },
  // When campaigns and journeys may send, in the brand's zone; never wider than 10:00–21:00
  sendingHours: { from: 10, to: 21 },
};
export const CHANNELS = ['whatsapp', 'sms'];

/** Delivery progress; a report never moves a message backwards (a late "sent" after "read"). */
const RANK = { sending: 0, unknown: 0, sent: 1, delivered: 2, read: 3 };

/**
 * An Indian mobile as MSG91 wants it: 91 + 10 digits. Takes "98765 43210", "+91-9876543210", "09876543210".
 * A number that is not an Indian mobile is refused: MSG91 would read it as another country (9665… is Saudi
 * Arabia's 966) and the account blocks foreign prefixes. Returns the number or null. Pure.
 */
export function toMsisdn(raw) {
  let digits = String(raw ?? '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  return /^[6-9]\d{9}$/.test(digits) ? `91${digits}` : null;
}

/** "91xxxxxx10" for logs and the audit trail. Pure. */
export const maskNumber = (number) => (number ? `${String(number).slice(0, 4)}xxxxxx${String(number).slice(-2)}` : 'an unknown number');

const TEMPLATE_NAME = /^[a-z0-9_]{1,512}$/;
const SENDER = /^[A-Z]{6}$/;

/**
 * Settings as typed on the screen, checked. The AuthKey is handled apart (it is sealed, never stored here).
 * Returns `{ settings }` or `{ error }`. Pure.
 */
export function cleanSettings(input = {}, current = DEFAULT_SETTINGS) {
  const next = { ...DEFAULT_SETTINGS, ...current };
  if ('whatsappNumber' in input) {
    const raw = String(input.whatsappNumber ?? '').trim();
    if (raw) {
      const number = toMsisdn(raw);
      if (!number) return { error: 'The WhatsApp number is an Indian mobile: 91 and 10 digits, as MSG91 shows it (e.g. 917758832655).' };
      next.whatsappNumber = number;
    } else next.whatsappNumber = '';
  }
  if ('whatsappLanguage' in input) {
    const code = String(input.whatsappLanguage ?? '').trim() || 'en';
    if (!/^[a-z]{2,3}(_[A-Z]{2})?$/.test(code)) return { error: 'The template language is a code like en, hi or en_US.' };
    next.whatsappLanguage = code;
  }
  if ('smsSender' in input) {
    const sender = String(input.smsSender ?? '').trim().toUpperCase();
    if (sender && !SENDER.test(sender)) return { error: 'The SMS sender ID is the 6-letter header approved on DLT (e.g. NOVATF).' };
    next.smsSender = sender;
  }
  if ('optOutWords' in input) {
    const words = (Array.isArray(input.optOutWords) ? input.optOutWords : String(input.optOutWords ?? '').split(','))
      .map((word) => String(word).trim())
      .filter(Boolean)
      .slice(0, 20);
    next.optOutWords = words.length ? [...new Set(words)] : DEFAULT_OPT_OUT_WORDS;
  }
  if ('autoDraft' in input) next.autoDraft = input.autoDraft === true;
  if ('callbacks' in input) {
    if (!['calling', 'off'].includes(input.callbacks)) return { error: 'When a customer asks to be called: "calling" (the AI calling agent) or "off".' };
    next.callbacks = input.callbacks;
  }
  if ('holdingReply' in input) {
    const line = String(input.holdingReply ?? '').replace(/\s+/g, ' ').trim();
    if (line && (line.length < 20 || line.length > 300)) return { error: 'The holding reply is a full sentence of 20 to 300 characters (or empty for the built-in one).' };
    next.holdingReply = line;
  }
  const list = (value) => (Array.isArray(value) ? value : String(value ?? '').split(/[,\n]/)).map((item) => String(item).trim()).filter(Boolean);
  if ('ctaUrls' in input) {
    const urls = list(input.ctaUrls).map((url) => url.replace(/\/+$/, ''));
    const bad = urls.find((url) => !/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(url));
    if (bad) return { error: `"${bad}" is not a full link: write it as whitelisted on DLT, e.g. https://tommyandfurry.com.` };
    next.ctaUrls = [...new Set(urls)].slice(0, 20);
  }
  if ('ctaNumbers' in input) {
    const numbers = list(input.ctaNumbers).map((number) => number.replace(/[\s-]/g, ''));
    const bad = numbers.find((number) => !/^\+?\d{8,15}$/.test(number));
    if (bad) return { error: `"${bad}" is not a phone number: write it as whitelisted on DLT, e.g. 8470067555.` };
    next.ctaNumbers = [...new Set(numbers)].slice(0, 20);
  }
  if ('dailyLimit' in input) {
    const limit = Math.round(Number(input.dailyLimit));
    if (!Number.isFinite(limit) || limit < 1 || limit > 100_000) return { error: 'The daily limit is a number of messages from 1 to 100,000 (keep it under your WhatsApp tier: 2,000 a day for a new number).' };
    next.dailyLimit = limit;
  }
  if ('prices' in input && input.prices && typeof input.prices === 'object') {
    const prices = { ...DEFAULT_SETTINGS.prices, ...(current.prices ?? {}) };
    for (const key of Object.keys(DEFAULT_SETTINGS.prices)) {
      if (input.prices[key] == null || input.prices[key] === '') continue;
      const value = Number(input.prices[key]);
      if (!Number.isFinite(value) || value < 0 || value > 100) return { error: 'A price per message is in rupees, from 0 to 100.' };
      prices[key] = value;
    }
    next.prices = prices;
  }
  if ('sendingHours' in input && input.sendingHours) {
    const from = Math.round(Number(input.sendingHours.from));
    const to = Math.round(Number(input.sendingHours.to));
    if (!Number.isFinite(from) || !Number.isFinite(to) || from < 10 || to > 21 || to - from < 1) return { error: 'Sending hours sit within 10:00–21:00, at least an hour long.' };
    next.sendingHours = { from, to };
  }
  return { settings: next };
}

export const isTemplateName = (name) => TEMPLATE_NAME.test(String(name ?? ''));

/**
 * Template values as WhatsApp accepts them: one line each (Meta refuses new lines and long runs of spaces),
 * never empty, at most 1,000 characters. Pure.
 */
export const templateValues = (params = []) => params.map((value) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 1000) || '-');

const norm = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().toUpperCase();

/** Does an incoming message opt the number out, back in, or neither? 'out' | 'in' | null. Pure. */
export function optChange(text, { optOutWords = DEFAULT_OPT_OUT_WORDS, optInWords = DEFAULT_OPT_IN_WORDS } = {}) {
  const said = norm(text).replace(/[.!]+$/, '');
  if (!said) return null;
  if (optOutWords.some((word) => norm(word) === said)) return 'out';
  if (optInWords.some((word) => norm(word) === said)) return 'in';
  return null;
}

/** Status in a report, as one of ours: sent | delivered | read | failed | received, or null. Pure. */
export function readStatus(raw) {
  const value = norm(raw).toLowerCase();
  if (!value) return null;
  if (/^(read|seen|viewed)$/.test(value)) return 'read';
  if (/^(delivered|delivery|dlvrd)$/.test(value)) return 'delivered';
  if (/^(sent|submitted|accepted|queued|success)$/.test(value)) return 'sent';
  if (/fail|reject|undeliver|error|expired|blocked/.test(value)) return 'failed';
  if (/^(received|inbound|incoming)$/.test(value)) return 'received';
  return null;
}

/** The status a message moves to after a report, or null to keep it as it is. Pure. */
export function nextStatus(current, reported) {
  if (!reported || reported === current) return null;
  if (reported === 'failed') return (RANK[current] ?? 0) >= RANK.delivered ? null : 'failed';
  if (current === 'failed') return null;
  return (RANK[reported] ?? -1) > (RANK[current] ?? -1) ? reported : null;
}

const pick = (obj, keys) => {
  for (const key of keys) {
    const value = obj?.[key];
    if (value != null && String(typeof value === 'object' ? JSON.stringify(value) : value).trim() !== '') return value;
  }
  return null;
};

const textOf = (value) => {
  if (value == null) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'object') return value.text ?? value.body ?? value.caption ?? value.title ?? null;
  return String(value);
};

/**
 * One MSG91 webhook call as events: `[{ direction, number, status, requestId, text, template, reason, at }]`.
 * MSG91's Webhook (New) lets each account choose its fields, and its sample names differ by channel, so
 * every name we have seen is read; anything unrecognised is kept as the raw report. Pure.
 */
export function readWebhook(body) {
  const items = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : Array.isArray(body?.events) ? body.events : [body];
  return items
    .filter((item) => item && typeof item === 'object')
    .map((item) => {
      const directionRaw = pick(item, ['direction', 'messageDirection']);
      const status = readStatus(pick(item, ['status', 'eventName', 'event', 'deliveryStatus', 'report_status', 'messageStatus']));
      const direction =
        String(directionRaw) === '0' || /^in/i.test(String(directionRaw ?? '')) || status === 'received' ? 'inbound' : 'outbound';
      const number = toMsisdn(pick(item, direction === 'inbound' ? ['customerNumber', 'customer_number', 'from', 'sender', 'mobile', 'number', 'waId'] : ['customerNumber', 'customer_number', 'to', 'recipient', 'mobile', 'number', 'waId']));
      return {
        direction,
        number,
        status: direction === 'inbound' ? 'received' : status,
        requestId: pick(item, ['requestId', 'request_id', 'requestID', 'uuid', 'messageId', 'message_id']),
        text: textOf(pick(item, ['text', 'content', 'message', 'body', 'messageBody'])),
        template: pick(item, ['templateName', 'template_name', 'template']),
        reason: textOf(pick(item, ['reason', 'failureReason', 'failure_reason', 'errorMessage', 'error', 'description'])),
        at: pick(item, ['timestamp', 'ts', 'deliveryTime', 'receivedAt', 'sentAt', 'createdAt']),
      };
    });
}
