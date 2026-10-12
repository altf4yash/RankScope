import { competitorStore } from '../../../store/competitorStore.js';
import { generateJson, isProviderConfigured } from '../../ai/aiClient.js';
import { registrableDomain } from '../../gsc/metrics.js';
import { readTarget } from '../backlinks/page.js';
import { domainOf } from '../links/shape.js';

/**
 * Conversations worth joining (M10, Comment Drafter): recent public discussions where the brand's
 * audience talks about its topics (Reddit threads, Quora questions, LinkedIn posts, forums, blogs with
 * open comments), found by grounded search. Each page is opened where it lets our crawler in; many social
 * pages do not, and keep the title the search gave.
 */

const MAX = 12;
const SCHEMA = {
  type: 'object',
  properties: {
    discussions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          url: { type: 'string', description: 'The exact URL of the thread, question or post' },
          where: { type: 'string', description: 'Reddit, Quora, LinkedIn, a forum, a blog…' },
          summary: { type: 'string', description: 'What is being asked or discussed, in one line' },
        },
        required: ['title', 'url', 'where', 'summary'],
      },
    },
  },
  required: ['discussions'],
};

/** @returns {Promise<{ targets: object[], note: string|null, costUsd: number|null }>} */
export async function findDiscussions(site, { topic, country, audience }) {
  if (!isProviderConfigured('perplexity')) return { targets: [], note: 'Finding conversations needs a Perplexity key (Settings → AI). Paste a post to comment on instead.', costUsd: null };
  try {
    const generated = await generateJson({
      label: 'marketing:tool:comment-discussions',
      provider: 'perplexity',
      system: 'You find public conversations a business could usefully join. Use live web search. Only real pages from the last 60 days that accept comments or answers.',
      prompt: [
        `Topic: ${topic || 'the business’s field'}. Country: ${country || 'India'}. Audience: ${audience || 'its customers'}.`,
        'List up to 15 recent public discussions where these people ask about or discuss the topic: Reddit threads, Quora questions, LinkedIn posts, community forums, and blog posts or articles with open comments. Not the business’s own pages, not competitors’ sales pages.',
        'For each: the title, the exact URL, where it is, and what is being asked in one line.',
      ].join('\n'),
      schema: SCHEMA,
      spend: { siteId: site.id, feature: 'tool' },
    });
    const own = registrableDomain(domainOf(site.domain) ?? site.domain);
    // A tracked competitor's own page, or a post on its LinkedIn page, is not a conversation to join as this brand
    const rivals = (await competitorStore.list(site.id).catch(() => [])).filter((row) => row.kind === 'competitor' && row.status === 'tracked').map((row) => registrableDomain(row.domain));
    const brandWord = (domain) => domain.split('.')[0].replace(/[^a-z0-9]/g, '');
    const isRival = (url) => {
      const host = registrableDomain(domainOf(url));
      const path = String(url).toLowerCase().replace(/[^a-z0-9/]/g, '');
      return rivals.some((rival) => rival === host || (brandWord(rival).length >= 5 && /linkedin\.com/.test(host) && path.includes(brandWord(rival))));
    };
    const seen = new Set();
    const rows = (generated.data?.discussions ?? [])
      .filter((row) => /^https?:\/\//i.test(String(row?.url ?? '')) && domainOf(row.url) && registrableDomain(domainOf(row.url)) !== own && !isRival(row.url))
      .filter((row) => !seen.has(row.url) && seen.add(row.url))
      .slice(0, MAX);
    const reads = await Promise.all(rows.map((row) => readTarget(row.url, { domain: own, brand: site.name })));
    const targets = rows
      .map((row, index) => ({ row, read: reads[index] }))
      // Gone is dropped; a page that will not let our crawler in (most social sites) keeps the search's title
      .filter(({ read }) => read.readable || !(read.status === 404 || read.status === 410))
      .map(({ row, read }, index) => ({
        id: `t${index + 1}`,
        title: String(read.title || row.title).trim().slice(0, 200),
        url: read.finalUrl ?? row.url,
        where: String(row.where ?? '').trim().slice(0, 40) || domainOf(row.url),
        summary: String(row.summary ?? '').trim().slice(0, 300),
        snippet: read.snippet ?? null,
      }));
    return { targets, note: targets.length ? null : 'No recent conversations found for this topic.', costUsd: generated.usage?.cost?.total_cost ?? null };
  } catch (err) {
    return { targets: [], note: `The search did not answer (${String(err.message).slice(0, 120)}).`, costUsd: null };
  }
}
