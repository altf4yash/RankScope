/**
 * Two things a search-grounded writer leaves in social copy, found on the first scheduled test post:
 *
 *   - **Footnote markers** ("…not covered.[1]"). They point at a sources list an article has and a post
 *     does not, so on Facebook they are noise. The engine strips them from everything it writes.
 *   - **Other companies named**, often with what their policy says ("HDFC ERGO's policy wording
 *     excludes…"). Whether a business may name another publicly is a compliance decision, so the review
 *     warns and the approver decides. A name the brand profile mentions (a partner listed in the
 *     profile or its review notes) is not flagged.
 *
 * Pure. Industry-agnostic: organisation shapes, not a list of insurers.
 */

/** `[1]`, `[3]`, `[1, 2]`, `[2-4]`: a footnote number, not a Markdown link (`[text](url)`). */
const MARKER = /[^\S\n]?\[\d{1,3}(?:\s*[,–-]\s*\d{1,3})*\](?!\()/g;

export const citationMarkers = (text) => String(text ?? '').match(MARKER)?.map((marker) => marker.trim()) ?? [];

/** Every string in a body, with footnote markers removed. Pure. */
export function stripCitationMarkers(value) {
  if (typeof value === 'string') return value.replace(MARKER, '');
  if (Array.isArray(value)) return value.map(stripCitationMarkers);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, stripCitationMarkers(entry)]));
  return value;
}

const WORD = "[A-Z][A-Za-z0-9&.'-]*";
const JOIN = '(?:\\s+(?:of|and|&|the|de|for)\\s+|\\s+)';
const PHRASE = `${WORD}(?:${JOIN}${WORD}){0,3}`;

/** Words that end an organisation's name, across industries. */
const ORG_SUFFIX = '(?:Bank|Insurance|Assurance|General|Lombard|ERGO|Life|Allianz|Ltd\\.?|Limited|Pvt\\.?|Inc\\.?|LLC|LLP|Corporation|Corp\\.?|Group|Holdings|Finance|Financial|Capital|Technologies|Pharma|Motors|Industries)';

/** A name followed by what it offers or says: "Bank of India's policy", "Acme's plans". */
const POSSESSIVE = new RegExp(`\\b(${PHRASE})['’]s\\s+(?:dog-health\\s+|pet\\s+|health\\s+)?(?:policy|policies|plan|plans|wording|cover|coverage|terms|product|products|scheme|schemes|offer|offers|app|service)\\b`, 'g');
const SUFFIXED = new RegExp(`\\b(${WORD}(?:${JOIN}${WORD}){0,3}?\\s+${ORG_SUFFIX})\\b`, 'g');

const SUFFIX_WORD = new RegExp(`^${ORG_SUFFIX}$`);
const JOINERS = new Set(['of', 'and', '&', 'the', 'de', 'for']);

/**
 * Is this the brand itself (or a name it already uses)? Its distinctive words are compared, without a
 * trailing "Insurance" / "Bank" / "Ltd": "TommyAndFurry Insurance" is the brand when the profile says
 * "TommyAndFurry". Every distinctive word must appear, so "Bank of India" is not excused by "India".
 */
function isKnown(name, known) {
  const words = name.split(/\s+/).filter((word) => !JOINERS.has(word.toLowerCase()));
  while (words.length > 1 && SUFFIX_WORD.test(words.at(-1))) words.pop();
  return words.length > 0 && words.every((word) => new RegExp(`(^|[^a-z0-9])${word.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(known));
}

/** Sentence-starting filler a capitalised-phrase match can drag in. */
const LEADING = /^(?:The|A|An|Your|Our|Their|This|That|Some|Many|Most|Every|Each|Check|Compare|Read|Ask|See|Why|How|What|When|With|For|At|In|On|By|From)\s+/;

/**
 * Organisation names in a text that `allowed` (the brand's own material) does not mention. Pure.
 *
 * @param {string} text    the piece's copy
 * @param {string} allowed everything the brand has said about itself (profile JSON, its names)
 */
export function companyNames(text, allowed = '') {
  const source = String(text ?? '');
  const known = String(allowed ?? '').toLowerCase();
  const found = new Map();
  for (const pattern of [POSSESSIVE, SUFFIXED]) {
    for (const match of source.matchAll(pattern)) {
      let name = match[1].trim();
      while (LEADING.test(name)) name = name.replace(LEADING, '');
      const key = name.toLowerCase();
      if (name.length < 3 || known.includes(key) || isKnown(name, known) || found.has(key)) continue;
      // One capitalised word with no organisation shape ("Insurance" alone, "Life") is not a company
      if (!/\s/.test(name) && !/^[A-Z0-9&]{2,}$/.test(name) && !/['’]s\s/.test(match[0])) continue;
      found.set(key, name);
    }
  }
  // "HDFC ERGO" and "HDFC ERGO's policy" are one name
  const names = [...found.values()];
  return names.filter((name) => !names.some((other) => other !== name && other.toLowerCase().includes(name.toLowerCase())));
}
