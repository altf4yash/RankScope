/**
 * A tool's input fields, validated in one place. Pure.
 *
 * Kinds: text | textarea | select (one of `options`) | platform (one; `options` may narrow it) |
 * platforms (several of the brand's platforms) | persona (an audience segment, offered from the
 * brand's personas) | number | piece (hidden: the content piece a text came from, filled by the app). A tool spec lists its fields; the screen renders them and the server checks them here, so
 * the two can never disagree about what a tool accepts.
 */

export const TOOL_PLATFORMS = ['facebook', 'instagram', 'linkedin', 'x', 'youtube', 'google_business'];

const LIMITS = { text: 300, textarea: 4000 };

/**
 * @returns {{ values: object } | { error: string }}
 */
export function validateInput(fields, body = {}) {
  const values = {};
  for (const field of fields) {
    const raw = body[field.key];
    const empty = raw == null || raw === '' || (Array.isArray(raw) && !raw.length);

    if (empty) {
      if (field.required) return { error: `"${field.label}" is required.` };
      values[field.key] = field.default ?? (field.kind === 'platforms' ? [] : null);
      continue;
    }

    switch (field.kind) {
      case 'text':
      case 'textarea': {
        const text = String(raw).trim();
        if (text.length > (field.max ?? LIMITS[field.kind])) return { error: `"${field.label}" is too long.` };
        values[field.key] = text;
        break;
      }
      case 'select':
        if (!field.options.includes(raw)) return { error: `"${field.label}" must be one of: ${field.options.join(', ')}.` };
        values[field.key] = raw;
        break;
      case 'platform': {
        // One platform; a field may narrow the list (`options`) to the ones it can write for
        const allowed = field.options ?? TOOL_PLATFORMS;
        if (!allowed.includes(String(raw))) return { error: `"${field.label}" must be one of: ${allowed.join(', ')}.` };
        values[field.key] = String(raw);
        break;
      }
      case 'persona': {
        // An audience segment: the screen offers the brand's personas, and a person may type another
        const text = String(raw).trim();
        if (text.length > 120) return { error: `"${field.label}" is too long.` };
        values[field.key] = text;
        break;
      }
      case 'platforms': {
        const list = [...new Set((Array.isArray(raw) ? raw : [raw]).map(String))];
        const unknown = list.find((platform) => !TOOL_PLATFORMS.includes(platform));
        if (unknown) return { error: `"${unknown}" is not a platform the tools know.` };
        values[field.key] = list;
        break;
      }
      case 'piece': {
        // Only an id: the piece itself is read, and checked, when a rewrite is applied to it
        const id = String(raw).trim();
        if (!/^[a-z0-9-]{1,64}$/i.test(id)) return { error: `"${field.label}" is not a piece.` };
        values[field.key] = id;
        break;
      }
      case 'number': {
        const number = Number(raw);
        if (!Number.isFinite(number) || number < (field.min ?? 0)) return { error: `"${field.label}" must be a number${field.min != null ? ` of at least ${field.min}` : ''}.` };
        values[field.key] = number;
        break;
      }
      default:
        return { error: `Unknown field kind "${field.kind}".` };
    }
  }
  return { values };
}

/** The public description of a field, for the screen. */
export const publicField = ({ key, label, kind, options, required, placeholder, hint, default: initial }) => ({
  key,
  label,
  kind,
  options: options ?? null,
  required: Boolean(required),
  placeholder: placeholder ?? null,
  hint: hint ?? null,
  default: initial ?? null,
});
