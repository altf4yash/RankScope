import { generateJson, nonSearchingProvider } from '../ai/aiClient.js';
import { logger } from '../../utils/logger.js';
import { OUTCOMES } from './rules.js';

/**
 * The outcome and summary of an answered call, read from its transcript, for when the voice engine sent
 * none (Muktam's Variable Extraction left empty). The model only reads what was said; code checks the
 * outcome is one of ours and drops anything else. Never throws: no provider, or a failed call, is null.
 */

const SCHEMA = {
  type: 'object',
  properties: {
    outcome: { type: 'string', enum: OUTCOMES },
    summary: { type: 'string' },
    callbackTime: { type: 'string' },
  },
  required: ['outcome', 'summary', 'callbackTime'],
};

const SYSTEM = [
  'You read the transcript of a phone call an AI assistant made to someone who sent an enquiry to a business.',
  'Answer only from what was said on the call; never add facts, figures or names that are not in it.',
  'outcome, exactly one of:',
  '  interested: wants to go ahead, or asked for a quote, the next step or more details',
  '  callback: asked to be called back later, or for a person to call',
  '  not_interested: declined, or asked not to be called again',
  '  wrong_number: the person did not send the enquiry or does not know about it',
  '  needs_human: wanted a person rather than the assistant, or raised something the assistant could not handle',
  '  no_conversation: nobody spoke, or the call dropped before any real exchange',
  'summary: one or two sentences in English, whatever language the call was in: what the customer wants,',
  'for whom if they said, and the next step agreed. Plain words, no names of the assistant.',
  'callbackTime: when they asked to be called back, in their words translated to English; empty if they did not.',
].join('\n');

const transcriptText = (transcript) =>
  transcript
    .map((turn) => `${turn.role === 'agent' ? 'Assistant' : 'Customer'}: ${turn.text}`)
    .join('\n')
    .slice(0, 12_000);

export async function summarizeCall(site, call, transcript = []) {
  if (!transcript.some((turn) => turn.role === 'customer')) return null;
  try {
    const { data } = await generateJson({
      label: 'calling:summary',
      system: SYSTEM,
      prompt: `What the enquiry was about: ${call.category || 'not given'}${call.message ? `. What they wrote: ${call.message}` : ''}\n\nTranscript:\n${transcriptText(transcript)}`,
      schema: SCHEMA,
      provider: nonSearchingProvider(),
      spend: { siteId: site.id, feature: 'calling', entityType: 'calling_call', entityId: call.id },
    });
    const summary = String(data?.summary ?? '').trim().slice(0, 2000);
    return {
      outcome: OUTCOMES.includes(data?.outcome) ? data.outcome : null,
      summary: summary || null,
      callbackTime: String(data?.callbackTime ?? '').trim().slice(0, 200) || null,
    };
  } catch (err) {
    logger.warn(`Calling: could not summarise call ${call.id}: ${err.message}`);
    return null;
  }
}
