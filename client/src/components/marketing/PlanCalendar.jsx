import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Archive, Check, CheckCircle2, FileText, Loader2, PenLine, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Panel, StateDot } from '@/components/shell';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { AreaField, Field, SelectField, TextField, humanize } from './fields';
import { confirmAction } from '@/components/confirm';

/**
 * One plan as a calendar: a week grid of posts, each opening an editor in a dialog that also shows why the post
 * exists — its angle, its rationale, and the research evidence behind it.
 *
 * Moving a post is editing its date; there is no drag-and-drop, because a date field works the same
 * on a phone and with a keyboard.
 */

const PLAN_TONE = { draft: 'info', accepted: 'success', archived: 'neutral' };

const dayLabel = (iso, options = { weekday: 'short', day: 'numeric' }) =>
  new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
const addDays = (iso, days) => new Date(new Date(`${iso}T00:00:00Z`).getTime() + days * 86_400_000).toISOString().slice(0, 10);
export const periodLabel = (plan) =>
  `${dayLabel(plan.periodStart, { day: 'numeric', month: 'short' })} – ${dayLabel(plan.periodEnd, { day: 'numeric', month: 'short', year: 'numeric' })}`;

export function PlatformBadge({ platform, className }) {
  return (
    <span className={cn('rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground', className)}>
      {humanize(platform)}
    </span>
  );
}

function ItemEditor({ siteId, plan, item, idea, options, onClose, onChanged }) {
  const creating = !item.id;
  const [form, setForm] = useState({
    title: item.title ?? '',
    scheduledDate: item.scheduledDate,
    scheduledTime: item.scheduledTime ?? '',
    platform: item.platform ?? 'linkedin',
    format: item.format ?? '',
    notes: item.notes ?? '',
    status: item.status ?? 'planned',
  });
  const [busy, setBusy] = useState(null);
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));
  const formats = options.platformFormats[form.platform] ?? [];
  const readOnly = plan.status === 'archived';

  const save = async (event) => {
    event.preventDefault();
    setBusy('save');
    try {
      const body = { ...form, scheduledTime: form.scheduledTime || null, format: formats.includes(form.format) ? form.format : formats[0] };
      if (creating) await api.addPlanItem(siteId, plan.id, body);
      else await api.updatePlanItem(siteId, plan.id, item.id, body);
      toast.success(creating ? 'Post added to the plan' : 'Post updated');
      await onChanged();
      onClose();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!(await confirmAction({ title: 'Take this off the calendar?', description: 'The idea goes back to the backlog; content already written for it is kept.', confirmLabel: 'Remove' }))) return;
    setBusy('remove');
    try {
      await api.removePlanItem(siteId, plan.id, item.id);
      toast.success('Removed from the calendar; the idea is back in the backlog');
      await onChanged();
      onClose();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{creating ? 'Add a post' : readOnly ? 'Post' : 'Edit post'}</DialogTitle>
        <DialogDescription>
          {creating
            ? 'It gets an idea of its own, so it is listed with the rest of this plan’s ideas.'
            : readOnly
              ? 'This plan is archived, so its posts can no longer be changed.'
              : 'Saved to the plan. Nothing is written or published from here.'}
        </DialogDescription>
      </DialogHeader>
      <div className={cn('grid gap-5', idea && 'md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]')}>
        <form id="plan-item-form" className="min-w-0 space-y-3" onSubmit={save}>
          <TextField id="item-title" label="Title" value={form.title} onChange={set('title')} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="item-date" label="Date">
              <Input id="item-date" type="date" value={form.scheduledDate} onChange={(event) => set('scheduledDate')(event.target.value)} />
            </Field>
            <Field id="item-time" label="Time" hint={`In the business's time zone (${item.timezone ?? 'from the brand profile'}).`}>
              <Input id="item-time" type="time" value={form.scheduledTime} onChange={(event) => set('scheduledTime')(event.target.value)} />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <SelectField
              id="item-platform"
              label="Platform"
              value={form.platform}
              onChange={(value) => setForm((current) => ({ ...current, platform: value ?? current.platform, format: '' }))}
              options={Object.keys(options.platformFormats)}
              empty="Choose"
            />
            <SelectField id="item-format" label="Format" value={formats.includes(form.format) ? form.format : formats[0]} onChange={set('format')} options={formats} empty="Choose" />
            {!creating && <SelectField id="item-status" label="Status" value={form.status} onChange={set('status')} options={['planned', 'cancelled']} empty={null} />}
          </div>
          <AreaField id="item-notes" label="Notes" value={form.notes} onChange={set('notes')} rows={2} />
        </form>

        {idea && (
          <div className="min-w-0 space-y-3 rounded-md bg-muted/40 p-3 text-[13px]">
            <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Why this post</div>
            {idea.angle && <p>{idea.angle}</p>}
            {idea.rationale && <p className="text-muted-foreground">{idea.rationale}</p>}
            {idea.opportunity && (
              <div className="space-y-1 border-t pt-2">
                <div className="text-xs">
                  <span className="font-medium">Evidence:</span> {idea.opportunity.title}{' '}
                  <span className="text-muted-foreground">
                    ({(idea.opportunity.sources ?? [idea.opportunity.source]).join(' + ')}, score {idea.opportunity.score})
                  </span>
                </div>
                <ul className="list-disc pl-4 text-xs text-muted-foreground">
                  {(idea.opportunity.reasons ?? []).map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </div>
            )}
            {(idea.campaign || idea.persona || idea.offering || idea.cta) && (
              <div className="space-y-0.5 border-t pt-2 text-xs text-muted-foreground">
                {idea.campaign && <div>Campaign: {idea.campaign}</div>}
                {idea.persona && <div>For: {idea.persona}</div>}
                {idea.offering && <div>Offering: {idea.offering}</div>}
                {idea.cta && <div>Call to action: {idea.cta}</div>}
              </div>
            )}
          </div>
        )}
      </div>

      {!creating && item.contentId && (
        <Link to={`/marketing/${siteId}/content?open=${item.contentId}`} className="inline-flex items-center gap-1.5 text-[13px] text-primary hover:underline">
          <FileText className="size-3.5" /> This post is written: open it
        </Link>
      )}
      {!creating && !item.contentId && plan.status === 'accepted' && item.status === 'planned' && (
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            needs="write"
            disabled={Boolean(busy)}
            onClick={async () => {
              setBusy('write');
              try {
                await api.writePlanContent(siteId, plan.id, item.id);
                toast.success('Writing this post; it appears on the Content screen in under a minute');
                await onChanged();
                onClose();
              } catch (err) {
                toast.error(err.message);
              } finally {
                setBusy(null);
              }
            }}
          >
            {busy === 'write' ? <Loader2 className="animate-spin" /> : <PenLine />} Write this post
          </Button>
        </div>
      )}

      {!readOnly && (
        // Pinned to the bottom of the dialog, so on a phone Save is reachable without scrolling past "why this post"
        <DialogFooter className="sticky -bottom-5 -mx-5 -mb-5 border-t bg-background px-5 py-3">
          {!creating && (
            // Destructive and rarer than saving, so it sits apart on the left
            <Button type="button" size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive sm:mr-auto" needs="write" disabled={Boolean(busy)} onClick={remove}>
              {busy === 'remove' ? <Loader2 className="animate-spin" /> : <Trash2 />}
              Remove from calendar
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" disabled={Boolean(busy)} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="plan-item-form" size="sm" needs="write" disabled={Boolean(busy) || !form.title.trim()}>
            {busy === 'save' && <Loader2 className="animate-spin" />}
            {creating ? 'Add post' : 'Save'}
          </Button>
        </DialogFooter>
      )}
    </>
  );
}

/**
 * The plan's theme: the person's, or the one the agent chose from the evidence (an occasion, the season, a trend).
 * Editable in place; pieces written after the edit carry the new theme.
 */
function PlanTheme({ siteId, plan, readOnly, onChanged }) {
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await api.updatePlan(siteId, plan.id, { theme: draft.trim() });
      toast.success(draft.trim() ? 'Theme saved; pieces written from now on carry it' : 'Theme removed');
      setDraft(null);
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };
  if (draft !== null) {
    return (
      <div className="flex max-w-xl flex-wrap items-center gap-2">
        <Input autoFocus value={draft} maxLength={300} onChange={(event) => setDraft(event.target.value)} placeholder="Forest + Pet" className="h-8 min-w-0 flex-1 text-[13px]" />
        <Button size="sm" className="h-8" needs="write" disabled={saving} onClick={save}>
          {saving ? <Loader2 className="animate-spin" /> : <Check />} Save
        </Button>
        <Button size="sm" variant="ghost" className="h-8" onClick={() => setDraft(null)}>
          Cancel
        </Button>
      </div>
    );
  }
  if (!plan.theme && readOnly) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
      <span className="font-medium">Theme:</span>
      {plan.theme ? <span className="text-muted-foreground">{plan.theme}</span> : <span className="text-muted-foreground">none</span>}
      {plan.themeBy === 'agent' && <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">chosen by the agent</span>}
      {!readOnly && (
        <Button size="sm" variant="ghost" className="h-6 px-1.5 text-xs text-muted-foreground" needs="write" onClick={() => setDraft(plan.theme ?? '')}>
          <PenLine className="size-3" /> {plan.theme ? 'Edit' : 'Add a theme'}
        </Button>
      )}
    </p>
  );
}

export function PlanCalendar({ siteId, view, options, onChanged, onRegenerate, regenerating }) {
  const { plan, items, ideas } = view;
  const [editing, setEditing] = useState(null); // an item, or { scheduledDate } for a new one
  const [busy, setBusy] = useState(null);
  const ideaFor = (item) => ideas.find((idea) => idea.id === item.ideaId) ?? null;
  const readOnly = plan.status === 'archived';

  const days = [];
  for (let day = plan.periodStart; day <= plan.periodEnd; day = addDays(day, 1)) days.push(day);
  const weeks = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));

  const setStatus = async (status) => {
    setBusy(status);
    try {
      await api.updatePlan(siteId, plan.id, { status });
      toast.success({ accepted: 'Plan accepted', draft: 'Plan reopened for changes', archived: 'Plan archived' }[status]);
      await onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  /** Queues every scheduled post of this accepted plan that has no content yet. */
  const writeAll = async () => {
    setBusy('write');
    try {
      const result = await api.writePlanContent(siteId, plan.id);
      toast.success(
        `Writing ${result.queued.length} post(s)${result.linked ? `, ${result.linked} already written for a campaign` : ''}. Follow them on the Content screen.`,
      );
      await onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!(await confirmAction({ title: 'Delete this plan?', description: 'Its calendar goes; ideas you added by hand go back to the backlog, and content already written is kept. This cannot be undone.' }))) return;
    setBusy('delete');
    try {
      await api.deletePlan(siteId, plan.id);
      toast.success('Plan deleted. Ideas you added by hand are back in the backlog.');
      await onChanged({ deleted: true });
    } catch (err) {
      toast.error(err.message);
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <Panel>
        <div className="space-y-3 p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[15px] font-semibold">{periodLabel(plan)}</h2>
                <StateDot tone={PLAN_TONE[plan.status]}>
                  <span className="text-xs">{plan.status}</span>
                </StateDot>
              </div>
              <p className="text-xs text-muted-foreground">
                {plan.source === 'ai' ? `AI plan · ${plan.provider}/${plan.model}` : 'Built from the evidence alone'}
                {plan.costUsd != null && ` · $${plan.costUsd.toFixed(3)}`}
                {view.research && ` · research of ${dayLabel(view.research.createdAt.slice(0, 10), { day: 'numeric', month: 'short' })}${view.research.trends ? ' with live trends' : ''}`}
                {plan.acceptedBy && ` · accepted by ${plan.acceptedBy}`}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {plan.status === 'draft' && (
                <>
                  <Button size="sm" needs="write" disabled={Boolean(busy)} onClick={() => setStatus('accepted')}>
                    {busy === 'accepted' ? <Loader2 className="animate-spin" /> : <Check />} Accept plan
                  </Button>
                  <Button size="sm" variant="outline" needs="write" disabled={Boolean(busy) || regenerating} onClick={onRegenerate}>
                    {regenerating ? <Loader2 className="animate-spin" /> : <RotateCcw />} Regenerate
                  </Button>
                  <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive" needs="write" disabled={Boolean(busy)} onClick={remove}>
                    <Trash2 /> Delete
                  </Button>
                </>
              )}
              {plan.status === 'accepted' && items.some((item) => item.status === 'planned' && !item.contentId) && (
                <Button size="sm" needs="write" disabled={Boolean(busy)} onClick={writeAll}>
                  {busy === 'write' ? <Loader2 className="animate-spin" /> : <PenLine />} Write this week’s content
                </Button>
              )}
              {plan.status === 'accepted' && items.some((item) => item.contentId) && (
                <Button asChild size="sm" variant="outline">
                  <Link to={`/marketing/${siteId}/content`}>
                    <FileText /> View content
                  </Link>
                </Button>
              )}
              {plan.status === 'accepted' && (
                <Button size="sm" variant="outline" needs="write" disabled={Boolean(busy)} onClick={() => setStatus('draft')}>
                  {busy === 'draft' ? <Loader2 className="animate-spin" /> : <RotateCcw />} Reopen
                </Button>
              )}
              {plan.status !== 'archived' && (
                <Button size="sm" variant="ghost" className="text-muted-foreground" needs="write" disabled={Boolean(busy)} onClick={() => setStatus('archived')}>
                  <Archive /> Archive
                </Button>
              )}
            </div>
          </div>
          <PlanTheme siteId={siteId} plan={plan} readOnly={readOnly} onChanged={onChanged} />
          {plan.summary && <p className="max-w-3xl text-[13px] leading-relaxed">{plan.summary}</p>}
          {plan.warnings?.length > 0 && (
            <Alert>
              <AlertTriangle className="size-4" />
              <AlertDescription>
                <ul className="list-disc pl-4">
                  {plan.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          )}
          <p className="text-xs text-muted-foreground">
            Times are defaults per platform until the agent has your own engagement data. Content is written from accepted
            plans only, and nothing is published from here.
          </p>
        </div>
      </Panel>

      {weeks.map((week) => (
        <div key={week[0]} className="grid gap-2 lg:grid-cols-7">
          {week.map((day) => {
            const dayItems = items.filter((item) => item.scheduledDate === day);
            return (
              <div key={day} className={cn('min-w-0 rounded-lg border bg-card p-2', !dayItems.length && 'hidden lg:block')}>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{dayLabel(day)}</span>
                  {!readOnly && (
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-6 text-muted-foreground"
                      needs="write"
                      title="Add a post on this day"
                      onClick={() => setEditing({ scheduledDate: day, timezone: items[0]?.timezone })}
                    >
                      <Plus className="size-3.5" />
                    </Button>
                  )}
                </div>
                <div className="space-y-1.5">
                  {dayItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setEditing(item)}
                      className={cn(
                        'w-full rounded-md border bg-background p-2 text-left transition-colors hover:border-primary/50 hover:bg-muted/40',
                        editing?.id === item.id && 'border-primary',
                        item.status === 'cancelled' && 'opacity-60',
                      )}
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] tabular-nums text-muted-foreground">{item.scheduledTime ?? '—'}</span>
                        <PlatformBadge platform={item.platform} />
                        <span className="text-[10px] text-muted-foreground">{item.format}</span>
                      </div>
                      <div className={cn('mt-1 line-clamp-3 text-[13px] leading-snug', item.status === 'cancelled' && 'line-through')}>
                        {item.title}
                      </div>
                      {ideaFor(item)?.campaign && <div className="mt-1 truncate text-[11px] text-primary">{ideaFor(item).campaign}</div>}
                      {item.contentId && (
                        <div className="mt-1 flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                          <CheckCircle2 className="size-3" /> Written
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ))}

      {!readOnly && (
        <Button size="sm" variant="outline" className="lg:hidden" needs="write" onClick={() => setEditing({ scheduledDate: plan.periodStart, timezone: items[0]?.timezone })}>
          <Plus /> Add a post
        </Button>
      )}

      <Dialog open={Boolean(editing)} onOpenChange={(open) => !open && setEditing(null)}>
        {/* Wider when the post has an idea behind it, so "why this post" sits beside the form */}
        <DialogContent
          className={editing?.id && ideaFor(editing) ? 'sm:max-w-3xl' : 'sm:max-w-xl'}
          // Editing an existing post focuses the dialog, not the title: focusing the title selects it, and the
          // next keystroke would replace it. A new post focuses the empty title, which is where typing starts.
          onOpenAutoFocus={(event) => {
            if (editing?.id) {
              event.preventDefault();
              event.currentTarget.focus();
            }
          }}
        >
          {editing && (
            <ItemEditor
              key={editing.id ?? `new-${editing.scheduledDate}`}
              siteId={siteId}
              plan={plan}
              item={editing}
              idea={editing.id ? ideaFor(editing) : null}
              options={options}
              onClose={() => setEditing(null)}
              onChanged={onChanged}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
