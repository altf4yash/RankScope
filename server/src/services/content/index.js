import { isAiConfigured } from '../ai/aiClient.js';
import { describeProviderError } from '../ai/providers.js';
import { logger } from '../../utils/logger.js';
import { HttpError } from '../../utils/errors.js';
import { blogToMarkdown, generateBlog } from './generators/blog.js';
import { generateLinkedIn, linkedInToMarkdown } from './generators/linkedin.js';
import { generateOptimization, optimizeToMarkdown } from './generators/optimize.js';
import { generatePage, pageToMarkdown } from './generators/page.js';
import { generateYouTube, youTubeToMarkdown } from './generators/youtube.js';

/**
 * Format dispatch for content generation.
 *
 * Unlike the Phase 4 analysis agents there is no deterministic fallback here: a templated article
 * would be worse than no article, so an unconfigured or failing provider is a real error the caller
 * has to see. `generateJson` already handles timeout, retries and provider choice.
 */

const GENERATORS = {
  linkedin: { generate: generateLinkedIn, toMarkdown: linkedInToMarkdown },
  youtube: { generate: generateYouTube, toMarkdown: youTubeToMarkdown },
  blog: { generate: generateBlog, toMarkdown: blogToMarkdown },
  optimize: { generate: generateOptimization, toMarkdown: optimizeToMarkdown },
  // Phase 10: a whole site page of a named type, for a Phase 9 page gap
  page: { generate: generatePage, toMarkdown: pageToMarkdown },
};

/** Markdown for the copy and download buttons. */
export function toMarkdown(format, content) {
  const generator = GENERATORS[format];
  if (!generator) throw new HttpError(404, `Unknown content format "${format}"`);
  return generator.toMarkdown(content);
}

/**
 * @param {object} options parsed by `parseContentOptions`
 * @param {object} [context] `{ page, analyses }`, required by the `optimize` format
 * @returns {Promise<object>} `{ format, options, content, markdown, keywordReport, provider, model, usage, generatedAt }`
 */
export async function generateContent(options, context = {}) {
  const generator = GENERATORS[options.format];
  if (!generator) throw new HttpError(404, `Unknown content format "${options.format}"`);
  if (!isAiConfigured()) {
    throw new HttpError(503, 'Content generation needs an AI provider. Set an API key for AI_PROVIDER in server/.env.');
  }

  const startedAt = Date.now();
  let result;
  try {
    result = await generator.generate(options, context);
  } catch (err) {
    // A provider's own HTTP status is not ours to return: its 400 means we built a bad request,
    // which is a 502 from this API, not a 400 the caller could fix.
    const { status, message } = describeProviderError(err);
    logger.error(`Content generation (${options.format}) failed:`, err.message);
    throw new HttpError(status, message);
  }
  const { content, keywordReport, meta } = result;

  return {
    format: options.format,
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    provider: meta.provider,
    model: meta.model,
    usage: meta.usage ?? null,
    // Perplexity reports exact dollars per request; other providers don't, so this stays null
    costUsd: meta.usage?.cost?.total_cost ?? null,
    // Present only for a search-grounded provider: the pages the figures in the copy came from
    sources: meta.sources ?? null,
    options: {
      topic: options.topic,
      keywords: options.keywords,
      audience: options.audience,
      tone: options.tone,
      length: options.length,
      pageType: options.pageType ?? null,
    },
    content,
    markdown: generator.toMarkdown(content),
    keywordReport,
  };
}
