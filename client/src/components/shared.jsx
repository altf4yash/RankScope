import { AlertTriangle, CheckCircle2, Loader2, MinusCircle, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { InfoTip } from '@/components/InfoTip';
import { termHelp } from '@/lib/help';

/**
 * @deprecated Use `PageTitle` from `@/components/shell`, which is denser and registers the page
 * label for the topbar breadcrumb. Kept only so nothing breaks if a page is missed.
 */
export { PageTitle as PageHeader } from '@/components/shell';

/**
 * A single statistic.
 *
 * Denser than it was: the 36px tinted icon tile is gone, because an icon next to "Pages crawled" adds
 * decoration, not meaning, and it was costing more visual weight than the number it sat beside.
 * `tone` still colours the value where the value itself is a verdict (slow response, missing alt text).
 */
export function StatCard({ icon: Icon, label, value, hint, tone = 'default', info }) {
  const help = info === undefined ? termHelp(label) : info;
  const tones = {
    default: '',
    success: 'text-emerald-600 dark:text-emerald-400',
    warning: 'text-amber-600 dark:text-amber-400',
    danger: 'text-red-600 dark:text-red-400',
  };
  return (
    <div className="min-w-0 border-b px-4 py-3 last:border-b-0 sm:border-b-0 sm:border-r sm:last:border-r-0">
      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {Icon && <Icon className="size-3 shrink-0" />}
        <span className="truncate">{label}</span>
        <InfoTip text={help} className="size-3.5 [&_svg]:size-3" />
      </div>
      <div className={cn('mt-0.5 text-xl font-semibold leading-none tabular-nums', tones[tone])}>{value}</div>
      {hint && <div className="mt-1 truncate text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

/** Wrapper that turns a set of StatCards into one bordered strip rather than four floating boxes. */
export function StatRow({ children, className }) {
  return <div className={cn('grid rounded-lg border bg-card sm:grid-cols-2 lg:grid-cols-4', className)}>{children}</div>;
}

const JOB_STATUS = {
  queued: { label: 'Queued', className: 'bg-muted text-muted-foreground' },
  running: { label: 'Running', className: 'bg-blue-500/10 text-blue-700 border-blue-500/20' },
  completed: { label: 'Completed', className: 'bg-emerald-500/10 text-emerald-700 border-emerald-500/20' },
  cancelled: { label: 'Cancelled', className: 'bg-amber-500/10 text-amber-700 border-amber-500/20' },
  failed: { label: 'Failed', className: 'bg-red-500/10 text-red-700 border-red-500/20' },
};

export function JobStatusBadge({ status }) {
  const config = JOB_STATUS[status] || JOB_STATUS.queued;
  return (
    <Badge variant="outline" className={cn('gap-1.5 font-medium', config.className)}>
      {status === 'running' && <Loader2 className="size-3 animate-spin" />}
      {config.label}
    </Badge>
  );
}

export function HttpStatusBadge({ status, error }) {
  if (!status) {
    return (
      <Badge variant="outline" className="border-red-500/20 bg-red-500/10 text-red-700" title={error || undefined}>
        Error
      </Badge>
    );
  }
  const className =
    status < 300
      ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700'
      : status < 400
        ? 'border-blue-500/20 bg-blue-500/10 text-blue-700'
        : status < 500
          ? 'border-amber-500/20 bg-amber-500/10 text-amber-700'
          : 'border-red-500/20 bg-red-500/10 text-red-700';
  return (
    <Badge variant="outline" className={cn('font-mono tabular-nums', className)}>
      {status}
    </Badge>
  );
}

const CHECK_ICONS = {
  pass: { icon: CheckCircle2, className: 'text-emerald-600' },
  fail: { icon: XCircle, className: 'text-red-600' },
  warn: { icon: AlertTriangle, className: 'text-amber-600' },
  na: { icon: MinusCircle, className: 'text-muted-foreground' },
};

/** One row in a checklist: status icon, label, optional detail on the right. */
export function CheckRow({ state, label, detail }) {
  const { icon: Icon, className } = CHECK_ICONS[state] || CHECK_ICONS.na;
  return (
    <div className="flex items-start gap-2.5 py-2 text-sm">
      <Icon className={cn('mt-0.5 size-4 shrink-0', className)} />
      <span className="flex-1">{label}</span>
      {detail != null && <span className="max-w-[55%] truncate text-right text-muted-foreground">{detail}</span>}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-14 text-center">
      {Icon && (
        <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-muted">
          <Icon className="size-5 text-muted-foreground" />
        </div>
      )}
      <h3 className="font-semibold">{title}</h3>
      {description && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/** Label/value definition list used across detail views. */
export function KeyValue({ label, value, mono = false }) {
  const empty = value == null || value === '' || (Array.isArray(value) && value.length === 0);
  return (
    <div className="grid grid-cols-1 gap-1 border-b py-3 last:border-0 sm:grid-cols-[180px_1fr] sm:gap-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className={cn('min-w-0 break-words text-sm', mono && 'font-mono text-xs', empty && 'text-muted-foreground/60')}>
        {empty ? 'Not set' : value}
      </dd>
    </div>
  );
}
