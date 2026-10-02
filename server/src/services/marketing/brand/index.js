import { competitorStore } from '../../../store/competitorStore.js';
import { marketingStore } from '../../../store/marketingStore.js';
import { HttpError } from '../../../utils/errors.js';
import { diffFields, recordEvent } from '../../audit/index.js';
import {
  PROFILE_FIELD_NAMES,
  completeness,
  emptyProfile,
  parseFactInput,
  parseOfferingInput,
  parsePersonaInput,
  parseProfilePatch,
} from './profile.js';

/**
 * Brand intelligence: reading and changing what the marketing agents know about a business.
 *
 * Every change is written to the audit trail with the fields that changed, because the brand profile
 * steers every later piece of content — "who told the agent to stop saying 'guaranteed'?" has to be
 * answerable.
 */

const OFFERING_FIELDS = ['name', 'category', 'description', 'benefits', 'audience', 'url', 'active', 'sortOrder'];
const PERSONA_FIELDS = ['name', 'description', 'goals', 'pains', 'objections', 'channels'];

/** Tracked competitors come from the Competitors screen; the brand only counts them, it never copies them. */
async function trackedCompetitors(siteId) {
  const rows = await competitorStore.list(siteId);
  return rows.filter((row) => row.status === 'tracked' && row.kind === 'competitor');
}

/**
 * The site with the brand's other names attached, for anything that splits brand from non-brand
 * searches. A failure leaves the site as it was: the split then falls back to the domain and name.
 */
export async function withBrandTerms(site) {
  const profile = await marketingStore.getProfile(site.id).catch(() => null);
  return profile?.brandTerms?.length ? { ...site, brandTerms: profile.brandTerms } : site;
}

/** Everything on the Brand screen in one read. */
export async function getBrand(site) {
  const [profile, offerings, personas, facts, competitors] = await Promise.all([
    marketingStore.getProfile(site.id),
    marketingStore.listOfferings(site.id),
    marketingStore.listPersonas(site.id),
    marketingStore.listFacts(site.id),
    trackedCompetitors(site.id),
  ]);
  const resolved = profile ?? emptyProfile(site.id);

  return {
    profile: resolved,
    offerings,
    personas,
    facts,
    competitors: competitors.map(({ id, domain, name, cited, crawledAt }) => ({ id, domain, name, cited, crawledAt })),
    completeness: completeness({ site, profile: resolved, offerings, personas, facts, competitors: competitors.length }),
  };
}

// ---------------------------------------------------------------------------------------------------
// Profile

export async function updateProfile(site, body, actor) {
  const patch = parseProfilePatch(body);
  const current = (await marketingStore.getProfile(site.id)) ?? emptyProfile(site.id);
  const next = { ...current, ...patch };
  const saved = await marketingStore.saveProfile(site.id, next, { updatedBy: actor?.username ?? null });

  const changes = diffFields(current, saved, PROFILE_FIELD_NAMES);
  recordEvent({
    actor,
    siteId: site.id,
    action: 'brand.profile.update',
    entityType: 'marketing_profile',
    entityId: site.id,
    summary: changes.length
      ? `Updated ${changes.map((change) => change.field).join(', ')} (version ${saved.version})`
      : `Saved the profile with no changes (version ${saved.version})`,
    details: { version: saved.version, changes },
  });
  return saved;
}

// ---------------------------------------------------------------------------------------------------
// Offerings and personas share a shape: create, patch, delete, each audited

export async function createOffering(site, body, actor) {
  const offering = await marketingStore.createOffering(site.id, parseOfferingInput(body, site));
  recordEvent({
    actor,
    siteId: site.id,
    action: 'brand.offering.create',
    entityType: 'marketing_offering',
    entityId: offering.id,
    summary: `Added the offering "${offering.name}"`,
  });
  return offering;
}

export async function updateOffering(site, offeringId, body, actor) {
  const current = await marketingStore.getOffering(site.id, offeringId);
  if (!current) throw new HttpError(404, 'Offering not found');
  const updated = await marketingStore.updateOffering(site.id, offeringId, parseOfferingInput(body, site, { partial: true }));
  const changes = diffFields(current, updated, OFFERING_FIELDS);
  recordEvent({
    actor,
    siteId: site.id,
    action: 'brand.offering.update',
    entityType: 'marketing_offering',
    entityId: offeringId,
    summary: `Updated the offering "${updated.name}"`,
    details: { changes },
  });
  return updated;
}

export async function removeOffering(site, offeringId, actor) {
  const current = await marketingStore.getOffering(site.id, offeringId);
  if (!current) throw new HttpError(404, 'Offering not found');
  await marketingStore.removeOffering(site.id, offeringId);
  recordEvent({
    actor,
    siteId: site.id,
    action: 'brand.offering.delete',
    entityType: 'marketing_offering',
    entityId: offeringId,
    summary: `Removed the offering "${current.name}"`,
    // Kept in full: a deleted row cannot be looked up afterwards, and the trail is the only copy
    details: { removed: current },
  });
}

export async function createPersona(site, body, actor) {
  const persona = await marketingStore.createPersona(site.id, parsePersonaInput(body));
  recordEvent({
    actor,
    siteId: site.id,
    action: 'brand.persona.create',
    entityType: 'marketing_persona',
    entityId: persona.id,
    summary: `Added the persona "${persona.name}"`,
  });
  return persona;
}

export async function updatePersona(site, personaId, body, actor) {
  const current = await marketingStore.getPersona(site.id, personaId);
  if (!current) throw new HttpError(404, 'Persona not found');
  const updated = await marketingStore.updatePersona(site.id, personaId, parsePersonaInput(body, { partial: true }));
  recordEvent({
    actor,
    siteId: site.id,
    action: 'brand.persona.update',
    entityType: 'marketing_persona',
    entityId: personaId,
    summary: `Updated the persona "${updated.name}"`,
    details: { changes: diffFields(current, updated, PERSONA_FIELDS) },
  });
  return updated;
}

export async function removePersona(site, personaId, actor) {
  const current = await marketingStore.getPersona(site.id, personaId);
  if (!current) throw new HttpError(404, 'Persona not found');
  await marketingStore.removePersona(site.id, personaId);
  recordEvent({
    actor,
    siteId: site.id,
    action: 'brand.persona.delete',
    entityType: 'marketing_persona',
    entityId: personaId,
    summary: `Removed the persona "${current.name}"`,
    details: { removed: current },
  });
}

// ---------------------------------------------------------------------------------------------------
// Facts

/**
 * Saves a fact. Verification is a person's statement, so it is stamped with who made it — and it does
 * not survive a change of value: a licence number edited without re-verifying is unverified again.
 */
export async function saveFact(site, key, body, actor) {
  const input = parseFactInput(key, body);
  const current = await marketingStore.getFact(site.id, input.key);
  const valueChanged = !current || current.value !== input.value;

  let verifiedBy = valueChanged ? null : current.verifiedBy;
  let verifiedAt = valueChanged ? null : current.verifiedAt;
  if (input.verified) {
    verifiedBy = actor?.username ?? actor?.name ?? 'unknown';
    verifiedAt = new Date().toISOString();
  } else if (body.verified === false) {
    verifiedBy = null;
    verifiedAt = null;
  }

  const saved = await marketingStore.saveFact(site.id, {
    key: input.key,
    label: input.label,
    value: input.value,
    source: input.source,
    verifiedBy,
    verifiedAt,
  });

  recordEvent({
    actor,
    siteId: site.id,
    action: current ? 'brand.fact.update' : 'brand.fact.create',
    entityType: 'brand_fact',
    entityId: input.key,
    summary: `${current ? 'Updated' : 'Added'} the fact "${input.label}"${saved.verifiedAt ? ' (verified)' : ''}`,
    details: { changes: diffFields(current, saved, ['label', 'value', 'source', 'verifiedBy']) },
  });
  return saved;
}

export async function removeFact(site, key, actor) {
  const current = await marketingStore.getFact(site.id, String(key ?? '').toLowerCase());
  if (!current) throw new HttpError(404, 'Fact not found');
  await marketingStore.removeFact(site.id, current.key);
  recordEvent({
    actor,
    siteId: site.id,
    action: 'brand.fact.delete',
    entityType: 'brand_fact',
    entityId: current.key,
    summary: `Removed the fact "${current.label}"`,
    details: { removed: current },
  });
}
