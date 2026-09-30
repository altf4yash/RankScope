/**
 * The facts a generator refuses to invent, and how a reviewer fills them in.
 *
 * A grounded model will happily produce a confident-looking broker licence number or starting
 * premium. On an IRDAI-licensed broker's site that is a liability, so the generators are told to
 * leave an inline token instead:
 *
 *   "...our IRDAI registration is [[licence-number]] and cover starts from [[starting-premium]]."
 *
 * plus a declaration of what each one is. This module is the machinery around that: find the tokens
 * wherever they ended up, show the sentence each sits in, substitute the reviewer's answers, and
 * tell the publish gate whether any are left.
 *
 * Deliberately tolerant of a sloppy model. A token with no declaration still gets a field (labelled
 * by its id), and a declaration with no token still gets a field (flagged as having no location).
 * Neither is silently dropped, because a dropped one ships as "[[licence-number]]" on a live page.
 */

const TOKEN = /\[\[([a-z0-9][a-z0-9-]{0,48})\]\]/gi;
const CONTEXT_CHARS = 70;

/** Deep-maps every string in a content object, leaving its shape alone. */
export function mapStrings(value, fn) {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map((entry) => mapStrings(entry, fn));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, mapStrings(entry, fn)]));
  }
  return value;
}

/** Every string in a content object, flattened, for scanning. */
function strings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((entry) => strings(entry, out));
  else if (value && typeof value === 'object') Object.values(value).forEach((entry) => strings(entry, out));
  return out;
}

/** The sentence fragment a token sits in, so the reviewer can see what they are answering. */
function contextFor(text, id) {
  const index = text.search(new RegExp(`\\[\\[${id}\\]\\]`, 'i'));
  if (index < 0) return null;
  const start = Math.max(0, index - CONTEXT_CHARS);
  const end = Math.min(text.length, index + id.length + 4 + CONTEXT_CHARS);
  return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`;
}

/** Token ids present in the copy, in the order they first appear. */
export function findTokens(content) {
  const seen = [];
  for (const text of strings(content)) {
    for (const match of text.matchAll(TOKEN)) {
      const id = match[1].toLowerCase();
      if (!seen.includes(id)) seen.push(id);
    }
  }
  return seen;
}

/**
 * The fill-in form: one field per fact, whether it was declared, found in the copy, or both.
 *
 * @param {object} content a generator's output
 * @returns {{id,label,hint,context,inCopy,declared}[]}
 */
export function placeholderFields(content) {
  const declared = new Map(
    (content?.placeholders ?? [])
      .map((entry) => (typeof entry === 'string' ? { id: null, label: entry } : entry))
      .filter((entry) => entry?.label || entry?.id)
      .map((entry) => [String(entry.id ?? entry.label).toLowerCase(), entry]),
  );
  const inCopy = findTokens(content);
  const texts = strings(content);

  const fields = inCopy.map((id) => {
    const entry = declared.get(id);
    return {
      id,
      label: entry?.label ?? id.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()),
      hint: entry?.hint ?? null,
      context: texts.map((text) => contextFor(text, id)).find(Boolean) ?? null,
      inCopy: true,
      declared: Boolean(entry),
    };
  });

  // Declared but never placed: still shown, because the fact is still missing from the page even
  // though there is no gap to drop it into.
  for (const [id, entry] of declared) {
    if (inCopy.includes(id)) continue;
    fields.push({
      id,
      label: entry.label ?? id,
      hint: entry.hint ?? null,
      context: null,
      inCopy: false,
      declared: true,
    });
  }
  return fields;
}

/**
 * Substitutes the reviewer's answers into the copy.
 *
 * An empty or missing answer leaves its token alone, so a half-finished form cannot strip a marker
 * and let the draft slip past the publish gate.
 */
export function applyFills(content, fills = {}) {
  const lookup = new Map(Object.entries(fills).map(([id, value]) => [id.toLowerCase(), String(value ?? '').trim()]));
  const used = new Set();

  const filled = mapStrings(content, (text) =>
    text.replace(TOKEN, (token, id) => {
      const value = lookup.get(String(id).toLowerCase());
      if (!value) return token;
      used.add(String(id).toLowerCase());
      return value;
    }),
  );

  // Drop declarations that no longer have a token anywhere, so the list shrinks as work is done
  const remaining = findTokens(filled);
  filled.placeholders = (content.placeholders ?? [])
    .map((entry) => (typeof entry === 'string' ? { id: null, label: entry } : entry))
    .filter((entry) => {
      const id = String(entry.id ?? entry.label ?? '').toLowerCase();
      return !used.has(id) && (remaining.includes(id) || !entry.id);
    });

  return { content: filled, applied: [...used], remaining };
}

/** What the publish gate checks: a token left in the copy would ship as literal `[[…]]`. */
export const unfilledTokens = (content) => findTokens(content);
