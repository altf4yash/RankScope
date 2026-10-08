import { useState } from 'react';
import { AlertTriangle, Bot, CheckCircle2, Cpu, Info, Rocket, Sparkles, Target } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/shared';
import { pillarMeta } from '@/lib/pillars';
import { cn } from '@/lib/utils';

/**
 * The AI agent's report: executive summary, quick wins and strategic tasks.
 * Renders identically whether `source` is 'ai' or 'fallback' — the badge is the only difference.
 */

const IMPACT_TONE = {
  high: 'bg-red-500/10 text-red-700 ring-red-600/20 dark:text-red-400',
  medium: 'bg-amber-500/10 text-amber-700 ring-amber-600/20 dark:text-amber-400',
  low: 'bg-muted text-muted-foreground ring-border',
};

const EFFORT_TONE = {
  low: 'bg-emerald-500/10 text-emerald-700 ring-emerald-600/20 dark:text-emerald-400',
  medium: 'bg-muted text-muted-foreground ring-border',
  high: 'bg-muted text-muted-foreground ring-border',
};

const Pill = ({ children, className }) => (
  <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset', className)}>{children}</span>
);

function RecommendationCard({ rec, index }) {
  const meta = pillarMeta(rec.pillar);
  return (
    <li className="rounded-xl border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h4 className="flex min-w-0 items-baseline gap-2 text-sm font-semibold">
          <span className="text-muted-foreground tabular-nums">{index + 1}.</span>
          <span className="min-w-0">{rec.title}</span>
        </h4>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {meta && <Pill className="bg-primary/10 text-primary ring-primary/20">{meta.label}</Pill>}
          <Pill className={IMPACT_TONE[rec.impact]}>{rec.impact} impact</Pill>
          <Pill className={EFFORT_TONE[rec.effort]}>{rec.effort} effort</Pill>
        </div>
      </div>

      <dl className="mt-3 space-y-2 text-sm">
        <div>
          <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Why it matters</dt>
          <dd className="mt-0.5 text-muted-foreground">{rec.why}</dd>
        </div>
        <div>
          <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">How to fix it</dt>
          <dd className="mt-0.5">{rec.how}</dd>
        </div>
      </dl>

      {rec.rationale && (
        <p className="mt-3 border-t pt-2 text-xs italic text-muted-foreground">{rec.rationale}</p>
      )}
    </li>
  );
}

function RecommendationList({ icon: Icon, title, description, items, tone }) {
  if (!items?.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Icon className={cn('size-4', tone)} />
          {title}
          <Badge variant="secondary" className="ml-1 tabular-nums">
            {items.length}
          </Badge>
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="space-y-3">
          {items.map((rec, index) => (
            <RecommendationCard key={rec.ruleId ?? `${rec.title}-${index}`} rec={rec} index={index} />
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

/** Where the report came from, so nobody mistakes a templated fallback for model output. */
function SourceBadge({ insights }) {
  if (insights.source === 'ai') {
    return (
      <Badge variant="secondary" className="gap-1">
        <Sparkles className="size-3" />
        {insights.model ?? 'AI'}
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="gap-1">
      <Cpu className="size-3" />
      Rule-based fallback
    </Badge>
  );
}

export function AiInsightsSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-36 rounded-xl" />
      <Skeleton className="h-64 rounded-xl" />
    </div>
  );
}

/**
 * @param {object|null} insights the `/api/ai/insights/:jobId` payload
 * @param {boolean} loading      a generate/regenerate request is in flight
 * @param {string|null} error    request failure to show instead of the report
 * @param {function} onGenerate  called with `{ refresh }` by the generate and regenerate buttons
 */
export function AiInsights({ insights, loading, error, onGenerate }) {
  const [expanded, setExpanded] = useState(false);

  if (loading && !insights) {
    return (
      <div className="space-y-3">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Bot className="size-4 animate-pulse text-primary" />
          The agents are reading the audit — this usually takes 10–30 seconds.
        </p>
        <AiInsightsSkeleton />
      </div>
    );
  }

  if (error && !insights) {
    return (
      <Alert variant="destructive">
        <AlertTriangle />
        <AlertTitle>Could not generate insights</AlertTitle>
        <AlertDescription>
          {error}
          <Button size="sm" variant="outline" className="mt-2" needs="write" onClick={() => onGenerate({ refresh: true })}>
            Try again
          </Button>
        </AlertDescription>
      </Alert>
    );
  }

  if (!insights) {
    return (
      <EmptyState
        icon={Bot}
        title="No AI insights yet"
        description="Run the AI agents over this audit to get an executive summary, prioritized recommendations, and a split between quick wins and strategic work."
        action={
          <Button needs="write" onClick={() => onGenerate({ refresh: false })} disabled={loading}>
            <Sparkles /> Generate insights
          </Button>
        }
      />
    );
  }

  const { summary, headline, quickWins = [], strategic = [], recommendations = [], warnings } = insights;

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <CardTitle className="flex items-center gap-2">
                <Bot className="size-4 text-primary" />
                Executive summary
              </CardTitle>
              {headline && <CardDescription className="mt-1 font-medium text-foreground">{headline}</CardDescription>}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <SourceBadge insights={insights} />
              <Button size="sm" variant="outline" needs="write" onClick={() => onGenerate({ refresh: true })} disabled={loading}>
                {loading ? 'Regenerating…' : 'Regenerate'}
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm leading-relaxed text-muted-foreground">{summary}</p>
          <div className="flex flex-wrap gap-4 border-t pt-3 text-xs text-muted-foreground tabular-nums">
            <span>{recommendations.length} recommendations</span>
            <span>{quickWins.length} quick wins</span>
            {insights.usage?.total > 0 && <span>{insights.usage.total.toLocaleString()} tokens</span>}
            {insights.usage?.costUsd > 0 && <span>${insights.usage.costUsd.toFixed(4)}</span>}
            {insights.durationMs > 0 && <span>{(insights.durationMs / 1000).toFixed(1)}s</span>}
          </div>
        </CardContent>
      </Card>

      {insights.source === 'fallback' && (
        <Alert>
          <Info />
          <AlertTitle>Generated without an AI model</AlertTitle>
          <AlertDescription>
            {insights.reason
              ? `These recommendations come straight from the rule engine because the AI call did not succeed: ${insights.reason}`
              : 'These recommendations come straight from the rule engine. Add an AI API key in Settings → AI for the AI-written version.'}
          </AlertDescription>
        </Alert>
      )}

      {/* On the fallback path the alert above already says everything failed, so this would just repeat it */}
      {insights.source === 'ai' && warnings?.length > 0 && (
        <Alert>
          <AlertTriangle />
          <AlertTitle>Part of this report is rule-based</AlertTitle>
          <AlertDescription>
            <button type="button" className="underline underline-offset-2" onClick={() => setExpanded((v) => !v)}>
              {expanded ? 'Hide details' : `${warnings.length} agent${warnings.length === 1 ? '' : 's'} failed — show details`}
            </button>
            {expanded && (
              <ul className="mt-2 list-inside list-disc space-y-1 text-xs">
                {warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            )}
          </AlertDescription>
        </Alert>
      )}

      <RecommendationList
        icon={Rocket}
        tone="text-emerald-600"
        title="Quick wins"
        description="High payoff for the effort — shippable this week without writing new content."
        items={quickWins}
      />

      <RecommendationList
        icon={Target}
        tone="text-primary"
        title="Strategic tasks"
        description="Worth doing, but they need planning, new content or another team."
        items={strategic}
      />

      {!quickWins.length && !strategic.length && (
        <EmptyState icon={CheckCircle2} title="Nothing to fix" description="The audit found no issues worth acting on." />
      )}
    </div>
  );
}
