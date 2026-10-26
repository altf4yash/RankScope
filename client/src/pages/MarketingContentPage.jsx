import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FileText, Loader2, PenLine } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { CONTENT_STATUS, ContentDetailDialog } from '@/components/marketing/ContentDetail';
import { AreaField, TextField } from '@/components/marketing/fields';
import { FormatPicker } from '@/components/marketing/FormatPicker';
import { PlatformBadge } from '@/components/marketing/PlanCalendar';
import { NoSites, SiteSelect, useMarketingSite } from '@/components/marketing/useMarketingSite';
import { DataTable, Metric, MetricRow, PageTitle, Panel, ScoreCell, StateDot, Td, Th } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { api } from '@/lib/api';
import { useDataChanged } from '@/lib/assistant';
import { cn } from '@/lib/utils';

/**
 * Marketing agent, phase 3: everything the content engine has written.
 *
 * Pieces arrive here from accepted plans, from campaigns, from "Write a piece", and from repurposing.
 * Each has passed (or not) the AI review. Opening one is where it is approved, scheduled and published
 * (phase 4); the Publishing screen shows what is scheduled across all of them.
 */

const STATUS_FILTERS = [
  { id: '', label: 'All' },
  { id: 'pending_approval', label: 'Pending approval' },
  { id: 'draft', label: 'Needs changes' },
  { id: 'approved', label: 'Approved' },
  { id: 'scheduled', label: 'Scheduled' },
  { id: 'published', label: 'Published' },
  { id: 'rejected', label: 'Rejected' },
  // Rare states: their tab shows only while something is in them (with the count), or while it is open
  { id: 'publish_failed', label: 'Publishing failed', rare: true },
  { id: 'generating', label: 'Writing', rare: true },
  { id: 'failed', label: 'Writing failed', rare: true },
];

function NewPiece({ siteId, formats, campaigns, open, onClose, onQueued }) {
  const [form, setForm] = useState({ format: 'linkedin/post', title: '', angle: '', theme: '', campaignId: '', scheduledDate: '' });
  const [busy, setBusy] = useState(false);
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value ?? '' }));

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      const [platform, format] = form.format.split('/');
      const row = await api.writeContentPiece(siteId, {
        platform,
        format,
        title: form.title,
        angle: form.angle || null,
        theme: form.theme.trim() || null,
        campaignId: form.campaignId || null,
        scheduledDate: form.scheduledDate || null,
      });
      toast.success('Writing it now; it appears in the list when done');
      onQueued(row);
      setForm((current) => ({ ...current, title: '', angle: '' }));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Write a piece</DialogTitle>
          <DialogDescription>Written in the brand voice and checked by the AI review. Nothing is published.</DialogDescription>
        </DialogHeader>
        <form id="new-piece-form" className="space-y-3" onSubmit={submit}>
          <FormatPicker formats={formats} value={form.format} onChange={set('format')} />
          <TextField id="piece-title" label="What it is about" value={form.title} onChange={set('title')} placeholder="Three questions to ask before buying dog insurance" />
          <AreaField id="piece-angle" label="Angle (optional)" value={form.angle} onChange={set('angle')} rows={2} hint="What it should show or argue." />
          <TextField id="piece-theme" label="Theme (optional)" value={form.theme} onChange={set('theme')} placeholder="Forest + Pet" />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="piece-campaign" className="text-sm font-medium">
                Campaign (optional)
              </label>
              <select
                id="piece-campaign"
                value={form.campaignId}
                onChange={(event) => set('campaignId')(event.target.value)}
                className="h-9 w-full rounded-md border border-input bg-transparent px-2.5 text-sm"
              >
                <option value="">None</option>
                {campaigns.map((campaign) => (
                  <option key={campaign.id} value={campaign.id}>
                    {campaign.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="piece-date" className="text-sm font-medium">
                Date (optional)
              </label>
              <input
                id="piece-date"
                type="date"
                value={form.scheduledDate}
                onChange={(event) => set('scheduledDate')(event.target.value)}
                className="h-9 w-full rounded-md border border-input bg-transparent px-2.5 text-sm"
              />
            </div>
          </div>
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button type="submit" form="new-piece-form" size="sm" needs="write" disabled={busy || !form.title.trim()}>
            {busy ? <Loader2 className="animate-spin" /> : <PenLine />} Write it
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function MarketingContentPage() {
  const { siteId, sites, empty } = useMarketingSite('content');
  if (empty) {
    return (
      <>
        <PageTitle title="Content" />
        <NoSites />
      </>
    );
  }
  if (!siteId) return <Skeleton className="h-96 rounded-lg" />;
  return <SiteContent key={siteId} siteId={siteId} sites={sites} />;
}

/** What the media agent is making for a row, while it works (the server's `making`). */
const MAKING_WORDS = { card: 'Making the picture', slides: 'Making the slides', story: 'Making the Story frames', video: 'Making the video' };

const PLATFORM_NAMES = { facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn', youtube: 'YouTube', x: 'X', blog: 'Blog', google_business: 'Google Business' };

function SiteContent({ siteId, sites }) {
  const [params, setParams] = useSearchParams();
  // The screen opens on what waits for a person, Pending approval (the user, 2026-10-26); "All" is `status=all`
  const statusParam = params.get('status');
  const status = statusParam === null ? 'pending_approval' : statusParam === 'all' ? '' : statusParam;
  const campaignId = params.get('campaign') ?? '';
  const platform = params.get('platform') ?? '';
  const openId = params.get('open');
  const setParam = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const site = sites.find((entry) => entry.id === siteId);
  const [rows, setRows] = useState(null);
  const [spent, setSpent] = useState(null);
  const [formats, setFormats] = useState([]);
  const [campaigns, setCampaigns] = useState([]);
  const [writing, setWriting] = useState(false);
  const [statusCounts, setStatusCounts] = useState(null);

  const load = useCallback(async () => {
    try {
      const [list, campaignList] = await Promise.all([api.marketingContentList(siteId, { status, campaignId }), api.campaigns(siteId)]);
      setRows(list.content);
      setSpent(list.spent ?? null);
      setStatusCounts(list.statusCounts ?? null);
      setCampaigns(campaignList);
    } catch (err) {
      toast.error(err.message);
    }
  }, [siteId, status, campaignId]);

  useEffect(() => {
    load();
  }, [load]);
  // What the assistant wrote or deleted shows at once, without a reload
  useDataChanged('content', load);

  useEffect(() => {
    api.marketingFormats(siteId).then(setFormats).catch(() => setFormats([]));
  }, [siteId]);

  // Pieces are written, and videos made, in the background: refresh while any are under way
  const pending = rows?.some((row) => row.status === 'generating');
  const makingVideo = rows?.some((row) => row.video || row.making);
  useEffect(() => {
    if (!pending && !makingVideo) return undefined;
    const timer = setInterval(load, makingVideo ? 3000 : 5000);
    return () => clearInterval(timer);
  }, [pending, makingVideo, load]);

  // The platform filter works on what is loaded, so every platform keeps its chip and count
  const platforms = useMemo(() => {
    const found = new Map();
    for (const row of rows ?? []) found.set(row.platform, (found.get(row.platform) ?? 0) + 1);
    // The chosen platform keeps its chip under a status with none of it, so it can be seen and cleared
    if (platform && !found.has(platform)) found.set(platform, 0);
    return [...found.entries()].sort((a, b) => b[1] - a[1]);
  }, [rows, platform]);
  const visible = useMemo(() => (rows ?? []).filter((row) => !platform || row.platform === platform), [rows, platform]);

  const counts = useMemo(() => {
    // With no platform or campaign chosen, the cards count the whole site whatever the status tab (the screen opens on
    // Pending approval, and "Needs changes 0" there would be wrong); with one chosen, they count what is listed
    if (statusCounts && !platform && !campaignId) {
      const of = (...keys) => keys.reduce((sum, key) => sum + (statusCounts[key] ?? 0), 0);
      return { total: Object.values(statusCounts).reduce((sum, value) => sum + value, 0), pending: of('pending_approval'), changes: of('draft'), ready: of('approved', 'scheduled', 'publishing'), published: of('published') };
    }
    const all = visible;
    return {
      total: all.length,
      pending: all.filter((row) => row.status === 'pending_approval').length,
      changes: all.filter((row) => row.status === 'draft').length,
      ready: all.filter((row) => ['approved', 'scheduled', 'publishing'].includes(row.status)).length,
      published: all.filter((row) => row.status === 'published').length,
    };
  }, [visible, statusCounts, platform, campaignId]);
  const formatLabel = (row) => formats.find((entry) => entry.platform === row.platform && entry.format === row.format)?.label ?? row.format;
  const campaignName = (id) => campaigns.find((campaign) => campaign.id === id)?.name ?? null;

  return (
    <div className="space-y-4">
      <PageTitle
        title="Content"
        description={`${site?.name ?? ''} · written by the content agent, checked by the AI review, approved by a person`}
        actions={
          <>
            <SiteSelect siteId={siteId} sites={sites} section="content" />
            <Button size="sm" className="h-8" needs="write" onClick={() => setWriting(true)}>
              <PenLine className="size-3.5" /> Write a piece
            </Button>
          </>
        }
      />

      <MetricRow className="lg:grid-cols-5">
        <Metric info="Every post, carousel, script and article the content agent has written for this site." label="Pieces" value={counts.total} hint={campaignId || platform ? 'in this filter' : 'all content'} />
        <Metric label="Pending approval" value={counts.pending} hint="passed the AI review" tone={counts.pending ? 'text-primary' : undefined} />
        <Metric label="Needs changes" value={counts.changes} hint="did not pass the AI review" tone={counts.changes ? 'text-amber-600 dark:text-amber-400' : undefined} />
        <Metric info="Approved pieces, and those already given a time to go out." label="Approved / scheduled" value={counts.ready} hint={`${counts.published} published`} tone={counts.ready ? 'text-emerald-600 dark:text-emerald-400' : undefined} />
        <Metric
          label="Spent on writing"
          value={spent ? `$${spent.totalUsd.toFixed(2)}` : '—'}
          hint={spent ? `$${spent.monthUsd.toFixed(2)} this month · deleted pieces included` : 'rewrites and final checks included'}
        />
      </MetricRow>

      <div className="flex flex-wrap items-center gap-2">
        {/* Only the statuses that hold something, each with its count; All and the open tab always stay */}
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Status">
          {STATUS_FILTERS.filter((entry) => !entry.id || status === entry.id || statusCounts?.[entry.id]).map((entry) => {
            const count = entry.id ? statusCounts?.[entry.id] ?? 0 : Object.values(statusCounts ?? {}).reduce((sum, value) => sum + value, 0);
            const alarm = entry.id === 'failed' || entry.id === 'publish_failed';
            return (
              <button
                key={entry.id || 'all'}
                type="button"
                role="tab"
                aria-selected={status === entry.id}
                onClick={() => setParam('status', entry.id || 'all')}
                className={cn('h-7 rounded-md px-2.5 text-xs font-medium', status === entry.id ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60')}
              >
                {entry.label}
                {statusCounts && <span className={cn('ml-1 tabular-nums', alarm && count ? 'text-red-600 dark:text-red-400' : entry.id === 'generating' && count ? 'text-primary' : 'opacity-60')}>{count}</span>}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {(platforms.length > 1 || platform) && (
            <select
              aria-label="Platform"
              value={platform}
              onChange={(event) => setParam('platform', event.target.value)}
              className="h-8 max-w-full rounded-md border border-input bg-transparent px-2 text-[13px]"
            >
              <option value="">All platforms ({rows?.length ?? 0})</option>
              {platforms.map(([id, count]) => (
                <option key={id} value={id}>
                  {PLATFORM_NAMES[id] ?? id} ({count})
                </option>
              ))}
              {platform && !platforms.some(([id]) => id === platform) && <option value={platform}>{PLATFORM_NAMES[platform] ?? platform} (0)</option>}
            </select>
          )}
          {campaigns.length > 0 && (
            <select
              aria-label="Campaign"
              value={campaignId}
              onChange={(event) => setParam('campaign', event.target.value)}
              className="h-8 max-w-full rounded-md border border-input bg-transparent px-2 text-[13px]"
            >
              <option value="">All campaigns</option>
              {campaigns.map((campaign) => (
                <option key={campaign.id} value={campaign.id}>
                  {campaign.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {!rows ? (
        <Skeleton className="h-64 rounded-lg" />
      ) : !visible.length ? (
        <Panel>
          <div className="p-8">
            <EmptyState
              icon={FileText}
              title={rows.length ? `No ${PLATFORM_NAMES[platform] ?? platform} pieces here` : 'No content here yet'}
              description={rows.length ? 'Choose All platforms, or another status.' : 'Accept a plan and press “Write this week’s content”, write a campaign’s pieces, or write a single piece.'}
            />
          </div>
        </Panel>
      ) : (
        <Panel>
          <DataTable>
            <thead>
              <tr>
                <Th className="w-24">Date</Th>
                <Th className="min-w-[260px]">Piece</Th>
                <Th className="min-w-[140px]">Status</Th>
                <Th numeric info="The automatic quality and compliance review: length, banned terms, disclaimers, AI-sounding phrases, reach.">Review</Th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.id} className="cursor-pointer align-top transition-colors hover:bg-muted/40" onClick={() => setParam('open', row.id)}>
                  <Td className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                    {row.scheduledDate ?? '—'}
                    {row.scheduledTime && <div>{row.scheduledTime}</div>}
                  </Td>
                  <Td>
                    <div className="w-0 min-w-full">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <PlatformBadge platform={row.platform} />
                        <span className="text-[11px] text-muted-foreground">{formatLabel(row)}</span>
                      </div>
                      <div className="mt-0.5 truncate font-medium">{row.title}</div>
                      {row.campaignId && <div className="truncate text-[11px] text-primary">{campaignName(row.campaignId)}</div>}
                    </div>
                  </Td>
                  <Td>
                    <StateDot tone={CONTENT_STATUS[row.status]?.tone ?? 'neutral'}>
                      <span className="text-xs">
                        {row.status === 'generating' && <Loader2 className="mr-1 inline size-3 animate-spin" />}
                        {CONTENT_STATUS[row.status]?.label ?? row.status}
                      </span>
                    </StateDot>
                    {row.video && (
                      <div className="mt-1 max-w-[180px]" title={row.video.step}>
                        <div className="flex items-center gap-1 text-[11px] text-primary">
                          <Loader2 className="size-3 animate-spin" /> {row.video.status === 'queued' ? 'Video waiting' : `Making video · ${row.video.progress}%`}
                        </div>
                        <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-muted">
                          <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${row.video.progress}%` }} />
                        </div>
                      </div>
                    )}
                    {row.making && !row.video && (
                      <div className="mt-1 flex items-center gap-1 text-[11px] text-primary">
                        <Loader2 className="size-3 animate-spin" /> {MAKING_WORDS[row.making.kind] ?? 'Making the media'}…
                      </div>
                    )}
                    {row.quality?.issues?.length > 0 && (
                      <div className="text-[11px] text-muted-foreground">
                        {row.quality.issues.filter((issue) => issue.severity === 'fail').length} fail · {row.quality.issues.filter((issue) => issue.severity === 'warn').length} warn
                      </div>
                    )}
                  </Td>
                  <Td numeric>
                    <ScoreCell score={row.quality?.score} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </Panel>
      )}

      <NewPiece
        siteId={siteId}
        formats={formats}
        campaigns={campaigns}
        open={writing}
        onClose={() => setWriting(false)}
        onQueued={() => {
          setWriting(false);
          load();
        }}
      />
      <ContentDetailDialog siteId={siteId} contentId={openId} formats={formats} onClose={() => setParam('open', null)} onChanged={load} />
    </div>
  );
}
