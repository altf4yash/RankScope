import { useCallback, useEffect, useState } from 'react';
import { Brain, Clock, Loader2, Play, TrendingDown, TrendingUp } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { PlatformBadge } from '@/components/marketing/PlanCalendar';
import { Metric, MetricRow, Panel, PanelHeader, StateDot } from '@/components/shell';
import { api } from '@/lib/api';
import { formatNumber, timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The learning loop on Performance (M12): the agent's own target for the coming week, how the posts out
 * did against what it predicted, what it learned about this audience, and what each run changed.
 */

const VERDICT = {
  ahead: { tone: 'success', label: 'Ahead' },
  on_track: { tone: 'info', label: 'On track' },
  behind: { tone: 'danger', label: 'Behind' },
  pending: { tone: 'neutral', label: 'Waiting' },
  unmeasured: { tone: 'neutral', label: 'No numbers' },
};

const CHANGE_LABEL = { time: 'Moved', format: 'New format', topic: 'New topic', recovery: 'Second take' };

const number = (value) => (value == null ? '—' : formatNumber(value));
const percentOf = (actual, predicted) => (!predicted || actual == null ? null : Math.round((100 * actual) / predicted));

export function LearningPanel({ siteId }) {
  const [data, setData] = useState(null);
  const [running, setRunning] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api.marketingLearning(siteId));
    } catch (err) {
      toast.error(err.message);
    }
  }, [siteId]);

  useEffect(() => {
    load();
  }, [load]);

  const run = async () => {
    setRunning(true);
    try {
      const { run: result, learning } = await api.runMarketingLearning(siteId);
      setData(learning);
      toast.success(result.summary);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setRunning(false);
    }
  };

  if (!data) return <Skeleton className="h-64 rounded-lg" />;
  const { target, scoreboard, findings, bestTimes, readiness, posts, runs } = data;
  const accuracy = percentOf(scoreboard.actualViews, scoreboard.predictedViews);

  return (
    <Panel>
      <PanelHeader
        title="The agent’s targets"
        info="Every planned post gets a prediction worked out by code from your own results (your targets until a platform has enough measured posts). Each day the agent checks the posts that are out against theirs, learns which formats, topics and hours work, and changes the posts nobody has approved yet. It runs on its own every day once the brand has channels; turn it off in Settings → Automation → Improve marketing every day."
        description="Predicted from your own results, checked every day, acted on when a post falls behind"
        actions={
          <Button size="sm" variant="outline" className="h-8" needs="write" onClick={run} disabled={running}>
            {running ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />} Run now
          </Button>
        }
      />
      <div className="space-y-4 p-4">
        <MetricRow className="lg:grid-cols-4">
          <Metric
            label="Target, next 7 days"
            info="The sum of what the agent predicts for each post planned in the next seven days."
            value={number(target.views)}
            hint={`views from ${target.posts} post${target.posts === 1 ? '' : 's'} · ${number(target.engagement)} engagements`}
          />
          <Metric
            label="Last 4 weeks"
            info="Views the judged posts got against what was predicted for them (a post judged at day 2 is held to 70% of its week)."
            value={accuracy == null ? '—' : `${accuracy}%`}
            hint={scoreboard.judged ? `${number(scoreboard.actualViews)} of ${number(scoreboard.predictedViews)} predicted views` : 'no post judged yet'}
            tone={accuracy == null ? undefined : accuracy >= 80 ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}
          />
          <Metric label="Ahead / on track" info={null} value={`${scoreboard.ahead} / ${scoreboard.onTrack}`} hint={`${scoreboard.pending} waiting for day 2`} />
          <Metric
            label="Behind"
            info="A post behind at day 2 gets a second take in the format that works best on its platform, if its topic is still worth it."
            value={scoreboard.behind}
            hint="each one acted on"
            tone={scoreboard.behind ? 'text-red-600 dark:text-red-400' : undefined}
          />
        </MetricRow>

        {readiness.note && <p className="text-xs text-muted-foreground">{readiness.note}</p>}

        <div className="grid gap-4 lg:grid-cols-2">
          <section className="min-w-0 space-y-2">
            <h3 className="flex items-center gap-1.5 text-[13px] font-semibold">
              <Brain className="size-3.5 text-primary" /> What works for this audience
            </h3>
            {findings.length ? (
              <ul className="space-y-1.5">
                {findings.map((finding) => (
                  <li key={`${finding.dimension}:${finding.value}`} className="flex min-w-0 items-start gap-2 text-[13px]">
                    {finding.direction === 'up' ? (
                      <TrendingUp className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <TrendingDown className="mt-0.5 size-3.5 shrink-0 text-red-600 dark:text-red-400" />
                    )}
                    <span className="min-w-0 [overflow-wrap:anywhere]">{finding.text}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">
                Nothing yet. A lesson needs at least {readiness.minSample} measured posts sharing a format, topic source or hour, and a difference of 20% or more.
              </p>
            )}
            {Object.keys(bestTimes).length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Clock className="size-3.5 text-muted-foreground" />
                {Object.entries(bestTimes).map(([platform, best]) => (
                  <span key={platform} className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs">
                    <PlatformBadge platform={platform} /> {best.time}
                  </span>
                ))}
              </div>
            )}
          </section>

          <section className="min-w-0 space-y-2">
            <h3 className="text-[13px] font-semibold">What the agent changed</h3>
            {runs.length ? (
              <ul className="space-y-3">
                {runs.slice(0, 5).map((entry) => (
                  <li key={entry.id} className="min-w-0 space-y-1">
                    <div className="text-xs text-muted-foreground">
                      {timeAgo(entry.createdAt)}
                      {entry.costUsd ? ` · $${entry.costUsd.toFixed(3)}` : ''}
                    </div>
                    <p className="text-[13px] [overflow-wrap:anywhere]">{entry.summary}</p>
                    {entry.changes?.length > 0 && (
                      <ul className="space-y-1 border-l pl-3">
                        {entry.changes.map((change, index) => (
                          <li key={index} className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                            <span className="font-medium text-foreground">{CHANGE_LABEL[change.type] ?? change.type}:</span> {change.why}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">The loop has not run yet. It runs on its own once a day; press Run now to run it at once.</p>
            )}
          </section>
        </div>

        {posts.length > 0 && (
          <section className="min-w-0 space-y-2">
            <h3 className="text-[13px] font-semibold">Predicted against actual</h3>
            <ul className="divide-y rounded-md border">
              {posts.map((post) => {
                const verdict = VERDICT[post.verdict] ?? VERDICT.pending;
                const share = percentOf(post.actual?.views, post.predicted?.views);
                return (
                  <li key={post.id} className="grid min-w-0 gap-1 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <PlatformBadge platform={post.platform} />
                        <span className="text-[11px] text-muted-foreground">{post.format}</span>
                        <StateDot tone={verdict.tone}>
                          <span className="text-xs">{verdict.label}</span>
                        </StateDot>
                        {post.acted?.type === 'recovery' && <span className="text-[11px] text-primary">second take planned</span>}
                      </div>
                      <div className="line-clamp-1 text-[13px] font-medium [overflow-wrap:anywhere]">{post.title}</div>
                    </div>
                    <div className={cn('text-xs tabular-nums text-muted-foreground sm:text-right')}>
                      <div>
                        <span className="text-foreground">{number(post.actual?.views)}</span> / {number(post.predicted?.views)} views
                        {share != null && ` · ${share}%`}
                      </div>
                      <div>
                        {post.stage === 'final' ? 'day 7' : post.stage === 'early' ? 'day 2' : 'not judged yet'}
                        {post.basis === 'targets' ? ' · predicted from targets' : ''}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </Panel>
  );
}
