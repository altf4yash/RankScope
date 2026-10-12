import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, ExternalLink, Pencil, Play, Trash2, TrendingUp } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { SiteForm } from '@/components/sites/SiteForm';
import { PublishingCard } from '@/components/sites/PublishingCard';
import { OffPageCard } from '@/components/sites/OffPageCard';
import { ScoreTrend } from '@/components/sites/ScoreTrend';
import {
  DataTable,
  Delta,
  LinkRow,
  Metric,
  MetricRow,
  Panel,
  PanelHeader,
  PageTitle,
  RowLink,
  ScoreCell,
  StateDot,
  Td,
  Th,
  scoreTone,
} from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { useSite, useSites } from '@/hooks/useSites';
import { useJobs } from '@/hooks/useJobs';
import { useBlockedReason } from '@/lib/auth';
import { formatNumber, timeAgo } from '@/lib/format';
import { confirmAction } from '@/components/confirm';
import { reveal } from '@/lib/reveal';

const STATUS_TONE = {
  completed: 'success',
  running: 'info',
  queued: 'neutral',
  cancelled: 'warning',
  failed: 'danger',
};

/** One site: current scores, how they are moving, its configuration, and its crawl history. */
export function SiteDetailPage() {
  const { siteId } = useParams();
  const navigate = useNavigate();
  const { site, error, loading, refresh } = useSite(siteId);
  const { update, remove } = useSites();
  const { jobs } = useJobs();
  const [editing, setEditing] = useState(false);
  const editBlocked = useBlockedReason('admin');

  useEffect(() => setEditing(false), [siteId]);
  const form = useRef(null);
  useEffect(() => {
    if (editing) requestAnimationFrame(() => reveal(form.current, { focus: true }));
  }, [editing]);

  const siteJobs = useMemo(() => (jobs ?? []).filter((job) => job.siteId === siteId), [jobs, siteId]);

  if (error) {
    return (
      <Alert variant="destructive">
        <AlertTriangle />
        <AlertTitle>Could not load this site</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }

  if (loading || !site) return <Skeleton className="h-96 rounded-lg" />;

  const latest = site.latest;

  return (
    <>
      <PageTitle
        title={site.name}
        description={site.audience ?? site.industry ?? undefined}
        actions={
          <>
            <Button variant="outline" size="sm" className="h-8" asChild>
              <a href={`https://${site.domain}`} target="_blank" rel="noreferrer">
                {site.domain} <ExternalLink className="size-3.5" />
              </a>
            </Button>
            <Button variant="outline" size="sm" className="h-8" asChild>
              <Link to={`/search/${site.id}`}>
                <TrendingUp className="size-3.5" /> Search performance
              </Link>
            </Button>
            <Button variant="outline" size="sm" className="h-8" needs="admin" onClick={() => setEditing((value) => !value)}>
              <Pencil className="size-3.5" /> {editing ? 'Cancel' : 'Edit'}
            </Button>
            <Button size="sm" className="h-8" asChild needs="write">
              <Link to={`/crawl/new?siteId=${site.id}`}>
                <Play className="size-3.5" /> Crawl now
              </Link>
            </Button>
          </>
        }
      />

      {editing ? (
        <div ref={form} className="mb-5 scroll-mt-20">
          <SiteForm
            site={site}
            onSubmit={async (body) => {
              await update(site.id, body);
              await refresh();
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
          />
          <div className="mt-3">
            <Button
              variant="ghost"
              size="sm"
              className="h-8 text-red-600 hover:bg-red-500/10 hover:text-red-600"
              needs="admin"
              onClick={async () => {
                // Crawls survive; the foreign key nulls their site_id rather than cascading
                if (!(await confirmAction({ title: `Remove ${site.name}?`, description: 'Its crawls are kept but no longer grouped here.', confirmLabel: 'Remove' }))) return;
                await remove(site.id);
                toast.success('Site removed');
                navigate('/sites');
              }}
            >
              <Trash2 className="size-3.5" /> Remove site
            </Button>
          </div>
        </div>
      ) : (
        <>
          <MetricRow className="mb-5">
            <Metric label="Overall" value={latest?.overall ?? '—'} tone={scoreTone(latest?.overall)} hint={latest ? timeAgo(latest.createdAt) : 'no crawl yet'} />
            <Metric label="SEO" value={latest?.seo ?? '—'} tone={scoreTone(latest?.seo)} hint="Classic search" />
            <Metric label="AEO" value={latest?.aeo ?? '—'} tone={scoreTone(latest?.aeo)} hint="Answer engines" />
            <Metric label="GEO" value={latest?.geo ?? '—'} tone={scoreTone(latest?.geo)} hint="Generative engines" />
          </MetricRow>

          <div className="mb-5 grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Panel>
              <PanelHeader
                info="Overall, SEO, AEO and GEO after each crawl, so you can see whether changes helped."
                title="Score history"
                description={
                  site.history?.length > 1
                    ? `${site.history.length} crawls tracked`
                    : 'Crawl this site more than once to see a trend'
                }
                actions={site.delta != null && <Delta value={site.delta} className="text-[13px]" />}
              />
              <div className="p-3">
                <ScoreTrend history={site.history ?? []} />
              </div>
            </Panel>

            <Panel>
              <PanelHeader info="What the agents read about this site before they plan or write: audit, Search Console, AI visibility and gaps." title="Agent context" description="What the agent knows about this site" />
              <dl className="divide-y text-[13px]">
                {[
                  ['Industry', site.industry],
                  ['Audience', site.audience],
                  ['Categories', site.categories?.length ? site.categories.join(', ') : null],
                  ['Competitors', site.competitors?.length ? `${site.competitors.length} tracked` : null],
                ].map(([label, value]) => (
                  <div key={label} className="flex gap-3 px-4 py-2.5">
                    <dt className="w-24 shrink-0 text-muted-foreground">{label}</dt>
                    <dd className={value ? 'min-w-0 flex-1' : 'min-w-0 flex-1 text-muted-foreground/60'}>
                      {value ?? 'Not set'}
                    </dd>
                  </div>
                ))}
              </dl>
              {(!site.industry || !site.audience || !site.categories?.length) && (
                <div className="border-t px-4 py-2.5 text-xs text-muted-foreground">
                  Filling these in makes the agent's research and writing specific to this site.{' '}
                  <button
                    type="button"
                    className="underline underline-offset-2 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={Boolean(editBlocked)}
                    title={editBlocked ?? undefined}
                    onClick={() => setEditing(true)}
                  >
                    Complete it
                  </button>
                </div>
              )}
            </Panel>
          </div>
        </>
      )}

      <OffPageCard site={site} />
      <PublishingCard site={site} />

      <Panel>
        <PanelHeader title="Crawls" description={`${siteJobs.length} for this site`} />
        {siteJobs.length === 0 ? (
          <EmptyState
            icon={Play}
            title="No crawls yet"
            description="Run a crawl to record this site's first scores."
            action={
              <Button asChild needs="write" size="sm">
                <Link to={`/crawl/new?siteId=${site.id}`}>Crawl now</Link>
              </Button>
            }
          />
        ) : (
          <DataTable>
            <thead>
              <tr>
                <Th>Status</Th>
                <Th>Started</Th>
                <Th numeric>Pages</Th>
                <Th numeric>SEO</Th>
                <Th numeric>AEO</Th>
                <Th numeric>GEO</Th>
                <Th numeric>Overall</Th>
              </tr>
            </thead>
            <tbody>
              {siteJobs.map((job) => (
                <LinkRow key={job.id} to={`/crawls/${job.id}`}>
                  <Td>
                    <RowLink>
                      <StateDot tone={STATUS_TONE[job.status] ?? 'neutral'}>{job.status}</StateDot>
                    </RowLink>
                  </Td>
                  <Td className="whitespace-nowrap text-muted-foreground">{timeAgo(job.createdAt)}</Td>
                  <Td numeric className="text-muted-foreground">
                    {formatNumber(job.summary?.pagesCrawled ?? 0)}
                  </Td>
                  <Td numeric>
                    <ScoreCell score={job.analysis?.seo?.score} />
                  </Td>
                  <Td numeric>
                    <ScoreCell score={job.analysis?.aeo?.score} />
                  </Td>
                  <Td numeric>
                    <ScoreCell score={job.analysis?.geo?.score} />
                  </Td>
                  <Td numeric>
                    <ScoreCell score={job.analysis?.overall?.score} />
                  </Td>
                </LinkRow>
              ))}
            </tbody>
          </DataTable>
        )}
      </Panel>
    </>
  );
}
