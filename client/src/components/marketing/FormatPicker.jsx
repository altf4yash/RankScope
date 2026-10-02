import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { humanize } from './fields';

/**
 * Platform, then format: two short rows of buttons instead of one 21-option dropdown.
 *
 * A native select with every format ran past the dialog and made a person scan a long list for
 * "Instagram Reel". Grouping by platform keeps each row to a handful of choices, wraps on a phone,
 * and leaves room to say what the chosen format actually is (shape, length limit).
 */

const PLATFORM_ORDER = ['instagram', 'facebook', 'linkedin', 'youtube', 'x', 'google_business', 'website', 'blog'];

/** "Instagram Reel" → "Reel", "Google Business Profile post" → "Post": the platform is already chosen. */
export function formatName(entry) {
  if (entry.platform === 'google_business') return 'Post';
  const platform = humanize(entry.platform);
  const rest = entry.label.replace(new RegExp(`^${platform}\\s*`, 'i'), '').trim();
  return rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : humanize(entry.format);
}

/** One line on what the format is, from the spec's own limits. */
function describe(entry) {
  const parts = [];
  if (entry.aspect) parts.push(entry.aspect === '9:16' ? 'Vertical 9:16' : entry.aspect);
  const limits = entry.limits ?? {};
  if (limits.seconds) parts.push(`up to ${limits.seconds} seconds`);
  else if (limits.slides) parts.push(`${limits.slides[0]}–${limits.slides[1]} slides`);
  else if (limits.frames) parts.push(`${limits.frames[0]}–${limits.frames[1]} frames`);
  else if (limits.text && limits.text <= 3000) parts.push(`up to ${limits.text.toLocaleString()} characters`);
  if (entry.route === 'draft') parts.push('written as an article in the content pipeline');
  return parts.join(' · ');
}

function Chip({ selected, onClick, children }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-[13px] font-medium transition-colors',
        selected ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
      )}
    >
      {selected && <Check className="size-3.5" />}
      {children}
    </button>
  );
}

/**
 * @param {object} props
 * @param {{ platform, format, label, aspect, limits, route }[]} props.formats  from GET /content/formats
 * @param {string} props.value     "platform/format"
 * @param {(value: string) => void} props.onChange
 */
export function FormatPicker({ formats, value, onChange }) {
  const [platform, format] = String(value ?? '').split('/');
  const platforms = PLATFORM_ORDER.filter((entry) => formats.some((item) => item.platform === entry));
  const options = formats.filter((entry) => entry.platform === platform);
  const chosen = options.find((entry) => entry.format === format) ?? null;

  // Changing platform keeps the format when that platform has it ("Reel" on Instagram → Facebook)
  const pickPlatform = (next) => {
    const available = formats.filter((entry) => entry.platform === next);
    const keep = available.find((entry) => entry.format === format) ?? available[0];
    if (keep) onChange(`${keep.platform}/${keep.format}`);
  };

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <div className="text-sm font-medium">Platform</div>
        <div className="flex flex-wrap gap-1.5">
          {platforms.map((entry) => (
            <Chip key={entry} selected={entry === platform} onClick={() => pickPlatform(entry)}>
              {humanize(entry)}
            </Chip>
          ))}
        </div>
      </div>
      <div className="space-y-1.5">
        <div className="text-sm font-medium">Format</div>
        <div className="flex flex-wrap gap-1.5">
          {options.map((entry) => (
            <Chip key={entry.format} selected={entry.format === format} onClick={() => onChange(`${entry.platform}/${entry.format}`)}>
              {formatName(entry)}
            </Chip>
          ))}
        </div>
        {chosen && <p className="text-xs text-muted-foreground">{describe(chosen)}</p>}
      </div>
    </div>
  );
}
