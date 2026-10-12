import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Circle, Globe, Loader2, Send } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

/**
 * What every "find places, then win them" tool shares (Directory Kit, Backlink Planner): where each place
 * stands in the link tracker, the one-click steps to move it on, and pages for a long list.
 *
 * The status is read live from the tracker, not from the tool's run, so a step taken here, on the Links
 * screen or by the crawler shows everywhere at once.
 */

export const TRACK_STATUS = {
  none: { label: 'Not started', tone: 'text-muted-foreground', icon: Circle },
  todo: { label: 'To do', tone: 'text-muted-foreground', icon: Circle },
  submitted: { label: 'Submitted', tone: 'text-amber-600 dark:text-amber-400', icon: Send },
  live: { label: 'Live', tone: 'text-emerald-600 dark:text-emerald-400', icon: CheckCircle2 },
  rejected: { label: 'Rejected', tone: 'text-red-600 dark:text-red-400', icon: AlertTriangle },
};

/** The site's link tracker, by domain. `reload` after any change. */
export function useTrackerLinks(siteId) {
  const [links, setLinks] = useState([]);
  const reload = useCallback(() => {
    if (!siteId) return;
    api
      .links(siteId)
      .then((data) => setLinks(data.links ?? []))
      .catch(() => {});
  }, [siteId]);
  useEffect(() => reload(), [reload]);
  const byDomain = useMemo(() => new Map(links.filter((link) => link.siteUrl).map((link) => [link.siteUrl, link])), [links]);
  return { byDomain, reload };
}

export function TrackStatus({ link, label = null }) {
  const status = TRACK_STATUS[link?.status ?? 'none'];
  const Icon = status.icon;
  return (
    <span className={cn('inline-flex items-center gap-1 text-xs', status.tone)}>
      <Icon className="size-3.5" /> {label?.[link?.status] ?? status.label}
    </span>
  );
}

/**
 * Moves a place on in the tracker: the first step (submitted, contacted…) and, once the link exists, its
 * URL, which the crawler opens at once. Creates the tracker row on first use, so each step is one click.
 */
export function TrackActions({ siteId, link, create, step = { label: 'Mark submitted', patch: { status: 'submitted' }, done: 'marked submitted' }, placeholder = 'The link, once it is live', onChanged }) {
  const [busy, setBusy] = useState(null);
  const [url, setUrl] = useState(link?.url ?? '');

  const save = async (change, message) => {
    setBusy(change.url ? 'url' : 'step');
    try {
      let saved = link ? await api.updateLink(siteId, link.id, change) : await api.createLink(siteId, { ...create, ...change });
      // A link pasted here is opened by the crawler at once (the link, and a listing's name/address/phone)
      if (change.url) saved = await api.checkLink(siteId, saved.id).catch(() => saved);
      toast.success(message(saved));
      onChanged?.();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {link?.status !== 'submitted' && link?.status !== 'live' && (
          <Button size="sm" className="h-7" needs="write" disabled={Boolean(busy)} onClick={() => save(step.patch, () => `${create.siteName}: ${step.done}`)}>
            {busy === 'step' ? <Loader2 className="animate-spin" /> : <Send />} {step.label}
          </Button>
        )}
        <form
          className="flex min-w-0 flex-1 basis-64 gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (url.trim()) save({ url: url.trim() }, (saved) => (saved.checkResult?.verdict ? `${create.siteName}: ${saved.checkResult.verdict}` : `${create.siteName}: link saved`));
          }}
        >
          <Input value={url} onChange={(event) => setUrl(event.target.value)} placeholder={placeholder} className="h-7 min-w-0 text-[13px]" />
          <Button type="submit" size="sm" variant="outline" className="h-7 shrink-0" needs="write" disabled={Boolean(busy) || !url.trim()}>
            {busy === 'url' ? <Loader2 className="animate-spin" /> : <Globe />} Check
          </Button>
        </form>
      </div>
      {link?.checkResult?.verdict && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">Last check: {link.checkResult.verdict}</p>}
    </>
  );
}

/** Pages for a long list: numbers when there are few, else the current one with its neighbours. */
export function Pager({ page, pages, onPage }) {
  if (pages <= 1) return null;
  const numbers = Array.from({ length: pages }, (_, index) => index + 1).filter((number) => pages <= 9 || number === 1 || number === pages || Math.abs(number - page) <= 2);
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-center gap-1 border-t px-4 py-2.5">
      <Button size="sm" variant="ghost" className="h-7" disabled={page === 1} onClick={() => onPage(page - 1)}>
        Previous
      </Button>
      {numbers.map((number, index) => (
        <span key={number} className="flex items-center gap-1">
          {index > 0 && number - numbers[index - 1] > 1 && <span className="px-1 text-xs text-muted-foreground">…</span>}
          <Button size="sm" variant={number === page ? 'default' : 'ghost'} className="h-7 min-w-7 px-2" aria-current={number === page ? 'page' : undefined} onClick={() => onPage(number)}>
            {number}
          </Button>
        </span>
      ))}
      <Button size="sm" variant="ghost" className="h-7" disabled={page === pages} onClick={() => onPage(page + 1)}>
        Next
      </Button>
    </nav>
  );
}

/** "16–30 of 34" for a filtered, paged list. */
export const rangeLabel = (page, size, total) => (total ? `${(page - 1) * size + 1}–${Math.min(page * size, total)} of ${total}` : 'None match');
