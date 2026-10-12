import { useContext, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ChevronDown, ExternalLink, Search } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InfoTip } from '@/components/InfoTip';
import { Panel } from '@/components/shell';
import { cn } from '@/lib/utils';
import { CopyButton, ToolRunContext, copyText } from './ToolkitResults';
import { Pager, TrackActions, TrackStatus, rangeLabel, useTrackerLinks } from './TrackerKit';

/**
 * The Directory Kit's result: every directory that suits the business, each with the link to its own
 * sign-up page and its own form filled in, and where each listing stands in the link tracker.
 * Pages of 15, filtered and searched on the screen.
 */

const PAGE_SIZE = 15;
const KIND_LABEL = { maps: 'Maps', social: 'Social', reviews: 'Reviews', business: 'Business directory', b2b: 'B2B', startup: 'Startup', software: 'Software', industry: 'Industry', employer: 'Employer', regulator: 'Regulator', local: 'Local' };
const STATUS_FILTERS = [
  ['all', 'All'],
  ['open', 'Not done yet'],
  ['submitted', 'Submitted'],
  ['live', 'Live'],
];

/** Every filled field as "Label: value", for pasting into a form or a note. */
const allFields = (row) =>
  [`${row.name}`, `Sign up: ${row.submitUrl}`, '', ...row.fields.filter((field) => field.value).map((field) => `${field.label}:\n${field.value}`)].join('\n');

function FieldRow({ field, siteId }) {
  return (
    <div className="grid gap-1 border-b py-2.5 last:border-b-0 sm:grid-cols-[150px_minmax(0,1fr)_auto] sm:gap-3">
      {/* On a phone the Copy button sits beside the label instead of on a line of its own */}
      <div className="flex items-start justify-between gap-2 text-xs font-medium text-muted-foreground sm:block">
        <div>
          {field.label}
          {field.limit && (
            <div className={cn('font-normal', field.over ? 'text-red-600 dark:text-red-400' : 'text-muted-foreground/80')}>
              {field.value ? `${field.length} / ` : 'up to '}
              {field.approx ? '~' : ''}
              {field.limit} chars
            </div>
          )}
        </div>
        <div className="sm:hidden">{field.value && <CopyButton text={field.value} />}</div>
      </div>
      <div className="min-w-0 text-[13px]">
        {field.value ? (
          <div className="whitespace-pre-wrap [overflow-wrap:anywhere]">{field.value}</div>
        ) : field.missing ? (
          <Link to={`/marketing/${siteId}/brand?tab=facts`} className="text-amber-700 underline-offset-2 hover:underline dark:text-amber-400">
            Add in Brand → Facts
          </Link>
        ) : null}
        {field.note && <div className="mt-0.5 text-xs text-muted-foreground">{field.note}</div>}
      </div>
      <div className="hidden sm:block sm:pt-0.5">{field.value && <CopyButton text={field.value} />}</div>
    </div>
  );
}

function DirectoryRow({ row, link, siteId, open, onToggle, onChanged }) {
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        {/* On a phone the name takes the first line; the status and the sign-up link go below it */}
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-w-0 flex-1 basis-full items-start gap-2 text-left sm:basis-0">
          <ChevronDown className={cn('mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium">{row.name}</span>
              {row.tier === 1 && <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">Essential</span>}
              {row.source === 'search' && <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">Found by web search</span>}
            </span>
            <span className="mt-0.5 block text-xs text-muted-foreground">
              {row.domain} · {KIND_LABEL[row.kind] ?? row.kind} · {row.cost} · {row.ready}/{row.fields.length} fields ready
            </span>
          </span>
        </button>
        <span className="pl-6 pt-0.5 sm:pl-0">
          <TrackStatus link={link} />
        </span>
        <Button asChild size="sm" variant="outline" className="h-7">
          <a href={row.submitUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLink className="size-3.5" /> Open sign-up page
          </a>
        </Button>
      </div>

      {open && (
        // w-0 min-w-full: long values wrap instead of widening the list past a phone screen
        <div className="mt-3 w-0 min-w-full space-y-3 rounded-md border bg-muted/20 p-3">
          {row.importFrom && (
            <p className="text-xs">
              <span className="font-medium">Shortcut:</span> import from {row.importFrom} instead of typing everything.
            </p>
          )}
          <div>
            {row.fields.map((field) => (
              <FieldRow key={field.key} field={field} siteId={siteId} />
            ))}
          </div>
          <div className="space-y-1 text-xs text-muted-foreground">
            <div>
              <span className="font-medium text-foreground">Verification:</span> {row.verify}
            </div>
            {row.rules.map((rule) => (
              <div key={rule}>• {rule}</div>
            ))}
          </div>
          <div className="space-y-2 border-t pt-3">
            <Button
              size="sm"
              variant="outline"
              className="h-7"
              onClick={async () => {
                await copyText(allFields(row));
                toast.success('All fields copied');
              }}
            >
              Copy all fields
            </Button>
            <TrackActions
              siteId={siteId}
              link={link}
              create={{ siteName: row.name, siteUrl: row.domain, type: 'Directory', notes: `Sign up: ${row.submitUrl}` }}
              placeholder="Your listing’s link, once it is live"
              onChanged={onChanged}
            />
          </div>
        </div>
      )}
    </li>
  );
}

export function DirectoryKitResult({ output }) {
  const { siteId } = useContext(ToolRunContext) ?? {};
  const { byDomain, reload } = useTrackerLinks(siteId);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const [kind, setKind] = useState('all');
  const [cost, setCost] = useState('all');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);

  const kinds = useMemo(() => [...new Set(output.directories.map((row) => row.kind))], [output.directories]);
  const counts = useMemo(() => {
    const tally = { submitted: 0, live: 0 };
    for (const row of output.directories) {
      const state = byDomain.get(row.domain)?.status;
      if (state === 'submitted' || state === 'live') tally[state] += 1;
    }
    return tally;
  }, [output.directories, byDomain]);

  const rows = useMemo(() => {
    const words = query.trim().toLowerCase();
    return output.directories.filter((row) => {
      const state = byDomain.get(row.domain)?.status ?? 'none';
      if (status === 'open' && ['submitted', 'live'].includes(state)) return false;
      if ((status === 'submitted' || status === 'live') && state !== status) return false;
      if (kind !== 'all' && row.kind !== kind) return false;
      if (cost !== 'all' && row.cost !== cost) return false;
      return !words || `${row.name} ${row.domain}`.toLowerCase().includes(words);
    });
  }, [output.directories, byDomain, query, status, kind, cost]);

  // A filter change starts again at page one
  useEffect(() => setPage(1), [query, status, kind, cost]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const shown = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const select = 'h-8 rounded-md border border-input bg-background px-2 text-[13px]';

  return (
    <div className="space-y-4">
      <Panel>
        <div className="px-4 py-3">
          <div className="flex items-center gap-1.5 text-[13px] font-semibold">
            {output.counts.total} directories for this business{output.country ? ` in ${output.country}` : ''}
            <InfoTip text="Chosen from a checked list of directories kept in the app, by country and industry, plus any found by web search for this run (each page opened before it is shown). Every listing has its own fields, filled from Brand → Facts and fitted to that directory’s limits and rules." />
          </div>
          <div className="text-xs text-muted-foreground">
            {output.counts.essential} essential · {counts.submitted} submitted · {counts.live} live
            {output.counts.fromSearch ? ` · ${output.counts.fromSearch} found by web search` : ''}
          </div>
        </div>
        {output.missingFacts.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t bg-amber-500/5 px-4 py-2.5 text-xs">
            <AlertTriangle className="size-3.5 text-amber-600" />
            <span className="min-w-0 flex-1">
              Missing facts hold back listings:{' '}
              {output.missingFacts.slice(0, 4).map((entry, index) => (
                <span key={entry.key}>
                  {index ? ', ' : ''}
                  <span className="font-medium">{entry.label}</span> ({entry.count})
                </span>
              ))}
              . Add them once and every listing fills itself.
            </span>
            <Button asChild size="sm" variant="outline" className="h-7">
              <Link to={`/marketing/${siteId}/brand?tab=facts`}>Open Facts</Link>
            </Button>
          </div>
        )}
        {output.discovery?.note && <div className="border-t px-4 py-2 text-xs text-muted-foreground">{output.discovery.note}</div>}
      </Panel>

      <Panel>
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5">
          <div className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search directories" className="h-8 pl-8 text-[13px]" />
          </div>
          <select aria-label="Status" value={status} onChange={(event) => setStatus(event.target.value)} className={select}>
            {STATUS_FILTERS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <select aria-label="Kind" value={kind} onChange={(event) => setKind(event.target.value)} className={select}>
            <option value="all">Every kind</option>
            {kinds.map((value) => (
              <option key={value} value={value}>
                {KIND_LABEL[value] ?? value}
              </option>
            ))}
          </select>
          <select aria-label="Cost" value={cost} onChange={(event) => setCost(event.target.value)} className={select}>
            <option value="all">Any cost</option>
            {['Free', 'Freemium', 'Paid', 'Unknown'].map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
          <span className="ml-auto text-xs text-muted-foreground">{rangeLabel(page, PAGE_SIZE, rows.length)}</span>
        </div>
        <ul className="divide-y">
          {shown.map((row) => (
            <DirectoryRow key={row.id} row={row} link={byDomain.get(row.domain)} siteId={siteId} open={open === row.id} onToggle={() => setOpen(open === row.id ? null : row.id)} onChanged={reload} />
          ))}
        </ul>
        <Pager page={page} pages={pages} onPage={setPage} />
      </Panel>
    </div>
  );
}
