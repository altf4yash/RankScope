import { registrableDomain } from '../gsc/metrics.js';
import { newFigures, newNames } from '../marketing/quality/reach.js';

/**
 * The inbox's rules, all pure: what an incoming message asks for, whether WhatsApp's 24-hour window is
 * open, and what code finds in a reply before a person sends it. The model only writes the words of a
 * draft; who gets called back, whether a reply may go, and what it is checked for are decided here.
 */

/** WhatsApp lets a business answer in free text for 24 hours after the customer's last message. */
export const WINDOW_MS = 24 * 3600_000;
/** A chat reply should read like one; WhatsApp itself refuses text over 4,096 characters. */
export const REPLY_SOFT_CHARS = 1000;
export const REPLY_MAX_CHARS = 4096;

/** What the agent says when the knowledge has no answer: it promises a person, never a guess. */
export const DEFAULT_HOLDING_REPLY = 'Thank you for your message. I want to give you the right answer, so one of our advisors will reply here shortly.';

const CALLBACK = [
  /\b(please\s+)?(call|ring|phone)\s+(me|back|us)\b/i,
  /\bcall\s*back\b|\bcallback\b/i,
  /\bgive\s+(me\s+)?a\s+(call|ring)\b/i,
  /\bcall\s+(karo|kijiye|kariye|kar\s*do|karna|kare)\b/i,
  /\bphone\s+(karo|kijiye|kar\s*do)\b/i,
  /(कॉल|फोन|फ़ोन)\s*(करें|करो|कीजिए|कीजिये|कर\s*दो)/,
];
const HUMAN = [/\b(agent|executive|human|real\s+person|someone\s+real|customer\s+(care|support)|advisor|adviser)\b/i, /\btalk\s+to\s+(a\s+)?(person|someone|somebody)\b/i];
// A short message made only of these words ("ok thanks 🙏", "noted, thank you") needs no reply
const THANKS_WORDS = new Set('ok okay k okk thanks thank thx ty thanku you done great noted sure fine alright got it dhanyavad shukriya धन्यवाद ठीक है'.split(' '));
const isThanks = (said) => {
  const words = said.toLowerCase().replace(/[^\p{L}\p{M}\s]/gu, ' ').split(/\s+/).filter(Boolean);
  return words.length > 0 && words.length <= 5 && words.every((word) => THANKS_WORDS.has(word)) && !(words.length === 1 && words[0] === 'you');
};
const GREETING = /^(hi+|hello|hey|hii+|namaste|namaskar|good\s+(morning|afternoon|evening)|नमस्ते)[\s.!🙏👋]*$/iu;

/**
 * What an incoming message asks for: 'media' (no text), 'callback', 'human', 'thanks', 'greeting' or
 * 'question'. Opt-out words are read before this (rules.js `optChange`). Pure.
 */
export function readIntent(text) {
  const said = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!said) return 'media';
  if (CALLBACK.some((pattern) => pattern.test(said))) return 'callback';
  if (HUMAN.some((pattern) => pattern.test(said))) return 'human';
  if (isThanks(said)) return 'thanks';
  if (GREETING.test(said)) return 'greeting';
  return 'question';
}

const WHEN = [
  /\b\d{1,2}(:\d{2})?\s*(am|pm|baje)\b/i,
  /\b(after|before|around|at|by)\s+\d{1,2}(:\d{2})?\b/i,
  /\b(tomorrow|tonight|today|morning|afternoon|evening|night|weekend|later|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i,
  /\b(kal|parso|subah|shaam|sham|raat|dopahar|baad\s+mein)\b/i,
  /(कल|सुबह|शाम|रात|दोपहर|बाद\s*में|बजे)/,
];

/**
 * Does a "call me" name a time of its own ("after 5", "tomorrow morning", "kal shaam")? Then the agent does
 * not book the earliest slot: calling them at 3 pm when they said after 5 is worse than not calling. Pure.
 */
export const mentionsTime = (text) => WHEN.some((pattern) => pattern.test(String(text ?? '')));

/** Intents a reply is drafted for; a "thanks" or "ok" needs none. */
export const DRAFT_INTENTS = ['question', 'callback', 'human', 'greeting', 'media'];

/** Is WhatsApp's 24-hour window open? `{ open, closesAt, minutesLeft }`. Pure. */
export function windowState(lastInboundAt, now = new Date()) {
  const last = lastInboundAt ? new Date(lastInboundAt).getTime() : NaN;
  if (!Number.isFinite(last)) return { open: false, closesAt: null, minutesLeft: 0 };
  const closes = last + WINDOW_MS;
  const left = closes - new Date(now).getTime();
  return { open: left > 0, closesAt: new Date(closes).toISOString(), minutesLeft: Math.max(0, Math.floor(left / 60_000)) };
}

const URL_PATTERN = /\bhttps?:\/\/[^\s)]+|\bwww\.[^\s)]+/gi;
const hostOf = (link) => {
  try {
    return new URL(/^https?:/i.test(link) ? link : `https://${link}`).hostname.toLowerCase();
  } catch {
    return null;
  }
};

/** A reply that states money or a percentage carries the brand's required disclaimers. */
const MONEY = /₹|\brs\.?\s*\d|\binr\b|\d\s*%|\bpercent\b|\blakh\b|\bcrore\b/i;
export const statesMoney = (text) => MONEY.test(String(text ?? ''));

/**
 * The reply with the brand's required disclaimers appended verbatim when it states money or a percentage
 * and does not already carry them. Code adds them; the model is never trusted to. Pure.
 */
export function withDisclaimers(text, disclaimers = []) {
  const body = String(text ?? '').trim();
  const missing = (disclaimers ?? []).map((line) => String(line ?? '').trim()).filter((line) => line && !body.includes(line));
  if (!statesMoney(body) || !missing.length) return body;
  return `${body}\n\n${missing.join(' ')}`;
}

/**
 * What code finds in a reply before it goes: `[{ code, level, words }]`, `level` 'block' (it cannot go as
 * written) or 'warn' (a person must look before sending it). `allowed` is everything the reply may draw
 * on: the knowledge passages used, the brand digest and the conversation itself. Pure.
 */
export function checkReply(text, { allowed = '', compliance = {}, bannedTerms = [], siteDomain = '' } = {}) {
  const body = String(text ?? '').trim();
  const checks = [];
  if (!body) return [{ code: 'empty', level: 'block', words: 'The reply is empty.' }];
  if (body.length > REPLY_MAX_CHARS) checks.push({ code: 'too-long', level: 'block', words: `WhatsApp takes at most ${REPLY_MAX_CHARS} characters; this is ${body.length}.` });
  else if (body.length > REPLY_SOFT_CHARS) checks.push({ code: 'long', level: 'warn', words: `Long for a chat (${body.length} characters): a short answer reads better.` });

  const lower = body.toLowerCase();
  for (const claim of compliance.bannedClaims ?? []) {
    const phrase = String(claim ?? '').trim().toLowerCase();
    if (phrase.length >= 4 && lower.includes(phrase)) checks.push({ code: 'banned-claim', level: 'block', words: `Makes a claim the brand never makes: "${claim}".` });
  }
  for (const term of bannedTerms ?? []) {
    const word = String(term ?? '').trim().toLowerCase();
    if (word.length >= 3 && new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(body)) {
      checks.push({ code: 'banned-term', level: 'block', words: `Uses a banned term: "${term}".` });
    }
  }

  const figures = newFigures(allowed, body);
  if (figures.length) checks.push({ code: 'new-figure', level: 'warn', words: `A figure not in the knowledge or the conversation: ${figures.slice(0, 4).join(', ')}. Check it is right.` });
  const names = newNames(allowed, body, '');
  if (names.length) checks.push({ code: 'new-name', level: 'warn', words: `A name not in the knowledge: ${names.slice(0, 4).join(', ')}. Check it belongs here.` });

  const own = registrableDomain(siteDomain || '');
  const links = (body.match(URL_PATTERN) ?? []).filter((link) => {
    const host = hostOf(link);
    return host && own && registrableDomain(host) !== own;
  });
  if (links.length) checks.push({ code: 'outside-link', level: 'warn', words: `A link outside the brand's website: ${links.slice(0, 2).join(', ')}.` });

  if (statesMoney(body) && (compliance.disclaimers ?? []).some((line) => String(line ?? '').trim() && !body.includes(String(line).trim()))) {
    checks.push({ code: 'disclaimer', level: 'warn', words: 'States money or a percentage without the required disclaimer: it is added when the reply is sent.' });
  }
  return checks;
}

export const blocks = (checks = []) => checks.some((check) => check.level === 'block');
export const warns = (checks = []) => checks.some((check) => check.level === 'warn');

/** The conversation's last lines as the model reads them, oldest first, at most `limit`. Pure. */
export function conversationText(messages = [], limit = 12) {
  return messages
    .slice(-limit)
    .map((message) => {
      const who = message.direction === 'inbound' ? 'Customer' : 'Business';
      const words = message.body || (message.template ? `[template "${message.template}": ${(message.params ?? []).join(' | ')}]` : '[media]');
      return `${who}: ${String(words).replace(/\s+/g, ' ').slice(0, 600)}`;
    })
    .join('\n');
}

/** What the list shows of a message: one line, at most 140 characters. Pure. */
export function previewOf(message) {
  const words = message.body || (message.template ? `Template: ${message.template}` : message.direction === 'inbound' ? 'Sent a photo or file' : '');
  return String(words).replace(/\s+/g, ' ').trim().slice(0, 140);
}
