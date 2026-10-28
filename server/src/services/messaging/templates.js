import { registrableDomain } from '../gsc/metrics.js';

/**
 * The template studio's rules, all pure: what Meta accepts in a WhatsApp template, what DLT accepts in an
 * SMS template, and the request MSG91 wants to submit a WhatsApp one. The model drafts the words; whether
 * a template can be submitted is decided here, before Meta or an operator says no.
 */

export const CHANNELS = ['whatsapp', 'sms'];
/** Authentication templates are OTPs, which stay in the OTP flow they already have. */
export const WHATSAPP_CATEGORIES = ['UTILITY', 'MARKETING'];
export const LIMITS = { name: 512, body: 1024, header: 60, footer: 60, buttonText: 25, buttons: 3, smsVariable: 30, smsLength: 459 };

const NAME = /^[a-z0-9_]{1,512}$/;
const WA_VARIABLE = /\{\{\s*(\d+)\s*\}\}/g;
// A DLT variable: {#var#}, or a tagged one as portals now ask ({#alp#} alphanumeric, {#num#}, {#url#}, {#cbn#}…)
const SMS_VARIABLE = /\{#[a-z]{2,20}#\}/gi;
const URL_PATTERN = /\bhttps?:\/\/[^\s,]+|\bwww\.[^\s,]+/gi;
const PHONE_PATTERN = /(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{9}(?!\d)|(?<!\d)1800[\s-]?\d{3}[\s-]?\d{3,4}(?!\d)|(?<!\d)0\d{2,4}[\s-]?\d{6,8}(?!\d)/g;

/** Words that make Meta treat a template as Marketing (it then costs more and has its own caps). */
const PROMOTIONAL = /\b(offer|discount|\d+\s*%\s*off|sale|free|cashback|limited\s+time|hurry|buy\s+now|deal|coupon|promo|save\s+(up\s+to|₹|rs)|best\s+price|lowest\s+price|exclusive)\b/i;

/** A template name as Meta wants it: lower-case letters, digits and underscores. Pure. */
export function toTemplateName(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
}

const numbersIn = (text) => [...String(text ?? '').matchAll(WA_VARIABLE)].map((match) => Number(match[1]));

/** The variables a WhatsApp body uses, in order of first appearance. Pure. */
export const whatsappVariables = (body) => [...new Set(numbersIn(body))];

/**
 * The DLT text as MSG91 wants it: each DLT variable, in order, as ##var1##, ##var2##…, every other character
 * kept (MSG91 matches it against DLT character for character). Pure.
 */
export function toMsg91SmsText(body) {
  let n = 0;
  return String(body ?? '').replace(SMS_VARIABLE, () => `##var${(n += 1)}##`);
}

/** NORMAL for plain English, UNICODE for anything else (Hindi, emoji, curly quotes). Pure. */
export const smsTypeOf = (text) => (/[^\x20-\x7E\n₹]/.test(String(text ?? '').replace(SMS_VARIABLE, '')) ? 'UNICODE' : 'NORMAL');

/** How many DLT variables ({#var#}, {#alp#}…) an SMS template has. Pure. */
export const smsVariableCount = (text) => (String(text ?? '').match(SMS_VARIABLE) ?? []).length;

const digitsOf = (number) => String(number ?? '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
const hostOf = (link) => {
  try {
    return new URL(/^https?:/i.test(link) ? link : `https://${link}`).hostname.toLowerCase();
  } catch {
    return null;
  }
};

const issue = (code, level, words) => ({ code, level, words });

const compact = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * Does the text name the brand? `brandName` may be one name or several (the site's name and its domain's
 * label): "TommyAndFurry" counts for a site named "TommyAndFurry Insurance" on tommyandfurry.com. Spaces and
 * case are ignored. Pure.
 */
export function namesBrand(text, brandName) {
  const names = (Array.isArray(brandName) ? brandName : [brandName]).map(compact).filter((name) => name.length >= 3);
  if (!names.length) return true;
  const body = compact(text);
  return names.some((name) => body.includes(name));
}

const brandLabel = (brandName) => (Array.isArray(brandName) ? brandName.filter(Boolean)[0] : brandName);

/**
 * What code finds in a WhatsApp template before it is submitted: `[{ code, level, words }]`, `level` 'block'
 * (Meta would refuse it, or it breaks the app) or 'warn'. `siteDomain` is where URL buttons may point. Pure.
 */
export function checkWhatsappTemplate(template, { siteDomain = '', brandName = '' } = {}) {
  const out = [];
  const name = String(template.name ?? '');
  const body = String(template.body ?? '').trim();
  const category = String(template.category ?? '').toUpperCase();
  if (!NAME.test(name)) out.push(issue('name', 'block', 'The name is lower-case letters, numbers and underscores only (e.g. renewal_reminder).'));
  if (!WHATSAPP_CATEGORIES.includes(category)) out.push(issue('category', 'block', 'The category is Utility or Marketing.'));
  if (!body) out.push(issue('body', 'block', 'The message is empty.'));
  if (body.length > LIMITS.body) out.push(issue('body-length', 'block', `The message is ${body.length} characters; WhatsApp allows ${LIMITS.body}.`));

  const numbers = numbersIn(body);
  const distinct = whatsappVariables(body);
  const expected = distinct.map((_, index) => index + 1);
  if (distinct.length && [...distinct].sort((a, b) => a - b).join() !== expected.join()) {
    out.push(issue('variable-order', 'block', `Variables must be numbered {{1}}, {{2}}… with none skipped; this uses ${distinct.map((n) => `{{${n}}}`).join(', ')}.`));
  }
  if (numbers.length !== distinct.length) out.push(issue('variable-repeat', 'warn', 'A variable is used twice; Meta allows it, but each is filled with the same value.'));
  if (/^\{\{\s*\d+\s*\}\}/.test(body) || /\{\{\s*\d+\s*\}\}[.!?\s]*$/.test(body)) out.push(issue('variable-edge', 'block', 'The message cannot start or end with a variable (Meta refuses it): put words before and after.'));
  if (/\}\}\s*\{\{/.test(body)) out.push(issue('variable-adjacent', 'block', 'Two variables side by side are refused: put words between them.'));
  const words = body.replace(WA_VARIABLE, ' ').split(/\s+/).filter(Boolean).length;
  if (distinct.length && words < distinct.length * 3) out.push(issue('variable-density', 'block', 'Too many variables for the words around them: Meta refuses templates that are mostly variables.'));

  const samples = template.samples ?? [];
  for (const n of distinct) {
    if (!String(samples[n - 1] ?? '').trim()) out.push(issue('sample', 'block', `Give a sample value for {{${n}}}: Meta reviews the template with them.`));
  }
  if (/\n{3,}/.test(body)) out.push(issue('blank-lines', 'warn', 'More than one blank line in a row: WhatsApp collapses them.'));
  if (template.header && String(template.header).length > LIMITS.header) out.push(issue('header-length', 'block', `The header is over ${LIMITS.header} characters.`));
  if (template.header && /\{\{\s*\d+\s*\}\}/.test(String(template.header))) out.push(issue('header-variable', 'block', 'The studio keeps headers without variables.'));
  if (template.footer && String(template.footer).length > LIMITS.footer) out.push(issue('footer-length', 'block', `The footer is over ${LIMITS.footer} characters.`));

  const buttons = template.buttons ?? [];
  if (buttons.length > LIMITS.buttons) out.push(issue('buttons', 'block', `At most ${LIMITS.buttons} buttons here.`));
  const own = registrableDomain(siteDomain || '');
  for (const button of buttons) {
    if (!String(button.text ?? '').trim() || String(button.text).length > LIMITS.buttonText) out.push(issue('button-text', 'block', `A button's text is 1 to ${LIMITS.buttonText} characters.`));
    if (button.type === 'URL') {
      const host = hostOf(button.url);
      if (!host || !/^https:\/\//i.test(String(button.url ?? ''))) out.push(issue('button-url', 'block', 'A link button needs a full https:// address.'));
      else if (own && registrableDomain(host) !== own) out.push(issue('button-domain', 'warn', `The link button goes outside the brand's website (${host}).`));
    }
    if (button.type === 'PHONE_NUMBER' && !/^(\+\d{11,15}|\d{12,15})$/.test(String(button.phone ?? '').replace(/[\s-]/g, ''))) out.push(issue('button-phone', 'block', 'A call button needs a phone number with its country code (e.g. +918470067555).'));
  }

  if (category === 'UTILITY' && PROMOTIONAL.test(`${body} ${template.footer ?? ''}`)) {
    out.push(issue('promotional', 'warn', 'Promotional words in a Utility template: Meta will likely change it to Marketing, which costs more per message.'));
  }
  if (!namesBrand(`${body} ${template.footer ?? ''} ${template.header ?? ''}`, brandName)) {
    out.push(issue('brand', 'warn', `The brand's name (${brandLabel(brandName)}) is not in the template: people trust a message that says who it is from.`));
  }
  return out;
}

/**
 * What code finds in an SMS (DLT) template: placeholders, length, the brand's name, and every link and number
 * in the text against the CTA whitelist (DLT blocks a message with a link or number not whitelisted). Pure.
 */
export function checkSmsTemplate(template, { brandName = '', ctaUrls = [], ctaNumbers = [] } = {}) {
  const out = [];
  const name = String(template.name ?? '');
  const text = String(template.body ?? '').trim();
  if (!NAME.test(name)) out.push(issue('name', 'block', 'The name is lower-case letters, numbers and underscores only.'));
  if (!text) return [...out, issue('body', 'block', 'The text is empty.')];
  if (/\{\{\s*\d+\s*\}\}/.test(text)) out.push(issue('placeholder', 'block', 'DLT placeholders are written {#var#} (or the tag your portal shows, like {#alp#}), not {{1}}.'));
  const count = smsVariableCount(text);
  const fixed = text.replace(SMS_VARIABLE, '').length;
  if (fixed + count * LIMITS.smsVariable > LIMITS.smsLength) out.push(issue('length', 'warn', `Up to ${fixed + count * LIMITS.smsVariable} characters once filled: over 3 SMS parts.`));
  else if (fixed + count * 15 > 160) out.push(issue('parts', 'warn', 'Likely over 160 characters once filled, so charged as 2 SMS.'));
  if (/\{#[a-z]{2,20}#\}\s*\{#[a-z]{2,20}#\}/i.test(text)) out.push(issue('variable-adjacent', 'block', 'Two variables side by side are refused: put words between them.'));
  if (!namesBrand(text, brandName)) out.push(issue('brand', 'block', `DLT requires the brand's name in the text (${brandLabel(brandName)}).`));
  if (/[^\x20-\x7E\n₹]/.test(text)) out.push(issue('unicode', 'warn', 'Characters outside plain English (Hindi, emoji, curly quotes) make it a Unicode SMS: 70 characters a part instead of 160.'));

  const allowedHosts = ctaUrls.map((url) => String(url).trim().toLowerCase().replace(/\/+$/, ''));
  for (const link of text.match(URL_PATTERN) ?? []) {
    const clean = link.replace(/[.)]+$/, '').toLowerCase().replace(/\/+$/, '');
    if (!allowedHosts.some((allowed) => clean === allowed || clean.startsWith(`${allowed}/`))) {
      out.push(issue('cta-url', 'block', `The link ${link} is not on your CTA whitelist (Messaging → Settings): DLT blocks it. Whitelist it on the DLT portal first, exactly as written.`));
    }
  }
  const allowedNumbers = ctaNumbers.map(digitsOf);
  for (const number of text.match(PHONE_PATTERN) ?? []) {
    if (!allowedNumbers.includes(digitsOf(number))) out.push(issue('cta-number', 'block', `The number ${number} is not on your CTA whitelist (Messaging → Settings): DLT blocks it.`));
  }
  return out;
}

export const blocked = (checks = []) => checks.some((check) => check.level === 'block');

/** The MSG91 body that submits a WhatsApp template for Meta's review. Pure. */
export function whatsappTemplateRequest(template, { integratedNumber }) {
  const components = [];
  if (template.header) components.push({ type: 'HEADER', format: 'TEXT', text: String(template.header), example: { header_text: [String(template.header)] } });
  const variables = whatsappVariables(template.body);
  components.push({
    type: 'BODY',
    text: String(template.body).trim(),
    ...(variables.length ? { example: { body_text: [variables.map((n) => String(template.samples?.[n - 1] ?? ''))] } } : {}),
  });
  if (template.footer) components.push({ type: 'FOOTER', text: String(template.footer) });
  const buttons = (template.buttons ?? []).map((button) =>
    button.type === 'URL'
      ? { type: 'URL', text: button.text, url: button.url }
      : button.type === 'PHONE_NUMBER'
        ? { type: 'PHONE_NUMBER', text: button.text, phone_number: String(button.phone).replace(/[\s-]/g, '') }
        : { type: 'QUICK_REPLY', text: button.text },
  );
  if (buttons.length) components.push({ type: 'BUTTONS', buttons });
  return {
    integrated_number: String(integratedNumber),
    template_name: template.name,
    language: template.language || 'en',
    category: template.category === 'MARKETING' ? 'MARKETING' : 'UTILITY',
    button_url: buttons.some((button) => button.type === 'URL'),
    components,
  };
}

/** MSG91's template status as one of ours. Pure. */
export function readTemplateStatus(raw) {
  const value = String(raw ?? '').toUpperCase();
  if (value === 'APPROVED' || value === 'ACTIVE') return 'approved';
  if (value === 'REJECTED') return 'rejected';
  if (value === 'PAUSED' || value === 'DISABLED') return 'paused';
  if (value === 'PENDING' || value === 'IN_APPEAL' || value === 'SUBMITTED') return 'submitted';
  return null;
}

/** A DLT template ID: 19 digits, as SmartPing and the other portals show it. Pure. */
export const isDltTemplateId = (value) => /^\d{19}$/.test(String(value ?? '').trim());
