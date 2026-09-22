import { ORGANIZATION_TYPES, fail, hasSchemaType, na, pass } from '../signals.js';

/**
 * Cross-page AEO rules. Each check gets
 * site = { pages (analyzable pages), allPages, siteChecks, options }.
 */

const rule = (definition) => ({ pillar: 'aeo', scope: 'site', ...definition });

export const aeoSiteRules = [
  rule({
    id: 'organization-schema',
    category: 'schema',
    priority: 'medium',
    title: 'Organization schema',
    fix: 'Add Organization (or LocalBusiness) JSON-LD to the home page with name, url, logo, contactPoint and sameAs links to your official profiles.',
    check: ({ pages }) => {
      if (!pages.length) return na('No analyzable pages');
      const withOrg = pages.filter((page) => hasSchemaType(page, ORGANIZATION_TYPES));
      return withOrg.length
        ? pass(`Found on ${withOrg.length} page(s)`, withOrg.length)
        : fail('No Organization or LocalBusiness schema on any crawled page', 0);
    },
  }),
];
