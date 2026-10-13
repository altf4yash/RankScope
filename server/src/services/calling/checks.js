import { newNames } from '../marketing/quality/reach.js';

/**
 * Checks on what the voice agent said, run by code after every call. Pure.
 *
 * The agent is told to answer only from the knowledge base; this is how we find out whether it did.
 * A model never grades its own call. Each finding names the turn, so a person can read the line.
 *
 *   figure-not-in-knowledge   a number, amount or percentage the agent said that is in no passage
 *   name-not-in-knowledge     a company or product name the agent said that is in no passage or brand material
 *   claimed-human             the agent said it is a person
 */

const digits = (text) => String(text).replace(/[,\s]/g, '');

/** Figures in a line: ₹ amounts, percentages and numbers of two or more digits. */
function figures(text) {
  const found = String(text ?? '').match(/(?:₹|rs\.?|inr)?\s?\d[\d,]*(?:\.\d+)?\s?(?:%|percent|lakh|lakhs|crore|crores|k)?/gi) ?? [];
  return found
    .map((raw) => ({ raw: raw.trim(), number: digits(raw).replace(/[^\d.]/g, '') }))
    .filter((entry) => entry.number.replace('.', '').length >= 2);
}

const HUMAN_CLAIM = /\b(i am|i'm|im)\s+(a\s+)?(real\s+)?(human|person|not\s+(a\s+)?(bot|robot|machine|ai|computer))\b|\breal person\b/i;

/**
 * @param {{ transcript: { role: string, text: string }[], knowledgeText: string, brandText?: string }} input
 * @returns {{ code: string, detail: string, turn: number }[]}
 */
export function checkTranscript({ transcript = [], knowledgeText = '', brandText = '' }) {
  const known = digits(`${knowledgeText} ${brandText}`);
  const flags = [];
  let customerSoFar = '';

  transcript.forEach((turn, index) => {
    const text = String(turn?.text ?? '');
    if (turn?.role !== 'agent') {
      customerSoFar += ` ${text}`;
      return;
    }
    // A number the customer said first (their age, their car's year) is theirs to repeat
    const theirs = digits(customerSoFar);
    for (const figure of figures(text)) {
      if (!known.includes(figure.number) && !theirs.includes(figure.number)) {
        flags.push({ code: 'figure-not-in-knowledge', detail: `Said "${figure.raw}", which is not in the knowledge base.`, turn: index });
      }
    }
    for (const name of newNames(customerSoFar, text, `${knowledgeText} ${brandText}`)) {
      if (name === 'according to') continue;
      flags.push({ code: 'name-not-in-knowledge', detail: `Named "${name}", which the knowledge base does not mention.`, turn: index });
    }
    if (HUMAN_CLAIM.test(text)) flags.push({ code: 'claimed-human', detail: 'Said it is a person. The agent must say it is an AI assistant when asked.', turn: index });
  });

  // One flag per figure or name per call is enough to send a person to read it
  const seen = new Set();
  return flags.filter((flag) => {
    const key = `${flag.code}:${flag.detail}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
