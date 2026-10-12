import { useMemo, useState } from 'react';
import { InfoTip } from '@/components/InfoTip';
import { DataTable, Panel, PanelHeader, Td, Th } from '@/components/shell';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { CopyButton } from './ToolkitResults';
import { Pager, rangeLabel } from './TrackerKit';

/** Keyword Mapper (M10): measured keywords with where to use them, and hashtag sets per platform. */

const PAGE_SIZE = 15;
const SOURCE = {
  search: ['Google search', 'bg-primary/10 text-primary', 'You already appear in Google for this search (Search Console).'],
  gap: ['Competitors win', 'bg-amber-500/10 text-amber-700 dark:text-amber-300', 'A search competitors are found for and you are not.'],
  'ai-question': ['AI question', 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300', 'A question people ask AI assistants where you are not cited yet.'],
};

export function KeywordMapResult({ output }) {
  const [source, setSource] = useState('all');
  const [page, setPage] = useState(1);
  const rows = useMemo(() => output.keywords.filter((row) => source === 'all' || row.source === source), [output.keywords, source]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const shown = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  return (
    <div className="space-y-4">
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
          <div className="min-w-0">
            <h2 className="flex items-center gap-1.5 text-[13px] font-semibold">
              {output.keywords.length} keywords your audience uses
              <InfoTip text="Measured, never estimated: Google searches you appear for (impressions and position from Search Console, last 90 days), questions AI assistants are asked where you are not cited, and searches competitors win." />
            </h2>
            <p className="text-xs text-muted-foreground">
              {output.sources?.search ? 'Search Console' : 'No Search Console data'} · {output.sources?.questions ?? 0} AI questions · {output.sources?.gaps ?? 0} competitor gaps
            </p>
          </div>
          <select
            aria-label="Source"
            value={source}
            onChange={(event) => {
              setSource(event.target.value);
              setPage(1);
            }}
            className="h-8 rounded-md border border-input bg-background px-2 text-[13px]"
          >
            <option value="all">Every source</option>
            <option value="search">Google search</option>
            <option value="gap">Competitors win</option>
            <option value="ai-question">AI questions</option>
          </select>
        </div>
        {rows.length ? (
          <DataTable>
            <thead>
              <tr>
                <Th className="min-w-[200px]">Keyword</Th>
                <Th numeric>Impr.</Th>
                <Th numeric>Position</Th>
                <Th className="min-w-[90px]" info="Why people search it: to learn, to compare, to buy, near them, or for help with something they have.">
                  Intent
                </Th>
                <Th className="min-w-[180px]">Use it in</Th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.keyword} className="align-top">
                  <Td>
                    <div className="w-0 min-w-full whitespace-normal [overflow-wrap:anywhere]">
                      <span className="font-medium">{row.keyword}</span>
                      <span title={SOURCE[row.source]?.[2]} className={cn('ml-2 inline-block whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-medium', SOURCE[row.source]?.[1])}>
                        {SOURCE[row.source]?.[0]}
                      </span>
                      {row.page && <div className="truncate text-[11px] text-muted-foreground">{row.page.replace(/^https?:\/\//, '')}</div>}
                    </div>
                  </Td>
                  <Td numeric>{row.impressions != null ? formatNumber(row.impressions) : '—'}</Td>
                  <Td numeric>{row.position ?? '—'}</Td>
                  <Td className="text-xs">{row.intent ?? '—'}</Td>
                  <Td className="text-xs">
                    <div className="w-0 min-w-full whitespace-normal">{row.useIn ?? '—'}</div>
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        ) : (
          <p className="px-4 py-6 text-center text-xs text-muted-foreground">No measured keywords yet. Connect Search Console, track a few AI questions, or crawl competitors.</p>
        )}
        {rows.length > PAGE_SIZE && <div className="px-4 pt-2 text-right text-xs text-muted-foreground">{rangeLabel(page, PAGE_SIZE, rows.length)}</div>}
        <Pager page={page} pages={pages} onPage={setPage} />
      </Panel>

      {output.hashtags.length > 0 && (
        <div className="grid gap-3 lg:grid-cols-2">
          {output.hashtags.map((set) => (
            <Panel key={set.platform}>
              <PanelHeader
                title={`${set.label} hashtags`}
                description={set.range ? `${set.tags.length} of ${set.range[0]}–${set.range[1]} recommended` : `${set.tags.length} tags`}
                actions={<CopyButton text={set.tags.join(' ')} />}
              />
              <p className="p-4 text-[13px] leading-relaxed">{set.tags.join(' ')}</p>
            </Panel>
          ))}
        </div>
      )}
      {output.youtubeTitle && (
        <Panel>
          <PanelHeader title="YouTube title formula" actions={<CopyButton text={output.youtubeTitle} />} />
          <p className="p-4 text-[13px]">{output.youtubeTitle}</p>
        </Panel>
      )}
    </div>
  );
}
