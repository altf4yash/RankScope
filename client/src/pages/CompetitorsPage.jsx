import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ExternalLink,
  EyeOff,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Swords,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { GapLists } from '@/components/competitors/GapLists';
import { DataTable, Metric, MetricRow, Panel, PanelHeader, PageTitle, ScoreCell, StateDot, Td, Th } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { useSites } from '@/hooks/useSites';
import { api } from '@/lib/api';
import { formatNumber, timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { confirmAction } from '@/components/confirm';

/**
 * Competitors and gaps.
 *
 * Every number on this screen is a join over data we already hold: who the answer engine cited
 * instead of us (Phase 8), what their site contains (the crawler), and what Google says the same
 * queries are worth (Phase 7). Nothing here is bought, and nothing is guessed.
 */

const LAST_SITE_KEY = 'rankscope.competitors.site';
const remember = (id) => {
  try {
    localStorage.setItem(LAST_SITE_KEY, id);
  } catch {
    // Storage blocked: remembering the site is only a convenience
  }
};
const recall = () => {
  try {
    return localStorage.getItem(LAST_SITE_KEY);
  } catch {
    return null;
  }
};

export function CompetitorsPage() {
  const { siteId } = useParams();
  const navigate = useNavigate();
  const { sites } = useSites();

  useEffect(() => {
    if (siteId || !sites?.length) return;
    const pick = sites.find((site) => site.id === recall()) ?? sites[0];
    navigate(`/competitors/${pick.id}`, { replace: true });
  }, [siteId, sites, navigate]);

  if (sites && !sites.length) {
    return (
      <>
        <PageTitle title="Competitors" />
        <EmptyState
          icon={Swords}
          title="No sites yet"
          description="Add a site first. Competitors are discovered from the answer engines that cite them instead of you."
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
  return <SiteCompetitors key={siteId} siteId={siteId} sites={sites ?? []} />;
}

function SiteCompetitors({ siteId, sites }) {
  const navigate = useNavigate();
  const site = sites.find((s) => s.id === siteId);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [tab, setTab] = useState('queue');
  const [domain, setDomain] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await api.competitors(siteId));
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, [siteId]);

  useEffect(() => {
    remember(siteId);
    load();
  }, [siteId, load]);

  // Poll while a competitor crawl runs, the same way the crawl screen does
  const crawling = data?.competitors.some((row) => row.running);
  useEffect(() => {
    if (!crawling) return undefined;
    const timer = setInterval(load, 3000);
    return () => clearInterval(timer);
  }, [crawling, load]);

  const run = async (key, action, message) => {
    setBusy(key);
    try {
      const result = await action();
      await load();
      if (message) toast.success(message(result));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const discover = () =>
    run('discover', () => api.discoverCompetitors(siteId), (result) =>
      `${result.found} domain${result.found === 1 ? '' : 's'} across ${result.sweeps} sweep${result.sweeps === 1 ? '' : 's'}` +
        (result.added ? `, ${result.added} new` : ''),
    );

  const add = (event) => {
    event.preventDefault();
    if (!domain.trim()) return;
    run('add', () => api.addCompetitor(siteId, domain.trim()), (competitor) => {
      setDomain('');
      return `Tracking ${competitor.domain}`;
    });
  };

  const gapCounts = data?.gaps
    ? { pages: data.gaps.pages.length, content: data.gaps.content.length, keywords: data.gaps.keywords.length }
    : { pages: 0, content: 0, keywords: 0 };

  const title = (
    <PageTitle
      title="Competitors"
      description={
        data
          ? `${site?.name ?? ''} · ${data.counts.tracked} tracked, ${data.counts.crawled} crawled`
          : site?.name
      }
      actions={
        <>
          {sites.length > 1 && (
            <Select value={siteId} onValueChange={(id) => navigate(`/competitors/${id}`)}>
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
          <Button size="sm" variant="outline" needs="write" onClick={discover} disabled={busy === 'discover'}>
            {busy === 'discover' ? <Loader2 className="size-3.5 animate-spin" /> : <Search className="size-3.5" />}
            Discover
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
          <AlertTriangle className="size-4" />
          <AlertTitle>Could not load competitors</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </>
    );
  }
  if (!data) {
    return (
      <>
        {title}
        <Skeleton className="h-96 rounded-lg" />
      </>
    );
  }

  return (
    <>
      {title}

      <MetricRow>
        <Metric info="Competitor sites being followed: found from the sites AI answers cite, or added by hand." label="Tracked" value={data.counts.tracked} hint={`${data.counts.total} domains seen`} />
        <Metric
          info="Competitors whose sites have been crawled, so their pages can be compared with yours."
          label="Crawled"
          value={data.counts.crawled}
          hint={
            data.counts.thin?.length
              ? `${data.counts.thin.length} too thin to use (${data.counts.thin.map((t) => t.domain).join(', ')})`
              : 'profiles built from their pages'
          }
        />
        <Metric info="Pages, topics and keywords competitors have and you do not, found by comparing the crawls." label="Gaps" value={gapCounts.pages + gapCounts.content + gapCounts.keywords} hint="pages, topics and queries" />
        <Metric
          label="Top priority"
          value={data.queue[0]?.priority ?? '—'}
          hint={data.queue[0]?.title ?? 'nothing queued yet'}
        />
      </MetricRow>

      <Baseline baseline={data.baseline} sources={data.sources} />

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="h-8">
          <TabsTrigger value="queue" className="text-[13px]">
            What to do first
          </TabsTrigger>
          <TabsTrigger value="gaps" className="text-[13px]">
            Gaps
          </TabsTrigger>
          <TabsTrigger value="list" className="text-[13px]">
            Competitors
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {tab === 'queue' && <Queue items={data.queue} />}
      {tab === 'gaps' && <GapLists gaps={data.gaps} />}
      {tab === 'list' && (
        <CompetitorTable
          data={data}
          siteId={siteId}
          busy={busy}
          domain={domain}
          setDomain={setDomain}
          onAdd={add}
          onCrawl={(row) =>
            run(`crawl:${row.id}`, () => api.crawlCompetitor(siteId, row.id), () => `Crawling ${row.domain}`)
          }
          onUpdate={(row, patch) => run(`patch:${row.id}`, () => api.updateCompetitor(siteId, row.id, patch))}
          onRemove={async (row) => (await confirmAction({ title: `Stop tracking ${row.domain ?? 'this competitor'}?`, description: 'Its crawls and gap results are removed from the comparison. This cannot be undone.', confirmLabel: 'Remove' })) && run(`del:${row.id}`, () => api.removeCompetitor(siteId, row.id))}
        />
      )}
    </>
  );
}

/**
 * Gaps are measured against our last crawl, so the screen has to name it. After a site change the
 * baseline is stale and every "we are missing X" below it may already be fixed.
 */
function Baseline({ baseline, sources }) {
  if (!baseline) {
    return (
      <Alert>
        <AlertTriangle className="size-4" />
        <AlertTitle>No baseline crawl</AlertTitle>
        <AlertDescription>
          Gaps compare competitors against our own site. Crawl this site once (linked to it, from the site page) and the
          lists below fill in.
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <p className="text-xs text-muted-foreground">
      Compared against{' '}
      <Link to={`/crawls/${baseline.jobId}`} className="font-medium text-foreground underline-offset-2 hover:underline">
        our crawl of {baseline.pagesCrawled} page{baseline.pagesCrawled === 1 ? '' : 's'}
      </Link>{' '}
      from {timeAgo(baseline.finishedAt)}
      {sources.citations && ` · citations from a sweep of ${sources.citations.questions} questions ${timeAgo(sources.citations.startedAt)}`}
      {sources.searchConsole
        ? ` · ${formatNumber(sources.searchConsole.queries)} Search Console queries`
        : ' · no Search Console data, so gaps are ranked on citations alone'}
      . Re-crawl after a site change to refresh it.
    </p>
  );
}

const KIND_LABEL = { page: 'Page', topic: 'Topic', query: 'Query' };

/** The three gap lists as one ranked queue — what Phase 10 will pick its topic from. */
function Queue({ items }) {
  if (!items.length) {
    return (
      <EmptyState
        icon={Swords}
        title="No gaps yet"
        description="Discover competitors from your latest AI visibility sweep, then crawl two or more of them. A gap needs at least two competitors to count as a market signal."
      />
    );
  }
  return (
    <Panel>
      <PanelHeader info="Every gap in one list, highest priority first. The content pipeline writes from the top of this list." title="What to do first" description="Ranked by real demand and citations, not by gut feel" />
      <DataTable>
        <thead>
          <tr>
            <Th className="w-16" numeric>
              Score
            </Th>
            <Th className="w-20" info="A page to create, a topic to cover, or a search/question to win.">Kind</Th>
            <Th>Opportunity</Th>
            <Th>Why</Th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, index) => (
            <tr key={`${item.kind}-${index}`} className="transition-colors hover:bg-muted/40">
              <Td numeric className="align-top">
                <ScoreCell score={item.priority} />
              </Td>
              <Td className="align-top">
                <span className="text-[11px] uppercase tracking-wide text-muted-foreground">{KIND_LABEL[item.kind]}</span>
              </Td>
              <Td className="align-top">
                {/* Wraps rather than truncates: the brief is the point of the row, and prose in a
                    cell cannot widen the table the way a no-wrap value would */}
                <div className="w-0 min-w-full">
                  <div className="font-medium">{item.title}</div>
                  {item.kind === 'page' && <div className="text-xs text-muted-foreground">{item.detail.needs}</div>}
                </div>
              </Td>
              <Td className="align-top">
                <div className="w-0 min-w-full text-xs text-muted-foreground">
                  {item.reasons.join(' · ') || 'no demand signal yet'}
                </div>
              </Td>
            </tr>
          ))}
        </tbody>
      </DataTable>
    </Panel>
  );
}

function CompetitorTable({ data, siteId, busy, domain, setDomain, onAdd, onCrawl, onUpdate, onRemove }) {
  const rows = useMemo(
    () => [...data.competitors].sort((a, b) => b.cited - a.cited || b.retrieved - a.retrieved),
    [data.competitors],
  );

  return (
    <Panel>
      <PanelHeader
        info="Each competitor, how often AI answers cite and read it, and its scores from its last crawl."
        title="Tracked domains"
        description="Discovered from who the answer engine cites instead of us"
        actions={
          <form onSubmit={onAdd} className="flex items-center gap-2">
            <Input
              value={domain}
              onChange={(event) => setDomain(event.target.value)}
              placeholder="add a domain…"
              className="h-8 w-44 text-[13px]"
            />
            <Button type="submit" size="sm" variant="outline" needs="write" disabled={busy === 'add' || !domain.trim()}>
              {busy === 'add' ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
              Add
            </Button>
          </form>
        }
      />
      {!rows.length ? (
        <div className="p-8">
          <EmptyState
            icon={Search}
            title="Nothing discovered yet"
            description="Run an AI visibility sweep, then press Discover. Competitors come from the domains those answers cited."
          />
        </div>
      ) : (
        <DataTable>
          <thead>
            <tr>
              <Th>Domain</Th>
              <Th numeric>Cited</Th>
              <Th numeric info="Answers where the AI read this site while researching, cited or not.">Read</Th>
              <Th numeric info="The highest spot this site reached in an answer’s list of sources.">Best rank</Th>
              <Th info="What its crawl shows: page types, topics and structured data.">Profile</Th>
              <Th numeric>SEO</Th>
              <Th numeric>AEO</Th>
              <Th numeric>GEO</Th>
              <Th className="w-28" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const ignored = row.status === 'ignored';
              return (
                <tr key={row.id} className={cn('transition-colors hover:bg-muted/40', ignored && 'opacity-50')}>
                  <Td>
                    <div className="flex items-center gap-2">
                      <a
                        href={`https://${row.domain}`}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="truncate font-medium hover:underline"
                      >
                        {row.domain}
                      </a>
                      <ExternalLink className="size-3 shrink-0 text-muted-foreground" />
                      {row.kind === 'reference' && (
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                          reference
                        </span>
                      )}
                    </div>
                  </Td>
                  <Td numeric>{row.cited}</Td>
                  <Td numeric>{row.retrieved}</Td>
                  <Td numeric>{row.bestCitedRank ?? '—'}</Td>
                  <Td>
                    {row.running ? (
                      <StateDot tone="info">
                        <Link to={`/crawls/${row.running.jobId}`} className="hover:underline">
                          crawling…
                        </Link>
                      </StateDot>
                    ) : row.profile ? (
                      // Under 3 pages is almost always a JavaScript shell that served the crawler
                      // nothing; it is excluded from the gap maths, so the row has to say why
                      <StateDot tone={row.profile.pagesSucceeded >= 3 ? 'success' : 'warning'}>
                        <Link to={`/crawls/${row.lastJobId}`} className="hover:underline">
                          {row.profile.pagesSucceeded} pages ·{' '}
                          {row.profile.pagesSucceeded >= 3 ? `${row.profile.pageTypes.length} types` : 'too thin to use'}
                        </Link>
                      </StateDot>
                    ) : (
                      <StateDot>not crawled</StateDot>
                    )}
                  </Td>
                  <Td numeric>
                    <ScoreCell score={row.profile?.scores?.seo} />
                  </Td>
                  <Td numeric>
                    <ScoreCell score={row.profile?.scores?.aeo} />
                  </Td>
                  <Td numeric>
                    <ScoreCell score={row.profile?.scores?.geo} />
                  </Td>
                  <Td>
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-7"
                        title={row.profile ? 'Re-crawl' : 'Crawl'}
                        needs="write"
                        disabled={Boolean(row.running) || busy === `crawl:${row.id}`}
                        onClick={() => onCrawl(row)}
                      >
                        {busy === `crawl:${row.id}` ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="size-3.5" />
                        )}
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-7"
                        title={ignored ? 'Track again' : 'Ignore'}
                        needs="write"
                        onClick={() => onUpdate(row, { status: ignored ? 'tracked' : 'ignored' })}
                      >
                        <EyeOff className="size-3.5" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-7 text-muted-foreground hover:text-destructive"
                        title="Remove"
                        needs="write"
                        onClick={() => onRemove(row)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      )}
    </Panel>
  );
}
