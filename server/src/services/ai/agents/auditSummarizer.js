import { generateJson } from '../aiClient.js';

/** Executive summary agent: turns the score digest into something a stakeholder would read. */

const SYSTEM = [
  'You are a senior SEO consultant writing the opening of an audit report for a business stakeholder.',
  'You are given rule-engine results for a crawled website: SEO (classic search), AEO (answer engines like',
  'ChatGPT and Perplexity lifting direct answers) and GEO (generative engines choosing what to cite).',
  '',
  'Write 3 to 5 sentences in plain business language. State where the site stands, name the weakest pillar and',
  'say what that costs them in practice, then point at the single biggest lever. Use the real numbers you are given.',
  'No bullet points, no markdown, no hedging, and never invent a fact that is not in the input.',
].join('\n');

const SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: '3-5 sentences of plain prose, no markdown' },
    headline: { type: 'string', description: 'One short sentence (under 12 words) naming the main finding' },
  },
  required: ['summary', 'headline'],
};

export async function summarizeAudit(digest, spend = null) {
  const { data, usage } = await generateJson({
    label: 'ai:summarizer',
    spend,
    system: SYSTEM,
    schema: SCHEMA,
    prompt: `Audit results:\n${JSON.stringify(digest, null, 2)}`,
  });
  return { summary: data.summary, headline: data.headline, usage };
}
