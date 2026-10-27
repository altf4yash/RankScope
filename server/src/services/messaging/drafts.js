import { generateJson, isAiConfigured, nonSearchingProvider } from '../ai/aiClient.js';
import { costOf } from '../ai/spend.js';
import { searchPassages } from '../calling/knowledge.js';
import { conversationText, DEFAULT_HOLDING_REPLY, withDisclaimers } from './inbox.js';

/**
 * Drafts one WhatsApp reply. The model writes the words; code decides what it may draw on (the passages
 * the knowledge search found, the brand digest, the conversation) and what happens when there is nothing
 * to answer from: the holding reply, written by code, so a question the knowledge cannot answer never gets
 * a guess. Disclaimers are appended by code. A non-searching model, so nothing from the web slips in.
 */

const SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string' },
    answered: { type: 'boolean' },
    usedSources: { type: 'array', items: { type: 'string' } },
  },
  required: ['reply', 'answered', 'usedSources'],
};

const SYSTEM = [
  'You draft one WhatsApp reply for a business to a customer who wrote to it. A person at the business reads it before it is sent.',
  'Answer only from the knowledge passages and the brand briefing you are given. Never add a figure, price, percentage, date,',
  'name of a company, insurer, product or person, or a claim that is not in them. If they do not answer the question, set',
  'answered to false and leave reply empty: code sends a holding reply and a person takes over.',
  'Write like a helpful person at the business, in the language and script the customer used (Hindi, Hinglish or English).',
  'Keep it short: two to four sentences, no headings, no lists unless the customer asked for steps, at most one emoji.',
  'Never say you are a person; if asked, say you are the business\'s assistant. Never ask for card numbers, OTPs or passwords.',
  'Do not repeat a greeting the conversation already had. Do not sign the message with a name.',
  'usedSources: the ids of the passages your reply relies on.',
].join('\n');

/** What the model is told about the customer's request, decided by code. Pure. */
export function intentNote(intent, { callback = null } = {}) {
  if (intent === 'callback') {
    if (callback?.action === 'call' || callback?.action === 'queued') return 'The customer asked to be called. A call has been booked now: tell them we will call them shortly.';
    if (callback?.action === 'schedule') return `The customer asked to be called. A call is booked for ${callback.when}: tell them that time.`;
    if (callback?.action === 'duplicate') return 'The customer asked to be called. A call to them is already booked: tell them we will call them soon.';
    if (callback?.action === 'person') return 'The customer asked to be called at a time they named. Tell them an advisor will call them then, repeating their time in their own words.';
    return 'The customer asked to be called. Tell them an advisor will call them; do not promise a time.';
  }
  if (intent === 'human') return 'The customer wants a person. Tell them an advisor will reply here soon; answer their question too if the passages cover it.';
  if (intent === 'greeting') return 'The customer only greeted. Greet them back briefly and ask how you can help.';
  if (intent === 'media') return 'The customer sent a photo or a file with no text. Thank them and say an advisor will look at it.';
  return '';
}

const modelWriter = async ({ system, prompt, siteId, number }) => {
  const result = await generateJson({
    label: 'messaging:reply',
    system,
    prompt,
    schema: SCHEMA,
    provider: nonSearchingProvider(),
    spend: { siteId, feature: 'messaging', entityType: 'messaging_conversation', entityId: number },
  });
  return { data: result.data, costUsd: costOf(result.usage) };
};
let writer = modelWriter;
let forceAi = false;

/** For tests: a stand-in for the model, `({ system, prompt }) => ({ data, costUsd })`; null restores it. */
export function _setWriter(fn) {
  writer = fn ?? modelWriter;
  forceAi = Boolean(fn);
}

const lastInbound = (messages) => messages.filter((message) => message.direction === 'inbound').slice(-2);
const strip = (text) => String(text ?? '').replace(/[ \t]*\[\d+\]/g, '').replace(/[ \t]+\n/g, '\n').trim();

/**
 * One draft: `{ body, sources, costUsd, by }` where `by` is 'model' or 'holding'. `passages` are the
 * site's calling knowledge, `digest` the brand digest, `compliance` its compliance block.
 */
export async function writeDraft({ siteId, number, messages = [], intent = 'question', passages = [], digest = '', category = '', compliance = {}, holdingReply = '', callback = null }) {
  const holding = { body: holdingReply || DEFAULT_HOLDING_REPLY, sources: [], costUsd: 0, by: 'holding' };
  const asked = lastInbound(messages).map((message) => message.body ?? '').join(' ');
  const search = searchPassages(passages, asked, { category, limit: 4 });
  // A question with nothing in the knowledge gets the holding reply without asking the model
  if (intent === 'question' && !search.found) return holding;
  if (!forceAi && !isAiConfigured()) return { ...holding, note: 'No AI provider is set up (Settings → AI), so the holding reply was drafted.' };

  const knowledge = search.results.length
    ? search.results.map((passage) => `[${passage.id}] ${passage.title ? `${passage.title}: ` : ''}${String(passage.text).slice(0, 900)}`).join('\n\n')
    : '(none)';
  const note = intentNote(intent, { callback });
  const prompt = [digest, '', '# Knowledge passages', knowledge, '', '# Conversation (oldest first)', conversationText(messages), '', note ? `# What code decided\n${note}` : '', '', 'Draft the next reply from the business.']
    .filter((line) => line !== null)
    .join('\n');

  const { data, costUsd } = await writer({ system: SYSTEM, prompt, siteId, number });
  const ids = new Set(search.results.map((passage) => String(passage.id)));
  const used = (Array.isArray(data?.usedSources) ? data.usedSources : []).map(String).filter((id) => ids.has(id));
  const reply = strip(data?.reply);
  // An unanswered question is the holding reply; a callback, a greeting or media still gets the model's words
  if (!reply || (data?.answered === false && intent === 'question')) return { ...holding, costUsd: costUsd ?? 0 };
  const sources = search.results.filter((passage) => used.includes(String(passage.id))).map(({ id, title, url }) => ({ id, title: title ?? null, url: url ?? null }));
  return { body: withDisclaimers(reply, compliance.disclaimers ?? []), sources, costUsd: costUsd ?? 0, by: 'model', usedTexts: search.results.filter((passage) => used.includes(String(passage.id))).map((passage) => passage.text) };
}
