/**
 * Where a customer is, from their PIN code, and the language the agent opens in (Calling → Settings → Voice,
 * name and language). Pure: a table of India Post's PIN prefixes, no lookups.
 *
 * A PIN code's first digits name its postal circle, which follows the state closely enough to choose a
 * language: 400–445 is Maharashtra, 600–643 Tamil Nadu, and so on (the longest prefix wins, so 403 is Goa
 * inside Maharashtra's range). A metro or Tier 1 city (Mumbai 400, Delhi 110…) is answered in English, as the
 * business asked: city people mostly expect it. Only the languages a site switches on are used; everywhere
 * else gets the starting language.
 */

/** The languages a call can open in, by Muktam's code (Settings → AI calling → Muktam starting language). */
export const CALL_LANGUAGES = { en: 'English', hi: 'Hindi', mr: 'Marathi', gu: 'Gujarati', ta: 'Tamil', te: 'Telugu', kn: 'Kannada', bn: 'Bengali' };

/** The regional ones a site may switch on (English is the metro and fallback language, never "regional"). */
export const REGIONAL_LANGUAGES = Object.keys(CALL_LANGUAGES).filter((code) => code !== 'en');

/** PIN prefix → state or region. Longest prefix wins. */
const PIN_REGIONS = [
  ['11', 'Delhi'],
  ['12', 'Haryana'], ['13', 'Haryana'],
  ['14', 'Punjab'], ['15', 'Punjab'], ['16', 'Punjab'], ['160', 'Chandigarh'],
  ['17', 'Himachal Pradesh'],
  ['18', 'Jammu and Kashmir'], ['19', 'Jammu and Kashmir'], ['194', 'Ladakh'],
  ...['20', '21', '22', '23', '24', '25', '26', '27', '28'].map((p) => [p, 'Uttar Pradesh or Uttarakhand']),
  ...['30', '31', '32', '33', '34'].map((p) => [p, 'Rajasthan']),
  ...['36', '37', '38', '39'].map((p) => [p, 'Gujarat']),
  ...['40', '41', '42', '43', '44'].map((p) => [p, 'Maharashtra']), ['403', 'Goa'],
  ...['45', '46', '47', '48'].map((p) => [p, 'Madhya Pradesh']),
  ['49', 'Chhattisgarh'],
  ['50', 'Telangana'],
  ...['51', '52', '53'].map((p) => [p, 'Andhra Pradesh']),
  ...['56', '57', '58', '59'].map((p) => [p, 'Karnataka']),
  ...['60', '61', '62', '63', '64'].map((p) => [p, 'Tamil Nadu']), ['605', 'Puducherry'],
  ...['67', '68', '69'].map((p) => [p, 'Kerala']),
  ...['70', '71', '72', '73', '74'].map((p) => [p, 'West Bengal']), ['737', 'Sikkim'], ['744', 'Andaman and Nicobar'],
  ...['75', '76', '77'].map((p) => [p, 'Odisha']),
  ['78', 'Assam'],
  ['790', 'Arunachal Pradesh'], ['791', 'Arunachal Pradesh'], ['792', 'Arunachal Pradesh'],
  ['793', 'Meghalaya'], ['794', 'Meghalaya'], ['795', 'Manipur'], ['796', 'Mizoram'],
  ['797', 'Nagaland'], ['798', 'Nagaland'], ['799', 'Tripura'],
  ...['80', '81', '82', '83', '84', '85'].map((p) => [p, 'Bihar or Jharkhand']),
].sort((a, b) => b[0].length - a[0].length);

/** The language a region speaks, among CALL_LANGUAGES; a region not listed opens in the starting language. */
const REGION_LANGUAGE = {
  Delhi: 'hi', Haryana: 'hi', Chandigarh: 'hi', 'Himachal Pradesh': 'hi', 'Uttar Pradesh or Uttarakhand': 'hi',
  Rajasthan: 'hi', 'Madhya Pradesh': 'hi', Chhattisgarh: 'hi', 'Bihar or Jharkhand': 'hi',
  Maharashtra: 'mr', Gujarat: 'gu',
  'Tamil Nadu': 'ta', Puducherry: 'ta',
  Telangana: 'te', 'Andhra Pradesh': 'te',
  Karnataka: 'kn',
  'West Bengal': 'bn', Tripura: 'bn',
};

/** Metro and Tier 1 cities by their PIN's first three digits: answered in English. Editable per site. */
export const METRO_PREFIXES = { 110: 'Delhi', 400: 'Mumbai', 560: 'Bengaluru', 600: 'Chennai', 700: 'Kolkata', 500: 'Hyderabad', 411: 'Pune', 380: 'Ahmedabad' };
export const DEFAULT_METRO_PREFIXES = Object.keys(METRO_PREFIXES);

/** A six-digit Indian PIN code from whatever was typed ("415 001", "PIN: 415001"), or null. Pure. */
export function pinCode(value) {
  const digits = String(value ?? '').replace(/\D/g, '');
  return /^[1-9]\d{5}$/.test(digits) ? digits : null;
}

/** The state or region a PIN code belongs to, or null. Pure. */
export function regionFor(pin) {
  const code = pinCode(pin);
  if (!code) return null;
  return PIN_REGIONS.find(([prefix]) => code.startsWith(prefix))?.[1] ?? null;
}

/**
 * The language a call opens in. `settings`: the profile's `localLanguage` ({ enabled, languages, metroPrefixes });
 * `fallback`: the starting language (Settings → AI calling). Returns { code, label, why, region }. Pure.
 */
export function callLanguage({ pincode, settings = {}, fallback = 'en' }) {
  const start = CALL_LANGUAGES[fallback] ? fallback : 'en';
  const plain = (why, region = null) => ({ code: start, label: CALL_LANGUAGES[start], why, region });
  if (!settings.enabled) return plain('the starting language');
  const pin = pinCode(pincode);
  if (!pin) return plain('no PIN code on the lead, so the starting language');
  const region = regionFor(pin);
  const metros = settings.metroPrefixes?.length ? settings.metroPrefixes : DEFAULT_METRO_PREFIXES;
  const metro = metros.find((prefix) => pin.startsWith(String(prefix)));
  if (metro) {
    const city = METRO_PREFIXES[metro] ?? 'a metro';
    return { code: 'en', label: 'English', why: `PIN ${pin} is ${city} (metro), so English`, region };
  }
  const wanted = REGION_LANGUAGE[region];
  if (wanted && (settings.languages ?? []).includes(wanted)) {
    return { code: wanted, label: CALL_LANGUAGES[wanted], why: `PIN ${pin} is in ${region}, so ${CALL_LANGUAGES[wanted]}`, region };
  }
  return plain(region ? `PIN ${pin} is in ${region}; ${wanted ? `${CALL_LANGUAGES[wanted]} is not switched on` : 'no regional language for it'}, so the starting language` : `PIN ${pin} is not one we know, so the starting language`, region);
}

/**
 * The agent's name for this call: the one set for its voice and the call's language, else that voice's default,
 * else the old single name. `names`: { female: { default, mr, … }, male: { … } }. Pure.
 */
export function agentNameFor({ names = {}, voice = 'female', language = 'en', fallback = '' }) {
  const forVoice = names[voice === 'male' ? 'male' : 'female'] ?? {};
  return String(forVoice[language] ?? '').trim() || String(forVoice.default ?? '').trim() || String(fallback ?? '').trim();
}
