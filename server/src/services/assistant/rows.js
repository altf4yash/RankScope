/**
 * A field whose value is a list of rows (an objective: goal | metric | target | priority) declares its
 * `columns`. The model is asked for "a | b | c" lines, and answers that way only some of the time: found
 * live, it sent plain sentences and every metric and priority came out blank. So code shapes each line
 * whatever the model wrote: the first column is the text, a column with options gets one of them (as
 * written, else the option its words name, else the option the row's own text points to through the
 * column's `match` words, else its `fallback`), and a `fact` column (a target) is kept only when the
 * business gave that value. Pure.
 */

const squash = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const BULLET = /^[^\S\n]*(?:[-*•]|\d+[.)])[^\S\n]+/;

/** Cleans a column spec sent by the browser. */
export function safeColumns(columns) {
  if (!Array.isArray(columns)) return null;
  const list = columns.slice(0, 6).map((column) => ({
    name: String(column?.name ?? '').slice(0, 30),
    options: Array.isArray(column?.options) ? column.options.map(String).slice(0, 30) : null,
    fact: column?.fact === true,
    fallback: column?.fallback == null ? null : String(column.fallback).slice(0, 30),
    match:
      column?.match && typeof column.match === 'object'
        ? Object.fromEntries(
            Object.entries(column.match)
              .slice(0, 30)
              .map(([option, words]) => [String(option).slice(0, 30), (Array.isArray(words) ? words : []).map((word) => String(word).toLowerCase().slice(0, 30)).filter(Boolean).slice(0, 20)]),
          )
        : null,
  }));
  return list.length && list.every((column) => column.name) ? list : null;
}

/** How the model is told the shape of each line. */
export function describeColumns(columns) {
  return columns
    .map((column) => (column.options?.length ? `${column.name} (one of: ${column.options.join('/')})` : column.fact ? `${column.name} (only one the person gave, else empty)` : column.name))
    .join(' | ');
}

/** The option a piece of text names: the option itself, or its singular/plural. */
function optionNamed(text, options) {
  const words = String(text ?? '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return (
    options.find((option) => option.toLowerCase() === String(text ?? '').trim().toLowerCase()) ??
    options.find((option) => words.some((word) => word === option || `${word}s` === option || word === `${option}s`)) ??
    null
  );
}

/** The option whose `match` word comes first in the text ("qualified enquiries…" → leads). */
function optionMatched(text, match) {
  if (!match) return null;
  const lower = String(text ?? '').toLowerCase();
  let best = null;
  for (const [option, words] of Object.entries(match)) {
    for (const word of words) {
      const at = lower.search(new RegExp(`\\b${escape(word)}`));
      if (at !== -1 && (!best || at < best.at)) best = { option, at };
    }
  }
  return best?.option ?? null;
}

/**
 * Each line shaped to the columns. Returns the value and the names of `fact` columns left empty on any
 * row, so the answer can say they are the person's to set.
 */
export function tidyRows(value, columns, knownText = '') {
  const known = squash(knownText);
  const empty = new Set();
  const lines = String(value ?? '')
    .split('\n')
    .map((line) => line.replace(BULLET, '').trim())
    .filter(Boolean)
    .map((line) => {
      const given = line.split('|').map((part) => part.trim());
      const text = given[0] ?? '';
      const parts = columns.map((column, index) => {
        if (index === 0) return text;
        const part = given[index] ?? '';
        if (column.options?.length) {
          const offered = (option) => (option && column.options.includes(option) ? option : null);
          return optionNamed(part, column.options) ?? offered(optionMatched(part, column.match)) ?? offered(optionMatched(text, column.match)) ?? offered(column.fallback) ?? '';
        }
        if (column.fact) {
          const keep = part && known.includes(squash(part));
          if (!keep) empty.add(column.name);
          return keep ? part : '';
        }
        return part;
      });
      return parts[0] ? parts.join(' | ') : null;
    })
    .filter(Boolean);
  return { value: lines.join('\n'), emptyFacts: [...empty] };
}
