import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Download, ExternalLink, Link2, Loader2, Plus, ScanSearch, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { NoSites, SiteSelect, useMarketingSite } from '@/components/marketing/useMarketingSite';
import { Metric, MetricRow, PageTitle, Panel, PanelHeader } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { api } from '@/lib/api';
import { useBlockedReason } from '@/lib/auth';
import { timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { confirmAction } from '@/components/confirm';

/**
 * Marketing agent, phase 7: the link tracker. Every directory listing, press release, coverage, guest
 * article and partner page that should point at the site, from "to do" to "live".
 *
 * "Live" is checked, not taken on trust: Check opens the page with the crawler's fetcher and looks for a
 * link to the site, followed or nofollow, and a weekly task re-checks the live ones.
 */

const STATUSES = [
  { id: 'todo', label: 'To do', tone: 'border-l-amber-500' },
  { id: 'submitted', label: 'Submitted', tone: 'border-l-sky-500' },
  { id: 'live', label: 'Live', tone: 'border-l-emerald-500' },
  { id: 'rejected', label: 'Rejected', tone: 'border-l-red-500' },
];
const TYPES = ['Directory', 'Press release', 'News coverage', 'Guest article', 'Partner page', 'Association', 'Award', 'Podcast', 'Journalist request', 'Social profile', 'Community', 'Resource page', 'Unlinked mention', 'AI-cited source', 'Original research', 'Other'];
const KIND_LABEL = { check: 'Not checked', dofollow: 'Followed', nofollow: 'Nofollow', none: 'No link' };
const KIND_TONE = { dofollow: 'text-emerald-600 dark:text-emerald-400', nofollow: 'text-amber-700 dark:text-amber-400', none: 'text-red-600 dark:text-red-400', check: 'text-muted-foreground' };
const field = 'h-8 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-[13px]';

export function MarketingLinksPage() {
  const { siteId, sites, empty } = useMarketingSite('links');
  if (empty) {
    return (
      <>
        <PageTitle title="Links" />
        <NoSites />
      </>
    );
  }
  if (!siteId) return <Skeleton className="h-96 rounded-lg" />;
  return <SiteLinks key={siteId} siteId={siteId} sites={sites} />;
}

function SiteLinks({ siteId, sites }) {
  const site = sites.find((entry) => entry.id === siteId);
  const [params, setParams] = useSearchParams();
  const status = params.get('status');
  const [data, setData] = useState(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api.links(siteId));
    } catch (err) {
      toast.error(err.message);
    }
  }, [siteId]);

  useEffect(() => {
    load();
  }, [load]);

  const setStatus = (value) => {
    const next = new URLSearchParams(params);
    if (value) next.set('status', value);
    else next.delete('status');
    setParams(next, { replace: true });
  };

  if (!data) return <Skeleton className="h-96 rounded-lg" />;
  const shown = data.links.filter((link) => !status || link.status === status);

  return (
    <div className="space-y-4">
      <PageTitle
        title="Links"
        description={`${site?.name ?? ''} · listings, coverage and pages that should link to you`}
        actions={
          <div className="flex flex-wrap gap-2">
            <SiteSelect siteId={siteId} sites={sites} section="links" />
            <Button size="sm" variant="outline" asChild disabled={!data.total}>
              <a href={api.linksCsvUrl(siteId)} download>
                <Download /> CSV
              </a>
            </Button>
            <Button size="sm" needs="write" onClick={() => setAdding((value) => !value)}>
              <Plus /> Add a link
            </Button>
          </div>
        }
      />

      <MetricRow>
        <Metric info="Every place in the tracker: directories, outreach targets, press coverage and partners." label="Tracked" value={data.total} hint="all statuses" />
        <Metric info="Places where the crawler found a working link to your site." label="Live" value={data.counts.live ?? 0} hint="checked by the crawler" tone={data.counts.live ? 'text-emerald-600 dark:text-emerald-400' : undefined} />
        <Metric label="Followed" value={data.followed} hint="links that pass search value" />
        <Metric info="Places not yet submitted or contacted." label="To do" value={data.counts.todo ?? 0} hint="not submitted yet" tone={data.counts.todo ? 'text-amber-600 dark:text-amber-400' : undefined} />
      </MetricRow>

      <div className="flex flex-wrap gap-1.5">
        <button type="button" onClick={() => setStatus(null)} className={cn('h-7 rounded-md px-2.5 text-xs font-medium', !status ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60')}>
          All {data.total}
        </button>
        {STATUSES.map((entry) => (
          <button key={entry.id} type="button" onClick={() => setStatus(status === entry.id ? null : entry.id)} className={cn('h-7 rounded-md px-2.5 text-xs font-medium', status === entry.id ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60')}>
            {entry.label} {data.counts[entry.id] ?? 0}
          </button>
        ))}
      </div>

      {adding && (
        <AddLink
          siteId={siteId}
          onDone={() => {
            setAdding(false);
            load();
          }}
        />
      )}

      {!shown.length ? (
        <Panel>
          <div className="p-8">
            <EmptyState
              icon={Link2}
              title={status ? `Nothing ${STATUSES.find((entry) => entry.id === status)?.label.toLowerCase()}` : 'No links tracked yet'}
              description={
                <>
                  Run the <Link to={`/marketing/${siteId}/tools?tool=directory`} className="text-primary hover:underline">Directory Kit</Link> or{' '}
                  <Link to={`/marketing/${siteId}/tools?tool=backlinks`} className="text-primary hover:underline">Backlink Planner</Link> and add their list here, or add a link by hand.
                </>
              }
            />
          </div>
        </Panel>
      ) : (
        <div className="space-y-2">
          {shown.map((link) => (
            <LinkCard key={link.id} siteId={siteId} link={link} onChanged={load} />
          ))}
        </div>
      )}
    </div>
  );
}

function AddLink({ siteId, onDone }) {
  const [form, setForm] = useState({ siteName: '', type: 'Directory', url: '', target: '', notes: '' });
  const [busy, setBusy] = useState(false);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.createLink(siteId, form);
      toast.success('Added to the tracker');
      onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel>
      <PanelHeader title="Add a link by hand" />
      <form className="grid gap-3 p-4 sm:grid-cols-2" onSubmit={submit}>
        <input aria-label="Site or directory" placeholder="Site or directory" required value={form.siteName} onChange={set('siteName')} className={field} />
        <select aria-label="Type" value={form.type} onChange={set('type')} className={field}>
          {TYPES.map((type) => (
            <option key={type}>{type}</option>
          ))}
        </select>
        <input aria-label="Live URL" placeholder="Live URL, if it is up (optional)" value={form.url} onChange={set('url')} className={cn(field, 'sm:col-span-2')} />
        <input aria-label="Links to which of our pages" placeholder="Links to which of our pages (optional)" value={form.target} onChange={set('target')} className={cn(field, 'sm:col-span-2')} />
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" size="sm" needs="write" disabled={busy || !form.siteName.trim()}>
            {busy ? <Loader2 className="animate-spin" /> : <Plus />} Add
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function LinkCard({ siteId, link, onChanged }) {
  const [url, setUrl] = useState(link.url ?? '');
  const [notes, setNotes] = useState(link.notes ?? '');
  const [contact, setContact] = useState(link.contact ?? '');
  const [busy, setBusy] = useState(null);
  const blocked = useBlockedReason('write');
  useEffect(() => {
    setUrl(link.url ?? '');
    setNotes(link.notes ?? '');
    setContact(link.contact ?? '');
  }, [link.url, link.notes, link.contact]);
  // Outreach: a follow-up that is due (or past) on a link not yet won
  const due = link.followUpAt && link.followUpAt <= new Date().toISOString().slice(0, 10) && !['live', 'rejected'].includes(link.status);

  const run = async (name, work, success) => {
    setBusy(name);
    try {
      await work();
      if (success) toast.success(success);
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const result = link.checkResult;
  return (
    <article className={cn('space-y-2 rounded-md border border-l-4 bg-card p-3', STATUSES.find((entry) => entry.id === link.status)?.tone)}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 break-words text-[13px] font-semibold">{link.siteName}</span>
        {link.siteUrl && <span className="text-xs text-muted-foreground">{link.siteUrl}</span>}
        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">{link.type}</span>
        <span className={cn('text-xs font-medium', KIND_TONE[link.linkType])}>{KIND_LABEL[link.linkType] ?? link.linkType}</span>
        {link.source && <span className="text-[11px] text-muted-foreground">· {link.source}</span>}
        {due && <span className="rounded bg-red-500/10 px-1.5 py-0.5 text-[10px] font-medium text-red-700 dark:text-red-400">Follow-up due</span>}
      </div>
      {link.target && <p className="break-all text-xs text-muted-foreground">Should link to {link.target}</p>}
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_140px]">
        <div className="flex gap-2">
          <input
            aria-label={`Live URL for ${link.siteName}`}
            placeholder="Paste the page URL once it is up"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            onBlur={() => url.trim() !== (link.url ?? '') && run('url', () => api.updateLink(siteId, link.id, { url: url.trim() || null }), 'Saved')}
            readOnly={Boolean(blocked)}
            title={blocked ?? undefined}
            className={field}
          />
          {link.url && (
            <a href={link.url} target="_blank" rel="noreferrer" aria-label="Open the page" className="inline-flex size-8 shrink-0 items-center justify-center rounded-md border text-muted-foreground hover:bg-muted/60">
              <ExternalLink className="size-3.5" />
            </a>
          )}
        </div>
        <select aria-label={`Status of ${link.siteName}`} value={link.status} onChange={(event) => run('status', () => api.updateLink(siteId, link.id, { status: event.target.value }), 'Updated')} disabled={Boolean(blocked)} title={blocked ?? undefined} className={cn(field, 'disabled:cursor-not-allowed disabled:opacity-50')}>
          {STATUSES.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.label}
            </option>
          ))}
        </select>
      </div>
      {result && (
        <p className={cn('text-xs', result.found ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400')}>
          {result.verdict} <span className="text-muted-foreground">Checked {timeAgo(link.checkedAt)}.</span>
        </p>
      )}
      {/* Outreach: who to write to, and when to follow up (RankScope sends nothing) */}
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_150px]">
        <input
          aria-label={`Contact at ${link.siteName}`}
          placeholder="Contact (name, email or profile link)"
          value={contact}
          onChange={(event) => setContact(event.target.value)}
          onBlur={() => contact.trim() !== (link.contact ?? '') && run('contact', () => api.updateLink(siteId, link.id, { contact: contact.trim() || null }))}
          readOnly={Boolean(blocked)}
          title={blocked ?? undefined}
          className={field}
        />
        <input
          type="date"
          aria-label={`Follow-up date for ${link.siteName}`}
          value={link.followUpAt ?? ''}
          onChange={(event) => run('follow', () => api.updateLink(siteId, link.id, { followUpAt: event.target.value || null }), event.target.value ? 'Follow-up set' : 'Follow-up cleared')}
          disabled={Boolean(blocked)}
          title={blocked ?? 'Follow up on this date'}
          className={cn(field, due && 'border-red-500/60', 'disabled:cursor-not-allowed disabled:opacity-50')}
        />
      </div>
      <textarea aria-label={`Notes for ${link.siteName}`} rows={1} value={notes} placeholder="Notes" onChange={(event) => setNotes(event.target.value)} onBlur={() => notes !== (link.notes ?? '') && run('notes', () => api.updateLink(siteId, link.id, { notes }))} readOnly={Boolean(blocked)} title={blocked ?? undefined} className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs" />
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="outline" className="h-7" needs="write" disabled={Boolean(busy) || !link.url} title={link.url ? 'Open the page and look for the link' : 'Add the page URL first'} onClick={() => run('check', () => api.checkLink(siteId, link.id), 'Checked')}>
          {busy === 'check' ? <Loader2 className="animate-spin" /> : <ScanSearch className="size-3.5" />} Check
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 text-muted-foreground hover:text-destructive"
          needs="write"
          disabled={Boolean(busy)}
          onClick={async () => {
            if (await confirmAction({ title: `Remove ${link.siteName} from the tracker?`, confirmLabel: 'Remove' })) run('delete', () => api.deleteLink(siteId, link.id), 'Removed');
          }}
        >
          <Trash2 className="size-3.5" /> Remove
        </Button>
      </div>
    </article>
  );
}
