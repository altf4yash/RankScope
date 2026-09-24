import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Bot, Plus } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { PageTitle } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { AiInsights, AiInsightsSkeleton } from '@/components/analysis/AiInsights';
import { EmptyState } from '@/components/shared';
import { useAiInsights } from '@/hooks/useAiInsights';
import { useJobs } from '@/hooks/useJobs';
import { hostnameOf, timeAgo } from '@/lib/format';

/** AI insights for the latest analyzed crawl, with a picker for older ones. */
export function AiInsightsPage() {
  const { jobs, error: jobsError } = useJobs();
  const [searchParams, setSearchParams] = useSearchParams();

  const analyzed = (jobs || []).filter((job) => job.analysis?.overall?.score != null);
  const jobId = searchParams.get('job') || analyzed[0]?.id || null;
  const job = analyzed.find((j) => j.id === jobId);
  const ai = useAiInsights(jobId);

  const header = (
    <PageTitle
      title="AI Insights"
      description="An AI agent reads the SEO, AEO and GEO findings and turns them into an executive summary, quick wins and strategic tasks."
      actions={
        analyzed.length > 0 && (
          <>
            <Select value={jobId ?? ''} onValueChange={(id) => setSearchParams({ job: id })}>
              <SelectTrigger className="w-full bg-card sm:w-80" aria-label="Choose a crawl">
                <SelectValue placeholder="Choose a crawl" />
              </SelectTrigger>
              <SelectContent>
                {analyzed.map((j) => (
                  <SelectItem key={j.id} value={j.id}>
                    {hostnameOf(j.url)} · {j.analysis.overall.score}/100 · {timeAgo(j.createdAt)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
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

  return (
    <>
      {header}
      {job && <p className="mb-4 break-all text-sm text-muted-foreground">{job.url}</p>}
      <AiInsights insights={ai.insights} loading={ai.loading} error={ai.error} onGenerate={ai.generate} />
    </>
  );
}
