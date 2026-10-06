import { stripCitationMarkers } from '../quality/names.js';
import { humanTells, platformId, postLimit } from './style.js';

/**
 * The shape most toolkit tools answer in: a summary and headed sections, each holding any of a short
 * text, bullets, a table and ready-to-paste copy. One schema means one renderer on the screen and one
 * normalising pass here, so a new writing tool is a prompt and a list of sections. Pure.
 *
 * Code owns what the model cannot be trusted to count or check: every copy block gets its real length,
 * the platform's limit, whether it is over, and the AI-sounding phrases found in it.
 */

const STR = { type: 'string' };
const STRINGS = { type: 'array', items: STR };
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties) });
const list = (items) => ({ type: 'array', items });

export const sectionsSchema = object({
  summary: STR,
  sections: list(
    object({
      heading: STR,
      text: STR,
      bullets: STRINGS,
      table: object({ columns: STRINGS, rows: list(object({ cells: STRINGS })) }),
      copy: list(object({ label: STR, platform: STR, text: STR })),
    }),
  ),
});

/** How the model is told to fill the shape. */
export const SECTIONS_GUIDE = [
  '## How to answer',
  'Answer in `sections`, in the order asked. Each section has a `heading` and uses only the parts it needs (leave the others empty):',
  '- `text`: a short paragraph or two. Plain sentences, no Markdown headings.',
  '- `bullets`: a list of short lines.',
  '- `table`: `columns` and `rows` (each row\'s `cells` in column order) when a table is asked for.',
  '- `copy`: anything meant to be pasted as it is (a post, a reply, a DM, an email, a bio). One block each, with a `label` and the `platform` it is for ("" if none). Never put pasteable text in `text`.',
  '`summary`: one or two sentences on the most important thing to do.',
].join('\n');

const clean = (value, max = 4000) => String(value ?? '').trim().slice(0, max);

/** Code's checks on one ready-to-paste block. Pure. */
export function checkCopy(block, { limit = null } = {}) {
  const platform = platformId(block.platform);
  const text = clean(block.text, 8000);
  const max = limit ?? (platform ? postLimit(platform) : null);
  return {
    label: clean(block.label, 120) || 'Copy',
    platform,
    text,
    length: text.length,
    limit: max,
    over: max != null && text.length > max,
    tells: humanTells(text),
  };
}

/**
 * Normalises a sections answer. Pure.
 *
 * @param {object} data the model's answer
 * @param {object} [options] `{ limitFor(block, section) }` for a tool whose blocks have their own limits (a bio is
 *   not a post); `postsIn`, a pattern for the headings of sections whose blocks are posts (they can be sent to Content)
 */
export function normalizeSections(data = {}, { limitFor = null, postsIn = null } = {}) {
  const tidy = stripCitationMarkers(data ?? {});
  const sections = (Array.isArray(tidy.sections) ? tidy.sections : [])
    .map((section) => {
      const columns = (section?.table?.columns ?? []).map((column) => clean(column, 80)).filter(Boolean);
      const rows = columns.length
        ? (section?.table?.rows ?? [])
            .map((row) => {
              const cells = (row?.cells ?? []).map((cell) => clean(cell, 600));
              // Exactly one cell per column: a short row is padded, a long one cut
              return columns.map((_, index) => cells[index] ?? '');
            })
            .filter((cells) => cells.some(Boolean))
        : [];
      return {
        heading: clean(section?.heading, 160),
        text: clean(section?.text),
        bullets: (section?.bullets ?? []).map((line) => clean(line, 600)).filter(Boolean),
        table: rows.length ? { columns, rows } : null,
        copy: (section?.copy ?? [])
          .filter((block) => clean(block?.text))
          .map((block) => ({ ...checkCopy(block, { limit: limitFor?.(block, section) ?? null }), post: Boolean(postsIn?.test(section?.heading ?? '')) })),
      };
    })
    .filter((section) => section.heading && (section.text || section.bullets.length || section.table || section.copy.length));
  return { summary: clean(tidy.summary, 600), sections };
}

/**
 * A tool whose answer is sections. `sections` lists what to write, in order; the prompt and the
 * finishing pass are shared.
 */
export function sectionsTool({ id, group, name, job, note = null, fields, sections, task, title, context = [], finish = null, limitFor = null, postsIn = null, actions = [] }) {
  return {
    id,
    group,
    name,
    job,
    note,
    fields,
    context,
    writes: true,
    schema: sectionsSchema,
    actions,
    title,
    prompt: (values, ctx) =>
      [
        ctx.digest,
        '',
        `# Task: ${name}`,
        task(values, ctx),
        '',
        'Sections, in this order:',
        ...sections(values, ctx).map((line, index) => `${index + 1}. ${line}`),
        '',
        SECTIONS_GUIDE,
      ].join('\n'),
    finish: (data, values, ctx) => {
      const out = normalizeSections(data, { limitFor: limitFor ? (block, section) => limitFor(block, section, values) : null, postsIn });
      return finish ? finish(out, values, ctx) : out;
    },
  };
}
