import { useRef, useState } from 'react';
import { ChevronDown, Lightbulb, Loader2, Plus, Trash2, Undo2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Panel, PanelHeader, StateDot } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { AreaField, SelectField, TextField, humanize } from './fields';
import { PlatformBadge } from './PlanCalendar';
import { confirmAction } from '@/components/confirm';
import { useAssistantFields } from '@/lib/assistant';

/**
 * Every idea, wherever it is: in the backlog waiting for a plan, scheduled in one, rejected, or done.
 *
 * The backlog is how a person steers the planner without editing prompts: an idea added here is
 * scheduled before the planner generates anything of its own.
 */

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'backlog', label: 'Backlog' },
  { id: 'planned', label: 'Planned' },
  { id: 'rejected', label: 'Rejected' },
];

const STATUS_TONE = { backlog: 'info', planned: 'success', rejected: 'neutral', done: 'success' };

function NewIdea({ siteId, platforms, onDone }) {
  const [form, setForm] = useState({ title: '', angle: '', platform: platforms[0] ?? 'linkedin', priority: 'medium' });
  const [saving, setSaving] = useState(false);
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));
  useAssistantFields([
    { id: 'idea.title', label: 'New idea: the idea', value: form.title, limit: 200, apply: set('title') },
    { id: 'idea.angle', label: 'New idea: angle (what the post shows or argues)', value: form.angle, limit: 600, apply: set('angle') },
    { id: 'idea.platform', label: 'New idea: platform', value: form.platform, options: platforms, apply: set('platform') },
    { id: 'idea.priority', label: 'New idea: priority', value: form.priority, options: ['high', 'medium', 'low'], apply: set('priority') },
  ], { save: () => persist(), dirty: true });

  const formRef = useRef(form);
  formRef.current = form;
  const persist = async () => {
    if (!formRef.current.title.trim()) {
      toast.error('An idea needs a title before it can be added.');
      return false;
    }
    setSaving(true);
    try {
      await api.createMarketingIdea(siteId, formRef.current);
      toast.success('Idea added to the backlog; the next plan schedules it first');
      await onDone(true);
      return true;
    } catch (err) {
      toast.error(err.message);
      return false;
    } finally {
      setSaving(false);
    }
  };
  const submit = (event) => {
    event.preventDefault();
    persist();
  };

  return (
    <form className="space-y-3 border-b bg-muted/20 p-4" onSubmit={submit}>
      <TextField id="idea-title" label="Idea" value={form.title} onChange={set('title')} placeholder="Founder story: why we started" />
      <AreaField id="idea-angle" label="Angle" value={form.angle} onChange={set('angle')} rows={2} hint="What the post shows or argues." />
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField id="idea-platform" label="Platform" value={form.platform} onChange={(value) => set('platform')(value ?? form.platform)} options={platforms} empty="Choose" />
        <SelectField id="idea-priority" label="Priority" value={form.priority} onChange={(value) => set('priority')(value ?? 'medium')} options={['high', 'medium', 'low']} empty={null} />
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" needs="write" disabled={saving || !form.title.trim()}>
          {saving && <Loader2 className="animate-spin" />} Add to backlog
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => onDone(false)}>
          <X /> Cancel
        </Button>
      </div>
    </form>
  );
}

function IdeaRow({ idea, busy, onAction }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="px-4 py-3">
      <div className="flex items-start gap-3">
        <button type="button" onClick={() => setOpen((value) => !value)} className="min-w-0 flex-1 text-left">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{idea.title}</span>
            <PlatformBadge platform={idea.platform} />
            <span className="text-[11px] text-muted-foreground">{idea.format}</span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
            <StateDot tone={STATUS_TONE[idea.status]}>
              <span>{idea.status}</span>
            </StateDot>
            <span>{humanize(idea.priority)} priority</span>
            <span>{idea.source === 'manual' ? 'added by hand' : idea.source === 'ai' ? 'AI planner' : 'from evidence'}</span>
            {idea.opportunity && <span className="truncate">evidence: {idea.opportunity.title}</span>}
          </div>
        </button>
        <div className="flex shrink-0 gap-1">
          {idea.status !== 'rejected' && idea.status !== 'done' && (
            <Button size="sm" variant="ghost" className="h-7 text-xs text-muted-foreground" needs="write" disabled={busy} onClick={() => onAction(idea, 'reject')}>
              <X className="size-3.5" /> Reject
            </Button>
          )}
          {idea.status === 'rejected' && (
            <Button size="sm" variant="ghost" className="h-7 text-xs text-muted-foreground" needs="write" disabled={busy} onClick={() => onAction(idea, 'backlog')}>
              <Undo2 className="size-3.5" /> To backlog
            </Button>
          )}
          <Button size="icon" variant="ghost" className="size-7 text-muted-foreground hover:text-destructive" needs="write" title="Delete" disabled={busy} onClick={() => onAction(idea, 'delete')}>
            <Trash2 className="size-3.5" />
          </Button>
          <ChevronDown className={cn('mt-1.5 size-4 text-muted-foreground transition-transform', open && 'rotate-180')} />
        </div>
      </div>
      {open && (
        <div className="mt-2 w-0 min-w-full space-y-1.5 rounded-md bg-muted/40 p-3 text-[13px]">
          {idea.angle && <p>{idea.angle}</p>}
          {idea.rationale && <p className="text-muted-foreground">{idea.rationale}</p>}
          {idea.opportunity?.reasons?.length > 0 && (
            <ul className="list-disc pl-4 text-xs text-muted-foreground">
              {idea.opportunity.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          )}
          {idea.cta && <p className="text-xs text-muted-foreground">Call to action: {idea.cta}</p>}
        </div>
      )}
    </li>
  );
}

export function IdeasPanel({ siteId, ideas, platforms, onChanged }) {
  const [filter, setFilter] = useState('all');
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(null);
  const shown = ideas.filter((idea) => filter === 'all' || idea.status === filter);

  const act = async (idea, action) => {
    if (action === 'delete' && !(await confirmAction({ title: 'Delete this idea?', description: `"${idea.title}" is removed for good. To keep it out of plans instead, reject it.` }))) return;
    setBusy(idea.id);
    try {
      if (action === 'delete') await api.removeMarketingIdea(siteId, idea.id);
      else await api.updateMarketingIdea(siteId, idea.id, { status: action === 'reject' ? 'rejected' : 'backlog' });
      toast.success(
        action === 'delete' ? 'Idea deleted' : action === 'reject' ? 'Idea rejected and taken off the calendar' : 'Back in the backlog',
      );
      await onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Panel>
      <PanelHeader
        info="Post ideas from the planner, each tied to an opportunity. Accept one and it goes on the calendar for the content agent."
        title="Ideas"
        description="Each one points at the research evidence behind it"
        actions={
          <Button size="sm" variant="outline" className="h-7 text-[13px]" needs="write" onClick={() => setAdding(true)}>
            <Plus className="size-3.5" /> Add idea
          </Button>
        }
      />
      <div className="flex flex-wrap gap-1.5 border-b px-4 py-2">
        {FILTERS.map((entry) => {
          const count = entry.id === 'all' ? ideas.length : ideas.filter((idea) => idea.status === entry.id).length;
          return (
            <button
              key={entry.id}
              type="button"
              onClick={() => setFilter(entry.id)}
              className={cn(
                'h-7 rounded-md px-2.5 text-xs font-medium transition-colors',
                filter === entry.id ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60',
              )}
            >
              {entry.label} <span className="tabular-nums text-muted-foreground">{count}</span>
            </button>
          );
        })}
      </div>
      {adding && (
        <NewIdea
          siteId={siteId}
          platforms={platforms}
          onDone={async (saved) => {
            setAdding(false);
            if (saved) await onChanged();
          }}
        />
      )}
      {shown.length ? (
        <ul className="divide-y">
          {shown.map((idea) => (
            <IdeaRow key={idea.id} idea={idea} busy={busy === idea.id} onAction={act} />
          ))}
        </ul>
      ) : (
        <div className="p-6">
          <EmptyState icon={Lightbulb} title="No ideas here" description="Generate a plan, or add an idea to the backlog yourself." />
        </div>
      )}
    </Panel>
  );
}
