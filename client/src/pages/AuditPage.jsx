import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowRight, FileSearch, Plus } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { PageTitle } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { PillarReport } from '@/components/analysis/PillarReport';
import { ScoreBadge } from '@/components/analysis/ScoreRing';
import { EmptyState } from '@/components/shared';
import { useJobs } from '@/hooks/useJobs';
import { api } from '@/lib/api';
import { hostnameOf, timeAgo } from '@/lib/format';
import { pillarMeta } from '@/lib/pillars';

const Loading = () => (
  <div className="space-y-4">
    <Skeleton className="h-44 rounded-xl" />
    <Skeleton className="h-72 rounded-xl" />
  </div>
);

/**
 * Audit view for one or more pillars: the report of the latest analyzed crawl, with a picker for older ones.
 * Several pillars render as tabs.
 */
function AuditPage({ pillars, title, description, emptyTitle }) {
  const { jobs, error: jobsError } = useJobs();
  const [searchParams, setSearchParams] = useSearchParams();
  const [report, setReport] = useState({ jobId: null, data: null, error: null });

  const analyzed = (jobs || []).filter((job) => pillars.every((pillar) => job.analysis?.[pillar] && !job.analysis[pillar].error));
  const jobId = searchParams.get('job') || analyzed[0]?.id || null;
  const job = analyzed.find((j) => j.id === jobId);
  const tab = pillars.includes(searchParams.get('tab')) ? searchParams.get('tab') : pillars[0];
  const setParam = (key, value) => setSearchParams((params) => ({ ...Object.fromEntries(params), [key]: value }), { replace: key === 'tab' });

  useEffect(() => {
    if (!jobId) return undefined;
    let cancelled = false;
    api
      .getFullAnalysis(jobId)
      .then((data) => !cancelled && setReport({ jobId, data, error: null }))
      .catch((err) => !cancelled && setReport({ jobId, data: null, error: err.message }));
    return () => {
      cancelled = true;
    };
  }, [jobId]);

  const scoreLabel = (j) => pillars.map((p) => `${pillarMeta(p).label} ${j.analysis[p].score ?? '—'}`).join(' · ');

  const header = (
    <PageTitle
      title={title}
      description={description}
      actions={
        analyzed.length > 0 && (
          <>
            <Select value={jobId ?? ''} onValueChange={(id) => setParam('job', id)}>
              <SelectTrigger className="w-full bg-card sm:w-80" aria-label="Choose a crawl">
                <SelectValue placeholder="Choose a crawl" />
              </SelectTrigger>
              <SelectContent>
                {analyzed.map((j) => (
                  <SelectItem key={j.id} value={j.id}>
                    {hostnameOf(j.url)} · {scoreLabel(j)} · {timeAgo(j.createdAt)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {job && (
              <Button variant="outline" asChild>
                <Link to={`/crawls/${job.id}?tab=${tab}`}>
                  Open crawl <ArrowRight />
                </Link>
              </Button>
            )}
          </>
        )
      }
    />
  );

  if (jobsError) {
    return (
      <>
        {header}
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>Could not load crawls</AlertTitle>
          <AlertDescription>{jobsError}</AlertDescription>
        </Alert>
      </>
    );
  }
  if (!jobs) return <>{header}<Loading /></>;
  if (!analyzed.length) {
    return (
      <>
        {header}
        <EmptyState
          icon={FileSearch}
          title={emptyTitle}
          description="Every finished crawl is audited automatically. Start a crawl to see its score, issues and fixes here."
          action={
            <Button asChild>
              <Link to="/crawl/new">
                <Plus /> New crawl
              </Link>
            </Button>
          }
        />
      </>
    );
  }

  const current = report.jobId === jobId ? report : null;
  const data = current?.data;
  return (
    <>
      {header}
      {!current && <Loading />}
      {current?.error && (
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>Could not load the audit</AlertTitle>
          <AlertDescription>{current.error}</AlertDescription>
        </Alert>
      )}
      {data && (
        <>
          <p className="mb-4 break-all text-sm text-muted-foreground">
            {data.url}
            {data.seo?.targetKeyword && <> · target keyword "{data.seo.targetKeyword}"</>}
          </p>
          {pillars.length === 1 ? (
            <PillarReport pillar={pillars[0]} report={data[pillars[0]]} jobId={jobId} />
          ) : (
            <Tabs value={tab} onValueChange={(value) => setParam('tab', value)} className="gap-4">
              <TabsList>
                {pillars.map((pillar) => (
                  <TabsTrigger key={pillar} value={pillar}>
                    {pillarMeta(pillar).label}
                    <ScoreBadge score={data[pillar]?.score} className="ml-1 min-w-0 px-1 py-0 text-[10px]" />
                  </TabsTrigger>
                ))}
              </TabsList>
              {pillars.map((pillar) => (
                <TabsContent key={pillar} value={pillar} className="space-y-4">
                  <p className="text-sm text-muted-foreground">{pillarMeta(pillar).description}</p>
                  <PillarReport pillar={pillar} report={data[pillar]} jobId={jobId} />
                </TabsContent>
              ))}
            </Tabs>
          )}
        </>
      )}
    </>
  );
}

export function SeoAuditPage() {
  return (
    <AuditPage
      pillars={['seo']}
      title="SEO Audit"
      description="Rule-based SEO checks with prioritized issues, fixes and keyword analysis."
      emptyTitle="No SEO audits yet"
    />
  );
}

export function AeoGeoAuditPage() {
  return (
    <AuditPage
      pillars={['aeo', 'geo']}
      title="AEO & GEO"
      description="How ready the site is for answer engines (snippets, voice) and generative engines (ChatGPT, Perplexity, AI Overviews)."
      emptyTitle="No AEO & GEO audits yet"
    />
  );
}
