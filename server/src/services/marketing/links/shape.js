import * as cheerio from 'cheerio';

/**
 * The link tracker, as pure functions: what a link record may hold, and what a fetched page says about
 * links to the site. No I/O; `links/index.js` stores and fetches.
 */

export const LINK_STATUSES = ['todo', 'submitted', 'live', 'rejected'];
export const LINK_KINDS = ['check', 'dofollow', 'nofollow', 'none'];
export const LINK_TYPES = [
  'Directory',
  'Press release',
  'News coverage',
  'Guest article',
  'Partner page',
  'Association',
  'Award',
  'Podcast',
  'Journalist request',
  'Social profile',
  'Community',
  'Resource page',
  'Unlinked mention',
  'AI-cited source',
  'Original research',
  'Other',
];

const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** "https://www.JustDial.com/path" → "justdial.com"; anything that is not a domain → null. Pure. */
export function domainOf(value) {
  let text = String(value ?? '').trim().toLowerCase();
  if (!text) return null;
  text = text.replace(/^[a-z]+:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/^www\./, '');
  return DOMAIN.test(text) ? text : null;
}

/** A type the tracker knows, matched loosely ("guest post" → "Guest article"). Pure. */
export function linkType(value) {
  const text = String(value ?? '').toLowerCase().trim();
  if (!text) return 'Other';
  const exact = LINK_TYPES.find((type) => type.toLowerCase() === text);
  if (exact) return exact;
  if (/guest/.test(text)) return 'Guest article';
  if (/director|listing|local|business|startup|software|industry/.test(text)) return 'Directory';
  if (/press|wire/.test(text)) return 'Press release';
  if (/news|coverage|media|journalist(?! request)/.test(text)) return 'News coverage';
  if (/haro|journalist|request|query/.test(text)) return 'Journalist request';
  if (/partner|client|supplier/.test(text)) return 'Partner page';
  if (/associat|member/.test(text)) return 'Association';
  if (/award/.test(text)) return 'Award';
  if (/podcast|youtube show|show/.test(text)) return 'Podcast';
  if (/social|profile/.test(text)) return 'Social profile';
  if (/communit|quora|reddit|forum/.test(text)) return 'Community';
  if (/resource/.test(text)) return 'Resource page';
  if (/mention/.test(text)) return 'Unlinked mention';
  if (/\bai\b|cited|citation/.test(text)) return 'AI-cited source';
  if (/research|data|report/.test(text)) return 'Original research';
  return 'Other';
}

const clean = (value, max) => {
  const text = String(value ?? '').trim();
  return text ? text.slice(0, max) : null;
};

const URL_TEXT = /^https?:\/\/\S{3,990}$/i;

/**
 * Validates a link record from a person or a tool. Pure.
 *
 * @param {object} body
 * @param {{ partial?: boolean }} [options] a patch validates only what it carries
 * @returns {{ link: object } | { error: string }}
 */
export function parseLinkInput(body = {}, { partial = false, statusAsGiven = false } = {}) {
  const has = (key) => !partial || body[key] !== undefined;
  const link = {};
  if (has('siteName')) {
    link.siteName = clean(body.siteName, 190);
    if (!link.siteName) return { error: 'Name the site or directory.' };
  }
  if (has('siteUrl')) link.siteUrl = domainOf(body.siteUrl);
  if (has('type')) link.type = linkType(body.type);
  if (has('status')) {
    if (!LINK_STATUSES.includes(body.status ?? 'todo')) return { error: `Status is one of ${LINK_STATUSES.join(', ')}.` };
    link.status = body.status ?? 'todo';
  }
  if (has('url')) {
    const url = clean(body.url, 1000);
    if (url && !URL_TEXT.test(url)) return { error: 'The live URL must start with http:// or https://' };
    link.url = url;
  }
  if (has('target')) link.target = clean(body.target, 1000);
  if (has('linkType')) {
    if (!LINK_KINDS.includes(body.linkType ?? 'check')) return { error: `Link type is one of ${LINK_KINDS.join(', ')}.` };
    link.linkType = body.linkType ?? 'check';
  }
  if (has('notes')) link.notes = clean(body.notes, 4000);
  // Outreach: who to write to (a name, an email or a profile link) and when to follow up
  if (has('contact')) link.contact = clean(body.contact, 190);
  if (has('followUpAt')) {
    const date = clean(body.followUpAt, 10);
    if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)))) return { error: 'The follow-up date is a date like 2026-10-20.' };
    link.followUpAt = date;
  }
  // A live URL typed in means the link is up, unless the person said otherwise. A tool that adds an
  // article to ask for a link (an unlinked mention) gives the status it means (`statusAsGiven`)
  if (!partial && !statusAsGiven && link.url && (body.status === undefined || body.status === 'todo')) link.status = 'live';
  return { link };
}

const sameSite = (host, domain) => host === domain || host.endsWith(`.${domain}`);

/**
 * What a fetched page says about links to `domain` (and to `target`, when one is given). Pure.
 *
 * A link counts when its href resolves to the site's domain or a subdomain. `rel` with nofollow, ugc or
 * sponsored makes it nofollow (search engines treat all three as hints not to pass value). A page that
 * names the brand but does not link is reported as a mention, which is the "unlinked mention" a person
 * can ask to have linked.
 *
 * @returns {{ found: boolean, linkType: 'dofollow'|'nofollow'|'none', links: object[], toTarget: boolean, mention: boolean }}
 */
export function findLinks(html, pageUrl, { domain, target = null, brand = null }) {
  const $ = cheerio.load(String(html ?? ''));
  const links = [];
  $('a[href]').each((_, element) => {
    let href;
    try {
      href = new URL($(element).attr('href'), pageUrl);
    } catch {
      return;
    }
    if (!/^https?:$/.test(href.protocol)) return;
    const host = href.hostname.toLowerCase().replace(/^www\./, '');
    if (!sameSite(host, domain)) return;
    const rel = String($(element).attr('rel') ?? '').toLowerCase();
    links.push({
      href: href.toString(),
      text: $(element).text().replace(/\s+/g, ' ').trim().slice(0, 120),
      nofollow: /\b(nofollow|ugc|sponsored)\b/.test(rel),
    });
  });

  const targetUrl = target ? String(target).replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '').toLowerCase() : null;
  const toTarget = targetUrl ? links.some((link) => link.href.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '').toLowerCase().startsWith(targetUrl)) : false;
  const followed = links.some((link) => !link.nofollow);
  const text = $('body').text().toLowerCase();
  return {
    found: links.length > 0,
    linkType: !links.length ? 'none' : followed ? 'dofollow' : 'nofollow',
    links: links.slice(0, 10),
    toTarget,
    mention: !links.length && Boolean(brand) && text.includes(String(brand).toLowerCase()),
  };
}
