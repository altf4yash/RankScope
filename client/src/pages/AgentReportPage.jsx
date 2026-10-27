import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, Bot, CheckCircle2, ClipboardList, ExternalLink, Loader2, RefreshCw, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Metric, MetricRow, PageTitle, Panel, PanelHeader, Loading } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { useSites } from '@/hooks/useSites';
import { api } from '@/lib/api';
import { formatNumber, timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Phase 11b's demo as a screen: "It ran all week on its own. Here is what it published, what moved,
 * and what it wants approved next." Everything on it is recorded data, so it costs nothing to open.
 * The month view is the strategy review.
 */

const LAST_SITE_KEY = 'rankscope.report.site';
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

const SEVERITY = {
  high: 'bg-red-500/10 text-red-600 dark:text-red-400',
  medium: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
  low: 'bg-muted text-muted-foreground',
};

const percent = (value) => (value == null ? null : `${value > 0 ? '+' : ''}${Math.round(value * 100)}%`);
const changeTone = (value, betterWhenUp = true) => (value == null || value === 0 ? undefined : (value > 0) === betterWhenUp ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400');

export function AgentReportPage() {
  const { siteId } = useParams();
  const navigate = useNavigate();
  const { sites } = useSites();

  useEffect(() => {
    if (siteId || !sites?.length) return;
    const pick = sites.find((site) => site.id === recall()) ?? sites[0];
    navigate(`/report/${pick.id}`, { replace: true });
  }, [siteId, sites, navigate]);

  if (sites && !sites.length) {
    return (
      <>
        <PageTitle title="Agent report" />
        <EmptyState
          icon={ClipboardList}
          title="No sites yet"
          description="Add a site, switch on its automation in Settings, and this page shows what the agent did each week."
          action={
            <Button asChild needs="admin" size="sm">
              <Link to="/sites">Add a site</Link>
            </Button>
          }
        />
      </>
    );
  }
  if (!siteId) return <Loading label="Loading the agent report…" className="min-h-96" />;
  return <SiteReport key={siteId} siteId={siteId} sites={sites ?? []} />;
}

function SiteReport({ siteId, sites }) {
  const navigate = useNavigate();
  const [days, setDays] = useState(7);
  const [report, setReport] = useState(null);
  const [looking, setLooking] = useState(false);

  const load = useCallback(async () => {
    try {
      setReport(await api.agentReport(siteId, days));
    } catch (err) {
      toast.error(err.message);
    }
  }, [siteId, days]);

  useEffect(() => {
    remember(siteId);
    load();
  }, [siteId, load]);

  const lookNow = async () => {
    setLooking(true);
    try {
      const { raised, checked } = await api.runAlerts(siteId);
      toast.success(!checked.gsc && !checked.visibility ? 'Nothing to compare yet: it needs two weeks of Search Console or two visibility sweeps.' : raised ? `${raised} new alert(s)` : 'Nothing new');
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLooking(false);
    }
  };

  const dismiss = async (alert) => {
    try {
      await api.dismissAlert(siteId, alert.id);
      await load();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const site = sites.find((entry) => entry.id === siteId);
  const span = days === 30 ? 'this month' : 'this week';

  return (
    <div className="space-y-4">
      <PageTitle
        title="Agent report"
        description={`${site?.name ?? ''} · what it did on its own, what moved, and what needs you`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-md bg-muted p-0.5 text-xs">
              {[
                [7, 'Week'],
                [30, 'Month'],
              ].map(([value, label]) => (
                <button key={value} type="button" onClick={() => setDays(value)} className={cn('rounded px-2.5 py-1 font-medium', days === value ? 'bg-background shadow-sm' : 'text-muted-foreground')}>
                  {label}
                </button>
              ))}
            </div>
            <Select value={siteId} onValueChange={(next) => navigate(`/report/${next}`)}>
              <SelectTrigger className="h-8 w-48 text-[13px]" aria-label="Site">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sites.map((entry) => (
                  <SelectItem key={entry.id} value={entry.id}>
                    {entry.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        }
      />

      {!report ? (
        <Loading label="Loading the agent report…" className="min-h-96" />
      ) : (
        <>
          <Moved report={report} span={span} />

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel>
              <PanelHeader
                info="Things only a person can do: approve a draft or a post, supply a fact, reconnect an account. The agents wait for these."
                title="Needs you"
                description="Waiting for a person: nothing here goes out without one"
                actions={
                  <Button size="sm" variant="outline" className="h-8" needs="write" disabled={looking} onClick={lookNow} title="Compare the latest Search Console week and visibility sweeps now">
                    {looking ? <Loader2 className="animate-spin" /> : <RefreshCw />} Look for alerts
                  </Button>
                }
              />
              <Waiting report={report} siteId={siteId} />
              <Alerts alerts={report.alerts} onDismiss={dismiss} />
            </Panel>

            <Panel>
              <PanelHeader info="What went live in this period: articles on the website and posts on social platforms." title="Published" description={`Articles and posts that went out ${span}`} />
              <Published report={report} />
            </Panel>
          </div>

          <Panel>
            <PanelHeader info="Every scheduled task that ran (syncs, crawls, checks, plans), with what it found. Set in Settings → Automation." title="What it did on its own" description={`Scheduled runs and agent actions ${span}, each with the reason it runs${report.spentUsd ? ` · spent $${report.spentUsd.toFixed(2)}` : ''}`} />
            <DidOnItsOwn did={report.did} />
          </Panel>
        </>
      )}
    </div>
  );
}

function Moved({ report, span }) {
  const { search, scores, visibility, offPage } = report.moved;
  const scoreChange = scores?.previous && scores.latest.overall != null && scores.previous.overall != null ? scores.latest.overall - scores.previous.overall : null;
  const shareChange = visibility?.previous && visibility.latest.share != null && visibility.previous.share != null ? visibility.latest.share - visibility.previous.share : null;
  return (
    <MetricRow className="lg:grid-cols-5">
      <Metric
        label="Clicks from Google"
        value={search ? formatNumber(search.current.clicks) : '—'}
        hint={search ? (search.clicksChange != null ? `${percent(search.clicksChange)} vs the ${span === 'this week' ? 'week' : 'month'} before` : 'no earlier period yet') : 'Search Console not connected'}
        tone={changeTone(search?.clicksChange)}
      />
      <Metric
        label="Average position"
        value={search?.current.position != null ? search.current.position.toFixed(1) : '—'}
        hint={search?.positionGain != null ? (search.positionGain === 0 ? 'no change' : `${search.positionGain > 0 ? 'up' : 'down'} ${Math.abs(search.positionGain)} places`) : 'lower is better'}
        tone={changeTone(search?.positionGain)}
      />
      <Metric
        info="Tracked questions where an AI assistant cited your site as a source, in the latest sweep."
        label="Cited by AI answers"
        value={visibility?.latest.share != null ? `${Math.round(visibility.latest.share * 100)}%` : '—'}
        hint={visibility ? `${visibility.latest.cited} of ${visibility.latest.asked} questions${shareChange != null ? ` · ${shareChange >= 0 ? '+' : ''}${Math.round(shareChange * 100)} pts` : ''}` : 'no sweep yet'}
        tone={changeTone(shareChange)}
      />
      <Metric
        label="Site score"
        value={scores?.latest.overall ?? '—'}
        hint={scores ? (scoreChange != null ? `${scoreChange >= 0 ? '+' : ''}${scoreChange} since the crawl before` : `crawled ${timeAgo(scores.latest.at)}`) : 'not crawled yet'}
        tone={changeTone(scoreChange)}
      />
      <Metric
        label="Sites linking here"
        value={offPage?.total ? formatNumber(offPage.referringDomains) : '—'}
        hint={offPage?.total ? `+${offPage.newDomains30} new · ${offPage.lost30} lost (30 days)` : 'no backlinks collected yet'}
        tone={offPage?.lost30 ? 'text-red-600 dark:text-red-400' : offPage?.newDomains30 ? 'text-emerald-600 dark:text-emerald-400' : undefined}
      />
    </MetricRow>
  );
}

function Waiting({ report, siteId }) {
  const { drafts, content, plans } = report.waiting;
  const rows = [
    { count: drafts.count, label: 'article draft(s) to review', to: `/pipeline/${siteId}`, items: drafts.items },
    { count: content.count, label: 'post(s) waiting for approval', to: `/marketing/${siteId}/content`, items: content.items },
    { count: plans.count, label: 'marketing plan(s) to accept', to: `/marketing/${siteId}/plan`, items: plans.items },
  ];
  if (!rows.some((row) => row.count)) {
    return (
      <p className="flex items-center gap-1.5 border-b px-4 py-3 text-[13px] text-muted-foreground">
        <CheckCircle2 className="size-3.5 text-emerald-500" /> Nothing waiting for review or approval.
      </p>
    );
  }
  return (
    <ul className="divide-y border-b">
      {rows
        .filter((row) => row.count)
        .map((row) => (
          <li key={row.label} className="px-4 py-2.5">
            <Link to={row.to} className="text-[13px] font-medium hover:underline">
              {row.count} {row.label}
            </Link>
            <div className="truncate text-xs text-muted-foreground">{row.items.map((item) => item.title).join(' · ')}</div>
          </li>
        ))}
    </ul>
  );
}

function Alerts({ alerts, onDismiss }) {
  if (!alerts.length) return <p className="px-4 py-3 text-[13px] text-muted-foreground">No open alerts: no ranking drops, lost citations or new competitors found.</p>;
  return (
    <ul className="divide-y">
      {alerts.map((alert) => (
        <li key={alert.id} className="flex items-start gap-2 px-4 py-2.5">
          <AlertTriangle className={cn('mt-0.5 size-3.5 shrink-0', alert.severity === 'high' ? 'text-red-500' : alert.severity === 'medium' ? 'text-amber-500' : 'text-muted-foreground')} />
          <div className="min-w-0 flex-1">
            <div className="text-[13px]">{alert.title}</div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
              <span className={cn('rounded px-1.5 py-0.5 font-medium', SEVERITY[alert.severity])}>{alert.severity}</span>
              <span>{alert.kind.replace('_', ' ')}</span>
              <span>· {timeAgo(alert.createdAt)}</span>
            </div>
          </div>
          <Button size="icon" variant="ghost" needs="write" className="size-7 shrink-0 text-muted-foreground" aria-label="Dismiss alert" title="Dismiss: it will not be raised again" onClick={() => onDismiss(alert)}>
            <X className="size-3.5" />
          </Button>
        </li>
      ))}
    </ul>
  );
}

function Published({ report }) {
  const { articles, posts } = report.published;
  if (!articles.length && !posts.length) return <p className="px-4 py-3 text-[13px] text-muted-foreground">Nothing published in this period.</p>;
  return (
    <ul className="divide-y">
      {articles.map((article) => (
        <li key={`a-${article.url}`} className="flex items-start gap-2 px-4 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-medium">{article.title}</div>
            <div className="text-[11px] text-muted-foreground">
              Article · {timeAgo(article.at)}
              {article.status === 'withdrawn' ? ' · withdrawn' : article.onWebsite ? ` · website: ${article.onWebsite}` : ''}
            </div>
          </div>
          <a href={article.url} target="_blank" rel="noreferrer" className="shrink-0 text-muted-foreground hover:text-foreground" aria-label="Open the article">
            <ExternalLink className="size-3.5" />
          </a>
        </li>
      ))}
      {posts.map((post, index) => (
        <li key={`p-${index}`} className="flex items-start gap-2 px-4 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-medium">{post.title}</div>
            <div className="text-[11px] capitalize text-muted-foreground">
              {post.platform ?? 'Post'} · {post.where ?? '—'} · {timeAgo(post.at)}
            </div>
          </div>
          {post.url && (
            <a href={post.url} target="_blank" rel="noreferrer" className="shrink-0 text-muted-foreground hover:text-foreground" aria-label="Open the post">
              <ExternalLink className="size-3.5" />
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}

function DidOnItsOwn({ did }) {
  if (!did.count) {
    return (
      <p className="flex items-center gap-1.5 px-4 py-3 text-[13px] text-muted-foreground">
        <Bot className="size-3.5" /> No scheduled runs in this period. Switch tasks on per site in Settings.
      </p>
    );
  }
  return (
    <ul className="divide-y">
      {did.items.map((item, index) => (
        <li key={`${item.at}-${index}`} className="grid gap-0.5 px-4 py-2.5 sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-4">
          <div className="text-[11px] tabular-nums text-muted-foreground">{timeAgo(item.at)}</div>
          <div className="min-w-0">
            <div className={cn('text-[13px]', item.failed && 'text-red-600 dark:text-red-400')}>
              <span className="text-muted-foreground">{item.who}:</span> {item.summary}
            </div>
            {item.why && <div className="text-xs text-muted-foreground">Why: {item.why}</div>}
          </div>
        </li>
      ))}
      {did.count > did.items.length && <li className="px-4 py-2 text-xs text-muted-foreground">and {did.count - did.items.length} more</li>}
    </ul>
  );
}
