import { AlertTriangle, CheckCircle2, Loader2, MinusCircle, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';

export function PageHeader({ title, description, actions, eyebrow }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && <div className="mb-1.5">{eyebrow}</div>}
        <h1 className="truncate text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function StatCard({ icon: Icon, label, value, hint, tone = 'default' }) {
  const tones = {
    default: 'bg-primary/10 text-primary',
    success: 'bg-emerald-500/10 text-emerald-600',
    warning: 'bg-amber-500/10 text-amber-600',
    danger: 'bg-red-500/10 text-red-600',
  };
  return (
    <Card className="gap-0 py-0">
      <CardContent className="flex items-start justify-between gap-3 p-5">
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="mt-1.5 text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
          {hint && <p className="mt-1 truncate text-xs text-muted-foreground">{hint}</p>}
        </div>
        {Icon && (
          <div className={cn('flex size-9 shrink-0 items-center justify-center rounded-lg', tones[tone])}>
            <Icon className="size-4.5" />
          </div>
        )}
      </CardContent>
    </Card>
  );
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
