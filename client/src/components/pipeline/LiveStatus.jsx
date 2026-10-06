import { ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { StateDot } from '@/components/shell';
import { timeAgo } from '@/lib/format';

/**
 * Whether a published article is actually on the website, from the server's last look at the real
 * page. "Published" here only means the content API is serving it; this is the proof the site picked
 * it up — and, for a withdrawn article, that it has really gone.
 */

export const LIVE_STATE = {
  live: { label: 'Live on website', tone: 'success' },
  mismatch: { label: 'Not showing yet', tone: 'warning' },
  missing: { label: 'Not on website yet', tone: 'warning' },
  still_live: { label: 'Still on website', tone: 'danger' },
  removed: { label: 'Removed from website', tone: 'neutral' },
  error: { label: 'Check failed', tone: 'danger' },
};

/** A dot and a label, with the detail and the time of the check on hover. */
export function LiveStatus({ check, className }) {
  if (!check) {
    return (
      <span className={className} title="The website has not been checked for this article yet">
        <StateDot tone="neutral">
          <span className="text-xs text-muted-foreground">Not checked yet</span>
        </StateDot>
      </span>
    );
  }
  const state = LIVE_STATE[check.status] ?? { label: check.status, tone: 'neutral' };
  return (
    <span className={className} title={`${check.detail ?? ''}${check.checkedAt ? ` (checked ${timeAgo(check.checkedAt)})` : ''}`}>
      <StateDot tone={state.tone}>
        <span className="text-xs">{state.label}</span>
      </StateDot>
    </span>
  );
}

/** The strip on a published draft: status, when it was checked, the real URL, and "Check now". */
export function LiveBanner({ publication, busy, onCheck }) {
  const check = publication.liveCheck;
  return (
    <div className="flex flex-col gap-2 rounded-lg border bg-card px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 space-y-0.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">On the website</span>
          <LiveStatus check={check} />
          {check?.checkedAt && <span className="text-xs text-muted-foreground">checked {timeAgo(check.checkedAt)}</span>}
        </div>
        {check?.detail && check.status !== 'live' && <p className="text-xs text-muted-foreground">{check.detail}</p>}
        <a
          href={publication.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex max-w-full items-center gap-1 truncate text-xs text-primary hover:underline"
        >
          <span className="truncate">{publication.url}</span>
          <ExternalLink className="size-3 shrink-0" />
        </a>
      </div>
      <Button size="sm" variant="outline" className="shrink-0" needs="write" disabled={busy} onClick={onCheck}>
        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
        Check now
      </Button>
    </div>
  );
}
