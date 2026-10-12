import { ExternalLink, Loader2, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Panel, PanelHeader, ScoreCell } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { FocusDot } from '@/components/pipeline/FocusBar';
import { formatNumber } from '@/lib/format';

/**
 * What the agent would write next, shown before anyone spends a model call on it.
 *
 * The evidence is the point of this card. "Write about pet insurance" is a suggestion; "you sit at
 * position 14 for this with 2,400 impressions and Perplexity cites Policybazaar instead" is a reason,
 * and it is the same block the generator is briefed with.
 */

const KIND_LABEL = { page: 'Missing page', topic: 'Missing topic', query: 'Lost question' };

function Evidence({ label, value, hint }) {
  if (value == null || value === '') return null;
  return (
    <div className="min-w-0">
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="mt-0.5 truncate text-[13px] font-medium">{value}</div>
      {hint && <div className="truncate text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

export function NextUpCard({ nextUp, busy, onWrite }) {
  const item = nextUp?.next;

  if (!item) {
    return (
      <Panel>
        <div className="p-8">
          <EmptyState
            icon={Sparkles}
            title={nextUp?.queueSize ? 'Every gap already has a draft' : 'Nothing to write yet'}
            description={
              nextUp?.queueSize
                ? 'Review or reject what is in the queue and the agent will pick the next gap.'
                : 'The agent picks its topic from the competitor gap queue. Discover competitors and crawl at least two of them first.'
            }
          />
        </div>
      </Panel>
    );
  }

  const { brief } = item;
  const evidence = brief.evidence ?? {};

  return (
    <Panel>
      <PanelHeader
        info="The top gap in the queue, and the evidence for it. Draft it now, or let the scheduled task do it."
        title="What the agent would write next"
        description="Chosen from the gap queue by priority, not by guess"
        actions={
          <Button size="sm" needs="write" onClick={() => onWrite(null)} disabled={busy}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />}
            Write it
          </Button>
        }
      />

      <div className="space-y-4 p-4">
        <div className="flex items-start gap-3">
          <ScoreCell score={item.priority} className="text-2xl" />
          <div className="min-w-0">
            <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
              {KIND_LABEL[item.kind]} · will be written as a {brief.format === 'page' ? `${brief.pageType} page` : brief.format}
            </div>
            <h3 className="truncate text-[15px] font-semibold">{item.title}</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">{(item.reasons ?? []).join(' · ')}</p>
          </div>
        </div>

        <div className="grid gap-4 rounded-md bg-muted/40 p-3 sm:grid-cols-2 lg:grid-cols-4">
          <Evidence
            label="Target query"
            value={evidence.targetQuery ?? evidence.topic ?? evidence.pageType}
            hint={evidence.category}
          />
          <Evidence
            label="Our position"
            value={evidence.googlePosition == null ? null : `#${Number(evidence.googlePosition).toFixed(0)}`}
            hint={evidence.googleImpressions ? `${formatNumber(evidence.googleImpressions)} impressions` : null}
          />
          <Evidence
            label="Cited instead"
            value={evidence.citedInstead?.length ? evidence.citedInstead.slice(0, 2).join(', ') : null}
            hint={evidence.citedInstead?.length > 2 ? `+${evidence.citedInstead.length - 2} more` : null}
          />
          <Evidence
            label="Status"
            value={evidence.nearMiss ? 'Read, not quoted' : evidence.coverage != null ? `${Math.round(evidence.coverage * 100)}% of competitors` : null}
            hint={evidence.nearMiss ? 'our page is thin, not undiscovered' : null}
          />
        </div>

        {evidence.mustContain && (
          <p className="text-[13px] text-muted-foreground">
            <span className="font-medium text-foreground">Must contain: </span>
            {evidence.mustContain}
          </p>
        )}

        {evidence.competitorPages?.length > 0 && (
          <div className="space-y-1">
            <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Read first</div>
            {evidence.competitorPages.slice(0, 4).map((url) => (
              <a
                key={url}
                href={url}
                target="_blank"
                rel="noreferrer noopener"
                className="flex items-center gap-1 truncate text-xs hover:underline"
              >
                {url}
                <ExternalLink className="size-2.5 shrink-0 text-muted-foreground" />
              </a>
            ))}
          </div>
        )}

        {nextUp.alternatives?.length > 0 && (
          <div>
            <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              Or write one of these
            </div>
            <div className="flex flex-wrap gap-1.5">
              {nextUp.alternatives.slice(0, 6).map((entry, index) => (
                <Button
                  key={`${entry.kind}-${index}`}
                  size="sm"
                  variant="outline"
                  className="h-7 max-w-full text-xs"
                  needs="write"
                  disabled={busy}
                  onClick={() => onWrite(entry.queueIndex)}
                  title={(entry.reasons ?? []).join(' · ')}
                >
                  <FocusDot stance={entry.focus} category={nextUp.focus?.category} />
                  <span className="truncate">{entry.title}</span>
                  <span className="ml-1 shrink-0 tabular-nums text-muted-foreground">{entry.priority}</span>
                </Button>
              ))}
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}
