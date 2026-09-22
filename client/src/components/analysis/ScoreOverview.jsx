import { Card, CardContent } from '@/components/ui/card';
import { ScoreBadge, ScoreRing } from '@/components/analysis/ScoreRing';
import { PILLARS } from '@/lib/pillars';
import { cn } from '@/lib/utils';

/**
 * Overall score next to the SEO / AEO / GEO scores. `analysis` is the job's analysis
 * ({ seo, aeo, geo, overall }); clicking a pillar calls onSelect(key).
 */
export function ScoreOverview({ analysis, selected, onSelect }) {
  const overall = analysis?.overall;
  return (
    <Card>
      <CardContent className="grid gap-4 p-4 sm:p-5 lg:grid-cols-[auto_minmax(0,1fr)] lg:items-center lg:gap-6">
        <div className="flex items-center gap-4 lg:border-r lg:pr-6">
          <ScoreRing score={overall?.score} grade={overall?.grade} size={104} label="Overall score" />
          <div className="min-w-0">
            <h3 className="text-base font-semibold">Overall score</h3>
            <p className="text-sm text-muted-foreground">Average of SEO, AEO and GEO</p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {PILLARS.map(({ key, label, name, icon: Icon }) => {
            const result = analysis?.[key];
            const active = selected === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => onSelect?.(key)}
                aria-pressed={active}
                className={cn(
                  'flex items-center gap-3 rounded-xl border p-3 text-left transition-colors hover:bg-muted/40',
                  active && 'border-primary/40 bg-primary/5 hover:bg-primary/5',
                )}
              >
                <ScoreRing score={result?.error ? null : result?.score} grade={result?.grade} size={64} label={`${label} score`} />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-sm font-semibold">
                    <Icon className="size-3.5 text-muted-foreground" /> {label}
                  </div>
                  <p className="text-xs leading-snug text-muted-foreground">{name}</p>
                  {result?.counts && (
                    <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
                      {result.counts.total} issue{result.counts.total === 1 ? '' : 's'}
                      {result.counts.high > 0 && <span className="text-red-600"> · {result.counts.high} high</span>}
                    </p>
                  )}
                  {!result && <p className="mt-0.5 text-xs text-muted-foreground">Not analyzed</p>}
                  {result?.error && <p className="mt-0.5 text-xs text-red-600">Failed</p>}
                </div>
              </button>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

/** Three compact SEO / AEO / GEO badges for tables. `scores` = { seo, aeo, geo } numbers. */
export function ScoreTrio({ scores }) {
  return (
    <span className="inline-flex items-center gap-1">
      {PILLARS.map(({ key, label }) => (
        <span key={key} title={`${label} score`} className="inline-flex flex-col items-center">
          <span className="text-[9px] font-medium uppercase leading-none text-muted-foreground">{label}</span>
          <ScoreBadge score={scores?.[key]} className="mt-0.5 min-w-8 px-1 py-0 text-[11px]" />
        </span>
      ))}
    </span>
  );
}
