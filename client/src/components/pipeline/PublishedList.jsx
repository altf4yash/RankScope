import { Link } from 'react-router-dom';
import { Download, ExternalLink, Globe, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DataTable, Metric, MetricRow, Panel, PanelHeader, StateDot, Td, Th } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { LiveStatus } from './LiveStatus';

/**
 * Everything ever published for a site, and whether the website is really serving it.
 *
 * The two columns that matter sit side by side on purpose: "Published" is what we told the site,
 * "On the website" is what the site actually shows. When they disagree, that row needs a person.
 */

const PROBLEMS = new Set(['mismatch', 'missing', 'still_live', 'error']);

export function PublishedList({ data, siteId, busy, onCheckAll, onCheck }) {
  if (!data?.publications?.length) {
    return (
      <Panel>
        <div className="p-8">
          <EmptyState
            icon={Globe}
            title="Nothing published yet"
            description="Approve a draft and publish it; it appears here with whether the website is showing it."
          />
        </div>
      </Panel>
    );
  }

  const live = data.publications.filter((row) => row.status === 'live');
  const attention = data.publications.filter((row) => PROBLEMS.has(row.liveCheck?.status)).length;
  const unchecked = data.publications.filter((row) => !row.liveCheck).length;

  return (
    <>
      <MetricRow>
        <Metric label="Published" value={live.length} hint="served by the content API" />
        <Metric
          info="Articles the app opened on the live site and found as published."
          label="On the website"
          value={data.onWebsite ?? 0}
          tone={data.onWebsite === live.length ? 'text-emerald-600 dark:text-emerald-400' : undefined}
          hint="confirmed on the real page"
        />
        <Metric
          info="Articles missing from the site, different from what was approved, or still live after a withdrawal."
          label="Need attention"
          value={attention}
          tone={attention ? 'text-amber-600 dark:text-amber-400' : undefined}
          hint="not showing, or withdrawn but still served"
        />
        <Metric info="Published articles not yet opened on the live site. The daily check does this." label="Not checked" value={unchecked} hint="checked daily, or press Check all" />
      </MetricRow>

      <Panel>
        <PanelHeader
          info="Every article handed to the website, and whether it is really there."
          title="Published articles"
          description="Checked after every publish, once a day, and on demand"
          actions={
            <Button size="sm" variant="outline" className="h-7 text-[13px]" needs="write" disabled={busy === 'check:all'} onClick={onCheckAll}>
              {busy === 'check:all' ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
              Check all
            </Button>
          }
        />
        <DataTable>
          <thead>
            <tr>
              <Th className="min-w-[260px]">Article</Th>
              <Th>Published</Th>
              <Th className="min-w-[150px]">On the website</Th>
              <Th className="w-24" />
            </tr>
          </thead>
          <tbody>
            {data.publications.map((row) => (
              <tr key={row.id} className="transition-colors hover:bg-muted/40">
                <Td className="align-top">
                  <div className="w-0 min-w-full">
                    {row.draftId ? (
                      <Link to={`/pipeline/${siteId}/drafts/${row.draftId}`} className="font-medium hover:underline">
                        {row.title ?? row.slug}
                      </Link>
                    ) : (
                      <span className="font-medium">{row.title ?? row.slug}</span>
                    )}
                    <a
                      href={row.url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-1 truncate text-xs text-muted-foreground hover:text-primary"
                    >
                      <span className="truncate">{row.url}</span>
                      <ExternalLink className="size-3 shrink-0" />
                    </a>
                  </div>
                </Td>
                <Td className="align-top">
                  <StateDot tone={row.status === 'live' ? 'success' : 'neutral'}>
                    <span className="text-xs">{row.status === 'live' ? 'Published' : 'Withdrawn'}</span>
                  </StateDot>
                  <div className="whitespace-nowrap text-[11px] text-muted-foreground">{timeAgo(row.updatedAt)}</div>
                </Td>
                <Td className="align-top">
                  <LiveStatus check={row.liveCheck} />
                  {row.liveCheck?.checkedAt && (
                    <div className="whitespace-nowrap text-[11px] text-muted-foreground">
                      checked {timeAgo(row.liveCheck.checkedAt)}
                    </div>
                  )}
                </Td>
                <Td className="align-top">
                  <div className="flex justify-end">
                    {/* The article as a file: for a site published by hand, or anyone who wants a copy */}
                    {['md', 'json'].map((format) => (
                      <Button key={format} asChild size="sm" variant="ghost" className="h-7 px-1.5 text-xs text-muted-foreground" title={format === 'md' ? 'Download as Markdown with front matter' : 'Download as JSON (what the content API serves)'}>
                        <a href={api.publicationDownloadUrl(siteId, row.id, format)} download>
                          <Download className="size-3.5" />.{format}
                        </a>
                      </Button>
                    ))}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 text-xs text-muted-foreground"
                      needs="write"
                      disabled={busy === `check:${row.id}` || busy === 'check:all'}
                      onClick={() => onCheck(row)}
                      title="Fetch the page now and see whether it shows this article"
                    >
                      {busy === `check:${row.id}` ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
                      Check
                    </Button>
                  </div>
                </Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </Panel>
    </>
  );
}
