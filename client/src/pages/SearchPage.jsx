import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, Copy, ExternalLink, Info, RefreshCw, SearchX } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PageSpeedPanel } from '@/components/search/PageSpeedPanel';
import { QueryTable, positionTone } from '@/components/search/QueryTable';
import { TrafficChart, fillDays } from '@/components/search/SearchCharts';
import { DataTable, Delta, Metric, MetricRow, Panel, PanelHeader, PageTitle, Td, Th, Toolbar } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { useSites } from '@/hooks/useSites';
import { api } from '@/lib/api';
import { useDataChanged } from '@/lib/assistant';
import { formatNumber, formatPct, formatPosition, timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Google Search Console for one site: what we actually rank for, and where the cheapest wins are.
 *
 * The screen is ordered by what to act on, not by what GSC shows first: totals, then the brand split
 * (how much of the traffic is people who already know us), then striking distance, then the raw lists.
 */

const PERIODS = [7, 28, 90];
const LAST_SITE_KEY = 'rankscope.search.site';

const readLastSite = () => {
  try {
    return localStorage.getItem(LAST_SITE_KEY);
  } catch {
    return null;
  }
};
const writeLastSite = (id) => {
  try {
    localStorage.setItem(LAST_SITE_KEY, id);
  } catch {
    // Private mode or blocked storage: remembering the site is a convenience only
  }
};

const change = (current, previous) => (previous ? Math.round(((current - previous) / previous) * 100) : null);

export function SearchPage() {
  const { siteId } = useParams();
  const navigate = useNavigate();
  const { sites } = useSites();

  // `/search` with no site: reopen the last one, else the first site that is actually connected
  useEffect(() => {
    if (siteId || !sites?.length) return;
    const last = sites.find((site) => site.id === readLastSite());
    const connected = sites.find((site) => site.gsc?.property);
    const pick = last ?? connected ?? sites[0];
    navigate(`/search/${pick.id}`, { replace: true });
  }, [siteId, sites, navigate]);

  if (sites && !sites.length) {
    return (
      <>
        <PageTitle title="Search performance" />
        <EmptyState
          icon={SearchX}
          title="No sites yet"
          description="Add a site first; its Search Console data is pulled automatically once it is connected."
          action={
            <Button asChild needs="admin" size="sm">
              <Link to="/sites">Add a site</Link>
            </Button>
          }
        />
      </>
    );
  }
  if (!siteId) return <Skeleton className="h-96 rounded-lg" />;
  return <SiteSearch key={siteId} siteId={siteId} sites={sites ?? []} />;
}

function SiteSearch({ siteId, sites }) {
  const navigate = useNavigate();
  const [days, setDays] = useState(28);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const site = sites.find((s) => s.id === siteId);

  const load = useCallback(async () => {
    try {
      setData(await api.searchOverview(siteId, days));
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, [siteId, days]);
  // A Search Console sync the assistant ran shows at once
  useDataChanged('search', load);

  useEffect(() => {
    writeLastSite(siteId);
    load();
  }, [siteId, load]);

  const sync = async () => {
    setSyncing(true);
    try {
      const state = await api.syncSearch(siteId);
      if (state.status === 'error') toast.error('Sync failed', { description: state.lastError });
      else toast.success('Search Console data updated');
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSyncing(false);
    }
  };

  const state = data?.state;
  const title = (
    <PageTitle
      title="Search performance"
      description={
        state?.property
          ? `${site?.name ?? ''} · ${state.property}${data.period ? ` · data through ${data.period.to}` : ''}`
          : site?.name
      }
      actions={
        <>
          {sites.length > 1 && (
            <Select value={siteId} onValueChange={(id) => navigate(`/search/${id}`)}>
              <SelectTrigger size="sm" className="h-8 w-40 text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sites.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Select value={String(days)} onValueChange={(value) => setDays(Number(value))}>
            <SelectTrigger size="sm" className="h-8 w-32 text-[13px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PERIODS.map((period) => (
                <SelectItem key={period} value={String(period)}>
                  Last {period} days
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button size="sm" className="h-8" needs="write" onClick={sync} disabled={syncing || data?.configured === false}>
            <RefreshCw className={cn('size-3.5', syncing && 'animate-spin')} /> {syncing ? 'Syncing…' : 'Sync now'}
          </Button>
        </>
      }
    />
  );

  if (error) {
    return (
      <>
        {title}
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>Could not load Search Console data</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </>
    );
  }
  if (!data) {
    return (
      <>
        {title}
        <Skeleton className="mb-5 h-20 rounded-lg" />
        <Skeleton className="h-72 rounded-lg" />
      </>
    );
  }

  return (
    <>
      {title}
      <ConnectionNotice data={data} site={site} onSync={sync} syncing={syncing} />
      {/* Page speed does not need Search Console, so it shows even before a site is connected */}
      {data.period ? <Report data={data} siteId={siteId} /> : <PageSpeedPanel siteId={siteId} />}
    </>
  );
}

/** Explains an empty or broken screen in terms of the one thing the user has to do next. */
function ConnectionNotice({ data, site, onSync, syncing }) {
  const { configured, serviceAccount, state } = data;

  if (!configured) {
    return (
      <Alert className="mb-5">
        <Info />
        <AlertTitle>Search Console is not connected</AlertTitle>
        <AlertDescription>
          Paste the Google service-account key in <Link to="/settings?section=seo" className="text-primary hover:underline">Settings → SEO</Link> (Google), then add its email as a
          user on this site's Search Console property.
        </AlertDescription>
      </Alert>
    );
  }

  if (state.status === 'error') {
    return (
      <Alert variant="destructive" className="mb-5">
        <AlertTriangle />
        <AlertTitle>Last sync failed {state.lastSyncedAt && `(${timeAgo(state.lastSyncedAt)})`}</AlertTitle>
        <AlertDescription>
          <p>{state.lastError}</p>
          {serviceAccount && !state.property && (
            <Button
              variant="outline"
              size="sm"
              className="mt-2 h-7 text-xs"
              onClick={() => navigator.clipboard.writeText(serviceAccount).then(() => toast.success('Email copied'))}
            >
              <Copy className="size-3" /> Copy {serviceAccount}
            </Button>
          )}
        </AlertDescription>
      </Alert>
    );
  }

  if (!data.period) {
    return (
      <EmptyState
        icon={RefreshCw}
        title={state.status === 'never' ? 'Not synced yet' : 'No search data yet'}
        description={
          state.status === 'never'
            ? `Pull ${site?.domain ?? 'this site'}'s ranking data from Search Console. The first sync imports everything Google still holds (up to 16 months); after that it runs daily.`
            : 'Search Console returned no rows. A newly verified property takes two to three days to show its first data.'
        }
        action={
          <Button size="sm" needs="write" onClick={onSync} disabled={syncing}>
            <RefreshCw className={cn('size-3.5', syncing && 'animate-spin')} /> Sync now
          </Button>
        }
      />
    );
  }

  const coveredDays = data.coverage.from > data.period.from;
  return coveredDays ? (
    <Alert className="mb-5">
      <Info />
      <AlertDescription>
        Data starts on {data.coverage.from}, when this property was verified. Search Console cannot backfill earlier days, so
        comparisons and trends fill in as days accumulate. Last synced {timeAgo(state.lastSyncedAt)}.
      </AlertDescription>
    </Alert>
  ) : null;
}

function Report({ data, siteId }) {
  const { totals, previousTotals, hasPrevious, brandSplit, period, coverage } = data;
  const chartDays = useMemo(
    () => fillDays(data.daily, coverage.from > period.from ? coverage.from : period.from, period.to),
    [data.daily, coverage.from, period.from, period.to],
  );
  const vs = hasPrevious ? `vs previous ${period.days} days` : 'no earlier period to compare';

  return (
    <>
      <MetricRow className="mb-5">
        <Metric
          label="Clicks"
          value={formatNumber(totals.clicks)}
          hint={hasPrevious ? <PctChange value={change(totals.clicks, previousTotals.clicks)} suffix={vs} /> : vs}
        />
        <Metric
          label="Impressions"
          value={formatNumber(totals.impressions)}
          hint={hasPrevious ? <PctChange value={change(totals.impressions, previousTotals.impressions)} suffix={vs} /> : vs}
        />
        <Metric label="CTR" value={formatPct(totals.ctr)} hint="Clicks ÷ impressions" />
        <Metric
          label="Avg. position"
          value={formatPosition(totals.position)}
          hint={
            hasPrevious && previousTotals.position != null && totals.position != null ? (
              // Lower is better, so an improvement is the previous minus the current
              <span>
                <Delta value={Math.round((previousTotals.position - totals.position) * 10) / 10} /> places {vs}
              </span>
            ) : (
              'Across every query, weighted by impressions'
            )
          }
        />
      </MetricRow>

      <div className="mb-5 grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Panel>
          <PanelHeader info="Daily clicks and impressions from Google Search Console. Search Console runs about two days behind." title="Clicks and impressions" description={`${chartDays[0]?.day} to ${period.to}`} />
          <div className="p-3">
            <TrafficChart days={chartDays} />
          </div>
        </Panel>
        <BrandSplit split={brandSplit} totals={totals} />
      </div>

      <StrikingDistance items={data.strikingDistance} period={period} siteId={siteId} />
      <PageSpeedPanel siteId={siteId} />
      <Breakdown data={data} siteId={siteId} />
    </>
  );
}

function PctChange({ value, suffix }) {
  if (value == null) return <span>{suffix}</span>;
  return (
    <span>
      <span className={cn('font-medium', value > 0 ? 'text-emerald-600 dark:text-emerald-400' : value < 0 ? 'text-red-600 dark:text-red-400' : '')}>
        {value > 0 ? '+' : ''}
        {value}%
      </span>{' '}
      {suffix}
    </span>
  );
}

/**
 * Branded searches come from people who already know the company. They say nothing about whether the
 * content ranks, so non-brand is the number the agent is really trying to move.
 */
function BrandSplit({ split, totals }) {
  const known = split.brand.impressions + split.nonBrand.impressions;
  const hidden = Math.max(0, totals.impressions - known);
  const rows = [
    ['Non-brand', split.nonBrand, 'bg-primary'],
    ['Brand', split.brand, 'bg-chart-2'],
  ];

  return (
    <Panel>
      <PanelHeader title="Brand vs non-brand" description="Non-brand is what content and SEO can grow" />
      <div className="space-y-3 p-4 text-[13px]">
        <div className="flex h-2 overflow-hidden rounded-full bg-muted">
          {known > 0 &&
            rows.map(([label, value, color]) => (
              <div key={label} className={color} style={{ width: `${(value.impressions / totals.impressions) * 100}%` }} />
            ))}
        </div>
        <dl className="divide-y">
          {rows.map(([label, value, color]) => (
            <div key={label} className="flex items-center justify-between gap-3 py-2">
              <dt className="flex items-center gap-2">
                <span className={cn('size-2 rounded-full', color)} />
                {label}
              </dt>
              <dd className="text-right tabular-nums text-muted-foreground">
                <span className="font-medium text-foreground">{formatNumber(value.clicks)}</span> clicks ·{' '}
                {formatNumber(value.impressions)} impr. · #{formatPosition(value.position)}
              </dd>
            </div>
          ))}
          <div className="flex items-center justify-between gap-3 py-2">
            <dt className="flex items-center gap-2 text-muted-foreground">
              <span className="size-2 rounded-full bg-muted-foreground/30" />
              Hidden by Google
            </dt>
            <dd className="text-right tabular-nums text-muted-foreground">{formatNumber(hidden)} impr.</dd>
          </div>
        </dl>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Google withholds rare queries for privacy, so the named queries add up to less than the site total.
        </p>
      </div>
    </Panel>
  );
}

function StrikingDistance({ items, period, siteId }) {
  return (
    <Panel className="mb-5">
      <PanelHeader
        title="Striking distance"
        description="#8–#20 with 3+ impressions: Google already finds the page relevant"
      />
      {items.length === 0 ? (
        <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">
          Nothing here yet. This fills as non-brand queries earn impressions just below page one; a young property often has
          none for its first weeks.
        </div>
      ) : (
        <QueryTable queries={items} siteId={siteId} showGain gainLabel={`Est. +clicks / ${period.days}d`} />
      )}
    </Panel>
  );
}

function Breakdown({ data, siteId }) {
  const [tab, setTab] = useState('queries');
  const [search, setSearch] = useState('');
  const [brand, setBrand] = useState('all');

  const needle = search.trim().toLowerCase();
  const queries = data.queries.filter(
    (q) => (brand === 'all' || (brand === 'brand') === q.brand) && (!needle || q.query.includes(needle)),
  );
  const pages = data.pages.filter((p) => !needle || p.page.toLowerCase().includes(needle));

  return (
    <div>
      <Toolbar
        search={search}
        onSearch={setSearch}
        placeholder={tab === 'queries' ? 'Filter queries…' : 'Filter pages…'}
        actions={
          tab === 'queries' && (
            <Tabs value={brand} onValueChange={setBrand}>
              <TabsList className="h-8">
                <TabsTrigger value="all" className="text-xs">All</TabsTrigger>
                <TabsTrigger value="nonbrand" className="text-xs">Non-brand</TabsTrigger>
                <TabsTrigger value="brand" className="text-xs">Brand</TabsTrigger>
              </TabsList>
            </Tabs>
          )
        }
      >
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="h-8">
            <TabsTrigger value="queries" className="text-xs">Queries ({formatNumber(data.queryCount)})</TabsTrigger>
            <TabsTrigger value="pages" className="text-xs">Pages ({formatNumber(data.pages.length)})</TabsTrigger>
          </TabsList>
        </Tabs>
      </Toolbar>
      <Panel>
        {tab === 'queries' ? (
          queries.length ? (
            <QueryTable queries={queries} siteId={siteId} />
          ) : (
            <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">No queries match.</div>
          )
        ) : pages.length ? (
          <PageTable pages={pages} />
        ) : (
          <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">No pages match.</div>
        )}
      </Panel>
    </div>
  );
}

function PageTable({ pages }) {
  return (
    <DataTable>
      <thead>
        <tr>
          <Th>Page</Th>
          <Th numeric>Position</Th>
          <Th numeric className="hidden sm:table-cell">Impr.</Th>
          <Th numeric className="hidden sm:table-cell">Clicks</Th>
          <Th numeric className="hidden sm:table-cell">CTR</Th>
          <Th numeric className="hidden sm:table-cell">Queries</Th>
        </tr>
      </thead>
      <tbody>
        {pages.map((page) => (
          <tr key={page.page} className="transition-colors hover:bg-muted/40">
            <Td className="max-w-[22rem]">
              <a href={page.page} target="_blank" rel="noreferrer" className="flex min-w-0 items-center gap-1 hover:underline">
                <span className="truncate">{page.page.replace(/^https?:\/\//, '')}</span>
                <ExternalLink className="size-3 shrink-0 text-muted-foreground" />
              </a>
              <span className="mt-0.5 block text-xs tabular-nums text-muted-foreground sm:hidden">
                {formatNumber(page.impressions)} impr. · {formatNumber(page.clicks)} clicks · {formatNumber(page.queryCount)} queries
              </span>
            </Td>
            <Td numeric className={positionTone(page.position)}>
              {formatPosition(page.position)}
            </Td>
            <Td numeric className="hidden sm:table-cell">
              {formatNumber(page.impressions)}
            </Td>
            <Td numeric className="hidden sm:table-cell">
              {formatNumber(page.clicks)}
            </Td>
            <Td numeric className="hidden text-muted-foreground sm:table-cell">
              {formatPct(page.ctr)}
            </Td>
            <Td numeric className="hidden text-muted-foreground sm:table-cell">
              {formatNumber(page.queryCount)}
            </Td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}
