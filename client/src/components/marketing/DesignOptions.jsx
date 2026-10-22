import { useState } from 'react';
import { toast } from 'sonner';
import { Check, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

/**
 * Every AI design paid for on this piece, usable ones first, passed or refused by the check, to choose from (the user,
 * 2026-10-21: "we paid for this", nothing is thrown away, and regenerating the piece keeps them). "Use this" puts
 * one on the piece in place of the picture it was made for; an approved piece then goes back for approval.
 */
export function DesignOptions({ siteId, content, editable, onChanged }) {
  // Usable designs first (no real defect; any problems are notes), each group newest first as stored
  const usableOf = (option) => option.usable ?? option.passed;
  const options = [...(content.designOptions ?? [])].sort((a, b) => Number(usableOf(b)) - Number(usableOf(a)));
  const [busy, setBusy] = useState(null);
  if (!options.length) return null;
  const inUse = new Set((content.media ?? []).map((item) => item.drawn?.option ?? item.url).filter(Boolean));
  const paid = options.reduce((sum, option) => sum + (Number(option.costUsd) || 0), 0);

  const use = async (option) => {
    setBusy(option.id);
    try {
      await api.useDesignOption(siteId, content.id, option.id);
      toast.success(option.slot?.kind === 'slide' ? `Slide ${option.slot.index + 1} changed` : 'Design changed');
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">AI designs made for this piece</div>
        <div className="text-[11px] text-muted-foreground">
          {options.length} kept · ${paid.toFixed(2)} paid
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {options.map((option) => {
          const current = inUse.has(option.id) || inUse.has(option.url);
          return (
            <div key={option.id} className={cn('min-w-0 overflow-hidden rounded-lg bg-muted/40 ring-1 ring-foreground/10', current && 'ring-2 ring-primary')}>
              <a href={option.url} target="_blank" rel="noreferrer" className="block">
                <img src={option.url} alt={option.heading || 'AI design'} loading="lazy" className="aspect-[4/5] w-full bg-muted object-cover" />
              </a>
              <div className="space-y-1.5 p-2">
                <div className="flex flex-wrap items-center gap-1">
                  {option.passed ? (
                    <span className="rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">Passed the check</span>
                  ) : usableOf(option) ? (
                    <span className="rounded-full bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-400">Usable, with notes</span>
                  ) : (
                    <span className="rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400">Refused by the check</span>
                  )}
                  {option.slot?.kind === 'slide' && <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">Slide {option.slot.index + 1}</span>}
                  <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">v{option.version ?? 1}</span>
                </div>
                {!option.passed && option.problems?.length > 0 && (
                  <p className="line-clamp-3 text-[11px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">{option.problems.join('; ')}</p>
                )}
                {current ? (
                  <div className="flex h-7 items-center gap-1 text-xs font-medium text-primary">
                    <Check className="size-3.5" /> In use
                  </div>
                ) : (
                  <Button size="sm" variant="outline" className="h-7 w-full" needs="write" disabled={!editable || busy != null} onClick={() => use(option)}>
                    {busy === option.id ? <Loader2 className="animate-spin" /> : null} Use this
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
