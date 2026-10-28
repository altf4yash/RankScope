/**
 * The WhatsApp templates the calling agent sends, and how to find each among a site's approved MSG91
 * templates. A slot's `variables` is how many values the server sends, in order (calling/advisor.js
 * whatsappParams, calling/rules.js followupMessages): a template with another count is refused or reads
 * wrong, so it is never picked. Pure, so the server's tests cover it.
 */
// `kinds`: what the server puts in each variable, in order, so a test send can label and fill them truly
export const CALLING_TEMPLATE_SLOTS = [
  { key: 'missed', label: 'Missed-call WhatsApp', variables: 3, names: ['missed_call_followup'], hint: /miss/i, kinds: ['name', 'brand', 'topic'] },
  { key: 'details', label: 'Details for a customer', variables: 2, names: ['call_details', 'enquiry_details'], hint: /detail/i, kinds: ['name', 'topic'] },
  { key: 'alert', label: 'Advisor alert', variables: 6, names: ['advisor_call_alert'], hint: /alert/i, kinds: ['name', 'phone', 'topic', 'outcome', 'summary', 'time'] },
  { key: 'reminder', label: 'Callback reminder', variables: 4, names: ['advisor_callback_reminder'], hint: /remind/i, kinds: ['name', 'phone', 'time', 'topic'] },
];

/** What each variable of a known calling template holds (`kinds`), or null for any other template. Pure. */
export function knownKinds(name, count) {
  const slot = CALLING_TEMPLATE_SLOTS.find((item) => item.names.includes(name));
  return slot && slot.variables === count ? slot.kinds : null;
}

const approved = (templates) => (templates ?? []).filter((template) => template.status === 'APPROVED');

/**
 * The approved template for each slot that is still empty in `current` ({ [slot.key]: name }): a known
 * name first, else one whose name says what it is for, always with the slot's number of variables and
 * never one already used by another slot. Returns { [slot.key]: { name, language } } for the slots filled.
 */
export function suggestTemplates(templates, current = {}) {
  const pool = approved(templates);
  const used = new Set(Object.values(current).filter(Boolean));
  const picks = {};
  for (const slot of CALLING_TEMPLATE_SLOTS) {
    if (current[slot.key]) continue;
    const fits = pool.filter((template) => template.variables === slot.variables && !used.has(template.name));
    const pick = slot.names.map((name) => fits.find((template) => template.name === name)).find(Boolean)
      ?? fits.find((template) => slot.hint.test(template.name));
    if (!pick) continue;
    picks[slot.key] = { name: pick.name, language: pick.language };
    used.add(pick.name);
  }
  return picks;
}

/** Why a typed template name will not work through MSG91, in words, or null when it will. */
export function templateProblem(templates, slotKey, name) {
  const wanted = String(name ?? '').trim();
  if (!wanted || !templates) return null;
  const slot = CALLING_TEMPLATE_SLOTS.find((item) => item.key === slotKey);
  const found = (templates ?? []).filter((template) => template.name === wanted);
  if (!found.length) return `No template named "${wanted}" in MSG91 for this number.`;
  const ok = found.find((template) => template.status === 'APPROVED');
  if (!ok) return `"${wanted}" is ${found[0].status.toLowerCase()} in MSG91, not approved yet.`;
  if (slot && ok.variables !== slot.variables) {
    return `"${wanted}" has ${ok.variables} variable${ok.variables === 1 ? '' : 's'}; this message sends ${slot.variables}.`;
  }
  return null;
}
