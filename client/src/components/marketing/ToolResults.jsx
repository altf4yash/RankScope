import { AlertTriangle } from 'lucide-react';
import { DataTable, Panel, PanelHeader, Td, Th } from '@/components/shell';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { humanize } from './fields';
import { PlatformBadge } from './PlanCalendar';
import { SectionsResult, TOOLKIT_RENDERERS } from './ToolkitResults';
import { GrowthProgress } from './GrowthProgress';

/**
 * How each tool's output is shown. A tool with its own renderer gets it; any other falls back to a
 * generic view of its JSON (headed sections, lists, small tables), so a new tool is readable on day one.
 */

const range = ([low, high]) => (low === high ? formatNumber(low) : `${formatNumber(low)}–${formatNumber(high)}`);

function Section({ title, description, children }) {
  return (
    <Panel>
      <PanelHeader title={title} description={description} />
      <div className="p-4">{children}</div>
    </Panel>
  );
}

function GrowthResult({ output, run }) {
  return (
    <div className="space-y-4">
      <GrowthProgress runId={run?.id} />
      {output.summary && <p className="rounded-md border bg-card p-4 text-[13px] leading-relaxed">{output.summary}</p>}

      <Panel>
        <PanelHeader title="Reality check" description={`Followers gained, as estimates. ${formatNumber(output.projection.now)} today → ${range([output.projection.low, output.projection.high])} in 90 days`} />
        <DataTable>
          <thead>
            <tr>
              <Th className="min-w-[120px]">Platform</Th>
              <Th numeric>Now</Th>
              <Th numeric>+30 days</Th>
              <Th numeric>+90 days</Th>
              <Th className="hidden min-w-[200px] md:table-cell">Main lever</Th>
            </tr>
          </thead>
          <tbody>
            {output.realityCheck.map((row) => (
              <tr key={row.platform} className="align-top">
                <Td>
                  <PlatformBadge platform={row.platform} />
                  <div className="mt-1 text-xs text-muted-foreground md:hidden">{row.lever}</div>
                </Td>
                <Td numeric>{row.now == null ? '—' : formatNumber(row.now)}</Td>
                <Td numeric className="whitespace-nowrap">{range(row.range30)}</Td>
                <Td numeric className="whitespace-nowrap">
                  {range(row.range90)}
                  {row.ambitious && <div className="text-[11px] text-amber-600 dark:text-amber-400">ambitious</div>}
                </Td>
                <Td className="hidden text-[13px] md:table-cell">{row.lever}</Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
        {output.drivers?.length > 0 && (
          <ul className="list-disc space-y-1 border-t px-8 py-3 text-[13px] text-muted-foreground">
            {output.drivers.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Daily routine" description="Fits the time you said you have">
          <ul className="space-y-1.5 text-[13px]">
            {output.dailyRoutine.map((row, index) => (
              <li key={index} className="flex gap-3">
                <span className="w-12 shrink-0 tabular-nums text-muted-foreground">{row.minutes} min</span>
                <span>{row.task}</span>
              </li>
            ))}
          </ul>
        </Section>
        <Section title="Weekly content mix">
          <ul className="space-y-1.5 text-[13px]">
            {output.weeklyMix.map((row, index) => (
              <li key={index} className="flex flex-wrap items-center gap-2">
                <PlatformBadge platform={row.platform} />
                <span className="tabular-nums">{row.posts}/week</span>
                <span className="text-muted-foreground">{row.formats}</span>
                {row.leadCapture && <span className="rounded bg-primary/10 px-1.5 text-[11px] text-primary">captures leads</span>}
              </li>
            ))}
          </ul>
        </Section>
      </div>

      {output.collaborations?.length > 0 && (
        <Section title="Collaborations" description="Partner accounts and creators to work with">
          <ul className="space-y-3">
            {output.collaborations.map((row, index) => (
              <li key={index} className="space-y-1 text-[13px]">
                <div className="font-medium">{row.type}</div>
                <div className="text-muted-foreground">{row.why}</div>
                {row.outreachDm && <p className="rounded-md bg-muted/40 p-2 text-xs">{row.outreachDm}</p>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {output.paidPlan?.length > 0 && (
          <Section title="Paid plan">
            <ul className="space-y-1.5 text-[13px]">
              {output.paidPlan.map((row, index) => (
                <li key={index}>
                  <span className="font-medium">{row.share}</span> · {row.platform} · {row.objective}
                  {row.note && <div className="text-xs text-muted-foreground">{row.note}</div>}
                </li>
              ))}
            </ul>
          </Section>
        )}
        {output.leadCapture?.length > 0 && (
          <Section title="Lead capture">
            <ul className="space-y-1.5 text-[13px]">
              {output.leadCapture.map((row, index) => (
                <li key={index} className="flex gap-2">
                  <PlatformBadge platform={row.platform} />
                  <span>{row.setup}</span>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Do not do" description="Always included, whatever the plan">
          <ul className="space-y-1.5 text-[13px]">
            {output.doNot.map((row, index) => (
              <li key={index} className="min-w-0">
                {/* Not StateDot: it never wraps, and a long practice was cut off */}
                <div className="flex items-start gap-1.5">
                  <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-red-500" />
                  <span className="min-w-0 break-words font-medium">{row.practice}</span>
                </div>
                <div className="pl-3 text-xs text-muted-foreground">{row.risk}</div>
              </li>
            ))}
          </ul>
        </Section>
        {output.scorecard?.length > 0 && (
          <Section title="Weekly scorecard" description="Week-4 targets">
            <ul className="space-y-1 text-[13px]">
              {output.scorecard.map((row, index) => (
                <li key={index} className="flex justify-between gap-3">
                  <span>{row.metric}</span>
                  <span className="tabular-nums text-muted-foreground">{row.week4Target}</span>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    </div>
  );
}

/** Any JSON, readably: strings as paragraphs, string lists as bullets, object lists as small tables. */
function GenericValue({ value }) {
  if (value == null || value === '') return <span className="text-muted-foreground">—</span>;
  if (typeof value !== 'object') return <p className="whitespace-pre-wrap text-[13px]">{String(value)}</p>;
  if (Array.isArray(value)) {
    if (!value.length) return <span className="text-muted-foreground">—</span>;
    if (value.every((entry) => typeof entry !== 'object')) {
      return (
        <ul className="list-disc space-y-1 pl-5 text-[13px]">
          {value.map((entry, index) => (
            <li key={index}>{String(entry)}</li>
          ))}
        </ul>
      );
    }
    const keys = [...new Set(value.flatMap((entry) => Object.keys(entry ?? {})))];
    return (
      <div className="w-0 min-w-full overflow-x-auto">
        <table className="w-full text-left text-[13px]">
          <thead>
            <tr>
              {keys.map((key) => (
                <th key={key} className="border-b px-2 py-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  {humanize(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {value.map((entry, index) => (
              <tr key={index} className="align-top">
                {keys.map((key) => (
                  <td key={key} className="border-b px-2 py-1.5">
                    {typeof entry?.[key] === 'object' ? JSON.stringify(entry[key]) : String(entry?.[key] ?? '')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {Object.entries(value).map(([key, entry]) => (
        <div key={key} className="space-y-1">
          <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{humanize(key)}</div>
          <GenericValue value={entry} />
        </div>
      ))}
    </div>
  );
}

const RENDERERS = { growth: GrowthResult, ...TOOLKIT_RENDERERS };

export function ToolResult({ run }) {
  if (run.status === 'failed') {
    return (
      <p className="flex items-start gap-1.5 rounded-md bg-red-500/10 p-3 text-[13px] text-red-600 dark:text-red-400">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
        {run.error}
      </p>
    );
  }
  // Tools answering in the shared sections shape share one view
  const Renderer = RENDERERS[run.toolId] ?? (Array.isArray(run.output?.sections) ? SectionsResult : null);
  return Renderer ? (
    <Renderer output={run.output} run={run} />
  ) : (
    <div className={cn('rounded-md border bg-card p-4')}>
      <GenericValue value={run.output} />
    </div>
  );
}
