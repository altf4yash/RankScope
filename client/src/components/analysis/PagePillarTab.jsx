import { CheckCircle2, XCircle } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { IssueList, PassedChecks } from '@/components/analysis/IssueList';
import { IssueCounts, KeywordChip, MissingAnalysis } from '@/components/analysis/PillarReport';
import { ScoreRing } from '@/components/analysis/ScoreRing';
import { KeyValue } from '@/components/shared';
import { pillarMeta } from '@/lib/pillars';
import { cn } from '@/lib/utils';
import { InfoTip } from '@/components/InfoTip';

const PLACEMENTS = [
  ['title', 'Title tag'],
  ['h1', 'H1 heading'],
  ['description', 'Meta description'],
  ['firstWords', 'First 100 words'],
  ['h2', 'An H2 subheading'],
  ['url', 'URL slug'],
  ['imageAlt', 'Image alt text'],
];

function KeywordTable({ title, terms }) {
  return (
    <div className="min-w-0">
      <h4 className="mb-2 text-sm font-medium">{title}</h4>
      {terms.length === 0 ? (
        <p className="text-sm text-muted-foreground">Not enough repeated terms.</p>
      ) : (
        <div className="overflow-hidden rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow className="bg-muted/40 hover:bg-muted/40">
                <TableHead className="pl-3">Term</TableHead>
                <TableHead className="text-right">Count</TableHead>
                <TableHead className="pr-3 text-right">Density</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {terms.map((k) => (
                <TableRow key={k.term}>
                  <TableCell className="max-w-[200px] truncate pl-3">{k.term}</TableCell>
                  <TableCell className="text-right tabular-nums">{k.count}</TableCell>
                  <TableCell className="pr-3 text-right tabular-nums text-muted-foreground">{k.density}%</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

function KeywordPlacementCard({ keywords }) {
  const { primary } = keywords;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Primary keyword <InfoTip text="The phrase this page seems to target (your target keyword, or the one detected from its title and H1), and where it appears." className="ml-1" /></CardTitle>
        <CardDescription>
          {primary
            ? `Appears ${primary.count} time(s) · ${primary.density}% of ${keywords.wordCount} words`
            : 'None detected: add a target keyword when starting a crawl to check its placement.'}
        </CardDescription>
      </CardHeader>
      {primary && (
        <CardContent className="space-y-2">
          <KeywordChip keyword={{ primary, source: primary.source }} />
          <ul className="grid gap-x-6 sm:grid-cols-2">
            {PLACEMENTS.map(([key, label]) => {
              const found = primary.placement[key];
              const Icon = found ? CheckCircle2 : XCircle;
              return (
                <li key={key} className="flex items-center gap-2 py-1 text-sm">
                  <Icon className={cn('size-4 shrink-0', found ? 'text-emerald-600' : 'text-muted-foreground/60')} />
                  <span className={found ? '' : 'text-muted-foreground'}>{label}</span>
                </li>
              );
            })}
          </ul>
        </CardContent>
      )}
    </Card>
  );
}

function KeywordTablesCard({ keywords }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Keyword frequency <InfoTip text="The most used words and phrases on the page. The topic should be clear from the top few." className="ml-1" /></CardTitle>
        <CardDescription>Most repeated terms in this page's content (stopwords excluded)</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 md:grid-cols-2">
        <KeywordTable title="Top phrases" terms={keywords.topPhrases} />
        <KeywordTable title="Top words" terms={keywords.topKeywords} />
      </CardContent>
    </Card>
  );
}

const answerTone = (words) => {
  if (words >= 40 && words <= 60) return 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700';
  if (words >= 25 && words <= 90) return 'border-amber-500/20 bg-amber-500/10 text-amber-700';
  return 'border-red-500/20 bg-red-500/10 text-red-700';
};

/** AEO: the question headings and the paragraph an answer engine would lift for each. */
function QuestionsCard({ questions }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Questions answered <InfoTip text="Questions the page asks and answers in its headings. Answer engines lift these as direct answers." className="ml-1" /></CardTitle>
        <CardDescription>
          {questions.length
            ? 'Question headings and the first paragraph below each. Snippet-sized answers are 40–60 words.'
            : 'No headings on this page are phrased as questions.'}
        </CardDescription>
      </CardHeader>
      {questions.length > 0 && (
        <CardContent>
          <ul className="max-h-80 space-y-3 overflow-y-auto pr-1">
            {questions.map((q, index) => (
              <li key={`${index}-${q.text}`} className="rounded-lg border bg-muted/20 p-3">
                <div className="flex items-start gap-2">
                  <span className="mt-0.5 rounded bg-muted px-1 font-mono text-[10px] uppercase text-muted-foreground">{q.tag}</span>
                  <span className="min-w-0 flex-1 text-sm font-medium">{q.text}</span>
                  <span className={cn('shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-medium tabular-nums', q.answer ? answerTone(q.answerWords) : 'bg-muted text-muted-foreground')}>
                    {q.answer ? `${q.answerWords} words` : 'No answer'}
                  </span>
                </div>
                {q.answer && <p className="mt-1.5 line-clamp-3 text-xs text-muted-foreground">{q.answer}</p>}
              </li>
            ))}
          </ul>
        </CardContent>
      )}
    </Card>
  );
}

const chips = (items) =>
  items.length ? (
    <span className="flex flex-wrap gap-1.5">
      {items.map((item) => (
        <span key={item} className="rounded-md border bg-muted/40 px-1.5 py-0.5 text-xs">{item}</span>
      ))}
    </span>
  ) : null;

/** GEO: the trust and citability signals found on the page. */
function SignalsCard({ signals }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Citation signals <InfoTip text="What makes AI trust a page enough to cite it: sources, statistics, an author, dates and clear facts." className="ml-1" /></CardTitle>
        <CardDescription>
          What generative engines look for before citing a page
          {signals.editorial ? ' · treated as an editorial page' : ''}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <dl>
          <KeyValue label="Author" value={signals.author} />
          <KeyValue label="Published" value={signals.published} />
          <KeyValue label="Last modified" value={signals.modified} />
          <KeyValue label="Data points" value={chips(signals.statistics)} />
          <KeyValue label="Authoritative sources" value={chips(signals.authoritativeSources)} />
          <KeyValue label="External sources" value={signals.externalSources || null} />
        </dl>
      </CardContent>
    </Card>
  );
}

/** One pillar's tab on the page detail view: page score, its issues and pillar-specific insight. */
export function PagePillarTab({ pillar, analysis }) {
  if (!analysis) return <MissingAnalysis pillar={pillar} />;
  const meta = pillarMeta(pillar);

  return (
    <div className="space-y-6">
      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardContent className="flex flex-col items-center gap-5 p-6 sm:flex-row">
            <ScoreRing score={analysis.score} grade={analysis.grade} label={`Page ${meta.label} score`} />
            <div className="w-full min-w-0 flex-1 space-y-3">
              <div>
                <h3 className="text-base font-semibold">Page {meta.label} score</h3>
                <p className="text-sm text-muted-foreground">
                  {analysis.counts.total} issue{analysis.counts.total === 1 ? '' : 's'} · {analysis.passed.length} checks passed
                </p>
              </div>
              <IssueCounts counts={analysis.counts} />
            </div>
          </CardContent>
        </Card>
        {pillar === 'seo' && <KeywordPlacementCard keywords={analysis.keywords} />}
        {pillar === 'aeo' && <QuestionsCard questions={analysis.questions || []} />}
        {pillar === 'geo' && analysis.signals && <SignalsCard signals={analysis.signals} />}
      </div>
      <IssueList issues={analysis.issues} emptyMessage={`This page passes every ${meta.label} check.`} />
      <PassedChecks passed={analysis.passed} />
      {pillar === 'seo' && <KeywordTablesCard keywords={analysis.keywords} />}
    </div>
  );
}
