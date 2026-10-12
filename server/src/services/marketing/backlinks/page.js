import * as cheerio from 'cheerio';
import { httpGet } from '../../crawler/httpClient.js';
import { registrableDomain } from '../../gsc/metrics.js';
import { domainOf, findLinks } from '../links/shape.js';

/**
 * Reads an outreach target the way a person would before writing to it: what the page is about, who to
 * write to (an email on the page, else on its contact page), where its guidelines are, and whether it
 * already links to us. Never throws: a page that will not open is a result ("open it in a browser").
 */

const TIMEOUT_MS = 8000;
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;
// Not a person to write to: images named like emails, tracking addresses, placeholders
const NOT_A_CONTACT = /\.(png|jpe?g|gif|webp|svg|css|js)$|@\dx|example\.|sentry|wixpress|noreply|no-reply|donotreply|domain\.com|email\.com|yourname|u00|^(abc|xyz|test|your|name|user|someone|john|jane)@/i;
// Customer-service inboxes answer policyholders, not editors: kept, but after everything else
const SERVICE_INBOX = /claim|care|support|service|grievance|complain|nri|helpdesk|customer|billing|renewal/;
// Addresses that reach an editor or the business, best first
const ROLE_ORDER = [/editor|editorial|content|contribut|guest|pitch/, /press|media|pr@|news/, /partner|outreach|collab|marketing/, /hello|info|contact|team|support|admin/];
const CONTACT_PAGE = /contact|get-in-touch|reach-us|about-us/i;
const GUIDELINES_PAGE = /write-for-us|write for us|guest[- ]?post|contribut|submission|submit-|pitch|become-a-contributor|guidelines/i;

const clip = (text, max) => {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};

// Real endings longer than two letters (every two-letter ending is a country). Text glued after an address
// ("...@timesinternet.in" then "the") makes a fake ending: it is cut back to the real one it starts with.
const LONG_TLDS = new Set(['com', 'net', 'org', 'edu', 'gov', 'mil', 'int', 'info', 'biz', 'name', 'pro', 'app', 'dev', 'xyz', 'online', 'site', 'store', 'tech', 'shop', 'blog', 'agency', 'media', 'news', 'group', 'global', 'world', 'email', 'cloud', 'digital', 'solutions', 'services', 'company', 'insurance', 'finance', 'health', 'care', 'life', 'live', 'today', 'club', 'art', 'design', 'studio', 'page', 'inc', 'ltd', 'llc', 'asia', 'network', 'systems', 'consulting', 'legal', 'law', 'vet', 'pet', 'pets', 'money', 'bank', 'capital', 'fund', 'travel', 'tours', 'academy', 'school', 'university', 'foundation', 'org']);

const RECOVER = ['com', 'net', 'org', 'gov', 'edu', 'info', 'biz'];

/** The address with a real ending. Pure. */
export function realEmail(email) {
  const at = email.lastIndexOf('@');
  const host = email.slice(at + 1);
  const dot = host.lastIndexOf('.');
  const tld = host.slice(dot + 1);
  if (tld.length === 2 || LONG_TLDS.has(tld)) return email;
  // Cut back to a common ending the fake one starts with ("comcontact" → "com"), else its first two
  // letters, a country ("inthe" → "in"); a rare real ending like "int" is never the guess
  const head = RECOVER.find((ending) => tld.startsWith(ending)) ?? tld.slice(0, 2);
  return `${email.slice(0, at + 1)}${host.slice(0, dot + 1)}${head}`;
}

/** Emails worth writing to, best first: the page's own domain and an editorial role ahead of the rest. Pure. */
export function rankEmails(emails, pageUrl) {
  const home = registrableDomain(domainOf(pageUrl) ?? '') ?? '';
  const score = (email) => {
    const [local, host] = email.split('@');
    const role = ROLE_ORDER.findIndex((pattern) => pattern.test(`${local}@`));
    return (home && registrableDomain(host) === home ? 0 : 10) + (role === -1 ? 5 : role) + (SERVICE_INBOX.test(local) ? 8 : 0);
  };
  return [...new Set(emails.map((email) => email.toLowerCase().replace(/^mailto:/, '').replace(/[\u200b-\u200f\u2060\ufeff]/g, '').split('?')[0].trim()))]
    .map((email) => (/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(email) ? realEmail(email) : null))
    .filter((email) => email && !NOT_A_CONTACT.test(email))
    .sort((a, b) => score(a) - score(b))
    .slice(0, 3);
}

/** What a page says about itself and who to contact. Pure. */
export function contactsFrom(html, pageUrl) {
  const $ = cheerio.load(String(html ?? ''));
  const resolve = (href) => {
    try {
      const url = new URL(href, pageUrl);
      return /^https?:$/.test(url.protocol) ? url.href : null;
    } catch {
      return null;
    }
  };
  const mailtos = $('a[href^="mailto:"]')
    .map((_, element) => $(element).attr('href'))
    .get();
  $('script, style, noscript').remove();
  const text = ($('main').text() || $('article').text() || $('body').text()).replace(/\s+/g, ' ');
  const emails = rankEmails([...mailtos, ...(text.match(EMAIL) ?? [])], pageUrl);

  let contactUrl = null;
  let guidelinesUrl = null;
  const home = registrableDomain(domainOf(pageUrl) ?? '');
  $('a[href]').each((_, element) => {
    const href = resolve($(element).attr('href'));
    if (!href || registrableDomain(domainOf(href) ?? '') !== home) return;
    const words = `${$(element).text()} ${href}`;
    if (!guidelinesUrl && GUIDELINES_PAGE.test(words)) guidelinesUrl = href;
    if (!contactUrl && CONTACT_PAGE.test(words)) contactUrl = href;
  });
  if (GUIDELINES_PAGE.test(pageUrl)) guidelinesUrl = pageUrl;

  return {
    title: clip($('meta[property="og:title"]').attr('content') || $('title').first().text() || $('h1').first().text(), 160) || null,
    description: clip($('meta[name="description"]').attr('content') || $('meta[property="og:description"]').attr('content'), 300) || null,
    snippet: clip(text, 400) || null,
    emails,
    contactUrl,
    guidelinesUrl,
  };
}

/** Opens a target (and, when it shows no email, its contact page). */
export async function readTarget(url, { domain, brand }) {
  try {
    const response = await httpGet(url, { accept: 'text/html', timeoutMs: TIMEOUT_MS });
    if (!response.ok) return { readable: false, status: response.status, emails: [] };
    const page = contactsFrom(response.body, response.finalUrl);
    const links = findLinks(response.body, response.finalUrl, { domain, brand });
    if (!page.emails.length && page.contactUrl && page.contactUrl !== response.finalUrl) {
      try {
        const contact = await httpGet(page.contactUrl, { accept: 'text/html', timeoutMs: TIMEOUT_MS });
        if (contact.ok) page.emails = contactsFrom(contact.body, contact.finalUrl).emails;
      } catch {
        // The contact page link stays; the person opens it
      }
    }
    return { readable: true, status: response.status, finalUrl: response.finalUrl, ...page, linksHere: Boolean(links.found), linkType: links.found ? links.linkType : null, mentions: Boolean(links.mention) };
  } catch {
    return { readable: false, status: null, emails: [] };
  }
}
