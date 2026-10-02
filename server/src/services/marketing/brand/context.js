import { focusStore } from '../../../store/focusStore.js';
import { jobStore } from '../../../store/index.js';
import { logger } from '../../../utils/logger.js';
import { buildGapReport } from '../../competitors/index.js';
import { buildOverview } from '../../gsc/report.js';
import { buildVisibilityReport } from '../../visibility/index.js';
import { getBrand, withBrandTerms } from './index.js';

/**
 * Brand intelligence: everything the marketing agents should know about one business, assembled from
 * what the platform already holds.
 *
 * Nothing here is new data. The brand profile is joined to the SEO/AEO/GEO audit, Search Console, AI
 * visibility, the competitor gap queue and the focus category — the systems built in earlier phases —
 * so a marketing agent plans from the same evidence the content pipeline does, rather than from a
 * second, drifting copy of it.
 *
 * Each source is optional. A site without Search Console still gets a context; that section just says
 * why it is empty, so an agent (and a person) can tell "no demand" from "no data".
 */

const TOP_QUERIES = 10;
const TOP_GAPS = 8;

/** Runs one section; a failure becomes `{ available: false, reason }` instead of failing the whole context. */
async function section(name, load) {
  try {
    return await load();
  } catch (err) {
    logger.warn(`Brand context: ${name} unavailable: ${err.message}`);
    return { available: false, reason: err.message };
  }
}

async function searchSection(site) {
  const overview = await buildOverview(site, { days: 28 });
  if (!overview.period) {
    return { available: false, reason: 'Search Console has no data for this site yet' };
  }
  const nonBrand = overview.queries.filter((query) => !query.brand);
  const row = ({ query, clicks, impressions, position }) => ({
    query,
    clicks,
    impressions,
    position: position == null ? null : Number(Number(position).toFixed(1)),
  });
  return {
    available: true,
    period: overview.period,
    totals: overview.totals,
    brandSplit: overview.brandSplit,
    topNonBrandQueries: nonBrand.slice(0, TOP_QUERIES).map(row),
    strikingDistance: overview.strikingDistance.slice(0, 5).map((query) => ({ ...row(query), estimatedGain: query.estimatedGain })),
  };
}

async function visibilitySection(site) {
  const report = await buildVisibilityReport(site);
  if (!report.latest) {
    return { available: false, reason: report.queries.length ? 'No AI-visibility sweep has finished yet' : 'No questions tracked yet' };
  }
  const { sweep, shareOfVoice, lost, nearMisses } = report.latest;
  const ours = shareOfVoice.rows.find((entry) => entry.ours);
  return {
    available: true,
    sweptAt: sweep.finishedAt,
    questions: shareOfVoice.queries,
    citedFor: ours?.cited ?? 0,
    leaders: shareOfVoice.rows.filter((entry) => !entry.ours).slice(0, 5).map(({ domain, cited }) => ({ domain, cited })),
    lost: lost.slice(0, 5),
    nearMisses: nearMisses.slice(0, 5),
  };
}

async function auditSection(site) {
  const history = await jobStore.history(site.id, 30);
  const latest = history.at(-1);
  if (!latest) return { available: false, reason: 'This site has not been crawled yet' };
  return {
    available: true,
    crawledAt: latest.createdAt,
    pages: latest.pagesCrawled ?? null,
    scores: { overall: latest.overall, seo: latest.seo, aeo: latest.aeo, geo: latest.geo },
  };
}

async function gapsSection(site) {
  const report = await buildGapReport(site);
  if (!report.queue.length) {
    return { available: false, reason: 'No gaps yet: crawl the site and at least two competitors' };
  }
  return {
    available: true,
    total: report.queue.length,
    top: report.queue.slice(0, TOP_GAPS).map(({ kind, title, priority, reasons, focus }) => ({
      kind,
      title,
      priority,
      focus: focus ?? 'neutral',
      reasons: (reasons ?? []).slice(0, 3),
    })),
  };
}

/**
 * The full context for one site.
 * @returns {Promise<object>} `{ site, brand, focus, audit, search, visibility, gaps, generatedAt }`
 */
export async function buildBrandContext(site) {
  const [brand, focus, audit, search, visibility, gaps] = await Promise.all([
    getBrand(site),
    section('focus', () => focusStore.get(site.id)),
    section('audit', () => auditSection(site)),
    section('search', async () => searchSection(await withBrandTerms(site))),
    section('visibility', () => visibilitySection(site)),
    section('gaps', () => gapsSection(site)),
  ]);

  return {
    site: {
      id: site.id,
      domain: site.domain,
      name: site.name,
      industry: site.industry ?? null,
      audience: site.audience ?? null,
      categories: site.categories ?? [],
    },
    brand,
    focus: focus?.category ? { category: focus.category, since: focus.startedAt } : null,
    audit,
    search,
    visibility,
    gaps,
    generatedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------------------------------
// The digest

/** Hard ceiling on the prompt block, roughly 1,500 tokens. Every later agent pays for it on every call. */
export const DIGEST_MAX_CHARS = 6000;

const joined = (items, separator = '; ') => (items ?? []).filter(Boolean).join(separator);

/**
 * The context as a prompt block. Pure.
 *
 * Same idea as `ai/digest.js`: the model gets a short, structured summary — never raw pages, never
 * configuration, never credentials (there are none in the context to begin with). Unverified facts
 * are left out on purpose: a fact nobody has checked must not be repeated by a model as true.
 */
export function brandDigest(context) {
  const { site, brand, focus, audit, search, visibility, gaps } = context;
  const profile = brand.profile;
  const voice = profile.voice ?? {};
  const prefs = profile.contentPreferences ?? {};
  const compliance = profile.compliance ?? {};
  const lines = [];
  const add = (label, value) => {
    if (value != null && value !== '') lines.push(`${label}: ${value}`);
  };

  lines.push(`# Brand: ${site.name} (${site.domain})`);
  add('Industry', site.industry);
  add('Audience', site.audience);
  add('Categories', joined(site.categories, ', '));
  add('Also known as', joined(profile.brandTerms, ', '));
  add('Competing first in', focus?.category);
  add('What the business does', profile.summary);
  add('Positioning', profile.positioning);

  lines.push('', '## Voice');
  add('Tone', voice.tone);
  add('Traits', joined(voice.traits, ', '));
  add('Always', joined(voice.do));
  add('Never', joined(voice.dont));
  add('Preferred terms', joined(voice.preferredTerms, ', '));
  add('Banned terms (never use)', joined(voice.bannedTerms, ', '));
  add('Emoji', voice.emoji);
  add('Languages', joined(voice.languages, ', '));

  if (brand.offerings.length) {
    lines.push('', '## Offerings');
    for (const offering of brand.offerings.filter((entry) => entry.active).slice(0, 12)) {
      lines.push(
        `- ${offering.name}${offering.category ? ` [${offering.category}]` : ''}` +
          `${offering.description ? `: ${offering.description.slice(0, 200)}` : ''}` +
          `${offering.benefits.length ? ` (benefits: ${joined(offering.benefits.slice(0, 4))})` : ''}`,
      );
    }
  }

  if (brand.personas.length) {
    lines.push('', '## Personas');
    for (const persona of brand.personas.slice(0, 6)) {
      lines.push(
        `- ${persona.name}${persona.description ? `: ${persona.description.slice(0, 160)}` : ''}` +
          `${persona.goals.length ? ` | wants: ${joined(persona.goals.slice(0, 3))}` : ''}` +
          `${persona.pains.length ? ` | struggles with: ${joined(persona.pains.slice(0, 3))}` : ''}` +
          `${persona.objections.length ? ` | objects: ${joined(persona.objections.slice(0, 2))}` : ''}`,
      );
    }
  }

  if (profile.objectives.length) {
    lines.push('', '## Objectives');
    for (const objective of profile.objectives) {
      lines.push(`- [${objective.priority}] ${objective.goal}${objective.metric ? ` (${objective.metric}${objective.target ? `: ${objective.target}` : ''})` : ''}`);
    }
  }

  lines.push('', '## Content preferences');
  add('Platforms', joined(prefs.platforms, ', '));
  add('Formats', joined(prefs.formats, ', '));
  add('Posts per week', prefs.postsPerWeek);
  add('Calls to action', joined(prefs.ctas));
  add('Prioritise', joined(prefs.topicsToPrioritize));
  add('Avoid', joined(prefs.topicsToAvoid));

  if (compliance.regulator || compliance.disclaimers?.length || compliance.bannedClaims?.length) {
    lines.push('', '## Compliance (mandatory)');
    add('Regulator', compliance.regulator);
    add('Required disclaimers', joined(compliance.disclaimers));
    add('Claims never to make', joined(compliance.bannedClaims));
  }

  const verified = brand.facts.filter((fact) => fact.verifiedAt);
  if (verified.length) {
    lines.push('', '## Verified facts (use exactly as written)');
    for (const fact of verified.slice(0, 20)) lines.push(`- ${fact.label}: ${fact.value}`);
  }

  lines.push('', '## Evidence');
  if (audit?.available) {
    add('Site audit', `overall ${audit.scores.overall ?? '—'}, SEO ${audit.scores.seo ?? '—'}, AEO ${audit.scores.aeo ?? '—'}, GEO ${audit.scores.geo ?? '—'}`);
  }
  if (search?.available) {
    add(
      'Top non-brand searches',
      joined(search.topNonBrandQueries.map((q) => `${q.query} (${q.impressions} impr, #${q.position ?? '—'})`)),
    );
  }
  if (visibility?.available) {
    add('AI answers', `cited for ${visibility.citedFor} of ${visibility.questions} tracked questions`);
    add('Cited instead', joined(visibility.leaders.map((leader) => leader.domain), ', '));
  }
  if (brand.competitors.length) add('Competitors', joined(brand.competitors.slice(0, 8).map((c) => c.domain), ', '));
  if (gaps?.available) add('Content gaps', joined(gaps.top.slice(0, 5).map((gap) => gap.title)));

  const digest = lines.join('\n');
  return digest.length > DIGEST_MAX_CHARS ? `${digest.slice(0, DIGEST_MAX_CHARS - 1)}…` : digest;
}
