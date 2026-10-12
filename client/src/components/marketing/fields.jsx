import { Check } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { InfoTip } from '@/components/InfoTip';
import { cn } from '@/lib/utils';

/**
 * Form pieces shared by the Brand screen.
 *
 * Lists are edited as plain text — one entry per line, or comma separated for short tags — because
 * that is how people already keep these lists in documents, and pasting twenty banned phrases into
 * a textarea beats adding them one chip at a time. The server splits and deduplicates.
 */

export const toLines = (list) => (list ?? []).join('\n');
export const toCommas = (list) => (list ?? []).join(', ');
export const fromLines = (text) =>
  String(text ?? '')
    .split('\n')
    .map((entry) => entry.trim())
    .filter(Boolean);
export const fromCommas = (text) =>
  String(text ?? '')
    .split(/[,\n]/)
    .map((entry) => entry.trim())
    .filter(Boolean);

/** A label, an optional "suggested" badge, the control, and a hint. */
export function Field({ id, label, hint, suggested, children, className }) {
  return (
    <div className={cn('min-w-0 space-y-1.5', className)}>
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor={id}>{label}</Label>
        {suggested && (
          <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-primary">
            suggested
          </span>
        )}
      </div>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function TextField({ id, label, hint, suggested, value, onChange, placeholder, className }) {
  return (
    <Field id={id} label={label} hint={hint} suggested={suggested} className={className}>
      <Input id={id} value={value ?? ''} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} />
    </Field>
  );
}

export function AreaField({ id, label, hint, suggested, value, onChange, placeholder, rows = 3, className }) {
  return (
    <Field id={id} label={label} hint={hint} suggested={suggested} className={className}>
      <Textarea id={id} value={value ?? ''} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} rows={rows} />
    </Field>
  );
}

/** A native select: small, accessible, and it never needs a portal inside a scrolling form. */
export function SelectField({ id, label, hint, suggested, value, onChange, options, empty = '—', className }) {
  return (
    <Field id={id} label={label} hint={hint} suggested={suggested} className={className}>
      <select
        id={id}
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value || null)}
        className="h-9 w-full rounded-md border border-input bg-transparent px-2.5 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        {/* empty={null}: a field that always has a value, so no blank choice (it read as the default twice) */}
        {empty !== null && <option value="">{empty}</option>}
        {options.map((option) => (
          <option key={option} value={option}>
            {humanize(option)}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Toggle chips for a multi-select over a short, fixed list (platforms, formats). */
export function ChipGroup({ label, hint, options, value = [], onChange }) {
  const selected = new Set(value);
  const toggle = (option) =>
    onChange(selected.has(option) ? value.filter((entry) => entry !== option) : [...value, option]);
  return (
    <Field label={label} hint={hint}>
      <div className="flex flex-wrap gap-1.5">
        {options.map((option) => {
          const on = selected.has(option);
          return (
            <button
              key={option}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(option)}
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition-colors',
                on ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
              )}
            >
              {on && <Check className="size-3" />}
              {humanize(option)}
            </button>
          );
        })}
      </div>
    </Field>
  );
}

const LABELS = { google_business: 'Google Business', x: 'X', youtube: 'YouTube', linkedin: 'LinkedIn' };

/** `google_business` → "Google Business", `friendly` → "Friendly". */
export function humanize(value) {
  if (LABELS[value]) return LABELS[value];
  const text = String(value ?? '').replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A section heading inside a long form, so it scans as groups rather than one wall of inputs. */
/** `id` makes the section a jump target (`brand-section-<id>`), used by the completeness chips. */
export function FormSection({ id, title, description, info, children }) {
  return (
    <section id={id ? `brand-section-${id}` : undefined} className="scroll-mt-24 space-y-4 border-b pb-5 last:border-b-0 last:pb-0">
      <div>
        <h3 className="flex items-center gap-1.5 text-[13px] font-semibold">
          {title}
          <InfoTip text={info} />
        </h3>
        {description && <p className="text-xs text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}
