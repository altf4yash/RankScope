import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Code2,
  Download,
  ExternalLink,
  FileText,
  Gauge,
  Heading1,
  ImageOff,
  Bot,
  Loader2,
  Square,
  Type,
} from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { PageTitle } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AiInsights } from '@/components/analysis/AiInsights';
import { PillarReport } from '@/components/analysis/PillarReport';
import { ScoreBadge } from '@/components/analysis/ScoreRing';
import { ScoreOverview } from '@/components/analysis/ScoreOverview';
import { PagesTable } from '@/components/crawl/PagesTable';
import { SiteChecks } from '@/components/crawl/SiteChecks';
import { JobStatusBadge, StatCard, StatRow } from '@/components/shared';
import { useAiInsights } from '@/hooks/useAiInsights';
import { useCrawlJob } from '@/hooks/useCrawlJob';
import { api } from '@/lib/api';
import { duration, formatMs, formatNumber, hostnameOf } from '@/lib/format';
import { PILLARS } from '@/lib/pillars';
import { InfoTip } from '@/components/InfoTip';

function LiveProgress({ job }) {
  const { progress } = job;
  return (
    <Card className="mb-6">
      <CardContent className="space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <div className="flex items-center gap-2 font-medium">
            <Loader2 className="size-4 animate-spin text-primary" />
            {job.siteChecks ? 'Crawling pages…' : 'Running site checks…'}
          </div>
          <div className="flex gap-4 text-muted-foreground tabular-nums">
            <span>
              <b className="text-foreground">{progress.crawled}</b> / {progress.maxPages} crawled
            </span>
            <span>{progress.queued} queued</span>
            {progress.skipped > 0 && <span>{progress.skipped} skipped</span>}
            <span>{duration(job.startedAt, null)}</span>
          </div>
        </div>
        <Progress value={progress.percent} />
      </CardContent>
    </Card>
  );
}

function SchemaTypes({ schemaTypes }) {
  const entries = Object.entries(schemaTypes || {}).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return <p className="text-sm text-muted-foreground">No structured data detected.</p>;
  return (
    <div className="flex flex-wrap gap-2">
      {entries.map(([type, count]) => (
        <span key={type} className="inline-flex items-center gap-1.5 rounded-md border bg-muted/40 px-2 py-1 text-xs">
          <span className="font-medium">{type}</span>
          <span className="text-muted-foreground">×{count}</span>
        </span>
      ))}
    </div>
  );
}

export function CrawlDetailPage() {
  const { jobId } = useParams();
  const { job, error } = useCrawlJob(jobId);
  const [searchParams, setSearchParams] = useSearchParams();
  const TABS = [...PILLARS.map((p) => p.key), 'ai'];
  const pillar = TABS.includes(searchParams.get('tab')) ? searchParams.get('tab') : 'seo';
  const selectPillar = (key) => setSearchParams({ tab: key }, { replace: true, preventScrollReset: true });
  // Only fetched once the AI tab is actually opened, so viewing a crawl never triggers a lookup
  const ai = useAiInsights(jobId, { enabled: pillar === 'ai' && Boolean(job?.analysis) });

  if (error && !job) {
    return (
      <Alert variant="destructive">
        <AlertTriangle />
        <AlertTitle>Could not load crawl</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }
  if (!job) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-12 w-1/2" />
        <Skeleton className="h-52 rounded-xl" />
        <Skeleton className="h-72 rounded-xl" />
      </div>
    );
  }

  const isActive = ['queued', 'running'].includes(job.status);
  const summary = job.summary;

  async function handleCancel() {
    try {
      await api.cancelJob(job.id);
      toast('Stopping crawl…');
    } catch (err) {
      toast.error(err.message);
    }
  }

  return (
    <>
      <PageTitle
        eyebrow={
          <Link to="/crawls" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-3" /> All crawls
          </Link>
        }
        title={hostnameOf(job.url)}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <JobStatusBadge status={job.status} />
            <a href={job.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-foreground">
              {job.url} <ExternalLink className="size-3" />
            </a>
            <span>· {job.options.mode === 'site' ? `Full website (max ${job.options.maxPages} pages, depth ${job.options.maxDepth})` : 'Single page'}</span>
          </span>
        }
        actions={
          <>
            {isActive && (
              <Button variant="outline" needs="write" onClick={handleCancel}>
                <Square /> Stop
              </Button>
            )}
            <Button variant="outline" asChild>
              <a href={api.exportUrl(job.id)} download>
                <Download /> Export JSON
              </a>
            </Button>
          </>
        }
      />

      {isActive && <LiveProgress job={job} />}

      {job.status === 'failed' && (
        <Alert variant="destructive" className="mb-6">
          <AlertTriangle />
          <AlertTitle>Crawl failed</AlertTitle>
          <AlertDescription>{job.error}</AlertDescription>
        </Alert>
      )}

      {/* A crawl that hit its cap looks finished; without this, a 50-page sample passes for the whole site */}
      {!isActive && job.options.mode === 'site' && summary?.pagesCrawled >= job.options.maxPages && (
        <Alert className="mb-6">
          <AlertTriangle />
          <AlertTitle>Stopped at the {job.options.maxPages}-page limit</AlertTitle>
          <AlertDescription>
            The site may have more pages, so site-wide numbers (broken links, orphans, duplicates, averages) cover only what
            was reached. Crawl again with a higher page limit, or raise "Pages per crawl" on the site, for a complete audit.
          </AlertDescription>
        </Alert>
      )}

      {summary && (
        <StatRow className="mb-5">
          <StatCard
            icon={FileText}
            label="Pages crawled"
            value={formatNumber(summary.pagesCrawled)}
            hint={`${summary.pagesSucceeded} ok · ${summary.pagesFailed} failed`}
          />
          <StatCard
            icon={Gauge}
            label="Avg. response time"
            value={formatMs(summary.avgResponseTimeMs)}
            hint={`Crawl took ${duration(job.startedAt, job.finishedAt)}`}
            tone={summary.avgResponseTimeMs > 1000 ? 'warning' : 'success'}
          />
          <StatCard
            icon={Type}
            label="Avg. word count"
            value={formatNumber(summary.avgWordCount)}
            hint={`${formatNumber(summary.totalWords)} words total`}
          />
          <StatCard
            icon={ImageOff}
            label="Images missing alt"
            value={formatNumber(summary.images.missingAlt)}
            hint={`of ${formatNumber(summary.images.total)} images`}
            tone={summary.images.missingAlt ? 'danger' : 'success'}
          />
        </StatRow>
      )}

      {job.analysis && (
        <section className="mb-8 space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold">Analysis</h2>
            {job.options.targetKeyword && (
              <span className="text-xs text-muted-foreground">Target keyword: "{job.options.targetKeyword}"</span>
            )}
          </div>
          <ScoreOverview analysis={job.analysis} selected={pillar} onSelect={selectPillar} />
          <Tabs value={pillar} onValueChange={selectPillar} className="gap-4">
            <TabsList>
              {PILLARS.map(({ key, label }) => (
                <TabsTrigger key={key} value={key}>
                  {label}
                  <ScoreBadge score={job.analysis[key]?.score} className="ml-1 min-w-0 px-1 py-0 text-[10px]" />
                </TabsTrigger>
              ))}
              <TabsTrigger value="ai">
                <Bot className="size-3.5" /> AI Insights
              </TabsTrigger>
            </TabsList>
            {PILLARS.map(({ key }) => (
              <TabsContent key={key} value={key}>
                <PillarReport pillar={key} report={job.analysis[key]} jobId={job.id} />
              </TabsContent>
            ))}
            <TabsContent value="ai">
              <AiInsights insights={ai.insights} loading={ai.loading} error={ai.error} onGenerate={ai.generate} />
            </TabsContent>
          </Tabs>
        </section>
      )}

      <section className="mb-6 space-y-3">
        <h2 className="text-base font-semibold">Site checks</h2>
        <SiteChecks siteChecks={job.siteChecks} />
      </section>

      {summary && (
        <div className="mb-6 grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Heading1 className="size-4 text-muted-foreground" /> On-page snapshot
              </CardTitle>
              <CardDescription>Raw counts across all crawled pages</CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                ['Missing title', summary.pagesMissingTitle],
                ['Missing description', summary.pagesMissingDescription],
                ['Missing H1', summary.pagesMissingH1],
                ['Non-indexable', summary.nonIndexablePages],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border bg-muted/30 p-3">
                  <div className={`text-xl font-semibold tabular-nums ${value ? 'text-amber-600' : ''}`}>{value}</div>
                  <div className="text-xs text-muted-foreground">{label}</div>
                </div>
              ))}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Code2 className="size-4 text-muted-foreground" /> Structured data
                <InfoTip text="Schema.org markup (JSON-LD, Microdata, RDFa) found across the pages: it tells search engines and AI exactly what each page is." />
              </CardTitle>
              <CardDescription>
                {summary.pagesWithSchema} of {summary.pagesSucceeded} pages include schema markup
              </CardDescription>
            </CardHeader>
            <CardContent>
              <SchemaTypes schemaTypes={summary.schemaTypes} />
            </CardContent>
          </Card>
        </div>
      )}

      <section className="space-y-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-base font-semibold">Pages</h2>
          {job.skipped?.length > 0 && (
            <span className="text-xs text-muted-foreground">{job.skipped.length} URL(s) skipped (robots.txt or duplicate redirects)</span>
          )}
        </div>
        <PagesTable jobId={job.id} pages={job.pages} />
      </section>
    </>
  );
}
