import { generateJson } from '../aiClient.js';

/**
 * Recommendation agent. The rule engine already knows *what* is broken; this agent's job is to
 * merge overlapping issues into actions worth doing, order them, and say why they matter here.
 */

const MAX_RECOMMENDATIONS = 8;

const SYSTEM = [
  'You are a senior SEO/AEO/GEO consultant turning audit findings into an action plan.',
  '',
  `Return at most ${MAX_RECOMMENDATIONS} recommendations, ordered by what you would do first.`,
  'Rules:',
  '- Merge findings that one piece of work would fix into a single recommendation.',
  '- "why" explains the business consequence, not the rule that fired. Cite the real counts you were given.',
  '- "how" is a concrete first step someone could start today, specific to this site.',
  '- "impact" is how much fixing it moves the score and real visibility.',
  '- "effort" is honest implementation cost: low = a template or metadata edit, medium = markup or config work,',
  '  high = writing or restructuring content.',
  '- "ruleIds" lists the input ruleId values this recommendation covers, so the UI can link back. Use only ids present in the input.',
  '- Never invent issues that are not in the input. Never recommend something the input shows is already passing.',
].join('\n');

const SCHEMA = {
  type: 'object',
  properties: {
    recommendations: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Imperative, under 60 characters' },
          why: { type: 'string', description: '1-2 sentences on the business consequence' },
          how: { type: 'string', description: '1-2 sentences, a concrete first step' },
          impact: { type: 'string', enum: ['high', 'medium', 'low'] },
          effort: { type: 'string', enum: ['low', 'medium', 'high'] },
          pillar: { type: 'string', enum: ['seo', 'aeo', 'geo'] },
          ruleIds: { type: 'array', items: { type: 'string' } },
        },
        required: ['title', 'why', 'how', 'impact', 'effort', 'pillar', 'ruleIds'],
      },
    },
  },
  required: ['recommendations'],
};

export async function planRecommendations(digest, spend = null) {
  const { data, usage } = await generateJson({
    label: 'ai:planner',
    spend,
    system: SYSTEM,
    schema: SCHEMA,
    prompt: `Audit results:\n${JSON.stringify(digest, null, 2)}`,
  });
  return { recommendations: (data.recommendations || []).slice(0, MAX_RECOMMENDATIONS), usage };
}
