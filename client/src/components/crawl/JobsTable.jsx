import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DataTable, LinkRow, RowLink, ScoreCell, StateDot, Td, Th } from '@/components/shell';
import { duration, formatNumber, hostnameOf, timeAgo } from '@/lib/format';

/**
 * Crawl list, in the dense idiom: one row per crawl, numbers right-aligned and tabular so a column
 * of scores scans vertically. The previous version wrapped each score in a badge and each mode in an
 * icon tile, which is a lot of chrome around six characters of data.
 */

const STATUS_TONE = {
  completed: 'success',
  running: 'info',
  queued: 'neutral',
  cancelled: 'warning',
  failed: 'danger',
};

/** Site checks as three letters, coloured. Missing is the finding, so it has to read at a glance. */
function Checks({ siteChecks }) {
  if (!siteChecks) return <span className="text-muted-foreground/50">—</span>;
  const items = [
    ['S', 'HTTPS', siteChecks.https],
    ['R', 'robots.txt', siteChecks.robots],
    ['M', 'sitemap.xml', siteChecks.sitemap],
  ];
  return (
    <span className="flex items-center gap-1">
      {items.map(([letter, label, ok]) => (
        <span
          key={label}
          title={`${label}: ${ok == null ? 'not checked' : ok ? 'present' : 'missing'}`}
          className={
            ok == null
              ? 'flex size-4 items-center justify-center rounded text-[10px] font-medium text-muted-foreground/50'
              : ok
                ? 'flex size-4 items-center justify-center rounded bg-emerald-500/10 text-[10px] font-medium text-emerald-600 dark:text-emerald-400'
                : 'flex size-4 items-center justify-center rounded bg-red-500/10 text-[10px] font-medium text-red-600 dark:text-red-400'
          }
        >
          {letter}
        </span>
      ))}
    </span>
  );
}

export function JobsTable({ jobs, compact = false, onDelete }) {
  return (
    <DataTable>
      <thead>
        <tr>
          <Th>Website</Th>
          <Th>Status</Th>
          <Th numeric>Pages</Th>
          <Th numeric>SEO</Th>
          <Th numeric>AEO</Th>
          <Th numeric>GEO</Th>
          {!compact && <Th>Checks</Th>}
          {!compact && <Th numeric>Duration</Th>}
          <Th numeric>Started</Th>
          {onDelete && <Th className="w-8" />}
        </tr>
      </thead>
      <tbody>
        {jobs.map((job) => (
          <LinkRow key={job.id} to={`/crawls/${job.id}`}>
            <Td className="max-w-[260px]">
              <RowLink>
                <div className="flex items-center gap-1.5">
                  <span className="truncate font-medium">{hostnameOf(job.url)}</span>
                  {/* A competitor crawl is a site_id-less job. Unlabelled, its scores read as ours. */}
                  {job.owner?.kind === 'competitor' && (
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                      competitor
                    </span>
                  )}
                  {job.owner?.kind === 'adhoc' && (
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                      one-off
                    </span>
                  )}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {job.owner?.kind === 'site' && job.owner.name ? `${job.owner.name} · ` : ''}
                  {job.options.mode === 'site' ? 'Full site' : 'Single page'}
                  {job.options.render && ' · JS'}
                  {job.options.targetKeyword && ` · "${job.options.targetKeyword}"`}
                </div>
              </RowLink>
            </Td>
            <Td>
              <StateDot tone={STATUS_TONE[job.status] ?? 'neutral'}>{job.status}</StateDot>
            </Td>
            <Td numeric className="text-muted-foreground">
              {formatNumber(job.pagesCrawled)}
            </Td>
            <Td numeric>
              <ScoreCell score={job.analysis?.seo?.score} />
            </Td>
            <Td numeric>
              <ScoreCell score={job.analysis?.aeo?.score} />
            </Td>
            <Td numeric>
              <ScoreCell score={job.analysis?.geo?.score} />
            </Td>
            {!compact && (
              <Td>
                <Checks siteChecks={job.siteChecks} />
              </Td>
            )}
            {!compact && (
              <Td numeric className="text-muted-foreground">
                {duration(job.startedAt, job.finishedAt)}
              </Td>
            )}
            <Td numeric className="whitespace-nowrap text-muted-foreground">
              {timeAgo(job.createdAt)}
            </Td>
            {onDelete && (
              <Td>
                <Button
                  variant="ghost"
                  size="icon"
                  className="relative z-10 size-6"
                  aria-label="Delete crawl"
                  needs="write"
                  onClick={(event) => {
                    event.stopPropagation();
                    event.preventDefault();
                    onDelete(job);
                  }}
                >
                  <Trash2 className="size-3.5 text-muted-foreground" />
                </Button>
              </Td>
            )}
          </LinkRow>
        ))}
      </tbody>
    </DataTable>
  );
}
