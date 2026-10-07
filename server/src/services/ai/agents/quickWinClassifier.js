import { generateJson } from '../aiClient.js';

/**
 * Splits the planner's recommendations into "do this week" and "plan for the quarter".
 *
 * The impact/effort grid alone already gives a decent split (see `isQuickWin` in fallback.js), so this
 * agent exists to catch what the grid cannot see — a "low effort" item that is really blocked on a
 * platform change, or a high-effort one worth starting now because everything else depends on it.
 */

const SYSTEM = [
  'You are triaging an SEO/AEO/GEO action plan into two lists for a small team.',
  '',
  '- "quickWins": shippable within a week by one person, with visible payoff. Usually low effort and high or medium impact.',
  '- "strategic": worth doing but needs planning, new content, or another team.',
  '',
  'Every recommendation must appear in exactly one list, referenced by its index in the input array.',
  'Order each list by what to do first. "rationale" is one short sentence on why that item landed where it did.',
  'If an item looks cheap but is realistically blocked on a platform or CMS change, it is strategic, not a quick win.',
].join('\n');

const SCHEMA = {
  type: 'object',
  properties: {
    quickWins: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer', description: 'Index into the input recommendations array' },
          rationale: { type: 'string' },
        },
        required: ['index', 'rationale'],
      },
    },
    strategic: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          rationale: { type: 'string' },
        },
        required: ['index', 'rationale'],
      },
    },
  },
  required: ['quickWins', 'strategic'],
};

/** Resolves the agent's indices back to recommendation objects, dropping anything out of range or duplicated. */
function resolve(entries, recommendations, taken) {
  const out = [];
  for (const entry of entries || []) {
    const rec = recommendations[entry.index];
    if (!rec || taken.has(entry.index)) continue;
    taken.add(entry.index);
    out.push({ ...rec, rationale: entry.rationale });
  }
  return out;
}

export async function classifyQuickWins(recommendations, spend = null) {
  const { data, usage } = await generateJson({
    label: 'ai:classifier',
    spend,
    system: SYSTEM,
    schema: SCHEMA,
    prompt: `Recommendations:\n${JSON.stringify(
      recommendations.map((rec, index) => ({ index, ...rec })),
      null,
      2,
    )}`,
  });

  const taken = new Set();
  const quickWins = resolve(data.quickWins, recommendations, taken);
  const strategic = resolve(data.strategic, recommendations, taken);
  // Anything the agent forgot to place still has to reach the user
  const unplaced = recommendations.filter((_, index) => !taken.has(index));

  return { quickWins, strategic: [...strategic, ...unplaced], usage };
}
