import { Link } from 'react-router-dom';
import { AlertTriangle, Bot, Info, KeyRound } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { IssueList, PassedChecks } from '@/components/analysis/IssueList';
import { ScoreBadge, ScoreRing } from '@/components/analysis/ScoreRing';
import { CheckRow, EmptyState } from '@/components/shared';
import { pathOf } from '@/lib/format';
import { pillarMeta } from '@/lib/pillars';
import { cn } from '@/lib/utils';
import { InfoTip } from '@/components/InfoTip';

const COUNT_STYLES = [
  ['high', 'High', 'text-red-600'],
  ['medium', 'Medium', 'text-amber-600'],
  ['low', 'Low', 'text-sky-600'],
];

export function IssueCounts({ counts }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {COUNT_STYLES.map(([key, label, color]) => (
        <div key={key} className="rounded-lg border bg-muted/30 px-3 py-2">
          <div className={cn('text-xl font-semibold tabular-nums', counts[key] ? color : 'text-muted-foreground')}>{counts[key]}</div>
          <div className="text-xs text-muted-foreground">{label}</div>
        </div>
      ))}
    </div>
  );
}

export function KeywordChip({ keyword }) {
  if (!keyword?.primary) return null;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border bg-card px-2 py-1 text-xs">
      <KeyRound className="size-3 text-muted-foreground" />
      <span className="font-medium">{keyword.primary.term ?? keyword.primary}</span>
      <span className="text-muted-foreground">{keyword.source === 'target' ? 'target' : 'auto-detected'}</span>
    </span>
  );
}

/** Shown when a crawl predates a pillar (e.g. crawled before Phase 3) or the pillar failed. */
export function MissingAnalysis({ pillar, report }) {
  const meta = pillarMeta(pillar);
  if (report?.error) {
    return (
      <Alert variant="destructive">
        <AlertTriangle />
        <AlertTitle>{meta.label} analysis failed</AlertTitle>
        <AlertDescription>{report.error}</AlertDescription>
      </Alert>
    );
  }
  return (
    <EmptyState
      icon={Info}
      title={`No ${meta.label} analysis yet`}
      description={`The ${meta.label} audit runs when a crawl finishes. Crawls started before Phase ${meta.phase} aren't analyzed; run the crawl again.`}
    />
  );
}

function ScoreCard({ report, pillar }) {
  const meta = pillarMeta(pillar);
  const multiPage = report.pagesAnalyzed > 1;
  return (
    <Card>
      <CardContent className="flex flex-col gap-6 p-6 sm:flex-row sm:items-center">
        <ScoreRing score={report.score} grade={report.grade} label={`${meta.label} score`} />
        <div className="min-w-0 flex-1 space-y-4">
          <div>
            <h3 className="text-base font-semibold">{meta.label} score</h3>
            <p className="text-sm text-muted-foreground">
              {report.counts.total === 0
                ? 'No issues found.'
                : `${report.counts.total} issue${report.counts.total === 1 ? '' : 's'} across ${report.pagesAnalyzed} page${report.pagesAnalyzed === 1 ? '' : 's'}`}
              {multiPage && report.breakdown.pageAverage != null && (
                <> · pages avg. {report.breakdown.pageAverage}{report.breakdown.siteChecks != null && <>, site checks {report.breakdown.siteChecks}</>}</>
              )}
              {report.pagesSkipped > 0 && <> · {report.pagesSkipped} page(s) couldn't be analyzed</>}
            </p>
          </div>
          <IssueCounts counts={report.counts} />
          {pillar === 'seo' && <KeywordChip keyword={report.keywords} />}
        </div>
      </CardContent>
    </Card>
  );
}

function LowestPages({ pages, jobId, pillar }) {
  const ranked = pages.filter((p) => p.score != null).sort((a, b) => a.score - b.score).slice(0, 6);
  if (ranked.length < 2) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Pages needing the most work <InfoTip text="The lowest-scoring pages for this pillar. Fixing these lifts the site score the most." className="ml-1" /></CardTitle>
        <CardDescription>Lowest {pillarMeta(pillar).label} scores first</CardDescription>
      </CardHeader>
      <CardContent className="space-y-1">
        {ranked.map((page) => (
          <Link
            key={page.pageId}
            to={`/crawls/${jobId}/pages/${page.pageId}?tab=${pillar}`}
            className="flex items-center gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-muted/50"
          >
            <ScoreBadge score={page.score} />
            <span className="min-w-0 flex-1 truncate font-mono text-xs" title={page.url}>{pathOf(page.url)}</span>
            <span className="text-xs text-muted-foreground tabular-nums">{page.counts.total} issues</span>
          </Link>
        ))}
      </CardContent>
    </Card>
  );
}

function TopKeywords({ keywords }) {
  const terms = [...(keywords.topPhrases || []), ...(keywords.topKeywords || [])].slice(0, 14);
  if (!terms.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Top keywords <InfoTip text="The phrases used most across the crawled pages: what search engines will think the site is about." className="ml-1" /></CardTitle>
        <CardDescription>Most frequent phrases and words in the crawled content</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        {terms.map((k) => (
          <span key={k.term} className="inline-flex items-center gap-1.5 rounded-md border bg-muted/40 px-2 py-1 text-xs">
            <span className="font-medium">{k.term}</span>
            <span className="tabular-nums text-muted-foreground">×{k.count}</span>
          </span>
        ))}
      </CardContent>
    </Card>
  );
}

const PURPOSES = [
  ['search', 'AI search & answers', 'Decide whether you can be cited'],
  ['training', 'Model training', 'Optional: blocking these is a policy choice'],
];

/** Which AI crawlers robots.txt lets in, plus llms.txt (GEO site checks). */
function AiAccessCard({ aiCrawlers, llmsTxt }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Bot className="size-4 text-muted-foreground" /> AI crawler access
          <InfoTip text="Whether robots.txt lets AI crawlers (GPTBot, PerplexityBot, Google-Extended…) read the site. A blocked crawler cannot cite you." />
        </CardTitle>
        <CardDescription>
          {aiCrawlers
            ? aiCrawlers.checked
              ? `${aiCrawlers.bots.length - aiCrawlers.blocked.length} of ${aiCrawlers.bots.length} AI crawlers allowed by robots.txt`
              : 'No robots.txt rules, so every AI crawler is allowed'
            : 'Not checked for this crawl; run it again to check AI crawler access.'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {aiCrawlers && (
          <div className="grid gap-4 sm:grid-cols-2">
            {PURPOSES.map(([purpose, label, hint]) => (
              <div key={purpose} className="min-w-0">
                <p className="text-xs font-medium">{label}</p>
                <p className="text-[11px] text-muted-foreground">{hint}</p>
                <div className="mt-1 divide-y">
                  {aiCrawlers.bots
                    .filter((bot) => bot.purpose === purpose)
                    .map((bot) => (
                      <CheckRow
                        key={bot.agent}
                        state={bot.allowed ? 'pass' : purpose === 'search' ? 'fail' : 'warn'}
                        label={<span className="font-mono text-xs">{bot.agent}</span>}
                        detail={bot.owner}
                      />
                    ))}
                </div>
              </div>
            ))}
          </div>
        )}
        {llmsTxt && (
          <div className="rounded-lg border bg-muted/30 px-3">
            <CheckRow
              state={llmsTxt.exists ? 'pass' : 'warn'}
              label="llms.txt"
              detail={llmsTxt.exists ? `${llmsTxt.linkCount} links` : 'Not found'}
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Full site-level report for one pillar of a crawl (the GET /api/analysis/:jobId/:pillar shape). */
export function PillarReport({ pillar, report, jobId }) {
  if (!report || report.error) return <MissingAnalysis pillar={pillar} report={report} />;

  const multiPage = report.pages.length > 1;
  let aside = multiPage ? <LowestPages pages={report.pages} jobId={jobId} pillar={pillar} /> : null;
  if (pillar === 'seo' && !multiPage) aside = <TopKeywords keywords={report.keywords} />;
  if (pillar === 'geo') aside = <AiAccessCard aiCrawlers={report.aiCrawlers} llmsTxt={report.llmsTxt} />;

  return (
    <div className="space-y-6">
      <div className={cn('grid gap-6', aside && 'xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]')}>
        <ScoreCard report={report} pillar={pillar} />
        {aside}
      </div>
      <IssueList issues={report.issues} jobId={jobId} />
      <PassedChecks passed={report.passed} />
      {pillar === 'seo' && multiPage && <TopKeywords keywords={report.keywords} />}
      {pillar === 'geo' && multiPage && <LowestPages pages={report.pages} jobId={jobId} pillar={pillar} />}
    </div>
  );
}
