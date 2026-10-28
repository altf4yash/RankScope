/**
 * Sample values for a template's variables, for a test send. Each variable is a kind (a name, a mobile number,
 * a date and time, what the enquiry is about…): known for the calling agent's own templates (templateSlots.js
 * `knownKinds`), otherwise read from the words around it ("Hi {{1}}" is a name, "on {{2}} at {{3}}" a date and a
 * time, "your {{2}} enquiry" what it is about). Samples saved with a template win. Plus the message filled in.
 */

const PLACEHOLDER = /\{\{\s*(\d+)\s*\}\}|\{#[a-z]{2,20}#\}|##var(\d+)##/gi;

const tomorrow = () => new Date(Date.now() + 24 * 3600_000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

/** Each kind's label and sample; `topic` is what the business is about, `brand` its name. */
const KINDS = {
  name: { label: 'Name', sample: () => 'Rahul' },
  phone: { label: 'Mobile number', sample: () => '98123 45678' },
  time: { label: 'Date and time', sample: () => `${tomorrow()}, 4:30 PM` },
  date: { label: 'Date', sample: () => tomorrow() },
  clock: { label: 'Time', sample: () => '4:30 PM' },
  topic: { label: "What it's about", sample: ({ topic }) => topic },
  plans: { label: "What it's about", sample: ({ topic }) => `${topic} plans` },
  outcome: { label: 'Call outcome', sample: () => 'Interested' },
  summary: { label: 'Call summary', sample: ({ topic }) => `Wants a quote for ${topic}.` },
  brand: { label: 'Brand', sample: ({ brand }) => brand },
  code: { label: 'Code', sample: () => '482913' },
  amount: { label: 'Amount', sample: () => '₹1,250' },
  other: { label: null, sample: ({ topic }) => topic },
};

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

/** The kind of every variable, read from the words around it. */
function guessKinds(body, count) {
  const found = slots(body);
  const at = (index) => found.find((item) => item.index === index) ?? { index, before: '', after: '' };
  const kinds = [];
  for (let index = 0; index < count; index += 1) {
    const { before, after } = at(index);
    const next = at(index + 1);
    let kind = 'other';
    if (index === 0 || /\b(hi|hello|dear|namaste)\s*,?\s*$/.test(before)) kind = 'name';
    else if (/\bon\s*$/.test(before) && /\bat\s*$/.test(next.before)) kind = 'date'; // "on {{2}} at {{3}}"
    else if (/\bat\s*$/.test(before) && kinds[index - 1] === 'date') kind = 'clock';
    else if (/\b(on|at|by|before)\s*$/.test(before)) kind = 'time';
    else if (/^\s*(enquiry|insurance|plan|policy|quote|request)/.test(after)) kind = 'topic';
    else if (/\babout\s*$/.test(before)) kind = 'plans';
    else if (/\b(code|otp)\b/.test(before)) kind = 'code';
    else if (/\b(amount|premium|rs\.?|₹)\s*$/.test(before)) kind = 'amount';
    kinds.push(kind);
  }
  return kinds;
}

const kindsFor = ({ body, count, kinds }) => (Array.isArray(kinds) && kinds.length === count ? kinds : guessKinds(body, count));

/** Values for `count` variables of `body`: saved samples first, else the kind's sample. */
export function sampleValues({ body, count, samples = [], kinds = null, topic = 'your enquiry', brand = 'our team' }) {
  const list = kindsFor({ body, count, kinds });
  return list.map((kind, index) => String(samples[index] ?? '').trim() || (KINDS[kind] ?? KINDS.other).sample({ topic, brand }));
}

/** What each variable is, in words ("Name", "Mobile number"…); a saved meaning wins. */
export function variableLabels({ body, count, meanings = [], kinds = null }) {
  const list = kindsFor({ body, count, kinds });
  return list.map((kind, index) => String(meanings[index] ?? '').trim() || (KINDS[kind] ?? KINDS.other).label || `Value ${index + 1}`);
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
