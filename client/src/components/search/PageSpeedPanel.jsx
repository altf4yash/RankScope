import { Link } from 'react-router-dom';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Gauge, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { DataTable, Delta, Panel, PanelHeader, ScoreCell, Sparkline, Td, Th } from '@/components/shell';
import { api } from '@/lib/api';
import { formatMs, formatNumber, pathOf, timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Lighthouse results for the pages people actually see, ordered by Search Console impressions: a slow
 * page nobody lands on can wait; a slow page with every impression cannot.
 */

// Google's Core Web Vitals bounds: good ≤ first, poor > second (mirrors server VITALS)
const VITALS = { lcpMs: [2500, 4000], cls: [0.1, 0.25], tbtMs: [200, 600], fcpMs: [1800, 3000] };
const RATING_TONE = {
  good: 'text-emerald-600 dark:text-emerald-400',
  'needs-improvement': 'text-amber-600 dark:text-amber-400',
  poor: 'text-red-600 dark:text-red-400',
};
const FIELD_TONE = { FAST: RATING_TONE.good, AVERAGE: RATING_TONE['needs-improvement'], SLOW: RATING_TONE.poor };
const CATEGORY_LABEL = { seo: 'SEO', accessibility: 'Accessibility', bestPractices: 'Best practices' };

function rating(key, value) {
  const bounds = VITALS[key];
  if (!bounds || value == null) return null;
  return value <= bounds[0] ? 'good' : value <= bounds[1] ? 'needs-improvement' : 'poor';
}

function Vital({ name, value }) {
  const text = value == null ? '—' : name === 'cls' ? value.toFixed(2) : formatMs(value);
  return <span className={cn('tabular-nums', RATING_TONE[rating(name, value)])}>{text}</span>;
}

export function PageSpeedPanel({ siteId }) {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(null);
  const [starting, setStarting] = useState(false);

  const load = useCallback(() => api.pageSpeed(siteId).then(setData).catch((err) => toast.error(err.message)), [siteId]);

  useEffect(() => {
    load();
  }, [load]);

  // Poll only while something is queued; a run takes ~15s on Google's side
  const pending = data?.pending ?? [];
  useEffect(() => {
    if (!pending.length) return undefined;
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [pending.length, load]);

  const run = async (body = {}) => {
    setStarting(true);
    try {
      const { queued } = await api.runPageSpeed(siteId, body);
      toast.success(queued.length ? `Testing ${queued.length} page${queued.length === 1 ? '' : 's'}` : 'Already queued');
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setStarting(false);
    }
  };

  if (!data) return null;
  const busyKeys = new Set(pending.map((item) => `${item.url}|${item.strategy}`));

  return (
    <Panel className="mb-5">
      <PanelHeader
        title="Page speed"
        description="Lighthouse on a simulated mid-range phone. One run can swing ±5 points; trust the trend"
        actions={
          <Button size="sm" variant="outline" className="h-7 text-xs" needs="write" onClick={() => run()} disabled={!data.configured || starting || pending.length > 0}>
            {pending.length ? <Loader2 className="size-3 animate-spin" /> : <Gauge className="size-3" />}
            {pending.length ? `Testing ${pending.length}…` : 'Test top pages'}
          </Button>
        }
      />
      {!data.configured ? (
        <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">
          Add the PageSpeed API key in <Link to="/settings?section=seo" className="text-primary hover:underline">Settings → SEO</Link> to enable page speed tests.
        </div>
      ) : data.pages.length === 0 ? (
        <div className="px-4 py-6 text-center text-[13px] text-muted-foreground">
          {pending.length ? 'Running the first tests. Each page takes about 15 seconds.' : 'No tests yet. "Test top pages" checks the pages Search Console shows most.'}
        </div>
      ) : (
        <DataTable>
          <thead>
            <tr>
              <Th>Page</Th>
              <Th numeric className="hidden sm:table-cell">Impr. 28d</Th>
              <Th numeric>Perf.</Th>
              <Th numeric className="hidden md:table-cell">Trend</Th>
              <Th numeric>LCP</Th>
              <Th numeric className="hidden sm:table-cell">CLS</Th>
              <Th className="hidden lg:table-cell">Biggest fix</Th>
              <Th numeric className="hidden md:table-cell">Tested</Th>
            </tr>
          </thead>
          <tbody>
            {data.pages.map((page) => {
              const key = `${page.url}|${page.strategy}`;
              const expanded = open === key;
              const shown = page.lastGood ?? page.latest;
              const top = shown.opportunities?.[0];
              return (
                <Fragment key={key}>
                  <tr className="cursor-pointer transition-colors hover:bg-muted/40" onClick={() => setOpen(expanded ? null : key)} aria-expanded={expanded}>
                    <Td className="max-w-[10rem] sm:max-w-[20rem]">
                      <span className="flex items-center gap-1.5">
                        {expanded ? <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />}
                        <span className="truncate">{page.url.replace(/^https?:\/\//, '')}</span>
                        {busyKeys.has(key) && <Loader2 className="size-3 shrink-0 animate-spin text-muted-foreground" />}
                      </span>
                      {page.latest.status === 'error' && (
                        <span className="mt-0.5 block truncate pl-5 text-xs text-red-600 dark:text-red-400">Last test failed: {page.latest.error}</span>
                      )}
                    </Td>
                    <Td numeric className="hidden text-muted-foreground sm:table-cell">
                      {formatNumber(page.impressions)}
                    </Td>
                    <Td numeric>
                      <ScoreCell score={shown.scores?.performance} />
                      {page.previousPerformance != null && shown.scores?.performance != null && (
                        <Delta value={shown.scores.performance - page.previousPerformance} className="ml-1.5 text-xs" />
                      )}
                    </Td>
                    <Td numeric className="hidden md:table-cell">
                      <span className="inline-flex justify-end">
                        <Sparkline values={page.trend} width={48} height={16} />
                      </span>
                    </Td>
                    <Td numeric>
                      <Vital name="lcpMs" value={shown.lab?.lcpMs} />
                    </Td>
                    <Td numeric className="hidden sm:table-cell">
                      <Vital name="cls" value={shown.lab?.cls} />
                    </Td>
                    <Td className="hidden max-w-[16rem] truncate text-muted-foreground lg:table-cell">
                      {top ? `${top.title}${top.savingsMs ? ` (−${formatMs(top.savingsMs)})` : ''}` : '—'}
                    </Td>
                    <Td numeric className="hidden whitespace-nowrap text-muted-foreground md:table-cell">
                      {timeAgo(page.latest.createdAt)}
                    </Td>
                  </tr>
                  {expanded && (
                    <tr>
                      <td colSpan={8} className="border-b bg-muted/20 px-3 py-3">
                        {/* w-0 + min-w-full: fill the row without letting long lines widen the whole table */}
                        <div className="w-0 min-w-full">
                          <RunDetail page={page} run={shown} onRetest={() => run({ urls: [page.url], strategy: page.strategy })} busy={busyKeys.has(key)} />
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </DataTable>
      )}
    </Panel>
  );
}

function RunDetail({ page, run, onRetest, busy }) {
  const failedByCategory = Object.entries(
    (run.failedAudits ?? []).reduce((groups, audit) => {
      (groups[audit.category] ??= []).push(audit);
      return groups;
    }, {}),
  );

  return (
    <div className="space-y-3 text-[13px]">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>
          SEO <ScoreCell score={run.scores?.seo} /> · Accessibility <ScoreCell score={run.scores?.accessibility} /> · Best practices{' '}
          <ScoreCell score={run.scores?.bestPractices} />
        </span>
        <span>
          FCP <Vital name="fcpMs" value={run.lab?.fcpMs} /> · TBT <Vital name="tbtMs" value={run.lab?.tbtMs} />
        </span>
        <span className="sm:hidden">
          CLS <Vital name="cls" value={run.lab?.cls} /> · {formatNumber(page.impressions)} impr.
        </span>
        <Button size="sm" variant="ghost" className="ml-auto h-6 px-2 text-xs" needs="write" onClick={onRetest} disabled={busy}>
          {busy ? 'Testing…' : 'Retest'}
        </Button>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <div className="min-w-0">
          <div className="mb-1 text-xs font-medium text-muted-foreground">Speed fixes, biggest saving first</div>
          {run.opportunities?.length ? (
            <ul className="divide-y rounded-md border bg-card">
              {run.opportunities.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-3 px-3 py-1.5">
                  <span className="min-w-0 truncate">{item.title}</span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {item.savingsMs ? `−${formatMs(item.savingsMs)}` : item.displayValue ?? ''}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">Nothing significant.</p>
          )}
        </div>
        <div className="min-w-0 space-y-3">
          <div>
            <div className="mb-1 text-xs font-medium text-muted-foreground">Real users (Chrome UX Report)</div>
            {run.field ? (
              <p className="text-xs">
                {run.field.scope === 'origin' ? 'Whole-site figures (this page has too little traffic on its own): ' : ''}
                {Object.entries(run.field.metrics).map(([metric, value]) => (
                  <span key={metric} className={cn('mr-3 tabular-nums', FIELD_TONE[value.category])}>
                    {metric.toUpperCase()} {metric === 'cls' ? value.p75.toFixed(2) : formatMs(value.p75)}
                  </span>
                ))}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                None yet. Chrome only reports real-user speed once a page has enough visitors, so these lab numbers are all there is.
              </p>
            )}
          </div>
          {failedByCategory.length > 0 && (
            <div>
              <div className="mb-1 text-xs font-medium text-muted-foreground">Failed checks on the rendered page</div>
              <ul className="space-y-0.5 text-xs">
                {failedByCategory.map(([category, audits]) => (
                  <li key={category}>
                    <span className="font-medium">{CATEGORY_LABEL[category] ?? category}:</span>{' '}
                    <span className="text-muted-foreground">{audits.map((audit) => audit.title.replace(/`/g, '')).join('; ')}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {run.strategy === 'mobile' ? 'Mobile' : 'Desktop'} test of {pathOf(run.finalUrl ?? page.url)}
        {run.lighthouseVersion ? ` · Lighthouse ${run.lighthouseVersion}` : ''} · {page.runs} run{page.runs === 1 ? '' : 's'} recorded
      </p>
    </div>
  );
}
