import { randomUUID } from 'node:crypto';
import { learningStore } from '../../../store/learningStore.js';
import { HttpError } from '../../../utils/errors.js';
import { generateJson, visionProvider } from '../../ai/aiClient.js';
import { recordEvent } from '../../audit/index.js';
import { readStored } from '../publishing/uploads.js';
import { formatName } from './designed.js';

/**
 * Reference designs (Brand → Brand kit): agency posts the brand admires, each read once by a vision model into its
 * design recipe (canvas, the kind of main visual, light and colour grade, composition, typography, decorative details,
 * mood), which the art director follows for new posts (the user, 2026-10-23: ChatGPT, given an agency post, wrote a
 * sectioned prompt that drew a 99% match; our one-paragraph prompts drew plain pictures). The recipe is the design
 * system only: never the post's words (quotes are stripped, so nothing new is lettered), names or specific subject.
 * Stored with the design lessons (`lessons.references`), newest first, at most MAX_REFERENCES. About 2¢ each, once.
 */

export const MAX_REFERENCES = 8;

const SECTIONS = [
  ['canvas', 'Canvas & format'],
  ['visual', 'Main visual'],
  ['light', 'Light & colour'],
  ['composition', 'Composition'],
  ['typography', 'Typography'],
  ['decoration', 'Decorative details'],
  ['mood', 'Mood & finish'],
];

export const REFERENCE_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string', description: 'A short name for this design style, e.g. "Festival greeting: serif, golden hour"' },
    format: { type: 'string', description: 'Its kind: lifestyle-photo, festive-greeting, story-prop, checklist, question-hook, bold-type-poster, close-up-portrait, or a short kebab-case name' },
    canvas: { type: 'string', description: 'Shape, size, photo or illustration, full-bleed or not' },
    visual: { type: 'string', description: 'The KIND of main visual, generalised (who or what, doing what, camera angle, how big, where), never this post’s exact subject' },
    light: { type: 'string', description: 'The light and the colour grade, and the palette by role' },
    composition: { type: 'string', description: 'Where the headline block, the hero, the calm areas, the logo and any footer sit' },
    typography: { type: 'string', description: 'Type styles (serif, sans, 3D), weights, relative sizes, colours by role, two-tone words, line breaks, alignment, dividers; never the words themselves' },
    decoration: { type: 'string', description: 'Dividers, icons, badges, ornaments, stickers, shadows' },
    mood: { type: 'string', description: 'The feeling and the finish' },
  },
  required: ['name', 'format', 'canvas', 'visual', 'light', 'composition', 'typography', 'decoration', 'mood'],
};

const clean = (value, max) => String(value ?? '').replace(/["“”]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

/** The recipe as the sectioned text the art director reads (no quoted words: they would be lettered). Pure. */
export function recipeText(data) {
  return SECTIONS.map(([key, label]) => (clean(data?.[key], 500) ? `${label}: ${clean(data[key], 500)}` : ''))
    .filter(Boolean)
    .join('\n');
}

async function lessonsRow(site) {
  return (await learningStore.designLessons.find({ siteId: site.id }))[0] ?? null;
}

/** The brand's reference designs, newest first: `{ id, url, name, format, recipe, at }`. */
export async function listReferences(site) {
  return (await lessonsRow(site))?.lessons?.references ?? [];
}

async function saveReferences(site, references) {
  const row = await lessonsRow(site);
  if (row) await learningStore.designLessons.update(site.id, row.id, { lessons: { ...(row.lessons ?? {}), references } });
  else await learningStore.designLessons.insert({ siteId: site.id, lessons: { best: [], avoid: [], formats: [], measured: 0, designed: 0, references }, summary: null });
}

/**
 * Reads an agency post (`upload()` stores it: a file, or a picture dragged in by its link) into its recipe and keeps
 * it. Needs a model that can see (Gemini, Claude or OpenAI); checked before anything is stored. Returns the reference.
 */
export async function addReference(site, upload, actor) {
  const provider = visionProvider();
  if (!provider) throw new HttpError(409, 'Reading a reference design needs a Gemini, Claude or OpenAI key (Settings → AI).');
  const stored = await upload();
  if (stored?.kind !== 'image') throw new HttpError(400, 'Upload a picture of the post (JPEG, PNG or WebP).');
  const buffer = await readStored(stored.url);
  if (!buffer) throw new HttpError(400, 'The upload could not be read. Try again.');
  const { data } = await generateJson({
    system:
      'You are the creative director of a top social media design studio. You turn a reference post into the design recipe a designer follows to make NEW posts, on other topics, to the same standard. You describe its design system precisely, like a senior designer’s brief.',
    prompt: [
      'Image 1 is a social media post this brand admires. Write its design recipe, section by section.',
      'Describe the design system, not this post: the kind of main visual in general terms (e.g. "a child and a pet seen from behind, big in the lower half, looking at the occasion\'s symbol"), the light and colour grade, where things sit, the exact type styles, weights, sizes and colours by role, two-tone words, dividers and ornaments, the mood and finish.',
      'Never repeat its words, its brand or any name, never quote anything, and never describe its logo or contact strip beyond where they sit (they are added by code).',
    ].join('\n'),
    schema: REFERENCE_SCHEMA,
    images: [{ mediaType: `image/${stored.format === 'jpg' ? 'jpeg' : stored.format}`, data: buffer.toString('base64') }],
    provider,
    label: 'media:design-reference',
    spend: { siteId: site.id, feature: 'media' },
  });
  const recipe = recipeText(data);
  if (recipe.length < 120) throw new HttpError(502, 'The design could not be read. Try a clearer picture of the post.');
  const reference = { id: randomUUID(), url: stored.url, name: clean(data?.name, 80) || 'Reference design', format: formatName(data?.format) || null, recipe, at: new Date().toISOString() };
  const references = [reference, ...(await listReferences(site))].slice(0, MAX_REFERENCES);
  await saveReferences(site, references);
  await recordEvent({ actor, siteId: site.id, action: 'marketing.design.reference', entityType: 'marketing_design_lessons', entityId: site.id, summary: `Added a reference design: ${reference.name}`, details: { format: reference.format } });
  return reference;
}

/** Removes one reference design (its picture file stays on disk). */
export async function removeReference(site, id, actor) {
  const references = await listReferences(site);
  const gone = references.find((entry) => entry.id === id);
  if (!gone) throw new HttpError(404, 'That reference design is not here.');
  await saveReferences(site, references.filter((entry) => entry.id !== id));
  await recordEvent({ actor, siteId: site.id, action: 'marketing.design.reference', entityType: 'marketing_design_lessons', entityId: site.id, summary: `Removed the reference design: ${gone.name}` });
  return references.filter((entry) => entry.id !== id);
}
