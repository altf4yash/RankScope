import { Fragment, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, ExternalLink } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { PositionChart, fillDays } from '@/components/search/SearchCharts';
import { DataTable, Td, Th } from '@/components/shell';
import { api } from '@/lib/api';
import { formatNumber, formatPct, formatPosition, pathOf } from '@/lib/format';

/** Query rows expand in place to a position trend, so reading one never loses your place in the list. */
export function QueryTable({ queries, siteId, showGain = false, gainLabel, showPage = true }) {
  const [open, setOpen] = useState(null);
  const columns = 5 + (showGain ? 1 : 0) + (showPage ? 1 : 0);

  return (
    <DataTable>
      <thead>
        <tr>
          <Th>Query</Th>
          {showPage && <Th className="hidden md:table-cell" info="Your page Google showed for this search.">Page</Th>}
          <Th numeric>Position</Th>
          <Th numeric className="hidden sm:table-cell">Impr.</Th>
          <Th numeric className="hidden sm:table-cell">Clicks</Th>
          <Th numeric className="hidden sm:table-cell">CTR</Th>
          {showGain && <Th numeric>{gainLabel}</Th>}
        </tr>
      </thead>
      <tbody>
        {queries.map((q) => {
          const expanded = open === q.query;
          return (
            <Fragment key={q.query}>
              <tr
                className="cursor-pointer transition-colors hover:bg-muted/40"
                onClick={() => setOpen(expanded ? null : q.query)}
                aria-expanded={expanded}
              >
                <Td className="max-w-[14rem] sm:max-w-[16rem]">
                  <span className="flex items-center gap-1.5">
                    {expanded ? (
                      <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <span className="truncate font-medium">{q.query}</span>
                    {q.brand && (
                      <span className="shrink-0 rounded border px-1 text-[10px] uppercase tracking-wide text-muted-foreground">brand</span>
                    )}
                  </span>
                  {/* Phones drop the numeric columns; the numbers move under the query instead of off-screen */}
                  <span className="mt-0.5 block pl-5 text-xs tabular-nums text-muted-foreground sm:hidden">
                    {formatNumber(q.impressions)} impr. · {formatNumber(q.clicks)} clicks · {formatPct(q.ctr)}
                  </span>
                </Td>
                {showPage && (
                  <Td className="hidden max-w-[16rem] truncate text-muted-foreground md:table-cell">
                    {q.topPage ? pathOf(q.topPage) : '—'}
                    {q.pageCount > 1 && <span className="ml-1 text-xs">+{q.pageCount - 1}</span>}
                  </Td>
                )}
                <Td numeric className={positionTone(q.position)}>
                  {formatPosition(q.position)}
                </Td>
                <Td numeric className="hidden sm:table-cell">
                  {formatNumber(q.impressions)}
                </Td>
                <Td numeric className="hidden sm:table-cell">
                  {formatNumber(q.clicks)}
                </Td>
                <Td numeric className="hidden text-muted-foreground sm:table-cell">
                  {formatPct(q.ctr)}
                </Td>
                {showGain && (
                  <Td numeric className="font-medium text-emerald-600 dark:text-emerald-400">
                    +{formatNumber(q.estimatedGain)}
                  </Td>
                )}
              </tr>
              {expanded && (
                <tr>
                  <td colSpan={columns} className="border-b bg-muted/20 px-3 py-3">
                    <div className="w-0 min-w-full">
                      <QueryTrend siteId={siteId} query={q.query} />
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </DataTable>
  );
}

/** Page one in green, the top of page two in amber, deeper in muted: the three bands that decide effort. */
export function positionTone(position) {
  if (position == null) return 'text-muted-foreground';
  if (position <= 10) return 'text-emerald-600 dark:text-emerald-400';
  if (position <= 20) return 'text-amber-600 dark:text-amber-400';
  return 'text-muted-foreground';
}

function QueryTrend({ siteId, query }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.searchQuery(siteId, query, 90).then(setData).catch((err) => setError(err.message));
  }, [siteId, query]);

  if (error) return <p className="text-xs text-red-600">{error}</p>;
  if (!data) return <Skeleton className="h-36" />;

  if (!data.period) return <p className="text-xs text-muted-foreground">No data for this query yet.</p>;
  // Start where our data starts, not 90 days back: empty days before verification are not zero traffic
  const from = data.coverage.from > data.period.from ? data.coverage.from : data.period.from;
  const days = fillDays(data.daily, from, data.period.to);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div>
        <div className="mb-1 text-xs font-medium text-muted-foreground">Average position per day, last 90 days</div>
        <PositionChart days={days} />
      </div>
      <div>
        <div className="mb-1 text-xs font-medium text-muted-foreground">Pages Google showed for this query</div>
        <ul className="divide-y rounded-md border bg-card text-[13px]">
          {data.pages.map((page) => (
            <li key={page.page} className="flex items-center justify-between gap-3 px-3 py-2">
              <a
                href={page.page}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-w-0 items-center gap-1 truncate hover:underline"
              >
                <span className="truncate">{pathOf(page.page)}</span>
                <ExternalLink className="size-3 shrink-0 text-muted-foreground" />
              </a>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                #{formatPosition(page.position)} · {formatNumber(page.impressions)} impr.
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
