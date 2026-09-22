import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ChevronDown, Lightbulb, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { pathOf } from '@/lib/format';
import { cn } from '@/lib/utils';

const PRIORITIES = [
  { key: 'high', label: 'High priority', dot: 'bg-red-500', badge: 'border-red-500/20 bg-red-500/10 text-red-700' },
  { key: 'medium', label: 'Medium priority', dot: 'bg-amber-500', badge: 'border-amber-500/20 bg-amber-500/10 text-amber-700' },
  { key: 'low', label: 'Low priority', dot: 'bg-sky-500', badge: 'border-sky-500/20 bg-sky-500/10 text-sky-700' },
];

const STATUS_ICON = {
  fail: { icon: XCircle, className: 'text-red-600', label: 'Failed' },
  warn: { icon: AlertTriangle, className: 'text-amber-600', label: 'Warning' },
};

function AffectedPages({ issue, jobId }) {
  if (!issue.pages?.length) return null;
  const hidden = (issue.pageCount ?? issue.pages.length) - issue.pages.length;
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-muted-foreground">
        Affected pages ({issue.pageCount ?? issue.pages.length})
      </p>
      <ul className="max-h-64 divide-y overflow-y-auto rounded-lg border bg-card text-sm">
        {issue.pages.map((page) => {
          const path = pathOf(page.url);
          return (
            <li key={`${page.pageId}-${page.url}`} className="flex flex-col gap-0.5 px-3 py-2 sm:flex-row sm:items-baseline sm:gap-3">
              {jobId && page.pageId ? (
                <Link to={`/crawls/${jobId}/pages/${page.pageId}${issue.pillar ? `?tab=${issue.pillar}` : ''}`} className="shrink-0 truncate font-mono text-xs text-primary hover:underline sm:max-w-[45%]" title={page.url}>
                  {path}
                </Link>
              ) : (
                <span className="shrink-0 truncate font-mono text-xs sm:max-w-[45%]" title={page.url}>{path}</span>
              )}
              {page.detail && <span className="min-w-0 break-words text-xs text-muted-foreground">{page.detail}</span>}
            </li>
          );
        })}
      </ul>
      {hidden > 0 && <p className="text-xs text-muted-foreground">+{hidden} more not shown</p>}
    </div>
  );
}

function IssueRow({ issue, jobId }) {
  const [open, setOpen] = useState(false);
  const status = STATUS_ICON[issue.status] || STATUS_ICON.warn;
  const StatusIcon = status.icon;
  // On a single-page crawl the one affected page would just repeat the message
  const showPages = issue.pages?.length > 0 && !(issue.scope === 'page' && issue.pages[0].detail === issue.message);

  return (
    <li className="border-b last:border-0">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40"
      >
        <StatusIcon className={cn('mt-0.5 size-4 shrink-0', status.className)} aria-label={status.label} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-medium">{issue.title}</span>
            <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-normal capitalize text-muted-foreground">
              {issue.category}
            </Badge>
            {issue.scope === 'site' && (
              <Badge variant="outline" className="h-5 px-1.5 text-[10px] font-normal text-muted-foreground">
                Site-wide
              </Badge>
            )}
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground">{issue.message}</p>
        </div>
        <ChevronDown className={cn('mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="space-y-3 px-4 pb-4 pl-11">
          <div className="flex gap-2 rounded-lg border border-primary/15 bg-primary/5 p-3 text-sm">
            <Lightbulb className="mt-0.5 size-4 shrink-0 text-primary" />
            <span>
              <span className="font-medium">How to fix: </span>
              {issue.fix}
            </span>
          </div>
          {showPages && <AffectedPages issue={issue} jobId={jobId} />}
        </div>
      )}
    </li>
  );
}

/**
 * Issues grouped into High / Medium / Low sections.
 * `jobId` turns affected pages into links to the page detail view.
 */
export function IssueList({ issues, jobId, emptyMessage = 'No issues found. Nice work!' }) {
  if (!issues.length) {
    return (
      <div className="flex items-center gap-2 rounded-xl border bg-card p-5 text-sm">
        <CheckCircle2 className="size-4 text-emerald-600" />
        {emptyMessage}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {PRIORITIES.map(({ key, label, dot, badge }) => {
        const group = issues.filter((issue) => issue.priority === key);
        if (!group.length) return null;
        return (
          <section key={key} className="space-y-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <span className={cn('size-2 rounded-full', dot)} />
              {label}
              <Badge variant="outline" className={cn('h-5 px-1.5 tabular-nums', badge)}>
                {group.length}
              </Badge>
            </h3>
            <ul className="overflow-hidden rounded-xl border bg-card">
              {group.map((issue) => (
                <IssueRow key={issue.ruleId} issue={issue} jobId={jobId} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** Collapsible list of checks that passed. */
export function PassedChecks({ passed }) {
  const [open, setOpen] = useState(false);
  if (!passed?.length) return null;
  return (
    <div className="rounded-xl border bg-card">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-medium hover:bg-muted/40"
      >
        <CheckCircle2 className="size-4 text-emerald-600" />
        <span className="flex-1">{passed.length} checks passed</span>
        <ChevronDown className={cn('size-4 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <ul className="grid gap-x-6 border-t px-4 py-2 sm:grid-cols-2">
          {passed.map((check) => (
            <li key={check.ruleId} className="flex items-start gap-2 py-1.5 text-sm">
              <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />
              <span className="min-w-0">
                {check.title}
                {check.message && <span className="block truncate text-xs text-muted-foreground" title={check.message}>{check.message}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
