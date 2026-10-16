import { generateJson, isAiConfigured, nonSearchingProvider } from '../ai/aiClient.js';
import { logger } from '../../utils/logger.js';

/**
 * A best guess at whether a first name is usually a man's or a woman's, used only to pick which of two
 * voices calls (Settings → AI calling: a female-voice agent and a male-voice one). Names are often
 * shared (Kiran, Jyoti, Sunny), so "unknown" is a normal answer, and a wrong guess only changes the voice.
 * Nothing else is inferred from a name. A salutation on the lead, when there is one, wins over the guess.
 *
 * Cached per first name in memory, so a name is asked about once per process.
 */

const cache = new Map();
export const GENDERS = ['male', 'female', 'unknown'];

/** Mr / Ms / Mrs / Miss / Shri / Smt / Kumari at the start of a name or a salutation field. Pure. */
export function genderFromSalutation(text) {
  const word = String(text ?? '').trim().toLowerCase().replace(/[.\s].*$/, '');
  if (['mr', 'shri', 'sri', 'master'].includes(word)) return 'male';
  if (['ms', 'mrs', 'miss', 'smt', 'kumari', 'km'].includes(word)) return 'female';
  return null;
}

/** The first given name, without a salutation: "Mr. Ravi Kumar" → "ravi". Pure. */
export function firstName(name) {
  const words = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length && genderFromSalutation(words[0])) words.shift();
  return (words[0] ?? '').toLowerCase().replace(/[^\p{L}]/gu, '');
}

const SCHEMA = {
  type: 'object',
  properties: { gender: { type: 'string', enum: GENDERS } },
  required: ['gender'],
};

export async function guessGender(site, name, { salutation = null } = {}) {
  const told = genderFromSalutation(salutation) ?? genderFromSalutation(name);
  if (told) return told;
  const first = firstName(name);
  if (first.length < 2) return 'unknown';
  if (cache.has(first)) return cache.get(first);
  if (!isAiConfigured()) return 'unknown';
  try {
    const { data } = await generateJson({
      label: 'calling:voice',
      system: 'You say whether a first name, as used in India, is usually given to a man or a woman. Answer "unknown" when it is commonly used for both, or you are not sure.',
      prompt: `First name: ${first}`,
      schema: SCHEMA,
      provider: nonSearchingProvider(),
      spend: { siteId: site.id, feature: 'calling' },
    });
    const gender = GENDERS.includes(data?.gender) ? data.gender : 'unknown';
    cache.set(first, gender);
    return gender;
  } catch (err) {
    logger.warn(`Calling: could not guess a voice for "${first}": ${err.message}`);
    return 'unknown';
  }
}

/** For tests. */
export const _clearGenderCache = () => cache.clear();
