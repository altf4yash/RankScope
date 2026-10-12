import { stripCitationMarkers } from '../quality/names.js';
import { platformId } from './style.js';

/**
 * Toolkit, "Plan & grow": Persona Builder and Grid Planner (Postroom's PB and GR). Pure specs.
 */

const STR = { type: 'string' };
const STRINGS = { type: 'array', items: STR };
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties) });
const list = (items) => ({ type: 'array', items });
const strings = (value, max = 8) => (Array.isArray(value) ? value : []).map((entry) => String(entry ?? '').trim()).filter(Boolean).slice(0, max);

// ---------------------------------------------------------------------------------------------------
// Persona Builder

export const PERSONA_SOURCES = ['My leads and brand', 'Brand only'];
export const PERSONA_FOCUS = ['All audiences', 'Retail customers', 'Business partners (B2B)'];

/** Traits a persona must never carry, whatever the model wrote. Matched per line; the line is dropped. */
export const SENSITIVE = /\b(religio\w*|caste|hindu|muslim|christian|sikh|jain|buddhis\w*|income|salary|salaried|lakhs? (a|per) (year|month)|disease|diabet\w*|pregnan\w*|disabilit\w*|sexual\w*|gay|lesbian|politic\w*|voter)\b/i;

export const personaSchema = object({
  personas: list(
    object({
      name: STR,
      segment: STR,
      who: STR,
      goals: STRINGS,
      worries: STRINGS,
      triggers: STRINGS,
      objections: list(object({ objection: STR, answer: STR })),
      channels: STRINGS,
      content: STRINGS,
      words: STRINGS,
      closing: STR,
      share: STR,
    }),
  ),
});

/**
 * What the model may read about leads: patterns only. No names, contacts, handles or messages, which
 * never leave the pipeline. Pure.
 */
export function anonymiseLeads(leads = []) {
  return leads.slice(0, 40).map((lead) => ({
    segment: lead.segment ?? null,
    stage: lead.stage,
    intent: lead.intent ?? null,
    need: lead.need ?? null,
    summary: lead.plan?.profile?.summary ?? null,
    decisionStyle: lead.plan?.person?.decisionStyle ?? null,
    wants: lead.plan?.person?.motivations ?? [],
    worries: lead.plan?.person?.worries ?? [],
    blockers: (lead.plan?.closing?.blockers ?? []).map((blocker) => blocker?.blocker).filter(Boolean),
    won: lead.stage === 'won',
  }));
}

/** Code's pass: at most five, named, with no sensitive trait on any line. Pure. */
export function finishPersonas(data, values, context = {}) {
  const existing = new Set((context.brand?.personas ?? []).map((persona) => persona.name.toLowerCase()));
  let removed = 0;
  const safe = (lines) =>
    strings(lines).filter((line) => {
      if (!SENSITIVE.test(line)) return true;
      removed += 1;
      return false;
    });
  const personas = (stripCitationMarkers(data ?? {}).personas ?? [])
    .filter((persona) => String(persona?.name ?? '').trim())
    .slice(0, 5)
    .map((persona) => {
      const name = String(persona.name).trim().slice(0, 120);
      return {
        name,
        segment: String(persona.segment ?? '').trim(),
        who: SENSITIVE.test(persona.who ?? '') ? (removed++, '') : String(persona.who ?? '').trim(),
        goals: safe(persona.goals),
        worries: safe(persona.worries),
        triggers: safe(persona.triggers),
        objections: (persona.objections ?? []).filter((row) => row?.objection && !SENSITIVE.test(row.objection)).slice(0, 6),
        channels: [...new Set(strings(persona.channels).map(platformId).filter(Boolean))],
        content: safe(persona.content),
        words: safe(persona.words),
        closing: String(persona.closing ?? '').trim(),
        share: String(persona.share ?? '').trim(),
        exists: existing.has(name.toLowerCase()),
      };
    });
  return { basedOn: context.leadsUsed ?? 0, personas, removed };
}

export const personaBuilderTool = {
  id: 'personas',
  group: 'Plan & grow',
  name: 'Persona Builder',
  job: 'Turns what your leads actually said and did into 3 to 5 customer personas: who they are, what they want and fear, what makes them act, the content that works and how to close them. Save them to the brand, and every tool can write for them.',
  note: 'Leads are sent as patterns only: no names, numbers, handles or messages. Religion, caste, health, income and similar traits are removed by the app if they appear.',
  context: ['leads'],
  fields: [
    { key: 'source', label: 'Build from', kind: 'select', options: PERSONA_SOURCES, default: PERSONA_SOURCES[0] },
    { key: 'focus', label: 'Focus', kind: 'select', options: PERSONA_FOCUS, default: PERSONA_FOCUS[0] },
    { key: 'extra', label: 'What you know about your customers (optional)', kind: 'textarea', placeholder: 'e.g. most enquiries come from first-time dog parents in Baner and Wakad' },
  ],
  schema: personaSchema,
  prompt: (values, context) => {
    const leads = values.source === PERSONA_SOURCES[0] ? anonymiseLeads(context.leads ?? []) : [];
    context.leadsUsed = leads.length;
    return [
      context.digest,
      '',
      '# Task: 3 to 5 customer personas',
      `Focus: ${values.focus}. From the team: ${values.extra || 'nothing more'}.`,
      leads.length
        ? `Base them on these ${leads.length} anonymised lead profiles. Patterns across several leads matter more than one-offs; give each persona's rough share of leads in \`share\`.\n${JSON.stringify(leads).slice(0, 20000)}`
        : 'There are no lead profiles to use, so base them on the brand and say in `who` that they are a starting hypothesis to check against real leads.',
      'Give each a memorable descriptive label (e.g. "First-time puppy parent"), not a made-up person. Never assign religion, caste, health conditions, income or similar traits. Objection answers follow the compliance rules.',
      'Each persona: name, the brand segment it belongs to, who (2 lines), goals, worries, triggers that make them act now, objections with answers, channels (platforms), content that works, words they use, how to close them fastest, and share.',
    ].join('\n');
  },
  finish: finishPersonas,
  actions: [{ id: 'savePersonas', label: 'Save personas to the brand' }],
  title: (values) => `Personas · ${values.focus}`,
};

// ---------------------------------------------------------------------------------------------------
// Grid Planner

export const GRID_MIX = ['Balanced (reels, carousels, photos)', 'Reel-heavy', 'Carousel-heavy', 'Photo-led'];
const TILE_FORMATS = ['Reel', 'Carousel', 'Photo', 'Quote', 'Graphic'];
const FALLBACK_PALETTE = ['#1F3A5F', '#F4F1EA', '#E07A5F', '#3D405B', '#81B29A'];

export const gridSchema = object({
  theme: STR,
  tiles: list(object({ format: STR, headline: STR, visual: STR, captionHook: STR, bg: STR, fg: STR, leadCapture: { type: 'boolean' } })),
  notes: STRINGS,
});

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/** Relative luminance of a hex colour (WCAG 2). Pure. */
export function luminance(hex) {
  let value = hex.slice(1);
  if (value.length === 3) value = [...value].map((char) => char + char).join('');
  const [r, g, b] = [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16) / 255).map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two hex colours. Pure. */
export function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** Code's pass: the tile count asked for, valid colours with readable text, and the layout rules checked. Pure. */
export function finishGrid(data, values) {
  const palette = (values.colors ?? '').match(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi) ?? FALLBACK_PALETTE;
  const tiles = (data.tiles ?? []).slice(0, Number(values.count)).map((tile, index) => {
    const bg = HEX.test(tile?.bg ?? '') ? tile.bg : palette[index % palette.length];
    const asked = HEX.test(tile?.fg ?? '') ? tile.fg : null;
    // Text that cannot be read on its background is replaced, and the change is shown
    const readable = asked && contrast(asked, bg) >= 4.5;
    const fg = readable ? asked : contrast('#111111', bg) >= contrast('#FFFFFF', bg) ? '#111111' : '#FFFFFF';
    const headline = String(tile?.headline ?? '').trim();
    return {
      slot: index + 1,
      format: TILE_FORMATS.find((format) => format.toLowerCase() === String(tile?.format ?? '').toLowerCase()) ?? 'Photo',
      headline,
      longHeadline: headline.split(/\s+/).filter(Boolean).length > 6,
      visual: String(tile?.visual ?? '').trim(),
      captionHook: String(tile?.captionHook ?? '').trim(),
      bg,
      fg,
      fgFixed: Boolean(asked) && !readable,
      leadCapture: Boolean(tile?.leadCapture),
    };
  });

  const warnings = [];
  for (let row = 0; row < tiles.length; row += 3) {
    const line = tiles.slice(row, row + 3);
    for (let index = 1; index < line.length; index += 1) {
      if (line[index].format === 'Reel' && line[index - 1].format === 'Reel') warnings.push(`Slots ${line[index - 1].slot} and ${line[index].slot} are two Reels side by side.`);
    }
  }
  const capture = tiles.filter((tile) => tile.leadCapture).length;
  if (capture < 2) warnings.push(`${capture} lead-capture tile${capture === 1 ? '' : 's'}: aim for at least 2.`);
  if (tiles.length < Number(values.count)) warnings.push(`Asked for ${values.count} tiles; ${tiles.length} came back.`);

  return { theme: String(data.theme ?? '').trim(), tiles, warnings, notes: strings(data.notes, 5) };
}

export const gridPlannerTool = {
  id: 'grid',
  group: 'Plan & grow',
  name: 'Grid Planner',
  job: 'Lays out the next Instagram profile grid so it looks planned: format mix, a headline per tile and colour rhythm.',
  fields: [
    { key: 'theme', label: 'Theme for this set', kind: 'textarea', required: true },
    { key: 'count', label: 'Number of posts', kind: 'select', options: ['9', '12'], default: '9' },
    { key: 'colors', label: 'Brand colours (hex, optional)', kind: 'text', placeholder: 'e.g. #1F9E1F, #F07864, #FFFFFF' },
    { key: 'mix', label: 'Format mix', kind: 'select', options: GRID_MIX, default: GRID_MIX[0] },
  ],
  schema: gridSchema,
  prompt: (values, context) =>
    [
      context.digest,
      '',
      `# Task: the next ${values.count} Instagram grid posts`,
      `Theme: ${values.theme}. Brand colours: ${values.colors || 'propose a palette that fits the brand'}. Format mix: ${values.mix}.`,
      'Tile 1 is top-left (the newest), reading left to right in rows of 3. Alternate colour weight, never put two Reels side by side in a row, make every third tile an anchor, and mark at least 2 tiles as capturing leads.',
      `Each tile: format (${TILE_FORMATS.join(', ')}), a headline of 6 words or fewer, what the image shows, the caption's first line, a background colour and a text colour (hex) with strong contrast, and whether it captures leads.`,
      '`notes`: 3 short tips for keeping the grid consistent.',
    ].join('\n'),
  finish: finishGrid,
  // M10: nine tiles become nine ideas in the plan
  actions: [{ id: 'addIdeas', label: 'Add to the plan' }],
  title: (values) => `Grid (${values.count}): ${values.theme.slice(0, 60)}`,
};
