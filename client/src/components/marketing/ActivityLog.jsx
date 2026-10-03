import { useState } from 'react';
import { Bot, ChevronDown, History, User, Workflow } from 'lucide-react';
import { Panel, PanelHeader, StateDot } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { Skeleton } from '@/components/ui/skeleton';
import { timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The audit trail for a site: every brand change, approval, publish and agent run, with who did it.
 * Expanding a row shows exactly which fields changed.
 */

const ACTOR_ICON = { user: User, agent: Bot, system: Workflow };

const show = (value) => {
  if (value == null || (Array.isArray(value) && !value.length)) return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

function EventRow({ event }) {
  const [open, setOpen] = useState(false);
  const Icon = ACTOR_ICON[event.actorType] ?? User;
  const changes = event.details?.changes ?? [];
  const expandable = changes.length > 0 || event.error;

  return (
    <li className="px-4 py-2.5">
      <button
        type="button"
        disabled={!expandable}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-start gap-3 text-left disabled:cursor-default"
      >
        <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className="text-[13px]">
            <span className="font-medium">{event.actorName ?? 'anonymous'}</span>
            {event.agent && <span className="text-muted-foreground"> via {event.agent}</span>}
            <span className="text-muted-foreground"> · </span>
            {event.summary ?? event.action}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
            <span>{timeAgo(event.createdAt)}</span>
            <code>{event.action}</code>
            {event.platform && <span>{event.platform}</span>}
            {event.result === 'error' && (
              <StateDot tone="danger">
                <span>failed</span>
              </StateDot>
            )}
          </div>
        </div>
        {expandable && <ChevronDown className={cn('mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />}
      </button>
      {open && (
        <div className="mt-2 w-0 min-w-full space-y-1 rounded-md bg-muted/40 p-3 text-xs">
          {event.error && <p className="text-red-600 dark:text-red-400">{event.error}</p>}
          {changes.map((change) => (
            <div key={change.field} className="grid gap-1 sm:grid-cols-[140px_minmax(0,1fr)]">
              <span className="font-medium">{change.field}</span>
              <span className="min-w-0 break-words text-muted-foreground">
                {show(change.before)} → <span className="text-foreground">{show(change.after)}</span>
              </span>
            </div>
          ))}
        </div>
      )}
    </li>
  );
}

export function ActivityLog({ events }) {
  if (!events) return <Skeleton className="h-64 rounded-lg" />;
  return (
    <Panel>
      <PanelHeader title="Activity" description="Who changed what, newest first. Includes approvals and publishing." />
      {events.length ? (
        <ul className="divide-y">
          {events.map((event) => (
            <EventRow key={event.id} event={event} />
          ))}
        </ul>
      ) : (
        <div className="p-6">
          <EmptyState icon={History} title="Nothing recorded yet" description="Changes to the brand, approvals and publishes appear here." />
        </div>
      )}
    </Panel>
  );
}
