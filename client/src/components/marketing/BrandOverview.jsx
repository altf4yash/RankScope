import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ChevronDown, Circle } from 'lucide-react';
import { Progress } from '@/components/ui/progress';
import { Panel, PanelHeader, ScoreCell } from '@/components/shell';
import { Skeleton } from '@/components/ui/skeleton';
import { formatNumber, timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * What the marketing agents know about this business, and how much of it they can rely on.
 *
 * The evidence half is not entered here: it is the audit, Search Console, AI visibility and the gap
 * queue the platform already holds, joined to the brand. Showing it on the Brand screen makes the
 * point that the marketing agent plans from the same data as everything else.
 */

export function CompletenessPanel({ completeness, onJump }) {
  return (
    <Panel>
      <div className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-[13px] font-semibold">Brand completeness</div>
            <div className="text-xs text-muted-foreground">
              {completeness.done} of {completeness.total} — the more the agents know, the less a reviewer has to fix
            </div>
          </div>
          <div className="text-xl font-semibold tabular-nums">{completeness.score}%</div>
        </div>
        <Progress value={completeness.score} className="h-1.5" />
        <div className="flex flex-wrap gap-1.5">
          {completeness.sections.map((section) => {
            // Facts are the one thing only a person can supply: missing, the chip is red so it is seen first
            const urgent = section.id === 'facts' && !section.done;
            return (
              <button
                key={section.id}
                type="button"
                title={section.hint}
                onClick={() => onJump?.(section.id)}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors hover:bg-muted/60',
                  section.done ? 'text-foreground' : 'text-muted-foreground',
                  urgent && 'border-red-500/60 bg-red-500/10 font-medium text-red-700 hover:bg-red-500/15 dark:text-red-300',
                )}
              >
                {section.done ? (
                  <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                ) : urgent ? (
                  <AlertTriangle className="size-3.5" />
                ) : (
                  <Circle className="size-3.5" />
                )}
                {section.label}
              </button>
            );
          })}
        </div>
      </div>
    </Panel>
  );
}

function Source({ title, link, section, children }) {
  return (
    <Panel>
      <PanelHeader
        title={title}
        actions={
          link && (
            <Link to={link} className="text-xs text-primary hover:underline">
              Open
            </Link>
          )
        }
      />
      <div className="space-y-2 p-4 text-[13px]">
        {section?.available === false ? <p className="text-muted-foreground">{section.reason}</p> : children}
      </div>
    </Panel>
  );
}

export function BrandOverview({ context, siteId }) {
  const [showDigest, setShowDigest] = useState(false);
  if (!context) return <Skeleton className="h-64 rounded-lg" />;
  const { audit, search, visibility, gaps } = context.context;
  const competitors = context.context.brand.competitors;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Source title="Site audit" link={`/sites/${siteId}`} section={audit}>
          {audit?.available && (
            <>
              <div className="grid grid-cols-4 gap-2">
                {['overall', 'seo', 'aeo', 'geo'].map((key) => (
                  <div key={key}>
                    <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{key}</div>
                    <ScoreCell score={audit.scores[key]} className="text-lg" />
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Last crawl {timeAgo(audit.crawledAt)}
                {audit.pages != null ? `, ${audit.pages} pages` : ''}
              </p>
            </>
          )}
        </Source>

        <Source title="What people search" link={`/search/${siteId}`} section={search}>
          {search?.available && (
            <>
              <p className="text-xs text-muted-foreground">
                Last 28 days: {formatNumber(search.totals?.impressions ?? 0)} impressions, {formatNumber(search.totals?.clicks ?? 0)} clicks
              </p>
              {search.topNonBrandQueries.length ? (
                <ul className="space-y-1">
                  {search.topNonBrandQueries.slice(0, 6).map((query) => (
                    <li key={query.query} className="flex justify-between gap-3">
                      <span className="truncate">{query.query}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        {query.impressions} · #{query.position ?? '—'}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-muted-foreground">No non-brand searches yet.</p>
              )}
            </>
          )}
        </Source>

        <Source title="AI answers" link={`/visibility/${siteId}`} section={visibility}>
          {visibility?.available && (
            <>
              <p>
                Cited for <strong>{visibility.citedFor}</strong> of {visibility.questions} tracked questions
              </p>
              {visibility.leaders.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Cited instead: {visibility.leaders.map((leader) => leader.domain).join(', ')}
                </p>
              )}
            </>
          )}
        </Source>

        <Source title="Content gaps" link={`/competitors/${siteId}`} section={gaps}>
          {gaps?.available && (
            <ul className="space-y-1">
              {gaps.top.slice(0, 5).map((gap) => (
                <li key={`${gap.kind}:${gap.title}`} className="flex justify-between gap-3">
                  <span className="truncate">{gap.title}</span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{gap.priority}</span>
                </li>
              ))}
            </ul>
          )}
        </Source>
      </div>

      <Source title="Competitors" link={`/competitors/${siteId}`}>
        {competitors.length ? (
          <p>{competitors.map((competitor) => competitor.domain).join(', ')}</p>
        ) : (
          <p className="text-muted-foreground">None tracked yet. Competitors are managed on the Competitors screen, not entered here.</p>
        )}
      </Source>

      <Panel>
        <button
          type="button"
          onClick={() => setShowDigest((value) => !value)}
          className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left"
        >
          <span>
            <span className="block text-[13px] font-semibold">What the agents are told</span>
            <span className="block text-xs text-muted-foreground">
              The exact brand briefing every marketing agent receives — {formatNumber(context.digestChars)} characters
            </span>
          </span>
          <ChevronDown className={cn('size-4 shrink-0 transition-transform', showDigest && 'rotate-180')} />
        </button>
        {showDigest && (
          <pre className="max-h-[480px] overflow-auto whitespace-pre-wrap border-t bg-muted/30 p-4 text-xs leading-relaxed">
            {context.digest}
          </pre>
        )}
      </Panel>
    </div>
  );
}
