import { ORGANIZATION_TYPES, fail, na, nodesOfType, pass, pathnameOf, warn } from '../signals.js';

/**
 * Cross-page GEO rules. Each check gets
 * site = { pages (analyzable pages), allPages, siteChecks, options }.
 */

const rule = (definition) => ({ pillar: 'geo', scope: 'site', ...definition });

const ABOUT_PATH = /\/(about|about-us|company|who-we-are|our-story|our-team|team|mission)(\/|$|\.)/i;
const CONTACT_PATH = /\/(contact|contact-us|get-in-touch|support|help)(\/|$|\.)/i;

const pathOfUrl = (url) => {
  try {
    return new URL(url).pathname;
  } catch {
    return '';
  }
};

/** Every internal path we know about: crawled pages plus the internal links they contain. */
function knownPaths(pages) {
  const paths = new Set(pages.map(pathnameOf));
  for (const page of pages) {
    for (const link of page.links?.items || []) if (link.type === 'internal') paths.add(pathOfUrl(link.url));
  }
  return [...paths];
}

const sameAsOf = (node) => [].concat(node.sameAs || []).filter((value) => typeof value === 'string' && value);

export const geoSiteRules = [
  rule({
    id: 'ai-crawlers-allowed',
    category: 'access',
    priority: 'high',
    title: 'AI crawlers allowed in robots.txt',
    fix: 'Allow AI search crawlers (OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot) in robots.txt. Blocking training bots (GPTBot, ClaudeBot, Google-Extended, CCBot) is optional.',
    check: ({ siteChecks }) => {
      const ai = siteChecks?.aiCrawlers;
      if (!ai) return na('AI crawler access was not checked');
      if (!ai.checked) return pass('No robots.txt rules: every AI crawler is allowed');
      const blockedSearch = ai.bots.filter((bot) => !bot.allowed && bot.purpose === 'search').map((bot) => bot.agent);
      const blockedTraining = ai.bots.filter((bot) => !bot.allowed && bot.purpose === 'training').map((bot) => bot.agent);
      if (blockedSearch.length) return fail(`robots.txt blocks AI search crawlers: ${blockedSearch.join(', ')}`, ai.blocked);
      if (blockedTraining.length) {
        return warn(`AI search crawlers allowed; training crawlers blocked: ${blockedTraining.join(', ')}`, ai.blocked);
      }
      return pass(`All ${ai.bots.length} AI crawlers allowed`, []);
    },
  }),
  rule({
    id: 'llms-txt',
    category: 'access',
    priority: 'low',
    title: 'llms.txt file',
    fix: 'Publish /llms.txt: a Markdown file with the site name, a one-paragraph summary and links to your most important pages (see llmstxt.org).',
    check: ({ siteChecks }) => {
      const llms = siteChecks?.llmsTxt;
      if (!llms) return na('llms.txt was not checked');
      if (llms.exists) return pass(`Found ${llms.url}${llms.linkCount ? ` with ${llms.linkCount} links` : ''}`, llms.url);
      return fail(`No llms.txt at ${llms.url}`);
    },
  }),
  rule({
    id: 'entity-clarity',
    category: 'authority',
    priority: 'medium',
    title: 'Clear entity (Organization / Person with sameAs)',
    fix: 'Describe who is behind the site with Organization (or Person) JSON-LD including name, logo, url and `sameAs` links to Wikipedia, LinkedIn, Crunchbase and social profiles.',
    check: ({ pages }) => {
      if (!pages.length) return na('No analyzable pages');
      const entities = pages.flatMap((page) =>
        nodesOfType(page, [...ORGANIZATION_TYPES, 'Person']).map((node) => ({ page, node })),
      );
      const linked = entities.filter(({ node }) => sameAsOf(node).length);
      if (linked.length) {
        const { node } = linked[0];
        return pass(`${node.name || node['@type']} with ${sameAsOf(node).length} sameAs link(s)`, sameAsOf(node).length);
      }
      if (entities.length) return warn('Organization / Person schema found but without sameAs links', 0);
      return fail('No Organization or Person entity in the structured data', 0);
    },
  }),
  rule({
    id: 'about-contact-pages',
    category: 'authority',
    priority: 'medium',
    title: 'About and contact pages',
    fix: 'Publish an About page (who you are, expertise, team) and a Contact page, and link both from the main navigation or footer.',
    check: ({ pages }) => {
      if (!pages.length) return na('No analyzable pages');
      const paths = knownPaths(pages);
      const about = paths.find((path) => ABOUT_PATH.test(path));
      const contact = paths.find((path) => CONTACT_PATH.test(path));
      if (about && contact) return pass(`Found ${about} and ${contact}`);
      if (about || contact) return warn(`Found ${about || contact}, but no ${about ? 'contact' : 'about'} page`);
      return fail('No about or contact page linked from the crawled pages');
    },
  }),
];
