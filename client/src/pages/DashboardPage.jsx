import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Globe, Plus, ScanSearch } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { JobsTable } from '@/components/crawl/JobsTable';
import { EmptyState } from '@/components/shared';
import {
  Delta,
  Metric,
  MetricRow,
  PageTitle,
  Panel,
  PanelHeader,
  ScoreCell,
  Sparkline,
  scoreTone,
} from '@/components/shell';
import { useJobs } from '@/hooks/useJobs';
import { useSites } from '@/hooks/useSites';
import { formatNumber, timeAgo } from '@/lib/format';

/**
 * Operator dashboard: the state of the portfolio and what needs attention.
 *
 * Deliberately not a landing page. The previous version led with a gradient hero and a crawl form,
 * which is what you show a visitor who has never used the product — not what you show someone who
 * owns three sites and opens this every morning.
 */

/** Findings that block everything downstream, surfaced before any score. */
function blockers(sites) {
  const found = [];
  for (const site of sites ?? []) {
    if (!site.latest) {
      found.push({ site, text: 'Never crawled', href: `/crawl/new?siteId=${site.id}` });
      continue;
    }
    // One page from a site crawl means the crawler found nothing to follow, which means Google will not either
    if (site.latest.pagesCrawled === 1) {
      found.push({ site, text: 'Only 1 page reachable — likely no sitemap or internal links', href: `/sites/${site.id}` });
    }
    if (site.latest.overall != null && site.latest.overall < 60) {
      found.push({ site, text: `Overall ${site.latest.overall} — below passing`, href: `/sites/${site.id}` });
    }
  }
  return found;
}

export function DashboardPage() {
  const { jobs, loading } = useJobs();
  const { sites } = useSites();

  const completed = jobs?.filter((job) => job.summary) ?? [];
  const totalPages = completed.reduce((sum, job) => sum + job.summary.pagesCrawled, 0);
  const running = jobs?.filter((job) => ['queued', 'running'].includes(job.status)).length ?? 0;
  const tracked = sites ?? [];
  const scored = tracked.filter((site) => site.latest?.overall != null);
  const avgOverall = scored.length
    ? Math.round(scored.reduce((sum, site) => sum + site.latest.overall, 0) / scored.length)
    : null;
  const issues = blockers(sites);

  return (
    <>
      {/* No page-level action: "New crawl" already lives in the topbar on every screen */}
      <PageTitle title="Dashboard" description="How the portfolio is doing, and what is holding it back." />

      <MetricRow className="mb-5">
        <Metric label="Sites" value={formatNumber(tracked.length)} hint={`${scored.length} scored`} />
        <Metric
          label="Avg. overall"
          value={avgOverall ?? '—'}
          tone={scoreTone(avgOverall)}
          hint="Across scored sites"
        />
        <Metric label="Crawls" value={formatNumber(jobs?.length ?? 0)} hint={running ? `${running} running` : 'none running'} />
        <Metric label="Pages analyzed" value={formatNumber(totalPages)} />
      </MetricRow>

      {issues.length > 0 && (
        <Panel className="mb-5 border-amber-500/30">
          <PanelHeader info="Problems that block a site from ranking or being cited: failed crawls, low scores, blocked crawlers. Each links to where to fix it." title="Needs attention" description={`${issues.length} blocking ${issues.length === 1 ? 'issue' : 'issues'}`} />
          <ul className="divide-y">
            {issues.map(({ site, text, href }) => (
              <li key={`${site.id}-${text}`}>
                <Link to={href} className="flex items-center gap-3 px-4 py-2.5 text-[13px] transition-colors hover:bg-muted/40">
                  <AlertTriangle className="size-3.5 shrink-0 text-amber-500" />
                  <span className="font-medium">{site.name}</span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">{text}</span>
                  <ArrowRight className="size-3.5 shrink-0 text-muted-foreground/50" />
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Panel>
          <PanelHeader
            title="Recent crawls"
            actions={
              <Button variant="ghost" size="sm" className="h-7 text-[13px]" asChild>
                <Link to="/crawls">
                  View all <ArrowRight className="size-3.5" />
                </Link>
              </Button>
            }
          />
          {loading ? (
            <Skeleton className="m-3 h-48 rounded-lg" />
          ) : jobs.length === 0 ? (
            <EmptyState
              icon={ScanSearch}
              title="No crawls yet"
              description="Crawl a site to see its scores here."
              action={
                <Button asChild needs="write" size="sm">
                  <Link to="/crawl/new">Start a crawl</Link>
                </Button>
              }
            />
          ) : (
            <JobsTable jobs={jobs.slice(0, 8)} compact />
          )}
        </Panel>

        <Panel>
          <PanelHeader
            title="Sites"
            actions={
              <Button variant="ghost" size="sm" className="h-7 text-[13px]" asChild>
                <Link to="/sites">
                  Manage <ArrowRight className="size-3.5" />
                </Link>
              </Button>
            }
          />
          {!sites ? (
            <Skeleton className="m-3 h-40 rounded-lg" />
          ) : sites.length === 0 ? (
            <EmptyState
              icon={Globe}
              title="No sites yet"
              description="Add the properties this agent should work on."
              action={
                <Button asChild needs="admin" size="sm">
                  <Link to="/sites">Add a site</Link>
                </Button>
              }
            />
          ) : (
            <ul className="divide-y">
              {sites.map((site) => (
                <li key={site.id}>
                  <Link
                    to={`/sites/${site.id}`}
                    className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-muted/40"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium">{site.name}</div>
                      <div className="truncate text-xs text-muted-foreground">
                        {site.latest ? timeAgo(site.latest.createdAt) : 'never crawled'}
                      </div>
                    </div>
                    <Sparkline values={(site.history ?? []).map((point) => point.overall)} width={44} height={16} />
                    <Delta value={site.delta} className="w-8 text-right text-xs" />
                    <ScoreCell score={site.latest?.overall} className="w-8 text-right text-[15px]" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
