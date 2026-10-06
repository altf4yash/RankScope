import { Crosshair, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Panel } from '@/components/shell';
import { useBlockedReason } from '@/lib/auth';

/**
 * The focus category: which one of this site's categories it is competing in first.
 *
 * Sits above the queue because that is what it changes. It tilts rather than filters — an on-focus
 * gap gains 20 points, a gap belonging to another of this site's categories keeps half, and a gap
 * that names no category is left alone — so the counts are shown next to the control and nothing
 * disappears from the list below.
 */
const NONE = '__none__';

export function FocusBar({ focus, categories, busy, onChange }) {
  const blocked = useBlockedReason('write');
  if (!categories?.length) return null;

  const counts = focus?.counts;
  const summary = focus
    ? counts &&
      `${counts.on} gap${counts.on === 1 ? '' : 's'} in ${focus.category}, ${counts.neutral} that serve every category, ` +
        `${counts.off} held back`
    : 'Competing in every category at once. Narrowing to one is usually the faster way to get cited.';

  return (
    <Panel className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <div className="flex min-w-0 items-center gap-2">
        <Crosshair className={`size-4 shrink-0 ${focus ? 'text-primary' : 'text-muted-foreground'}`} />
        <span className="text-[13px] font-medium">Focus category</span>
      </div>

      <Select
        value={focus?.category ?? NONE}
        disabled={busy || Boolean(blocked)}
        onValueChange={(value) => onChange(value === NONE ? null : value)}
      >
        <SelectTrigger size="sm" className="h-8 w-44 text-[13px]" title={blocked ?? undefined}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>No focus — all categories</SelectItem>
          {categories.map((category) => (
            <SelectItem key={category} value={category}>
              {category}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {busy && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}

      <p className="min-w-0 flex-1 text-xs text-muted-foreground">{summary}</p>

      {focus && (
        <Button size="sm" variant="ghost" className="h-7 text-xs" needs="write" disabled={busy} onClick={() => onChange(null)}>
          Widen
        </Button>
      )}
    </Panel>
  );
}

/** A queue entry's standing against the focus, for the chips and rows that list gaps. */
export function FocusDot({ stance, category }) {
  if (!category || !stance || stance === 'neutral') return null;
  const on = stance === 'on';
  return (
    <span
      title={on ? `In your focus category (${category})` : `Outside your focus category (${category})`}
      className={`inline-block size-1.5 shrink-0 rounded-full ${on ? 'bg-emerald-500' : 'bg-muted-foreground/40'}`}
    />
  );
}
