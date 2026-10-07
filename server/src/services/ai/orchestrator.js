import { logger } from '../../utils/logger.js';
import { analysisScores } from '../analysis/runAnalysis.js';
import { aiDescription, isAiConfigured } from './aiClient.js';
import { describeProviderError } from './providers.js';
import { summarizeAudit } from './agents/auditSummarizer.js';
import { classifyQuickWins } from './agents/quickWinClassifier.js';
import { planRecommendations } from './agents/recommendationPlanner.js';
import { buildDigest } from './digest.js';
import { buildFallbackInsights, isQuickWin } from './fallback.js';

/**
 * Runs the AI agents over a finished crawl and merges their output with the rule results.
 *
 * Degradation is per-agent, not all-or-nothing: the summarizer and planner run in parallel, and if
 * either fails its section comes from `fallback.js` while the other keeps its AI output. Only when
 * both fail does the whole response become `source: 'fallback'`.
 */

const sumUsage = (usages) => {
  const present = usages.filter(Boolean);
  const totals = present.reduce(
    (acc, usage) => ({
      // Gemini, Anthropic and OpenAI each name these differently
      input: acc.input + (usage.promptTokenCount ?? usage.input_tokens ?? usage.prompt_tokens ?? 0),
      output: acc.output + (usage.candidatesTokenCount ?? usage.output_tokens ?? usage.completion_tokens ?? 0),
      thoughts: acc.thoughts + (usage.thoughtsTokenCount ?? 0),
      // Perplexity bills per request on top of tokens and reports the exact figure; nothing else does
      costUsd: acc.costUsd + (usage.cost?.total_cost ?? 0),
      requests: acc.requests + 1,
    }),
    { input: 0, output: 0, thoughts: 0, costUsd: 0, requests: 0 },
  );
  return {
    ...totals,
    total: totals.input + totals.output + totals.thoughts,
    // Only providers that report cost get a number; the rest stay null rather than guess a rate card
    costUsd: totals.costUsd > 0 ? Number(totals.costUsd.toFixed(5)) : null,
  };
};

/** Runs one agent, returning `null` instead of throwing so a single failure can't sink the response. */
async function attempt(label, run, warnings) {
  try {
    return await run();
  } catch (err) {
    logger.warn(`AI agent "${label}" failed: ${err.message}`);
    warnings.push(`${label}: ${describeProviderError(err).message}`);
    return null;
  }
}

/**
 * Generates insights for a finished crawl job.
 * Always resolves — there is no input for which this throws.
 *
 * @param {object} job a finished crawl job with `analysis`
 * @returns {Promise<object>} `{ source, summary, recommendations, quickWins, strategic, ... }`
 */
export async function generateInsights(job) {
  if (!isAiConfigured()) {
    return buildFallbackInsights(job, { reason: `No API key configured for provider "${aiDescription().provider}"` });
  }

  const digest = buildDigest(job);
  const spend = { siteId: job.siteId ?? null, feature: 'insights', entityType: 'crawl_job', entityId: job.id ?? null };
  const warnings = [];
  const startedAt = Date.now();

  // Independent of each other, so they go out together
  const [summarized, planned] = await Promise.all([
    attempt('summarizer', () => summarizeAudit(digest, spend), warnings),
    attempt('planner', () => planRecommendations(digest, spend), warnings),
  ]);

  if (!summarized && !planned) {
    logger.warn('Every AI agent failed; serving deterministic insights instead');
    return buildFallbackInsights(job, { reason: warnings.join('; '), warnings });
  }

  const fallback = buildFallbackInsights(job);
  const recommendations = planned?.recommendations?.length ? planned.recommendations : fallback.recommendations;

  // The classifier depends on the planner's output, so it can only run once that is in
  const classified = planned?.recommendations?.length
    ? await attempt('classifier', () => classifyQuickWins(recommendations, spend), warnings)
    : null;

  const { quickWins, strategic } = classified ?? splitByGrid(recommendations);
  const { provider, model } = aiDescription();

  return {
    source: 'ai',
    generatedAt: new Date().toISOString(),
    provider,
    model,
    durationMs: Date.now() - startedAt,
    scores: analysisScores(job.analysis),
    headline: summarized?.headline ?? null,
    summary: summarized?.summary ?? fallback.summary,
    recommendations,
    quickWins,
    strategic,
    usage: sumUsage([summarized?.usage, planned?.usage, classified?.usage]),
    // Present only when something degraded, so a clean run stays quiet
    ...(warnings.length ? { warnings } : {}),
  };
}

/** Deterministic impact/effort split, used when the classifier agent is unavailable. */
function splitByGrid(recommendations) {
  return {
    quickWins: recommendations.filter(isQuickWin),
    strategic: recommendations.filter((rec) => !isQuickWin(rec)),
  };
}
