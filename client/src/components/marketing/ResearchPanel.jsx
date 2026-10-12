import { ExternalLink, Telescope } from 'lucide-react';
import { DataTable, Panel, PanelHeader, ScoreCell, Td, Th } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { Skeleton } from '@/components/ui/skeleton';
import { timeAgo } from '@/lib/format';

/**
 * What the research agent found: the ranked opportunities the planner chooses from, the live trends
 * that survived verification (and what was dropped, and why), the seasonal calendar, and anything the
 * brand told it to avoid.
 */

const SOURCE_LABEL = {
  search: 'Search demand',
  striking: 'Nearly ranking',
  visibility: 'AI answers',
  gap: 'Competitor gap',
  performance: 'Published',
  season: 'Calendar',
  trend: 'Trend',
};

function SourceChips({ sources }) {
  return (
    <span className="flex flex-wrap gap-1">
      {sources.map((source) => (
        <span key={source} className="whitespace-nowrap rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
          {SOURCE_LABEL[source] ?? source}
        </span>
      ))}
    </span>
  );
}

const linkClass = 'inline-flex max-w-full items-center gap-1 truncate text-xs text-primary hover:underline';

export function ResearchPanel({ run, runs, onSelectRun, trendsConfigured }) {
  if (!runs.length) {
    return (
      <Panel>
        <div className="p-8">
          <EmptyState
            icon={Telescope}
            title="No research yet"
            description="Run research to rank what to post about, from search demand, AI answers, competitor gaps, the calendar and live trends."
          />
        </div>
      </Panel>
    );
  }
  if (!run) return <Skeleton className="h-96 rounded-lg" />;

  const trends = run.trends ?? {};
  const dropped = Array.isArray(trends.dropped) ? trends.dropped : [];
  const moments = run.signals?.moments ?? [];
  const excluded = run.signals?.excluded ?? [];

  return (
    <div className="space-y-4">
      <Panel>
        <div className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-[13px]">
            <span className="font-medium">{run.opportunityCount} opportunities</span>
            <span className="text-muted-foreground">
              {' '}
              · {timeAgo(run.createdAt)}
              {run.createdBy && ` by ${run.createdBy}`}
              {run.costUsd != null ? ` · $${run.costUsd.toFixed(3)}` : ' · free'}
              {` · market ${run.signals?.market ?? '—'}`}
            </span>
          </div>
          {runs.length > 1 && (
            <select
              aria-label="Research run"
              value={run.id}
              onChange={(event) => onSelectRun(event.target.value)}
              className="h-8 rounded-md border border-input bg-transparent px-2 text-[13px]"
            >
              {runs.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {new Date(entry.createdAt).toLocaleString()} · {entry.opportunityCount} found{entry.includeTrends ? ' · trends' : ''}
                </option>
              ))}
            </select>
          )}
        </div>
      </Panel>

      <Panel>
        <PanelHeader info="Topics ranked from your own data: Search Console near-wins, content gaps, AI questions you lose, and the season. The planner must pick from these." title="Opportunities" description="Ranked by the strength of the evidence and how soon it matters" />
        <DataTable>
          <thead>
            <tr>
              <Th numeric className="w-14">Score</Th>
              <Th className="min-w-[240px]">Opportunity</Th>
              <Th className="min-w-[120px]" info="Where the opportunity came from: Search Console, a content gap, AI visibility, a trend or the calendar.">From</Th>
              <Th className="min-w-[260px]">Why</Th>
            </tr>
          </thead>
          <tbody>
            {run.opportunities.map((opportunity) => (
              <tr key={opportunity.id} className="align-top">
                <Td numeric>
                  <ScoreCell score={opportunity.score} />
                </Td>
                <Td>
                  <div className="w-0 min-w-full">
                    <div className="font-medium">{opportunity.title}</div>
                    {opportunity.timing?.date && (
                      <div className="text-[11px] text-muted-foreground">
                        {opportunity.timing.endDate ? `until ${opportunity.timing.endDate}` : opportunity.timing.date}
                      </div>
                    )}
                  </div>
                </Td>
                <Td>
                  <SourceChips sources={opportunity.sources} />
                  {opportunity.focus === 'on' && <div className="mt-1 text-[11px] text-primary">focus category</div>}
                </Td>
                <Td>
                  <ul className="w-0 min-w-full space-y-0.5 text-xs text-muted-foreground">
                    {opportunity.reasons.slice(0, 3).map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                </Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel>
          <PanelHeader info="Current trends found by Perplexity. Only trends with a source the engine really read are kept." title="Live trends" description="Kept only when a cited source is among the pages the engine read" />
          <div className="space-y-3 p-4 text-[13px]">
            {!trends.available ? (
              <p className="text-muted-foreground">
                {trends.reason ?? 'Not included in this run.'}
                {trendsConfigured && !run.includeTrends && ' Run research with trends to include them.'}
              </p>
            ) : (
              <>
                {!trends.items?.length && !trends.events?.length && <p className="text-muted-foreground">Nothing the search could support.</p>}
                {trends.items?.map((trend) => (
                  <div key={trend.topic} className="min-w-0 space-y-0.5">
                    <div className="font-medium">
                      {trend.topic} <span className="text-xs font-normal text-muted-foreground">· {trend.momentum}</span>
                    </div>
                    {trend.whyNow && <p className="text-xs text-muted-foreground">{trend.whyNow}</p>}
                    {trend.sources.map((source) => (
                      <a key={source.url} href={source.url} target="_blank" rel="noreferrer" className={linkClass}>
                        <span className="truncate">{source.title}</span>
                        <ExternalLink className="size-3 shrink-0" />
                      </a>
                    ))}
                  </div>
                ))}
                {trends.events?.map((event) => (
                  <div key={`${event.name}-${event.date}`} className="min-w-0 space-y-0.5">
                    <div className="font-medium">
                      {event.name} <span className="text-xs font-normal text-muted-foreground">· {event.date}</span>
                    </div>
                    {event.why && <p className="text-xs text-muted-foreground">{event.why}</p>}
                    <a href={event.source.url} target="_blank" rel="noreferrer" className={linkClass}>
                      <span className="truncate">{event.source.title}</span>
                      <ExternalLink className="size-3 shrink-0" />
                    </a>
                  </div>
                ))}
                {dropped.length > 0 && (
                  <div className="border-t pt-2 text-xs text-muted-foreground">
                    <div className="font-medium text-foreground">Dropped as unsupported ({dropped.length})</div>
                    <ul className="list-disc pl-4">
                      {dropped.map((entry, index) => (
                        <li key={`${entry.name}-${index}`}>
                          {entry.name}: {entry.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        </Panel>

        <Panel>
          <PanelHeader info="Fixed-date events and seasons coming up for your market." title="Calendar" description="Dates and seasons that match this business" />
          <div className="space-y-2 p-4 text-[13px]">
            {moments.length ? (
              moments.map((moment) => (
                <div key={moment.id} className="flex justify-between gap-3">
                  <span className="min-w-0">
                    {moment.name}
                    {moment.relevance === 'general' && <span className="text-xs text-muted-foreground"> · general</span>}
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {moment.kind === 'season' ? `until ${moment.endDate}` : moment.date}
                  </span>
                </div>
              ))
            ) : (
              <p className="text-muted-foreground">Nothing in the next eight weeks matches this business.</p>
            )}
            {excluded.length > 0 && (
              <div className="border-t pt-2 text-xs text-muted-foreground">
                <div className="font-medium text-foreground">Left out because the brand avoids them</div>
                <ul className="list-disc pl-4">
                  {excluded.map((entry) => (
                    <li key={`${entry.source}-${entry.title}`}>{entry.title}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}
