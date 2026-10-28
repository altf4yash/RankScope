/**
 * Sample values for a template's variables, for a test send: what the template says it needs, read from the
 * words around each variable ("Hi {{1}}" is a name, "on {{2}}" a time, "your {{2}} enquiry" what it is about),
 * else the samples saved with the template. Plus the message as it would read, filled in.
 */

const PLACEHOLDER = /\{\{\s*(\d+)\s*\}\}|\{#[a-z]{2,20}#\}|##var(\d+)##/gi;

/** The variables in order: `[{ index, before, after }]` with the text around each. */
function slots(body) {
  const text = String(body ?? '');
  const out = [];
  let match;
  let n = 0;
  PLACEHOLDER.lastIndex = 0;
  while ((match = PLACEHOLDER.exec(text))) {
    n += 1;
    const index = Number(match[1] ?? match[2] ?? n) - 1;
    out.push({ index, before: text.slice(Math.max(0, match.index - 40), match.index).toLowerCase(), after: text.slice(match.index + match[0].length, match.index + match[0].length + 30).toLowerCase() });
  }
  return out;
}

const tomorrowAt = () => {
  const date = new Date(Date.now() + 24 * 3600_000);
  return `${date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, 4:30 PM`;
};

/** One sample for a variable, from its surroundings. */
function guess({ index, before, after }, topic) {
  if (index === 0 || /\b(hi|hello|dear|namaste)\s*,?\s*$/.test(before)) return 'Rahul';
  if (/\b(on|at|by|before)\s*$/.test(before)) return tomorrowAt();
  if (/^\s*(enquiry|insurance|plan|policy|quote|request)/.test(after)) return topic;
  if (/\babout\s*$/.test(before)) return `${topic} plans`;
  if (/\b(code|otp)\b/.test(before)) return '482913';
  if (/\b(amount|premium|rs\.?|₹)\s*$/.test(before)) return '₹1,250';
  return topic;
}

/**
 * Values for `count` variables of `body`: saved samples first, else guessed. `topic` is what the business is about
 * (the site's first category, e.g. "pet insurance").
 */
export function sampleValues({ body, count, samples = [], topic = 'your enquiry' }) {
  const found = slots(body);
  return Array.from({ length: count }, (_, index) => {
    const saved = String(samples[index] ?? '').trim();
    if (saved) return saved;
    const slot = found.find((item) => item.index === index) ?? { index, before: '', after: '' };
    return guess(slot, topic);
  });
}

/** What each variable is, in words, from the same reading of the text ("Name", "Date and time"…). */
export function variableLabels({ body, count, meanings = [] }) {
  const found = slots(body);
  return Array.from({ length: count }, (_, index) => {
    if (String(meanings[index] ?? '').trim()) return meanings[index];
    const { before = '', after = '' } = found.find((item) => item.index === index) ?? {};
    if (index === 0 || /\b(hi|hello|dear|namaste)\s*,?\s*$/.test(before)) return 'Name';
    if (/\b(on|at|by|before)\s*$/.test(before)) return 'Date and time';
    if (/^\s*(enquiry|insurance|plan|policy|quote|request)/.test(after) || /\babout\s*$/.test(before)) return "What it's about";
    if (/\b(code|otp)\b/.test(before)) return 'Code';
    if (/\b(amount|premium|rs\.?|₹)\s*$/.test(before)) return 'Amount';
    return `Value ${index + 1}`;
  });
}

/** The message as it would read with these values. */
export function fillMessage(body, values = []) {
  let n = 0;
  return String(body ?? '').replace(PLACEHOLDER, (whole, wa, var91) => {
    n += 1;
    const index = Number(wa ?? var91 ?? n) - 1;
    const value = String(values[index] ?? '').trim();
    return value || whole;
  });
}
