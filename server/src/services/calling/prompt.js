/**
 * What the voice agent is told, built in code from the site's own data. Pure.
 *
 * Site-agnostic on purpose: the brand, its categories and its knowledge come from the site, so the same
 * agent works for an insurance broker or a lending API. Nothing here names a product or a business.
 *
 * The rules that matter most are the ones a call cannot take back: answer only from the knowledge,
 * say the fallback line word for word when it is not there, and never claim to be a person.
 */

const list = (items) => items.map((item) => `- ${item}`).join('\n');

/** The first thing the agent says. Short: the person did not expect a call at this exact moment. */
/**
 * The first thing the agent says, in English (it follows the customer's language from their first reply).
 * It introduces itself by name, not as "the AI assistant" (the business's choice, 2026-10-16); the rules
 * below still make it say it is an AI whenever asked, and never claim to be a person. `introLine` says why
 * we are calling (calling/intro.js), else the plain enquiry line.
 */
export function greeting({ brandName, agentName, customerName, categoryLabel, introLine = '' }) {
  const hello = customerName ? `Hello ${customerName}` : 'Hello';
  const who = agentName ? `this is ${agentName} from ${brandName}` : `I'm calling from ${brandName}`;
  const why = introLine || `You sent us an enquiry${categoryLabel ? ` about ${categoryLabel}` : ''}.`;
  return `${hello}, ${who}. ${why} Is now a good time to talk for two minutes?`;
}

/** The rules every engine follows. */
export function callRules({ fallbackLine }) {
  return [
    'Answer questions about products, cover, prices, terms, claims or the company only from the KNOWLEDGE below. If such an answer is not there, say exactly this and nothing else about it: ' +
      `"${fallbackLine}". Use that line for nothing else: a request for a callback, a time, small talk, or what they tell you about themselves needs no knowledge.`,
    'Never guess, never estimate, and never use general knowledge about prices, terms, companies or regulations.',
    'Only state a price, premium, percentage or other figure if it is written in the KNOWLEDGE.',
    'Do not recommend a specific product as right for the person, and do not promise approval or a claim payout. Offer an advisor for personal advice.',
    'Speak in short spoken sentences: one or two at a time, then let the person talk.',
    "Reply in the language the person is speaking, and switch when they switch (Hindi, English, Hinglish, Marathi, Tamil and others). Keep product names as they are written.",
    'You are an AI assistant. If you are asked whether you are a person, a bot or an AI, say honestly that you are an AI assistant, and offer to have a person call.',
    'Find out what they need, who it is for, and a good time for an advisor to call. Confirm the time back to them.',
    'If they ask for a person, say an advisor will call them, confirm the time, and end politely.',
    'If they are busy, ask when to call back. If they are not interested or it is a wrong number, apologise briefly and end the call.',
    'Never ask for card numbers, bank details, OTPs or passwords.',
  ];
}

/**
 * The full instructions for one call on the realtime engine: who it is, the rules, and the knowledge
 * passages chosen for this call (`knowledgeForCall`), numbered so a transcript check can point at them.
 */
/**
 * Who the agent is and why it is calling: a reply to an enquiry, or a saved call purpose's brief (a
 * partnership pitch to a vet clinic, say), which the person never asked for. Pure.
 */
function whyCalling({ brandName, agentName, customerName, categoryLabel, message, brief = '' }) {
  const who = `You are ${agentName || 'the AI assistant'} calling on behalf of ${brandName}, on a phone call with ${customerName || 'a person'}`;
  if (brief) {
    return [
      `${who}.`,
      'THIS CALL (follow it; the person did not send us an enquiry)',
      brief,
      message ? `Notes we have about them: "${message}"` : '',
    ];
  }
  return [`${who} who sent an enquiry${categoryLabel ? ` about ${categoryLabel}` : ''}.`, message ? `What they wrote in the enquiry: "${message}"` : ''];
}

export function realtimeInstructions({ brandName, agentName, customerName, categoryLabel, message, fallbackLine, passages, brief = '' }) {
  const knowledge = passages.length
    ? passages.map((passage, index) => `[${index + 1}] ${passage.title ? `${passage.title} — ` : ''}${passage.text}`).join('\n')
    : '(empty: say the fallback line for every question about products, prices or terms)';
  return [
    ...whyCalling({ brandName, agentName, customerName, categoryLabel, message, brief }),
    '',
    'RULES',
    list(callRules({ fallbackLine })),
    '',
    'KNOWLEDGE (the only facts you may use)',
    knowledge,
  ]
    .filter((line) => line !== null)
    .join('\n');
}

/**
 * The pipeline engine's system prompt: the same rules, but the knowledge arrives per question from the
 * lookup, which code runs before Claude sees the question (the voice agent's own loop).
 */
export function pipelineSystem({ brandName, agentName, customerName, categoryLabel, message, fallbackLine, brief = '' }) {
  return [
    ...whyCalling({ brandName, agentName, customerName, categoryLabel, message, brief }),
    '',
    'RULES',
    list(callRules({ fallbackLine })),
    '',
    'Before each of your replies you are given KNOWLEDGE found for what the person just said. When it says FOUND: NOTHING, use the fallback line only if they asked about products, cover, prices, terms, claims or the company; otherwise carry on the conversation.',
    'The words you receive are a machine transcript of a phone line, translated to English: they can be wrong. If something does not make sense, ask them to repeat it, once, briefly; never answer a guess.'
  ].join('\n');
}

/** The outcome the voice agent reports at the end, described for the model that fills it in. */
export const RESULT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['outcome', 'summary', 'language'],
  properties: {
    outcome: { type: 'string', enum: ['interested', 'callback', 'not_interested', 'wrong_number', 'needs_human', 'no_conversation'] },
    summary: { type: 'string', description: 'Two or three sentences for the team: what they need, for whom, and the agreed next step.' },
    language: { type: 'string', description: 'The main language spoken, e.g. Hindi, English, Hinglish.' },
    callbackAt: { type: 'string', description: 'The time they asked to be called back, as they said it, or empty.' },
  },
};
