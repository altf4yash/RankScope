import { generateJson, isProviderConfigured } from '../../ai/aiClient.js';
import { registrableDomain } from '../../gsc/metrics.js';
import { readTarget } from '../backlinks/page.js';
import { domainOf } from '../links/shape.js';

/**
 * Press Release distribution (M10): the outlets that cover this story, found by grounded search with
 * each page opened for a contact, and the wire services, from a checked list. The release itself is the
 * tool's writing pass; this is where it goes.
 */

/** Wire and press-release services. Each `url` was opened live when added (Business Wire is slow to answer bots). */
export const WIRES = [
  { name: 'PR Newswire', url: 'https://www.prnewswire.com/', regions: ['*'], cost: 'Paid', note: 'Wide syndication; priced per release and region.' },
  { name: 'Business Wire', url: 'https://www.businesswire.com/', regions: ['*'], cost: 'Paid', note: 'Financial and business media; priced per release.' },
  { name: 'Business Wire India', url: 'https://www.businesswireindia.com/', regions: ['IN'], cost: 'Paid', note: 'Indian business and trade media.' },
  { name: 'EIN Presswire', url: 'https://www.einpresswire.com/', regions: ['*'], cost: 'Freemium', note: 'Low-cost distribution with industry feeds.' },
  { name: 'Newswire', url: 'https://www.newswire.com/', regions: ['US', '*'], cost: 'Paid', note: 'Plans include media targeting.' },
  { name: 'PRWeb', url: 'https://www.prweb.com/', regions: ['US', '*'], cost: 'Paid', note: 'Online visibility releases.' },
  { name: 'IssueWire', url: 'https://www.issuewire.com/', regions: ['*', 'IN'], cost: 'Freemium', note: 'Affordable, India-friendly.' },
  { name: 'openPR', url: 'https://www.openpr.com/', regions: ['*'], cost: 'Free', note: 'Free listing; little pickup on its own.' },
  { name: 'PR.com', url: 'https://www.pr.com/', regions: ['*'], cost: 'Freemium', note: 'Free basic release.' },
  { name: 'PRLog', url: 'https://www.prlog.org/', regions: ['*'], cost: 'Freemium', note: 'Free basic release.' },
];

const MAX_READS = 25;
const SPAMMY = /\b(buy|paid post|sponsored post|guest post(ing)? service|link insertion|seo (agency|service))\b/i;
const SCHEMA = {
  type: 'object',
  properties: {
    outlets: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          url: { type: 'string', description: 'The outlet’s contact, tips, newsroom or author page' },
          beat: { type: 'string', description: 'The section or beat that covers this kind of story' },
          why: { type: 'string' },
        },
        required: ['name', 'url', 'beat', 'why'],
      },
    },
  },
  required: ['outlets'],
};

export const wiresFor = (market) => WIRES.filter((wire) => wire.regions.includes('*') || wire.regions.includes(market));

/**
 * Outlets for this story with their contacts. Never throws: no search key, or no answer, is an empty list
 * with a note.
 */
export async function findOutlets(site, { news, kind, outlets, industry, country }) {
  if (!isProviderConfigured('perplexity')) return { outlets: [], note: 'Outlet search needs a Perplexity key (Settings → AI).', costUsd: null };
  const ask = (focus) =>
    generateJson({
      label: 'marketing:tool:pr-outlets',
      provider: 'perplexity',
      system: 'You find where a news story could be covered. Use live web search. Name only real outlets that exist today, with the page to contact them. Never invent journalist names or emails.',
      prompt: [`Story (${kind}): ${news}`, `Business: ${industry || 'a business'} in ${country || 'India'}. Target media: ${outlets}.`, `List up to 15 ${focus}.`, 'For each: the outlet, the exact URL of its contact, tips, newsroom or relevant author page, the section or beat, and one line on why it fits.'].join('\n'),
      schema: SCHEMA,
      spend: { siteId: site.id, feature: 'tool' },
    });
  const answers = await Promise.allSettled([ask(`news outlets and sections in ${country || 'the country'} that cover this kind of story`), ask(`trade and industry publications and newsletters for ${industry || 'this industry'}`)]);
  const ok = answers.filter((answer) => answer.status === 'fulfilled').map((answer) => answer.value);
  if (!ok.length) return { outlets: [], note: `Outlet search did not answer (${String(answers[0].reason?.message ?? '').slice(0, 120)}).`, costUsd: null };
  const own = registrableDomain(domainOf(site.domain) ?? site.domain);
  const seen = new Set();
  const candidates = ok
    .flatMap((answer) => answer.data?.outlets ?? [])
    .filter((row) => /^https?:\/\//i.test(String(row?.url ?? '')) && domainOf(row.url) && !SPAMMY.test(`${row.name} ${row.why}`))
    .filter((row) => {
      const root = registrableDomain(domainOf(row.url));
      if (!root || root === own || seen.has(root)) return false;
      seen.add(root);
      return true;
    })
    .slice(0, MAX_READS);
  const reads = [];
  for (let i = 0; i < candidates.length; i += 6) reads.push(...(await Promise.all(candidates.slice(i, i + 6).map((row) => readTarget(row.url, { domain: own, brand: site.name })))));
  const found = candidates
    .map((row, index) => ({ row, read: reads[index] }))
    // A page that is gone is not an outlet to pitch; a 403 is bot protection and stays
    .filter(({ read }) => read.readable || !(read.status === 404 || read.status === 410 || read.status >= 500))
    .map(({ row, read }) => ({
      name: String(row.name).trim().slice(0, 120),
      url: read.finalUrl ?? row.url,
      domain: domainOf(row.url),
      beat: String(row.beat ?? '').trim().slice(0, 120) || null,
      why: String(row.why ?? '').trim().slice(0, 200) || null,
      emails: read.emails ?? [],
      contactUrl: read.contactUrl ?? null,
      readable: read.readable,
    }))
    .sort((a, b) => Number(!a.emails.length) - Number(!b.emails.length));
  return { outlets: found, note: null, costUsd: ok.reduce((sum, answer) => sum + (answer.usage?.cost?.total_cost ?? 0), 0) || null };
}
