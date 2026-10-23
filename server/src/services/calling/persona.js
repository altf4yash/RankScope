import { generateJson, isAiConfigured, nonSearchingProvider } from '../ai/aiClient.js';
import { logger } from '../../utils/logger.js';

/**
 * Which of the business's agent names calls a customer (Calling → Settings → Voice, name and language).
 *
 * The business lists its names, each with a voice and the customer groups it suits, in its own words (e.g.
 * Sakina: female, Muslim; Mansi: female, Hindu; Honey: male, Sikh; a name with no group is for everyone else),
 * so the customer hears a name they feel at home with. Each name may have its own Muktam agent (a copy of the
 * workflow with its own voice), since Muktam cannot change a voice per call; without one it uses the main agent
 * for its voice (Settings → AI calling). A model reads the customer's full name and says which of
 * those groups the name usually belongs to, or "unknown"; code picks the name. The guessed group is used for this
 * choice only: it is never stored, shown or said on the call. Only the chosen name is kept on the call.
 *
 * Cached per full name and group list in memory, so a name is asked about once per process.
 */

export const PERSONA_LIMITS = { count: 20, name: 40, group: 30, groups: 8 };

const cache = new Map();
const AGENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clip = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const slug = (text) => text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

/**
 * The names as saved: `[{ id, name, voice: 'female' | 'male', groups: [], agentId }]`. Returns `{ personas }` or
 * `{ error }` in words. Pure.
 */
export function parsePersonas(list) {
  if (!Array.isArray(list)) return { error: 'Agent names are a list.' };
  if (list.length > PERSONA_LIMITS.count) return { error: `At most ${PERSONA_LIMITS.count} agent names.` };
  const personas = [];
  for (const item of list) {
    const name = clip(item?.name, PERSONA_LIMITS.name);
    if (!name) continue;
    if (!/^[\p{L}][\p{L}\p{M} .']*$/u.test(name)) return { error: `"${name}" is not a name the agent can say: letters and spaces only.` };
    const voice = item?.voice === 'male' ? 'male' : 'female';
    const agentId = clip(item?.agentId, 60);
    if (agentId && !AGENT_ID.test(agentId)) return { error: `"${name}": the Muktam agent ID is the ID at the end of that agent's API endpoint (8-4-4-4-12 letters and digits).` };
    const given = Array.isArray(item?.groups) ? item.groups : String(item?.groups ?? '').split(',');
    const groups = [...new Set(given.map((group) => clip(group, PERSONA_LIMITS.group)).filter(Boolean))];
    if (groups.length > PERSONA_LIMITS.groups) return { error: `"${name}": at most ${PERSONA_LIMITS.groups} groups.` };
    const base = slug(`${name}-${voice}`) || `name-${personas.length + 1}`;
    const id = personas.some((persona) => persona.id === base) ? `${base}-${personas.length + 1}` : base;
    // `everyone`: the name for customers whose name suits no group or could be anyone (a name with no groups is too)
    personas.push({ id, name, voice, groups, agentId: agentId || '', everyone: Boolean(item?.everyone) });
  }
  return { personas };
}

/** The groups names are read against, unless a site sets its own (Settings → Voice, name and language). */
export const DEFAULT_GROUPS = ['Hindu', 'Muslim', 'Sikh', 'Christian'];

/** A site's group list as saved: short labels, no repeats (case-insensitive), at most 12; empty → the defaults. Pure. */
export function parseGroupList(value) {
  const given = Array.isArray(value) ? value : String(value ?? '').split(',');
  const seen = new Map();
  for (const item of given) {
    const group = clip(item, PERSONA_LIMITS.group);
    if (group && !seen.has(group.toLowerCase())) seen.set(group.toLowerCase(), group);
  }
  return [...seen.values()].slice(0, 12);
}

const suggested = new Map();

/**
 * Which of `groups` an agent name is usually associated with, for the Settings screen to fill in (the person can
 * change it). A name common across most of them is "neutral" and gets none: it suits everyone, so it is offered as
 * the everyone-else name. Returns `{ name, groups, neutral }`; never throws (no AI: no groups, not neutral).
 */
export async function suggestGroups(site, name, groups) {
  const clean = clip(name, PERSONA_LIMITS.name);
  const key = keyFor(clean, groups);
  if (!clean || !groups.length) return { name: clean, groups: [], neutral: false };
  if (suggested.has(key)) return suggested.get(key);
  if (!isAiConfigured()) return { name: clean, groups: [], neutral: false };
  try {
    const { data } = await generateJson({
      label: 'calling:persona-suggest',
      system:
        'A business in India names its phone agents so each customer hears a name they feel at home with. Given a first name, ' +
        'list which of the given groups the name is commonly used in. A name used in several of them lists each. If it is used ' +
        'across most of them, or you are not sure, set neutral to true and list none.',
      prompt: `Groups: ${groups.join(', ')}\nName: ${clean}`,
      schema: {
        type: 'object',
        properties: { groups: { type: 'array', items: { type: 'string', enum: groups } }, neutral: { type: 'boolean' } },
        required: ['groups', 'neutral'],
      },
      provider: nonSearchingProvider(),
      spend: { siteId: site.id, feature: 'calling' },
    });
    const picked = [...new Set((Array.isArray(data?.groups) ? data.groups : []).filter((group) => groups.includes(group)))];
    const neutral = Boolean(data?.neutral) || picked.length >= Math.max(3, groups.length);
    const answer = { name: clean, groups: neutral ? [] : picked, neutral };
    suggested.set(key, answer);
    return answer;
  } catch (err) {
    logger.warn(`Calling: could not suggest groups for an agent name: ${err.message}`);
    return { name: clean, groups: [], neutral: false };
  }
}

/** For tests: what the model would have suggested for an agent name. */
export const _rememberSuggestion = (name, groups, answer) => suggested.set(keyFor(clip(name, PERSONA_LIMITS.name), groups), { name: clip(name, PERSONA_LIMITS.name), ...answer });

/** A male-voice agent exists: the main one (Settings → AI calling) or a male name with its own agent. Pure. */
export const hasMaleVoice = (personas = [], mainMaleAgent = '') =>
  Boolean(mainMaleAgent) || personas.some((persona) => persona.voice === 'male' && persona.agentId);

/** Every group the names are set for, as the business wrote them (case kept, duplicates gone). Pure. */
export function personaGroups(personas = []) {
  const seen = new Map();
  for (const persona of personas) for (const group of persona.groups ?? []) if (!seen.has(group.toLowerCase())) seen.set(group.toLowerCase(), group);
  return [...seen.values()];
}

/**
 * The name (and its own agent, if it has one) for this call: one for the voice and the customer's group, else the
 * voice's everyone-else name (ticked, else one with no groups), else null (the caller falls back to the single
 * agent name). Pure.
 */
export function pickPersona({ personas = [], voice = 'female', group = 'unknown' }) {
  const sameVoice = personas.filter((persona) => persona.voice === voice);
  const wanted = String(group ?? '').toLowerCase();
  const matched = wanted && wanted !== 'unknown' ? sameVoice.find((persona) => persona.groups.some((item) => item.toLowerCase() === wanted)) : null;
  return matched ?? sameVoice.find((persona) => persona.everyone) ?? sameVoice.find((persona) => !persona.groups.length) ?? null;
}

const keyFor = (name, groups) => `${clip(name, 120).toLowerCase()}|${groups.map((group) => group.toLowerCase()).sort().join(',')}`;

/**
 * Which of `groups` a customer's full name usually belongs to, or 'unknown' (shared across groups, unsure, too
 * short, or no AI provider). Never throws.
 */
export async function guessGroup(site, fullName, groups) {
  const name = clip(fullName, 120).replace(/^(mr|mrs|ms|miss|shri|sri|smt|kumari|dr)\.?\s+/i, '');
  if (!groups.length || name.replace(/[^\p{L}]/gu, '').length < 2) return 'unknown';
  const key = keyFor(name, groups);
  if (cache.has(key)) return cache.get(key);
  if (!isAiConfigured()) return 'unknown';
  try {
    const { data } = await generateJson({
      label: 'calling:persona',
      system:
        'A business picks which of its agent names introduces itself on a call, so the customer hears a name they feel at home with. ' +
        'Given a person\'s full name as used in India, say which of the listed groups the name is most commonly associated with. ' +
        'Answer "unknown" when the name is common across groups, or you are not sure.',
      prompt: `Groups: ${groups.join(', ')}\nFull name: ${name}`,
      schema: { type: 'object', properties: { group: { type: 'string', enum: [...groups, 'unknown'] } }, required: ['group'] },
      provider: nonSearchingProvider(),
      spend: { siteId: site.id, feature: 'calling' },
    });
    const group = groups.find((item) => item === data?.group) ?? 'unknown';
    cache.set(key, group);
    return group;
  } catch (err) {
    logger.warn(`Calling: could not choose an agent name for a customer: ${err.message}`);
    return 'unknown';
  }
}

/** For tests: what the model would have answered for a name. */
export const _rememberGroup = (fullName, groups, group) => cache.set(keyFor(clip(fullName, 120).replace(/^(mr|mrs|ms|miss|shri|sri|smt|kumari|dr)\.?\s+/i, ''), groups), group);
export const _clearGroupCache = () => cache.clear();
