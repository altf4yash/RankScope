import { logger } from '../../../utils/logger.js';
import { contentStore } from '../../../store/contentStore.js';
import { buildOverview } from '../../gsc/report.js';
import { loadHistory } from '../learning/model.js';
import { occasionOf } from '../media/designed.js';

/**
 * Paid ads (Performance → Paid ads, the user, 2026-10-26): where to run them, with direct links, and what to run,
 * decided by code from the brand's own numbers: posts already beating their platform's typical post (the learning
 * loop's measure), occasion posts coming up, and search queries the site nearly ranks for (Search Console). Nothing
 * here spends or touches an ad account; no model is asked, and no budget is made up.
 */

/** The ad tools, each link opened on 2026-10-26 (Meta's go through its sign-in page). */
export const AD_TOOLS = {
  meta: { name: 'Meta Ads Manager', url: 'https://adsmanager.facebook.com/', learn: 'https://www.facebook.com/business/ads', covers: 'Facebook and Instagram: boosted posts, Reels and Stories ads, lead forms' },
  google: { name: 'Google Ads', url: 'https://ads.google.com/', learn: 'https://www.youtube.com/ads/', covers: 'Search ads on Google, and YouTube video ads' },
  linkedin: { name: 'LinkedIn Campaign Manager', url: 'https://www.linkedin.com/campaignmanager/', learn: 'https://business.linkedin.com/advertise/ads', covers: 'Sponsored posts and lead gen forms for professionals' },
  x: { name: 'X Ads', url: 'https://ads.x.com/', learn: 'https://business.x.com/en/advertising', covers: 'Promoted posts' },
};

const TOOL_OF = { facebook: 'meta', instagram: 'meta', youtube: 'google', google_business: 'google', linkedin: 'linkedin', x: 'x' };
const PLATFORM_NAMES = { facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn', youtube: 'YouTube', x: 'X', google_business: 'Google Business' };

/** A post must beat its platform's typical post by this much to be worth paying to show more people. */
const PROVEN_RATIO = 1.2;
const UPCOMING_DAYS = 21;
const DAY = 86_400_000;

/** The ad type that suits a piece's format on its platform, and the objective to choose. Pure. */
export function adTypeFor(platform, format) {
  const meta = platform === 'facebook' || platform === 'instagram';
  if (meta && ['reel', 'video'].includes(format)) return { type: 'Reels ad', objective: 'Video views (ThruPlay), or Reach for an occasion' };
  if (meta && format === 'story') return { type: 'Stories ad', objective: 'Reach' };
  if (meta && format === 'carousel') return { type: 'Carousel ad', objective: 'Traffic to the website' };
  if (meta) return { type: 'Boosted post', objective: 'Engagement, or Leads with an instant form' };
  if (platform === 'youtube') return format === 'short' ? { type: 'YouTube Shorts ad (video campaign)', objective: 'Video views' } : { type: 'In-stream video ad', objective: 'Video views' };
  if (platform === 'linkedin') return { type: format === 'carousel' || format === 'document' ? 'Document ad' : 'Sponsored post', objective: 'Engagement, or Lead gen form' };
  if (platform === 'x') return { type: 'Promoted post', objective: 'Engagement' };
  return { type: 'Promoted post', objective: 'Reach' };
}

const fmt = (value) => (value == null ? '—' : Math.round(value).toLocaleString('en-IN'));

/**
 * What to run, best first. `outcomes` and `typical` are the learning loop's (each post's latest numbers; each platform's
 * typical post); `upcoming` are pieces approved or waiting with a date; `striking` Search Console's queries ranked 8–20.
 * Pure.
 */
export function adSuggestions({ outcomes = [], typical = {}, upcoming = [], striking = [], now = new Date() }) {
  const out = [];
  // 1. Posts already working organically: paying to show them to more people is the safest money
  const proven = outcomes
    .filter((outcome) => typical[outcome.platform] && outcome.ageDays >= 2 && TOOL_OF[outcome.platform])
    .map((outcome) => {
      const base = typical[outcome.platform];
      const parts = [base.views > 0 && outcome.views != null ? outcome.views / base.views : null, base.engagement > 0 && outcome.engagement != null ? outcome.engagement / base.engagement : null].filter((part) => part != null);
      return { outcome, base, ratio: parts.length ? parts.reduce((sum, part) => sum + part, 0) / parts.length : null };
    })
    .filter((entry) => entry.ratio != null && entry.ratio >= PROVEN_RATIO)
    .sort((a, b) => b.ratio - a.ratio)
    .slice(0, 3);
  for (const { outcome, base, ratio } of proven) {
    out.push({
      id: `boost-${outcome.id}`,
      kind: 'boost',
      platform: outcome.platform,
      tool: TOOL_OF[outcome.platform],
      contentId: outcome.id,
      title: outcome.title,
      ...adTypeFor(outcome.platform, outcome.format),
      why: `Already working without ads: ${Math.round(ratio * 100)}% of your typical ${PLATFORM_NAMES[outcome.platform] ?? outcome.platform} post (${fmt(outcome.views)} views, ${fmt(outcome.engagement)} engagements; typical ${fmt(base.views)} and ${fmt(base.engagement)}).`,
      how: 'Promote this exact post, so its likes and comments carry over. Start small for 3–5 days; keep it running only while it costs less per result than your other ads.',
    });
  }
  // 2. Occasion posts coming up: an occasion has a date, and reach is worth most in the days before it
  const today = now.getTime();
  const coming = upcoming
    .map((piece) => ({ piece, date: piece.scheduledDate ? Date.parse(`${piece.scheduledDate}T00:00:00Z`) : NaN, occasion: occasionOf(`${piece.title ?? ''} ${piece.brief?.theme ?? ''}`) }))
    .filter(({ piece, date, occasion }) => occasion && TOOL_OF[piece.platform] && Number.isFinite(date) && date >= today - DAY && date <= today + UPCOMING_DAYS * DAY)
    .sort((a, b) => a.date - b.date)
    .slice(0, 3);
  for (const { piece, occasion } of coming) {
    out.push({
      id: `occasion-${piece.id}`,
      kind: 'occasion',
      platform: piece.platform,
      tool: TOOL_OF[piece.platform],
      contentId: piece.id,
      title: piece.title,
      ...adTypeFor(piece.platform, piece.format),
      objective: 'Reach, in your city or state',
      why: `${occasion.name} post planned for ${piece.scheduledDate}: interest in ${occasion.name} peaks in the days before it.`,
      how: 'Promote it from the day it is posted until the occasion, to people near you; stop the day after.',
    });
  }
  // 3. Search: queries people already find the site for, but on page 2, while the content catches up
  const queries = striking.filter((query) => !query.brand).slice(0, 6);
  if (queries.length) {
    out.push({
      id: 'search',
      kind: 'search',
      platform: 'search',
      tool: 'google',
      type: 'Search ad',
      objective: 'Website traffic, or Leads',
      queries: queries.map((query) => ({ query: query.query, impressions: query.impressions, position: query.position == null ? null : Math.round(query.position * 10) / 10, page: query.topPage ?? null })),
      why: `People search for these and see the site on page 2 (positions 8–20 in Search Console): ${queries.length} quer${queries.length === 1 ? 'y' : 'ies'}, ${fmt(queries.reduce((sum, query) => sum + (query.impressions ?? 0), 0))} impressions.`,
      how: 'Bid on these exact phrases and send each to the page that answers it, until the page reaches page 1 on its own.',
    });
  }
  return out;
}

/** The Paid ads section's data: the ad tools for the brand's channels, and the suggestions. */
export async function paidAds(site, { now = new Date() } = {}) {
  const [history, upcoming, overview] = await Promise.all([
    loadHistory(site, { now }),
    contentStore.items.find({ siteId: site.id, status: ['pending_approval', 'approved', 'scheduled'] }, { fields: ['id', 'title', 'platform', 'format', 'scheduledDate', 'brief'] }),
    buildOverview(site).catch((err) => {
      logger.warn(`Paid ads for ${site.domain}: no Search Console data (${err.message})`);
      return null;
    }),
  ]);
  const channels = history.profile?.contentPreferences?.platforms ?? [];
  const used = new Set([...channels, ...history.pieces.map((piece) => piece.platform), ...upcoming.map((piece) => piece.platform)]);
  // Google Ads always: search ads need no social channel
  const tools = ['meta', 'google', 'linkedin', 'x'].filter((key) => key === 'google' || [...used].some((platform) => TOOL_OF[platform] === key));
  const suggestions = adSuggestions({ outcomes: history.outcomes, typical: history.model?.typical ?? {}, upcoming, striking: overview?.strikingDistance ?? [], now });
  return {
    tools: tools.map((key) => ({ id: key, ...AD_TOOLS[key] })),
    suggestions,
    measured: history.outcomes.filter((outcome) => outcome.views != null).length,
  };
}
