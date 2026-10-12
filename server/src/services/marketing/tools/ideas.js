import { PLATFORM_FORMATS } from '../planning/schedule.js';
import { platformId } from './style.js';

/**
 * The creative tools' answers as ideas in the plan (M10): a Reel concept, a Story, a grid of nine
 * tiles or a set of hooks becomes backlog ideas the planner schedules and the content agent writes, so a
 * tool's work does not end as text to copy. Pure: the action in `tools/index.js` saves them.
 */

const VIRAL_FORMAT = { Reel: 'reel', 'Carousel with music': 'carousel', 'UGC video (customer or creator)': 'reel', 'Story with music': 'story', 'Static post with music': 'post' };
const TILE_FORMAT = { Reel: 'reel', Carousel: 'carousel', Photo: 'post', Quote: 'post', Graphic: 'post' };
const clip = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** A format the platform takes, else its first. */
const fit = (platform, format) => {
  const allowed = PLATFORM_FORMATS[platform] ?? [];
  return allowed.includes(format) ? format : allowed[0];
};

/** @returns {{ title, angle, platform, format, rationale }[]} */
export function ideasFromRun(run) {
  const input = run.input ?? {};
  const output = run.output ?? {};
  const from = (label) => `From the ${label} tool`;
  switch (run.toolId) {
    case 'viral': {
      const platform = 'instagram';
      return [{ title: clip(input.topic, 300), angle: clip(output.summary, 1000) || null, platform, format: fit(platform, VIRAL_FORMAT[input.format] ?? 'reel'), rationale: from('Viral Kit') }];
    }
    case 'stories': {
      const platform = platformId(output.platform ?? input.platform) ?? 'instagram';
      const frames = (output.frames ?? []).map((frame) => `${frame.n}. ${clip(frame.text || frame.visual, 140)}`).join(' ');
      return [{ title: clip(output.title || input.topic, 300), angle: clip(frames, 1000) || null, platform, format: fit(platform, 'story'), rationale: from('Story Builder') }];
    }
    case 'grid':
      return (output.tiles ?? []).map((tile) => ({
        title: clip(tile.headline, 300),
        angle: clip([tile.visual, tile.captionHook].filter(Boolean).join(' · '), 1000) || null,
        platform: 'instagram',
        format: fit('instagram', TILE_FORMAT[tile.format] ?? 'post'),
        rationale: `${from('Grid Planner')}: slot ${tile.slot ?? ''}`.trim(),
      }));
    case 'hooks':
      return (output.sections ?? [])
        .flatMap((section) => section.copy ?? [])
        .filter((block) => block.text)
        .slice(0, 12)
        .map((block) => {
          const platform = platformId(block.platform) ?? 'instagram';
          return { title: clip(block.text, 300), angle: `Open with this hook. Source: ${clip(input.source, 200)}`, platform, format: fit(platform, 'post'), rationale: from('Hook Extractor') };
        });
    case 'magnet':
      return (output.sections ?? [])
        .filter((section) => /promo/i.test(section.heading ?? ''))
        .flatMap((section) => section.copy ?? [])
        .filter((block) => block.text)
        .map((block) => {
          const platform = platformId(block.platform) ?? 'instagram';
          return { title: clip(String(block.text).split('\n')[0], 300), angle: clip(block.text, 1000), platform, format: fit(platform, 'post'), rationale: from('Lead Magnet') };
        });
    default:
      return [];
  }
}
