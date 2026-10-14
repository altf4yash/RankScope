import { ScanSearch } from 'lucide-react';
import { cn } from '@/lib/utils';

/** The app's name block: RankScope's own mark and name, with "by RegTech API" underneath. */
export function BrandLockup({ large = false }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <div
        className={cn(
          'flex shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground',
          large ? 'size-8' : 'size-7',
        )}
      >
        <ScanSearch className="size-4" />
      </div>
      <div className="min-w-0 leading-tight">
        <div className={cn('truncate font-semibold tracking-tight', large ? 'text-sm' : 'text-[13px]')}>RankScope</div>
        <div className="truncate text-[10px] uppercase tracking-wider text-muted-foreground">by RegTech API</div>
      </div>
    </div>
  );
}
