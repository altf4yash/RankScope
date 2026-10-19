import { listEvents, recordEvent } from '../services/audit/index.js';
import {
  createOffering,
  createPersona,
  getBrand,
  removeFact,
  removeOffering,
  removePersona,
  saveFact,
  updateOffering,
  updatePersona,
  updateProfile,
} from '../services/marketing/brand/index.js';
import { brandDigest, buildBrandContext } from '../services/marketing/brand/context.js';
import {
  CONTENT_FORMATS,
  EMOJI_POLICIES,
  MAX_PER_PLATFORM,
  OBJECTIVE_METRICS,
  PLATFORMS,
  PRIORITIES,
  RECOMMENDED_CADENCE,
  TONES,
} from '../services/marketing/brand/profile.js';
import { suggestBrand } from '../services/marketing/brand/suggest.js';
import { forgetBrand } from '../services/marketing/content/index.js';
import { siteStore } from '../store/siteStore.js';
import { HttpError } from '../utils/errors.js';

/**
 * `/api/sites/:id/marketing` — the AI marketing agent.
 *
 * Phase 1 is brand intelligence: what the agents know about a business, and the audit trail of who
 * changed it. Later phases (research, planning, content, approvals, publishing) mount here too.
 */

async function findSite(id) {
  const site = await siteStore.get(id);
  if (!site) throw new HttpError(404, 'Site not found');
  return site;
}

export const marketingController = {
  /** GET /brand — profile, offerings, personas, facts, tracked competitors and completeness. */
  async brand(req, res) {
    const site = await findSite(req.params.id);
    res.json({
      ...(await getBrand(site)),
      // The enums the form offers, so the client never hard-codes a list the server would reject
      options: {
        tones: TONES,
        platforms: PLATFORMS,
        recommendedCadence: RECOMMENDED_CADENCE,
        maxPerPlatform: MAX_PER_PLATFORM,
        formats: CONTENT_FORMATS,
        metrics: OBJECTIVE_METRICS,
        priorities: PRIORITIES,
        emoji: EMOJI_POLICIES,
        categories: site.categories ?? [],
      },
    });
  },

  /** PATCH /brand/profile — any subset of the profile's fields; the rest are left as they are. */
  async updateProfile(req, res) {
    const site = await findSite(req.params.id);
    // The content engine caches the brand for a few minutes; the next piece must use this change
    forgetBrand(site.id);
    res.json({ profile: await updateProfile(site, req.body ?? {}, req.actor) });
  },

  /**
   * POST /brand/suggest — read the site's home and about pages and suggest a profile. Saves nothing:
   * the screen offers each suggestion and a person accepts it.
   */
  async suggest(req, res) {
    const site = await findSite(req.params.id);
    let result;
    try {
      result = await suggestBrand(site);
    } catch (err) {
      recordEvent({ actor: req.actor, agent: 'brand-agent', siteId: site.id, action: 'brand.suggest', summary: 'Brand suggestion failed', error: err });
      throw err;
    }
    recordEvent({
      actor: req.actor,
      agent: 'brand-agent',
      siteId: site.id,
      action: 'brand.suggest',
      entityType: 'marketing_profile',
      entityId: site.id,
      summary: `Suggested a brand profile from ${result.pages.length} page(s)${result.usedAi ? '' : ' (markup only)'}`,
      details: { pages: result.pages, usedAi: result.usedAi, costUsd: result.costUsd },
    });
    res.json(result);
  },

  async createOffering(req, res) {
    const site = await findSite(req.params.id);
    // The content engine caches the brand for a few minutes; the next piece must use this change
    forgetBrand(site.id);
    res.status(201).json({ offering: await createOffering(site, req.body ?? {}, req.actor) });
  },

  async updateOffering(req, res) {
    const site = await findSite(req.params.id);
    // The content engine caches the brand for a few minutes; the next piece must use this change
    forgetBrand(site.id);
    res.json({ offering: await updateOffering(site, req.params.offeringId, req.body ?? {}, req.actor) });
  },

  async removeOffering(req, res) {
    const site = await findSite(req.params.id);
    // The content engine caches the brand for a few minutes; the next piece must use this change
    forgetBrand(site.id);
    await removeOffering(site, req.params.offeringId, req.actor);
    res.status(204).end();
  },

  async createPersona(req, res) {
    const site = await findSite(req.params.id);
    // The content engine caches the brand for a few minutes; the next piece must use this change
    forgetBrand(site.id);
    res.status(201).json({ persona: await createPersona(site, req.body ?? {}, req.actor) });
  },

  async updatePersona(req, res) {
    const site = await findSite(req.params.id);
    // The content engine caches the brand for a few minutes; the next piece must use this change
    forgetBrand(site.id);
    res.json({ persona: await updatePersona(site, req.params.personaId, req.body ?? {}, req.actor) });
  },

  async removePersona(req, res) {
    const site = await findSite(req.params.id);
    // The content engine caches the brand for a few minutes; the next piece must use this change
    forgetBrand(site.id);
    await removePersona(site, req.params.personaId, req.actor);
    res.status(204).end();
  },

  /** PUT /brand/facts/:key `{ label, value, source?, verified? }` — create or replace one fact. */
  async saveFact(req, res) {
    const site = await findSite(req.params.id);
    // The content engine caches the brand for a few minutes; the next piece must use this change
    forgetBrand(site.id);
    res.json({ fact: await saveFact(site, req.params.key, req.body ?? {}, req.actor) });
  },

  async removeFact(req, res) {
    const site = await findSite(req.params.id);
    // The content engine caches the brand for a few minutes; the next piece must use this change
    forgetBrand(site.id);
    await removeFact(site, req.params.key, req.actor);
    res.status(204).end();
  },

  /**
   * GET /context — what the marketing agents will know: the brand joined to the audit, Search
   * Console, AI visibility and the gap queue, plus the exact prompt block they will be handed.
   */
  async context(req, res) {
    const site = await findSite(req.params.id);
    const context = await buildBrandContext(site);
    const digest = brandDigest(context);
    res.json({ context, digest, digestChars: digest.length });
  },

  /** GET /audit?limit= — this site's audit trail, newest first. */
  async audit(req, res) {
    const site = await findSite(req.params.id);
    const limit = Number.parseInt(req.query.limit, 10) || 100;
    res.json({ events: await listEvents({ siteId: site.id, limit }) });
  },
};
