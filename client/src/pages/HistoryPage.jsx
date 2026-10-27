import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { History, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { JobsTable } from '@/components/crawl/JobsTable';
import { EmptyState } from '@/components/shared';
import { PageTitle, Panel, ScoreCell, StateDot, Toolbar } from '@/components/shell';
import { useJobs } from '@/hooks/useJobs';
import { useSites } from '@/hooks/useSites';
import { api } from '@/lib/api';
import { formatNumber, hostnameOf, timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { confirmAction } from '@/components/confirm';

const STATUS_TONE = {
  completed: 'success',
  running: 'info',
  queued: 'neutral',
  cancelled: 'warning',
  failed: 'danger',
};

/**
 * Competitor crawls share this list with our own, and used to be indistinguishable — a 25-page crawl
 * of acko.com sat next to ours showing its scores as if they were ours. Default to our own sites.
 * A crawl of a URL that belongs to no site (a test, a site since removed) is "one-off", not ours:
 * counted as ours, test crawls of motion-test-….invalid sat at the top of "Our sites".
 */
const kindOf = (job) => job.owner?.kind ?? (job.siteId ? 'site' : 'adhoc');
const SCOPES = [
  { id: 'ours', label: 'Our sites', match: (job) => kindOf(job) === 'site' },
  { id: 'competitors', label: 'Competitors', match: (job) => kindOf(job) === 'competitor' },
  { id: 'oneoff', label: 'One-off', match: (job) => kindOf(job) !== 'site' && kindOf(job) !== 'competitor' },
  { id: 'all', label: 'All', match: () => true },
];

export function HistoryPage() {
  const { jobs, loading, error, refresh } = useJobs();
  const { sites } = useSites();
  const [search, setSearch] = useState('');
  const [scope, setScope] = useState('ours');

  const siteName = useMemo(() => Object.fromEntries((sites ?? []).map((site) => [site.id, site.name])), [sites]);

  const counts = useMemo(() => {
    return Object.fromEntries(SCOPES.map((entry) => [entry.id, (jobs ?? []).filter(entry.match).length]));
  }, [jobs]);

  const filtered = useMemo(() => {
    if (!jobs) return null;
    const inScope = jobs.filter(SCOPES.find((entry) => entry.id === scope).match);
    const needle = search.trim().toLowerCase();
    if (!needle) return inScope;
    return inScope.filter((job) =>
      [job.url, job.status, siteName[job.siteId], job.owner?.name, job.options?.targetKeyword]
        .filter(Boolean)
        .some((field) => String(field).toLowerCase().includes(needle)),
    );
  }, [jobs, scope, search, siteName]);

  async function handleDelete(job) {
    if (!(await confirmAction({ title: `Delete the crawl of ${hostnameOf(job.url)}?`, description: 'Its pages and scores are removed. This cannot be undone.' }))) return;
    try {
      await api.deleteJob(job.id);
      toast.success('Crawl deleted');
      refresh();
    } catch (err) {
      toast.error('Delete failed', { description: err.message });
    }
  }

  return (
    <>
      {/* "New crawl" is in the topbar on every screen, so repeating it here would be noise */}
      <PageTitle title="Crawls" description="Every crawl in this workspace, newest first." />

      {error && <p className="mb-3 text-[13px] text-red-600">{error}</p>}

      {loading && <Skeleton className="h-72 rounded-lg" />}

      {!loading && jobs?.length === 0 && (
        <EmptyState
          icon={History}
          title="No crawls yet"
          description="Crawl a site to see its SEO, AEO and GEO scores here."
          action={
            <Button asChild needs="write">
              <Link to="/crawl/new">
                <Plus /> Start a crawl
              </Link>
            </Button>
          }
        />
      )}

      {!loading && jobs?.length > 0 && (
        <>
          <Toolbar search={search} onSearch={setSearch} placeholder="Filter crawls…">
            <div className="flex flex-wrap gap-1">
              {SCOPES.filter((entry) => entry.id !== 'oneoff' || counts.oneoff > 0).map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => setScope(entry.id)}
                  aria-pressed={scope === entry.id}
                  className={cn(
                    'h-8 rounded-md px-2.5 text-[13px] font-medium transition-colors',
                    scope === entry.id ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60',
                  )}
                >
                  {entry.label}
                  <span className="ml-1.5 tabular-nums text-muted-foreground">{counts[entry.id]}</span>
                </button>
              ))}
            </div>
          </Toolbar>

          {/* Small screens get a stacked list: the wide table would hide the scores behind a scroll */}
          <div className="space-y-2 md:hidden">
            {filtered.map((job) => (
              <Link
                key={job.id}
                to={`/crawls/${job.id}`}
                className="block rounded-lg border bg-card p-3 transition-colors hover:bg-muted/40"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium">{hostnameOf(job.url)}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {job.options.mode === 'site' ? 'Full site' : 'Single page'} · {formatNumber(job.pagesCrawled)} pages
                    </div>
                  </div>
                  <StateDot tone={STATUS_TONE[job.status] ?? 'neutral'}>
                    <span className="text-xs">{job.status}</span>
                  </StateDot>
                </div>
                <div className="mt-2 flex items-center gap-4 border-t pt-2 text-xs text-muted-foreground">
                  <span>
                    SEO <ScoreCell score={job.analysis?.seo?.score} />
                  </span>
                  <span>
                    AEO <ScoreCell score={job.analysis?.aeo?.score} />
                  </span>
                  <span>
                    GEO <ScoreCell score={job.analysis?.geo?.score} />
                  </span>
                  <span className="ml-auto whitespace-nowrap">{timeAgo(job.createdAt)}</span>
                </div>
              </Link>
            ))}
          </div>

          <Panel className="hidden md:block">
            <JobsTable jobs={filtered} onDelete={handleDelete} />
          </Panel>

          <p className="mt-3 text-xs text-muted-foreground">
            {filtered.length} of {jobs.length} crawl{jobs.length === 1 ? '' : 's'}.
          </p>
        </>
      )}
    </>
  );
}
