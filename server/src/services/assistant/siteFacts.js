import * as cheerio from 'cheerio';
import { jobStore } from '../../store/index.js';
import { httpGet } from '../crawler/httpClient.js';
import { registrableDomain } from '../gsc/metrics.js';

/**
 * Facts the business already states on its own website (email, phone, licence or registration number,
 * company number), found by code so a person only has to confirm them.
 *
 * Asked "what is your licence number?" with an example of "CB 123/45", the person pointed out that the
 * number is on the website. These are read with exact patterns, never by a model, so a value is always one
 * the site really shows, with the page it came from. Nothing is saved: each one is offered to the person to
 * confirm or correct, and becomes a verified fact only when they do.
 */

const squash = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

const PATTERNS = [
  {
    key: 'email',
    label: 'Email',
    find: (text) => [...text.matchAll(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g)].map((match) => match[0]).filter((value) => !/\.(png|jpe?g|gif|svg|webp)$/i.test(value) && !/example\.|sentry|wixpress/i.test(value)),
  },
  {
    key: 'phone',
    label: 'Phone',
    // India (mobile, landline, 1800 toll-free), any number written with its country code (+44 20 7946 0958),
    // and the North American (415) 555-0123 form: patterns only, so a site anywhere is read the same way
    find: (text) =>
      [
        ...text.matchAll(/(?:\+91[\s-]?|0)?(?:[6-9]\d{4}[\s-]?\d{5}|1800[\s-]?\d{3}[\s-]?\d{3,4}|[2-9]\d{1,3}[\s-]\d{6,8})\b/g),
        ...text.matchAll(/\+(?!91)\d{1,3}[\s.-]?\(?\d{1,4}\)?(?:[\s.-]?\d{2,4}){2,4}\b/g),
        ...text.matchAll(/\(\d{3}\)\s?\d{3}[\s.-]\d{4}\b/g),
      ]
        .map((match) => squash(match[0]))
        .filter((value) => value.replace(/\D/g, '').length >= 10 && value.replace(/\D/g, '').length <= 15),
  },
  {
    key: 'licence-number',
    label: 'Licence / registration number',
    // "IRDAI Licence No. 1135", "Registration No: CA0123", "Licence Code: DB 123/45": the number after the word
    find: (text) =>
      [...text.matchAll(/\b(?:licen[cs]e|registration|regn\.?|reg\.?)\s*(?:no\.?|number|code|#)?\s*[:.\-–]?\s*([A-Z]{0,4}[\s-]?\d[\dA-Z/.-]{1,14})/gi)]
        .map((match) => squash(match[1]).replace(/[.,;:]+$/, ''))
        .filter((value) => /\d{2,}/.test(value) && !/^(19|20)\d{2}$/.test(value)),
  },
  {
    key: 'cin',
    label: 'Company number (CIN)',
    find: (text) => [...text.matchAll(/\b[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}\b/g)].map((match) => match[0]),
  },
];

/**
 * Every fact the texts state, the most frequent value first per kind (a footer repeats on every page, so
 * the business's own number outnumbers one quoted in an article). Pure.
 *
 * @param {{ url: string, text: string }[]} pages
 * @returns {{ key, label, value, url, count }[]}
 */
export function findFacts(pages) {
  const out = [];
  for (const pattern of PATTERNS) {
    const seen = new Map();
    for (const page of pages) {
      for (const value of new Set(pattern.find(String(page.text ?? '')))) {
        const entry = seen.get(value) ?? { value, url: page.url, count: 0 };
        entry.count += 1;
        seen.set(value, entry);
      }
    }
    const ranked = [...seen.values()].sort((a, b) => b.count - a.count);
    // One per kind is what Brand → Facts holds; a second email or phone is rarely the business's own
    if (ranked[0]) out.push({ key: pattern.key, label: pattern.label, ...ranked[0] });
  }
  return out;
}

/** The whole visible text of a live page, footer included (the crawler keeps only the main content). */
async function liveText(url) {
  try {
    const response = await httpGet(url, { accept: 'text/html' });
    if (!response?.body) return null;
    const $ = cheerio.load(response.body);
    $('script, style, noscript, template, svg').remove();
    return { url: response.finalUrl ?? url, text: squash($('body').text()) };
  } catch {
    return null;
  }
}

/**
 * The texts to read: the site's own crawled pages, plus the live home page of the site and of the brand's
 * main domain (a site on new.example.com is usually the brand at example.com), whole, footer included.
 */
export async function siteTexts(site) {
  const pages = [];
  const latest = (await jobStore.history(site.id, 30).catch(() => [])).at(-1);
  if (latest) {
    const job = await jobStore.get(latest.jobId).catch(() => null);
    for (const page of (job?.pages ?? []).filter((entry) => !entry.error).slice(0, 80)) pages.push({ url: page.finalUrl || page.url, text: page.content?.text ?? '' });
  }
  const homes = [...new Set([`https://${site.domain}/`, `https://${registrableDomain(site.domain)}/`])];
  for (const home of homes) {
    const live = await liveText(home);
    if (live) pages.push(live);
  }
  return pages;
}

/** Facts the site states that Brand → Facts does not hold yet (by key, or by the same value). */
export async function factsToConfirm(site, facts = []) {
  const have = new Set(facts.filter((fact) => fact.verifiedAt).map((fact) => fact.key));
  const values = facts.map((fact) => String(fact.value ?? '').replace(/\W/g, '').toLowerCase()).join(' ');
  return findFacts(await siteTexts(site)).filter((fact) => !have.has(fact.key) && !values.includes(fact.value.replace(/\W/g, '').toLowerCase()));
}
