import { jsonLdNodes, nodesOfType } from '../analysis/signals.js';

/**
 * Reading a site's own home page to fill in the form that adds it.
 *
 * Typing a domain and then typing the name, the industry, the audience and the categories is asking
 * someone to describe a site the crawler is about to read anyway. Everything here comes from one
 * fetch of the home page.
 *
 * Two rules shape it. **Suggestions, never silent writes**: every field comes back with where it came
 * from, the form pre-fills, and a person confirms. And **markup beats inference**: an Organization
 * JSON-LD `name` is what the site calls itself, so it wins over anything a model would guess from the
 * prose. The model is asked only for what markup cannot say.
 *
 * Pure: a crawled page in, suggestions out. The fetching and the model call live in `index.js`.
 */

const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

/**
 * Site names arrive glued to a tagline: "Tommy & Furry | Insurance Broker in India".
 *
 * The separator conventions are consistent enough to split on, and the shorter side is almost always
 * the name. Bailing out when both sides are long is deliberate — a title with no separator structure
 * is more likely to be a sentence than a name, and a wrong name is worse than an empty field.
 */
export function nameFromTitle(title) {
  const value = clean(title);
  if (!value) return null;

  // A colon and a pipe usually sit tight against the name ("Acme Corp: Better widgets"), while a
  // hyphen needs spaces on both sides or "Tommy-Furry" would be split in half
  const parts = value.split(/\s*[|–—·:>]\s+|\s+-\s+/).map(clean).filter(Boolean);
  if (parts.length < 2) return value.length <= 60 ? value : null;

  // The first part is the name on most sites; fall back to the shortest if the first looks like prose
  const first = parts[0];
  if (first.length <= 40 && first.split(' ').length <= 6) return first;
  const shortest = [...parts].sort((a, b) => a.length - b.length)[0];
  return shortest.length <= 40 ? shortest : null;
}

/** The nav and footer link text a site uses for its own sections, deduplicated and ordered. */
export function navLabels(page, { limit = 40 } = {}) {
  const seen = new Map();
  for (const link of page.links?.items ?? []) {
    if (link.type !== 'internal') continue;
    const text = clean(link.text);
    // Long link text is a headline or a card, not a section label
    if (!text || text.length > 32 || /^https?:/i.test(text)) continue;
    const key = text.toLowerCase();
    if (!seen.has(key)) seen.set(key, text);
  }
  return [...seen.values()].slice(0, limit);
}

/** Path segments that look like product sections: `/pet-insurance/` → "pet insurance". */
export function pathSections(page, { limit = 30 } = {}) {
  const seen = new Map();
  for (const link of page.links?.items ?? []) {
    if (link.type !== 'internal') continue;
    let segments;
    try {
      segments = new URL(link.url).pathname.split('/').filter(Boolean);
    } catch {
      continue;
    }
    const first = segments[0];
    if (!first || first.length > 40 || /\.\w{2,4}$/.test(first)) continue;
    const label = first.replace(/[-_]+/g, ' ').toLowerCase();
    if (!seen.has(label)) seen.set(label, label);
  }
  return [...seen.values()].slice(0, limit);
}

/**
 * What the page's own structured data says about the organisation.
 *
 * This is the highest-confidence source on the page: a site that publishes Organization JSON-LD has
 * stated its own name and description rather than leaving us to infer them.
 */
export function organizationOf(page) {
  const [node] = nodesOfType(page, [
    'Organization', 'Corporation', 'LocalBusiness', 'OnlineBusiness', 'OnlineStore',
    'InsuranceAgency', 'FinancialService', 'ProfessionalService', 'Store', 'NGO',
  ]);
  const website = jsonLdNodes(page).find((entry) => [].concat(entry['@type'] ?? []).includes('WebSite'));

  return {
    name: clean(node?.name) || clean(website?.name) || null,
    description: clean(node?.description) || null,
    // A schema type is a better industry label than a guess: "InsuranceAgency" → "Insurance agency"
    type: node ? [].concat(node['@type'] ?? []).find((entry) => typeof entry === 'string') ?? null : null,
  };
}

/** `InsuranceAgency` → `Insurance agency`. The generic types say nothing an industry field wants. */
function humanizeType(type) {
  if (!type || type === 'Organization' || type === 'Corporation') return null;
  const words = clean(type.replace(/([a-z])([A-Z])/g, '$1 $2')).toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : null;
}

/**
 * Everything the home page alone can establish, with the provenance of each field.
 *
 * `startUrl` is the quietly important one. A site added as `tommyandfurry.com` whose content actually
 * lives at `insurance.tommyandfurry.com` was crawled at its apex domain and came back with one page;
 * the redirect chain has always known better, and now it is recorded.
 */
export function suggestFromPage(page, domain) {
  const meta = page.meta ?? {};
  const org = organizationOf(page);

  // `||` rather than `??`: `clean(undefined)` is an empty string, and `??` would let it through as a
  // name, which is how a site with no markup ended up suggesting '' instead of nothing
  const siteName = clean(meta.openGraph?.site_name);
  const name = org.name || siteName || nameFromTitle(meta.title) || null;
  const source = {};
  if (name) source.name = org.name ? 'Organization schema' : siteName ? 'og:site_name' : 'page title';

  const industry = humanizeType(org.type);
  if (industry) source.industry = 'Organization schema';

  const finalUrl = page.finalUrl || page.url;
  let startUrl = null;
  try {
    const parsed = new URL(finalUrl);
    // Only worth recording when it is not the obvious guess the crawler would have made anyway
    if (parsed.hostname.replace(/^www\./, '') !== domain || parsed.pathname !== '/') startUrl = finalUrl;
  } catch {
    startUrl = null;
  }
  if (startUrl) source.startUrl = 'redirected from the domain';

  return {
    suggestion: {
      name: name ?? null,
      industry: industry ?? null,
      audience: null,
      categories: [],
      startUrl,
    },
    source,
    // What a model would be given, and what a person can read to check the suggestion themselves
    evidence: {
      title: meta.title ?? null,
      description: meta.description ?? org.description ?? null,
      headings: (page.headings?.items ?? []).filter((entry) => entry.level <= 2).map((entry) => entry.text).slice(0, 25),
      nav: navLabels(page),
      sections: pathSections(page),
      schemaTypes: page.schema?.types ?? [],
      wordCount: page.content?.wordCount ?? 0,
      renderedWithJs: Boolean(page.renderedWithJs),
    },
  };
}

/**
 * Folds a model's reading of the page into the deterministic suggestion.
 *
 * Markup wins wherever it exists: the model may describe the company well and still get its name
 * subtly wrong, and the name is the one field that becomes an identity in every later prompt.
 */
export function mergeSuggestion(base, inferred) {
  if (!inferred) return base;
  const suggestion = { ...base.suggestion };
  const source = { ...base.source };

  for (const field of ['name', 'industry', 'audience']) {
    const value = clean(inferred[field]);
    if (value && !suggestion[field]) {
      suggestion[field] = value;
      source[field] = 'read from the page';
    }
  }

  if (!suggestion.categories?.length && Array.isArray(inferred.categories)) {
    const categories = inferred.categories
      .map(clean)
      .filter(Boolean)
      .filter((entry, index, all) => all.findIndex((other) => other.toLowerCase() === entry.toLowerCase()) === index)
      .slice(0, 8);
    if (categories.length) {
      suggestion.categories = categories;
      source.categories = 'read from the page';
    }
  }

  return { ...base, suggestion, source };
}
