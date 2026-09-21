import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Bot,
  CheckCircle2,
  Circle,
  FileSearch,
  Gauge,
  Globe,
  Layers,
  PenLine,
  ScanSearch,
  Telescope,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { CrawlForm } from '@/components/crawl/CrawlForm';
import { JobsTable } from '@/components/crawl/JobsTable';
import { EmptyState, PageHeader, StatCard } from '@/components/shared';
import { useJobs } from '@/hooks/useJobs';
import { formatMs, formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

const ROADMAP = [
  { phase: 1, title: 'Crawler Engine', detail: 'Pages, meta, headings, links, schema, site checks', icon: ScanSearch, done: true },
  { phase: 2, title: 'SEO Analysis', detail: '20+ rule-based checks and scoring', icon: FileSearch },
  { phase: 3, title: 'AEO & GEO', detail: 'Answer-engine and generative-engine readiness', icon: Telescope },
  { phase: 4, title: 'AI Agent', detail: 'Executive summary and prioritized fixes', icon: Bot },
  { phase: 5, title: 'Content Studio', detail: 'LinkedIn, YouTube and blog generation', icon: PenLine },
];

export function DashboardPage() {
  const { jobs, loading } = useJobs();

  const completed = jobs?.filter((job) => job.summary) ?? [];
  const totalPages = completed.reduce((sum, job) => sum + job.summary.pagesCrawled, 0);
  const avgResponse = completed.length
    ? Math.round(completed.reduce((sum, job) => sum + job.summary.avgResponseTimeMs, 0) / completed.length)
    : null;
  const domains = new Set(jobs?.map((job) => new URL(job.url).hostname.replace(/^www\./, '')) ?? []);
  const running = jobs?.filter((job) => ['queued', 'running'].includes(job.status)).length ?? 0;

  return (
    <>
      <PageHeader title="Dashboard" description="Crawl any website and inspect its SEO foundations." />

      <Card className="relative mb-6 overflow-hidden border-0 bg-gradient-to-br from-primary to-indigo-800 text-primary-foreground ring-0">
        <div className="pointer-events-none absolute -right-16 -top-16 size-64 rounded-full bg-white/10 blur-2xl" />
        <CardContent className="relative space-y-4 p-6 sm:p-8">
          <div>
            <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">Analyze a website</h2>
            <p className="mt-1 max-w-xl text-sm text-primary-foreground/80">
              Enter a URL to extract meta tags, headings, content, images, links and structured data — plus
              HTTPS, robots.txt and sitemap checks.
            </p>
          </div>
          <div className="rounded-xl bg-background p-3 text-foreground shadow-lg">
            <CrawlForm compact />
          </div>
        </CardContent>
      </Card>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {loading ? (
          [0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[104px] rounded-xl" />)
        ) : (
          <>
            <StatCard icon={Layers} label="Total crawls" value={formatNumber(jobs.length)} hint={`${running} running`} />
            <StatCard icon={Globe} label="Domains analyzed" value={formatNumber(domains.size)} />
            <StatCard icon={Activity} label="Pages crawled" value={formatNumber(totalPages)} tone="success" />
            <StatCard icon={Gauge} label="Avg. response time" value={formatMs(avgResponse)} tone="warning" />
          </>
        )}
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>Recent crawls</CardTitle>
            <CardDescription>Your latest website analyses</CardDescription>
            <CardAction>
              <Button variant="ghost" size="sm" asChild>
                <Link to="/crawls">
                  View all <ArrowRight />
                </Link>
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent>
            {loading ? (
              <Skeleton className="h-48 rounded-lg" />
            ) : jobs.length === 0 ? (
              <EmptyState
                icon={ScanSearch}
                title="No crawls yet"
                description="Start your first crawl above to see results here."
              />
            ) : (
              <JobsTable jobs={jobs.slice(0, 6)} compact />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Product roadmap</CardTitle>
            <CardDescription>Capabilities rolling out by phase</CardDescription>
          </CardHeader>
          <CardContent className="space-y-1">
            {ROADMAP.map(({ phase, title, detail, icon: Icon, done }) => (
              <div key={phase} className="flex items-start gap-3 rounded-lg p-2">
                <div
                  className={cn(
                    'flex size-8 shrink-0 items-center justify-center rounded-lg',
                    done ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground',
                  )}
                >
                  <Icon className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-medium">
                    {title}
                    <span className="text-xs font-normal text-muted-foreground">Phase {phase}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">{detail}</p>
                </div>
                {done ? (
                  <CheckCircle2 className="mt-1 size-4 text-emerald-600" />
                ) : (
                  <Circle className="mt-1 size-4 text-muted-foreground/40" />
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
