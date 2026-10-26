import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ExternalLink, Gauge, Loader2, Pencil, RefreshCw, Save, Target } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { LearningPanel } from '@/components/marketing/LearningPanel';
import { PaidAds } from '@/components/marketing/PaidAds';
import { PlatformBadge } from '@/components/marketing/PlanCalendar';
import { NoSites, SiteSelect, useMarketingSite } from '@/components/marketing/useMarketingSite';
import { DataTable, Metric, MetricRow, PageTitle, Panel, PanelHeader, Sparkline, StateDot, Td, Th } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { api } from '@/lib/api';
import { formatNumber, timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Marketing agent, phase 6: how the accounts are doing against their targets (Postroom's dashboard).
 *
 * Account numbers are each platform's own 28-day figures, as its insights screen shows them. They
 * arrive from n8n's metrics hook or are typed in here; either way the latest snapshot is "now".
 */

const PLATFORMS = [
  ['facebook', 'Facebook'],
  ['instagram', 'Instagram'],
  ['linkedin', 'LinkedIn'],
  ['x', 'X'],
  ['youtube', 'YouTube'],
  ['google_business', 'Google Business'],
];
const ACCOUNT_FIELDS = [
  ['followers', 'Followers'],
  ['views', 'Views (28 days)'],
  ['likes', 'Likes (28 days)'],
  ['watchMinutes', 'Watch minutes (28 days)'],
];
const YOUTUBE_FIELDS = [
  ['watchHours12m', 'Watch hours (12 months)'],
  ['shortsViews90d', 'Shorts views (90 days)'],
  ['uploads90d', 'Uploads (90 days)'],
];
const TARGET_FIELDS = [
  ['followers', 'Followers, all platforms'],
  ['viewsPerPost', 'Views per post'],
  ['likesPerPost', 'Likes per post'],
  ['watchMinutesPerVideo', 'Watch minutes per video'],
];

const number = (value) => (value == null ? '—' : formatNumber(value));

/** The last saved value of a field, shown as the placeholder so an empty box visibly keeps it. */
const lastValue = (row, key) => {
  const value = row?.[key] ?? row?.extra?.[key];
  return value == null ? '' : formatNumber(value);
};

/** A thin progress bar against a target; over 100% is shown full and green. */
function Progress({ value, target, className }) {
  const percent = !target || value == null ? 0 : Math.round((100 * value) / target);
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-muted', className)} role="progressbar" aria-valuenow={Math.min(percent, 100)} aria-valuemin={0} aria-valuemax={100}>
      <div className={cn('h-full rounded-full', percent >= 100 ? 'bg-emerald-500' : 'bg-primary')} style={{ width: `${Math.max(Math.min(percent, 100), value ? 2 : 0)}%` }} />
    </div>
  );
}

export function MarketingPerformancePage() {
  const { siteId, sites, empty } = useMarketingSite('performance');
  if (empty) {
    return (
      <>
        <PageTitle title="Performance" />
        <NoSites />
      </>
    );
  }
  if (!siteId) return <Skeleton className="h-96 rounded-lg" />;
  return <SitePerformance key={siteId} siteId={siteId} sites={sites} />;
}

/** Where the numbers come from: the daily collection from n8n, when it last ran, and what it could not read. */
function CollectionLine({ collection }) {
  const { blocker, last } = collection;
  if (blocker) {
    return (
      <p className="flex items-start gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
        <span>Numbers are not collected from the platforms yet: {blocker}. Until then, type them in with "Update numbers".</span>
      </p>
    );
  }
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      <p>
        Collected from Facebook, Instagram and YouTube through n8n once a day
        {last ? ` · last ${timeAgo(last.collectedAt)}: ${last.accounts} account figure${last.accounts === 1 ? '' : 's'}, ${last.posts} post${last.posts === 1 ? '' : 's'}` : ' · not collected yet'}. LinkedIn follows when its page access is approved.
      </p>
      {last?.errors?.length > 0 && (
        <details>
          <summary className="cursor-pointer text-amber-700 dark:text-amber-400">{last.errors.length} could not be read</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {last.errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function SitePerformance({ siteId, sites }) {
  const site = sites.find((entry) => entry.id === siteId);
  const [data, setData] = useState(null);
  const [editing, setEditing] = useState(null); // 'numbers' | 'targets'
  const [collecting, setCollecting] = useState(false);

  const collect = async () => {
    setCollecting(true);
    try {
      const { collected, dashboard } = await api.collectMarketingResults(siteId);
      setData(dashboard);
      const read = `${collected.accounts} account figure${collected.accounts === 1 ? '' : 's'}, ${collected.posts} post${collected.posts === 1 ? '' : 's'}`;
      if (collected.errors.length) toast.warning(`Collected ${read}; ${collected.errors.length} could not be read`);
      else toast.success(`Collected ${read}`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setCollecting(false);
    }
  };

  const load = useCallback(async () => {
    try {
      setData(await api.marketingDashboard(siteId));
    } catch (err) {
      toast.error(err.message);
    }
  }, [siteId]);

  useEffect(() => {
    load();
  }, [load]);

  const kpis = data?.kpis;
  return (
    <div className="space-y-4">
      <PageTitle
        title="Performance"
        description={`${site?.name ?? ''} · followers, reach and posts against targets${data?.lastUpdated ? ` · numbers as of ${data.lastUpdated}` : ''}`}
        actions={
          <>
            <SiteSelect siteId={siteId} sites={sites} section="performance" />
            <Button
              size="sm"
              variant="outline"
              className="h-8"
              needs="write"
              onClick={collect}
              disabled={!data || collecting || Boolean(data?.collection?.blocker)}
              title={data?.collection?.blocker ? `Can't collect yet: ${data.collection.blocker}` : 'Ask n8n for the latest followers, views, likes and comments (it also runs daily on its own)'}
            >
              {collecting ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />} Collect now
            </Button>
            <Button size="sm" variant="outline" className="h-8" needs="write" onClick={() => setEditing('targets')} disabled={!data}>
              <Target className="size-3.5" /> Targets
            </Button>
            <Button size="sm" className="h-8" needs="write" onClick={() => setEditing('numbers')} disabled={!data}>
              <Pencil className="size-3.5" /> Update numbers
            </Button>
          </>
        }
      />

      {data?.collection && <CollectionLine collection={data.collection} />}

      {!data ? (
        <Skeleton className="h-96 rounded-lg" />
      ) : (
        <>
          <MetricRow className="lg:grid-cols-5">
            <div className="min-w-0 space-y-1.5 px-4 py-3">
              <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Followers, all platforms</div>
              <div className="text-xl font-semibold tabular-nums leading-none">{number(kpis.followers.value)}</div>
              <Progress value={kpis.followers.value} target={kpis.followers.target} />
              <div className="truncate text-xs text-muted-foreground">
                {kpis.followers.percent}% of {formatNumber(kpis.followers.target)}
              </div>
            </div>
            <Metric label="Views, 28 days" value={number(kpis.views.value)} hint="across platforms" />
            <Metric label="Likes, 28 days" value={number(kpis.likes.value)} hint="across platforms" />
            <Metric label="Watch minutes, 28 days" value={number(kpis.watchMinutes.value)} hint="video platforms" />
            <Metric
              label="Posts on target"
              value={`${kpis.postsHit} / ${kpis.postsMeasured}`}
              hint={`${kpis.scheduled} scheduled · ${kpis.leads} lead${kpis.leads === 1 ? '' : 's'} in`}
              tone={kpis.postsHit ? 'text-emerald-600 dark:text-emerald-400' : undefined}
            />
          </MetricRow>

          <LearningPanel siteId={siteId} />

          {!data.platforms.length ? (
            <Panel>
              <div className="p-8">
                <EmptyState
                  icon={Gauge}
                  title="No numbers yet"
                  description="Press “Update numbers” and copy them from each platform's insights, or have your n8n workflow send them (Publishing → Channels shows where)."
                />
              </div>
            </Panel>
          ) : (
            <Panel>
              <PanelHeader info="The latest numbers per account, collected from the platforms through n8n." title="By platform" description="The latest numbers each platform reported" />
              <DataTable>
                <thead>
                  <tr>
                    <Th className="min-w-[130px]">Platform</Th>
                    <Th numeric>Followers</Th>
                    <Th className="hidden sm:table-cell">30 days</Th>
                    <Th numeric className="hidden md:table-cell">Views</Th>
                    <Th numeric className="hidden md:table-cell">Likes</Th>
                    <Th numeric className="hidden lg:table-cell">Watch min</Th>
                    <Th className="hidden sm:table-cell">As of</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.platforms.map((row) => (
                    <tr key={row.platform} className="align-middle">
                      <Td>
                        <PlatformBadge platform={row.platform} />
                      </Td>
                      <Td numeric>
                        <div className="font-medium">{number(row.followers)}</div>
                        {row.followersChange != null && (
                          <div className={cn('text-[11px]', row.followersChange >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400')}>
                            {row.followersChange >= 0 ? '+' : ''}
                            {formatNumber(row.followersChange)}
                          </div>
                        )}
                      </Td>
                      <Td className="hidden sm:table-cell">
                        <Sparkline values={row.trend.map((point) => point.followers)} />
                      </Td>
                      <Td numeric className="hidden md:table-cell">{number(row.views)}</Td>
                      <Td numeric className="hidden md:table-cell">{number(row.likes)}</Td>
                      <Td numeric className="hidden lg:table-cell">{number(row.watchMinutes)}</Td>
                      <Td className="hidden whitespace-nowrap text-xs text-muted-foreground sm:table-cell">
                        {row.asOf} · {row.source}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </Panel>
          )}

          <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Panel>
              <PanelHeader title="Monetisation readiness" description="Programme thresholds change; check each platform's own rules" />
              <div className="space-y-3 p-4">
                {data.monetisationCaution && (
                  <p className="flex items-start gap-1.5 rounded-md bg-amber-500/10 p-2 text-[13px] text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                    {data.monetisationCaution}
                  </p>
                )}
                {data.monetisation.length ? (
                  <div className="grid gap-3 md:grid-cols-2">
                    {data.monetisation.map((card) => (
                      <div key={card.platform} className="min-w-0 space-y-2 rounded-md border p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-medium">{card.title}</span>
                          {card.eligible === true && <StateDot tone="success"><span className="text-xs">Eligible</span></StateDot>}
                        </div>
                        <p className="text-xs text-muted-foreground">{card.note}</p>
                        {card.bars.map((bar) => (
                          <div key={bar.label} className="space-y-1">
                            <div className="flex justify-between gap-2 text-xs">
                              <span>{bar.label}</span>
                              <span className="tabular-nums text-muted-foreground">
                                {number(bar.value)}
                                {bar.target ? ` / ${formatNumber(bar.target)}` : ''}
                              </span>
                            </div>
                            {bar.target && <Progress value={bar.value} target={bar.target} />}
                          </div>
                        ))}
                        {card.earlier && <p className="text-[11px] text-muted-foreground">{card.earlier.note}</p>}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">Add YouTube, Instagram or Facebook numbers to see progress towards their programmes.</p>
                )}
              </div>
            </Panel>

            <Panel>
              <PanelHeader info="What was planned and posted this week against the posting rhythm set in Brand." title="This week" description="Published in the last 7 days" />
              <div className="space-y-2 p-4">
                <div className="text-2xl font-semibold tabular-nums">{data.week.posts}</div>
                {Object.keys(data.week.perPlatform).length ? (
                  <ul className="space-y-1">
                    {Object.entries(data.week.perPlatform).map(([platform, count]) => (
                      <li key={platform} className="flex items-center justify-between gap-2 text-[13px]">
                        <PlatformBadge platform={platform} />
                        <span className="tabular-nums">{count}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">Nothing published this week.</p>
                )}
                <p className="text-xs text-muted-foreground">
                  {kpis.scheduled} scheduled next · {kpis.leads} lead{kpis.leads === 1 ? '' : 's'} received
                </p>
              </div>
            </Panel>
          </div>

          <PostsAgainstTarget siteId={siteId} data={data} onSaved={load} />

          <PaidAds siteId={siteId} />
        </>
      )}

      {data && editing === 'numbers' && <NumbersDialog siteId={siteId} data={data} onClose={() => setEditing(null)} onSaved={load} />}
      {data && editing === 'targets' && <TargetsDialog siteId={siteId} targets={data.targets} onClose={() => setEditing(null)} onSaved={load} />}
    </div>
  );
}

function PostsAgainstTarget({ siteId, data, onSaved }) {
  const [drafts, setDrafts] = useState({});
  const [busy, setBusy] = useState(null);
  const set = (id, key, value) => setDrafts((current) => ({ ...current, [id]: { ...current[id], [key]: value } }));

  const save = async (post) => {
    setBusy(post.id);
    try {
      await api.saveMarketingNumbers(siteId, { posts: [{ platform: post.platform, contentId: post.id, ...drafts[post.id] }] });
      toast.success('Saved');
      setDrafts((current) => ({ ...current, [post.id]: undefined }));
      onSaved();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Panel>
      <PanelHeader
        info="Each published post’s results against the per-post targets. Posts are followed for 30 days."
        title="Posts against target"
        description={`${data.kpis.postsHit} of ${data.kpis.postsMeasured} measured posts hit every target (${formatNumber(data.targets.viewsPerPost)} views, ${formatNumber(data.targets.likesPerPost)} likes, ${formatNumber(data.targets.watchMinutesPerVideo)} watch minutes for video)`}
      />
      {!data.posts.length ? (
        <p className="p-4 text-sm text-muted-foreground">Nothing published from the app yet. Published posts appear here so their numbers can be tracked.</p>
      ) : (
        <ul className="divide-y">
          {data.posts.map((post) => (
            <li key={post.id} className="grid gap-2 p-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <PlatformBadge platform={post.platform} />
                  <span className="text-[11px] text-muted-foreground">{post.format}</span>
                  {post.hit ? (
                    <StateDot tone="success"><span className="text-xs">Hit target</span></StateDot>
                  ) : post.measured ? (
                    <StateDot tone="warning"><span className="text-xs">{post.best}% of target</span></StateDot>
                  ) : (
                    <StateDot tone="neutral"><span className="text-xs">Add numbers</span></StateDot>
                  )}
                </div>
                <div className="truncate text-[13px] font-medium">{post.title}</div>
                <div className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  {post.publishedAt && <span>{timeAgo(post.publishedAt)}</span>}
                  {post.publishedUrl && (
                    <a href={post.publishedUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                      view <ExternalLink className="size-3" />
                    </a>
                  )}
                  {post.numbers?.source && <span>numbers: {post.numbers.source}</span>}
                </div>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                {post.checks.map((check) => (
                  <label key={check.key} className="w-24 space-y-1">
                    <span className="block text-[11px] text-muted-foreground">
                      {check.label} / {formatNumber(check.target)}
                    </span>
                    <input
                      type="number"
                      min="0"
                      aria-label={`${check.label} for ${post.title}`}
                      value={drafts[post.id]?.[check.key] ?? check.value ?? ''}
                      onChange={(event) => set(post.id, check.key, event.target.value)}
                      className="h-8 w-full rounded-md border border-input bg-background px-2 text-[13px] tabular-nums"
                    />
                  </label>
                ))}
                <Button size="sm" variant="outline" className="h-8" needs="write" disabled={!drafts[post.id] || busy === post.id} onClick={() => save(post)}>
                  {busy === post.id ? <Loader2 className="animate-spin" /> : <Save />} Save
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function NumbersDialog({ siteId, data, onClose, onSaved }) {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [values, setValues] = useState({});
  const [busy, setBusy] = useState(false);
  const current = Object.fromEntries(data.platforms.map((row) => [row.platform, row]));
  const set = (platform, key, value) => setValues((state) => ({ ...state, [platform]: { ...state[platform], [key]: value } }));

  const submit = async (event) => {
    event.preventDefault();
    // Only platforms with at least one number typed are sent; an empty box keeps the last value
    const platforms = Object.fromEntries(
      Object.entries(values)
        .map(([platform, fields]) => [platform, Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== ''))])
        .filter(([, fields]) => Object.keys(fields).length),
    );
    if (!Object.keys(platforms).length) return toast.error('Type at least one number.');
    setBusy(true);
    try {
      await api.saveMarketingNumbers(siteId, { date, platforms });
      toast.success('Numbers saved');
      onSaved();
      onClose();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Update numbers</DialogTitle>
          <DialogDescription>
            Copy them from each platform&apos;s insights (Instagram and Facebook Professional dashboard, YouTube Studio, LinkedIn page analytics). Leave a box empty to keep the last number.
          </DialogDescription>
        </DialogHeader>
        <form id="numbers-form" className="max-h-[60vh] space-y-4 overflow-y-auto pr-1" onSubmit={submit}>
          <label className="block w-44 space-y-1">
            <span className="text-sm font-medium">As of</span>
            <input type="date" value={date} onChange={(event) => setDate(event.target.value)} className="h-8 w-full rounded-md border border-input bg-background px-2 text-[13px]" />
          </label>
          {PLATFORMS.map(([platform, label]) => (
            <fieldset key={platform} className="space-y-2">
              <legend className="text-[13px] font-medium">{label}</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[...ACCOUNT_FIELDS, ...(platform === 'youtube' ? YOUTUBE_FIELDS : [])].map(([key, fieldLabel]) => (
                  <label key={key} className="min-w-0 space-y-1">
                    <span className="block truncate text-[11px] text-muted-foreground">{fieldLabel}</span>
                    <input
                      type="number"
                      min="0"
                      placeholder={lastValue(current[platform], key)}
                      value={values[platform]?.[key] ?? ''}
                      onChange={(event) => set(platform, key, event.target.value)}
                      className="h-8 w-full rounded-md border border-input bg-background px-2 text-[13px] tabular-nums"
                    />
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="numbers-form" size="sm" needs="write" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Save />} Save numbers
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TargetsDialog({ siteId, targets, onClose, onSaved }) {
  const [form, setForm] = useState(() => ({ ...targets }));
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.saveMarketingTargets(siteId, form);
      toast.success('Targets saved');
      onSaved();
      onClose();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Targets</DialogTitle>
          <DialogDescription>Followers is across every platform. Views, likes and watch minutes apply to each published post.</DialogDescription>
        </DialogHeader>
        <form id="targets-form" className="grid gap-3 sm:grid-cols-2" onSubmit={submit}>
          {TARGET_FIELDS.map(([key, label]) => (
            <label key={key} className="space-y-1">
              <span className="block text-sm font-medium">{label}</span>
              <input
                type="number"
                min="1"
                value={form[key] ?? ''}
                onChange={(event) => setForm((current) => ({ ...current, [key]: event.target.value }))}
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-[13px] tabular-nums"
              />
            </label>
          ))}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="targets-form" size="sm" needs="write" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <Save />} Save targets
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
