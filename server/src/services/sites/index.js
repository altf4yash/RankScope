import { HttpError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { normalizeInputUrl } from '../../utils/url.js';
import { assertPublicUrl } from '../../utils/ssrf.js';
import { generateJson, isAiConfigured } from '../ai/aiClient.js';
import { crawlPage } from '../crawler/crawler.js';
import { normalizeDomain } from '../../store/siteStore.js';
import { mergeSuggestion, suggestFromPage } from './inspect.js';

/**
 * "What is this site?" — answered by reading it, rather than by asking the person adding it.
 *
 * One fetch of the home page fills in the name, the industry, the audience and the categories, and
 * records the URL the domain actually redirects to. Nothing is saved: the endpoint returns
 * suggestions with their provenance and the form pre-fills, because a wrong industry silently written
 * into every later prompt is worse than an empty field.
 */

/** A home page is one fetch. Rendering it is slower but a React site serves almost nothing without it. */
const RENDER = true;

const SYSTEM = [
  'You identify what a company does from its own home page.',
  '',
  'You are given the page\'s title, description, headings, navigation labels and URL sections.',
  'Answer only from those. Do not use anything you may know about the company from elsewhere, and do',
  'not guess: an empty field is correct when the page does not say.',
  '',
  '- `name`: what the company calls itself, with no tagline and no legal suffix.',
  '- `industry`: two or three words ("Insurance broker", "Developer API", "Dental clinic").',
  '- `audience`: one sentence naming who buys, and where, if the page says where.',
  '- `categories`: the product lines this site sells, as the site labels them. These become the',
  '  working units of the whole system, so they must be the site\'s own sections — not synonyms, not',
  '  a market taxonomy. Two to six of them, each one or two words. Empty if the page sells one thing.',
].join('\n');

const SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    industry: { type: 'string' },
    audience: { type: 'string' },
    categories: { type: 'array', items: { type: 'string' } },
  },
  required: ['name', 'industry', 'audience', 'categories'],
};

/** The page, described to the model in the same shape a person would skim it. */
const briefFor = (evidence, domain) =>
  [
    `Domain: ${domain}`,
    evidence.title && `Title: ${evidence.title}`,
    evidence.description && `Description: ${evidence.description}`,
    evidence.headings.length && `Headings: ${evidence.headings.join(' · ')}`,
    evidence.nav.length && `Navigation: ${evidence.nav.join(' · ')}`,
    evidence.sections.length && `URL sections: ${evidence.sections.join(' · ')}`,
    evidence.schemaTypes.length && `Structured data: ${evidence.schemaTypes.join(', ')}`,
  ]
    .filter(Boolean)
    .join('\n');

/**
 * Reads a domain's home page and suggests what the site is.
 *
 * @param {string} input a domain or URL as typed
 * @param {object} [options] `{ useAi }` — the model pass is one small call and can be declined
 * @returns {Promise<object>} `{ domain, suggestion, source, evidence, warnings, usedAi }`
 */
export async function inspectDomain(input, { useAi = true } = {}) {
  const domain = normalizeDomain(input);
  const url = normalizeInputUrl(`https://${domain}`);
  await assertPublicUrl(url);

  const page = await crawlPage(url, { render: RENDER });
  if (page.error) {
    throw new HttpError(422, `Could not read https://${domain}: ${page.error}`);
  }

  const base = suggestFromPage(page, domain);
  const warnings = [];

  // A home page that renders to almost nothing is the AEO problem this product exists to find, and
  // it also means every suggestion below is built on very little. Say so rather than quietly guessing.
  if (base.evidence.wordCount < 120) {
    warnings.push(
      `The home page has only ${base.evidence.wordCount} words of text after rendering, so there was little to read.`,
    );
  }

  let result = base;
  let usedAi = false;
  if (useAi && isAiConfigured()) {
    try {
      const { data } = await generateJson({
        label: 'sites:inspect',
        system: SYSTEM,
        schema: SCHEMA,
        prompt: briefFor(base.evidence, domain),
        // Before the site exists: kept in the ledger without a site
        spend: { feature: 'site-inspect' },
      });
      result = mergeSuggestion(base, data);
      usedAi = true;
    } catch (err) {
      // The deterministic half still stands on its own, so a provider failure is a warning, not a 502
      warnings.push(`Could not read the page with AI (${err.message}), so only the page's own markup was used.`);
      logger.warn(`Sites: inspect ${domain}: ${err.message}`);
    }
  }

  logger.info(
    `Sites: inspected ${domain} — ${result.suggestion.name ?? 'no name'}` +
      `${result.suggestion.categories.length ? `, ${result.suggestion.categories.length} categories` : ''}` +
      `${usedAi ? '' : ' (markup only)'}`,
  );

  return { domain, ...result, warnings, usedAi };
}
