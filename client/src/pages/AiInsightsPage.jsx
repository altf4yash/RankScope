import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Bot, Plus } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { PageTitle } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { AiInsights, AiInsightsSkeleton } from '@/components/analysis/AiInsights';
import { CrawlPicker, defaultJobId } from '@/components/analysis/CrawlPicker';
import { EmptyState } from '@/components/shared';
import { useAiInsights } from '@/hooks/useAiInsights';
import { useJobs } from '@/hooks/useJobs';

/** AI insights for the latest analyzed crawl, with a picker for older ones. */
export function AiInsightsPage() {
  const { jobs, error: jobsError } = useJobs();
  const [searchParams, setSearchParams] = useSearchParams();

  const analyzed = (jobs || []).filter((job) => job.analysis?.overall?.score != null);
  const jobId = searchParams.get('job') || defaultJobId(analyzed);
  const job = analyzed.find((j) => j.id === jobId);
  const ai = useAiInsights(jobId);

  const header = (
    <PageTitle
      title="AI Insights"
      description="An AI agent reads the SEO, AEO and GEO findings and turns them into an executive summary, quick wins and strategic tasks."
      actions={
        analyzed.length > 0 && (
          <>
            <CrawlPicker
              jobs={analyzed}
              value={jobId}
              onChange={(id) => setSearchParams({ job: id })}
              label={(j) => `${j.analysis.overall.score}/100`}
            />
            {job && (
              <Button variant="outline" asChild>
                <Link to={`/crawls/${job.id}?tab=ai`}>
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

  if (!jobs) {
    return (
      <>
        {header}
        <AiInsightsSkeleton />
      </>
    );
  }

  if (!analyzed.length) {
    return (
      <>
        {header}
        <EmptyState
          icon={Bot}
          title="No analyzed crawls yet"
          description="The AI agent works from a finished audit. Start a crawl and its insights will be available here."
          action={
            <Button asChild needs="write">
              <Link to="/crawl/new">
                <Plus /> New crawl
              </Link>
            </Button>
          }
        />
      </>
    );
  }

  return (
    <>
      {header}
      {job && <p className="mb-4 break-all text-sm text-muted-foreground">{job.url}</p>}
      <AiInsights insights={ai.insights} loading={ai.loading} error={ai.error} onGenerate={ai.generate} />
    </>
  );
}
