import { useCallback, useEffect, useState } from 'react';
import { Check, Loader2, Pause, Pencil, Play, Plus, RefreshCw, Rocket, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { confirmAction } from '@/components/confirm';
import { Loading, Panel, PanelHeader, StateDot } from '@/components/shell';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { SendingOffNote, TemplateChooser, useSendableTemplates, useSendingOn, VariableMapEditor } from './sendKit';

/**
 * Journeys: a few messages over time to each person an event brings in (a new enquiry, a missed call, a call's
 * outcome). Each person stops by themselves when they reply, speak with us on a call, say no, or opt out. Only
 * events after the journey is approved bring people in.
 */

const STATUS = { draft: { tone: 'neutral', label: 'Draft' }, active: { tone: 'success', label: 'On' }, paused: { tone: 'warning', label: 'Paused' } };
const TRIGGER = { enquiry: 'A new enquiry comes in', missed: 'A call is missed (all tries)', outcome: "A call ends with an outcome" };
const OUTCOMES = { interested: 'Interested', callback: 'Wants a callback', needs_human: 'Needs a person', not_interested: 'Not interested', no_conversation: 'No conversation' };
const SOURCES = { form: 'Website form', 'website-request': 'Asked to be called', 'website-journey': 'Unfinished quote', upload: 'Uploaded list', agent: "An agent's lead", whatsapp: 'WhatsApp' };

const emptyStep = (delayHours = 0) => ({ delayHours, channel: 'whatsapp', templateName: '', variableMap: [] });

export function JourneysPanel({ siteId, ready }) {
  const [list, setList] = useState(null);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(null); // a journey, or {} for a new one
  const templates = useSendableTemplates(siteId);
  const sendingOn = useSendingOn(siteId);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setList((await api.messagingJourneys(siteId)).journeys);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [siteId]);

  useEffect(() => {
    load();
  }, [load]);

  if (editing) return <JourneyForm siteId={siteId} templates={templates} journey={editing.id ? editing : null} onDone={() => { setEditing(null); load(); }} />;

  return (
    <Panel>
      <PanelHeader
        title="Journeys"
        info="A few messages over time to each person an event brings in. Each person stops when they reply, speak with us on a call, say no or opt out. Only events after a journey is approved bring people in."
        description={list ? `${list.filter((journey) => journey.status === 'active').length} on` : null}
        actions={
          <Button size="sm" variant="ghost" onClick={load} disabled={loading} aria-label="Refresh journeys">
            {loading ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
          </Button>
        }
      />
      <SendingOffNote siteId={siteId} on={sendingOn} />
      <div className="flex flex-wrap gap-1.5 border-b px-4 py-2">
        <Button size="sm" needs="write" onClick={() => setEditing({})} disabled={!ready}>
          <Plus className="size-3.5" /> New journey
        </Button>
      </div>
      {!list ? (
        <Loading label="Loading journeys…" inset />
      ) : !list.length ? (
        <p className="px-4 py-10 text-center text-sm text-muted-foreground">No journeys yet. For example: after a missed call, a WhatsApp at once and a reminder a day later, stopping when they reply.</p>
      ) : (
        <ul className="divide-y">
          {list.map((journey) => (
            <JourneyRow key={journey.id} siteId={siteId} journey={journey} sendingOn={sendingOn} onEdit={() => setEditing(journey)} onChanged={load} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function JourneyRow({ siteId, journey, onEdit, onChanged }) {
  const [busy, setBusy] = useState(null);
  const status = STATUS[journey.status] ?? { tone: 'neutral', label: journey.status };
  const run = async (kind, work, words) => {
    setBusy(kind);
    try {
      await work();
      if (words) toast.success(words);
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };
  const approve = async () => {
    const ok = await confirmAction({
      title: `Switch on "${journey.name}"?`,
      description: `From now on, everyone matching "${TRIGGER[journey.trigger?.type]}" gets these ${journey.steps.length} message${journey.steps.length === 1 ? '' : 's'}, each paid for, until they reply, speak with us or opt out. People from before now are not included. Consent: "${journey.consentNote ?? '—'}". By approving you confirm they agreed to hear from you.`,
      confirmLabel: 'Approve and switch on',
      destructive: false,
    });
    if (ok) run('approve', () => api.approveMessagingJourney(siteId, journey.id, { consentConfirmed: true }), 'Switched on.');
  };
  const remove = async () => {
    const ok = await confirmAction({ title: `Remove "${journey.name}"?`, description: 'Nobody new joins and people in it get nothing more. What was sent stays sent.', confirmLabel: 'Remove' });
    if (ok) run('remove', () => api.removeMessagingJourney(siteId, journey.id), 'Removed.');
  };

  const stops = Object.entries(journey.stops ?? {});
  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-[13px] font-semibold [overflow-wrap:anywhere]">{journey.name}</span>
          <StateDot tone={status.tone}>{status.label}</StateDot>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {journey.status === 'draft' && (
            <>
              <Button size="sm" needs="approve" onClick={approve} disabled={busy != null}>
                {busy === 'approve' ? <Loader2 className="size-3.5 animate-spin" /> : <Rocket className="size-3.5" />} Approve and switch on
              </Button>
              <Button size="sm" variant="outline" needs="write" onClick={onEdit} disabled={busy != null}>
                <Pencil className="size-3.5" /> Edit
              </Button>
            </>
          )}
          {journey.status === 'active' && (
            <Button size="sm" variant="outline" needs="write" onClick={() => run('pause', () => api.pauseMessagingJourney(siteId, journey.id), 'Paused.')} disabled={busy != null}>
              <Pause className="size-3.5" /> Pause
            </Button>
          )}
          {journey.status === 'paused' && (
            <>
              <Button size="sm" needs="approve" onClick={() => run('resume', () => api.resumeMessagingJourney(siteId, journey.id), 'Resumed.')} disabled={busy != null}>
                <Play className="size-3.5" /> Resume
              </Button>
              <Button size="sm" variant="outline" needs="write" onClick={onEdit} disabled={busy != null}>
                <Pencil className="size-3.5" /> Edit
              </Button>
            </>
          )}
          <Button size="sm" variant="ghost" needs="write" onClick={remove} disabled={busy != null} aria-label={`Remove ${journey.name}`}>
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        When: {TRIGGER[journey.trigger?.type] ?? '—'}
        {journey.trigger?.outcomes?.length ? ` (${journey.trigger.outcomes.map((outcome) => OUTCOMES[outcome] ?? outcome).join(', ')})` : ''}
        {journey.trigger?.sources?.length ? ` from ${journey.trigger.sources.map((source) => SOURCES[source] ?? source).join(', ')}` : ''}
        {journey.trigger?.categories?.length ? `, about ${journey.trigger.categories.join(', ')}` : ''}
      </p>
      <ol className="space-y-0.5 text-xs">
        {journey.steps.map((step, index) => (
          <li key={index} className="[overflow-wrap:anywhere]">
            <span className="font-medium">{index + 1}.</span> {index === 0 ? (step.delayHours ? `${step.delayHours} h after` : 'At once') : `${step.delayHours} h later`}: {step.channel === 'sms' ? 'SMS' : 'WhatsApp'} {step.templateName}
          </li>
        ))}
      </ol>
      {journey.total > 0 && (
        <p className="text-xs text-muted-foreground">
          {journey.total} people: {journey.counts.active ?? 0} in progress, {journey.counts.done ?? 0} finished, {journey.counts.stopped ?? 0} stopped
          {stops.length ? ` (${stops.map(([reason, count]) => `${count} ${reason}`).join(', ')})` : ''}
        </p>
      )}
      {journey.pausedReason && journey.status === 'paused' && <p className="text-xs text-amber-700 dark:text-amber-400 [overflow-wrap:anywhere]">Paused: {journey.pausedReason}</p>}
    </li>
  );
}

function JourneyForm({ siteId, templates, journey, onDone }) {
  const [form, setForm] = useState(() =>
    journey
      ? { name: journey.name, trigger: { categories: [], sources: [], outcomes: [], ...journey.trigger }, steps: journey.steps.map(({ delayHours, channel, templateName, variableMap }) => ({ delayHours, channel, templateName, variableMap })), consentNote: journey.consentNote ?? '' }
      : { name: '', trigger: { type: 'missed', categories: [], sources: [], outcomes: [] }, steps: [emptyStep(0)], consentNote: '' },
  );
  const [busy, setBusy] = useState(false);
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const setTrigger = (patch) => setForm((current) => ({ ...current, trigger: { ...current.trigger, ...patch } }));
  const setStep = (index, patch) => setForm((current) => ({ ...current, steps: current.steps.map((step, i) => (i === index ? { ...step, ...patch } : step)) }));
  const countFor = (step) => ((step.channel === 'sms' ? templates.sms : templates.whatsapp) ?? []).find((template) => template.name === step.templateName)?.variables ?? 0;
  const toggle = (key, id) => setTrigger({ [key]: form.trigger[key].includes(id) ? form.trigger[key].filter((item) => item !== id) : [...form.trigger[key], id] });

  const save = async () => {
    setBusy(true);
    try {
      const steps = form.steps.map((step) => ({ ...step, variableMap: Array.from({ length: countFor(step) }, (_, index) => step.variableMap[index] ?? { source: index === 0 ? 'name' : 'text', value: '' }) }));
      const body = { ...form, steps };
      if (journey) await api.updateMessagingJourney(siteId, journey.id, body);
      else await api.createMessagingJourney(siteId, body);
      toast.success('Saved as a draft. Approve it to switch it on.');
      onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel>
      <PanelHeader title={journey ? 'Edit journey' : 'New journey'} info={null} />
      <div className="space-y-4 px-4 py-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="min-w-0 space-y-1">
            <Label className="text-xs">Name</Label>
            <Input value={form.name} onChange={(event) => set({ name: event.target.value })} placeholder="e.g. After a missed call" />
          </div>
          <div className="min-w-0 space-y-1">
            <Label className="text-xs">Starts when</Label>
            <Select value={form.trigger.type} onValueChange={(type) => setTrigger({ type })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(TRIGGER).map(([id, label]) => (
                  <SelectItem key={id} value={id}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        {form.trigger.type === 'outcome' && (
          <Chips label="Outcomes" options={OUTCOMES} value={form.trigger.outcomes} onToggle={(id) => toggle('outcomes', id)} />
        )}
        {form.trigger.type === 'enquiry' && <Chips label="Where the enquiry came from (none = all)" options={SOURCES} value={form.trigger.sources} onToggle={(id) => toggle('sources', id)} />}
        <div className="min-w-0 space-y-1">
          <Label className="text-xs">Only these categories (comma-separated, empty = all)</Label>
          <Input value={form.trigger.categories.join(', ')} onChange={(event) => setTrigger({ categories: event.target.value.split(',').map((value) => value.trim()).filter(Boolean) })} placeholder="e.g. pet" />
        </div>

        <div className="space-y-3 border-t pt-4">
          <p className="text-[13px] font-medium">Steps</p>
          {form.steps.map((step, index) => (
            <div key={index} className="space-y-3 rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold">Step {index + 1}</span>
                {form.steps.length > 1 && (
                  <Button size="sm" variant="ghost" onClick={() => set({ steps: form.steps.filter((_, i) => i !== index) })} aria-label={`Remove step ${index + 1}`}>
                    <X className="size-3.5" />
                  </Button>
                )}
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="min-w-0 space-y-1">
                  <Label className="text-xs">{index === 0 ? 'Hours after the event' : 'Hours after the step before'}</Label>
                  <Input type="number" min={index === 0 ? 0 : 12} value={step.delayHours} onChange={(event) => setStep(index, { delayHours: Number(event.target.value) })} />
                </div>
                <div className="min-w-0 space-y-1">
                  <Label className="text-xs">Channel</Label>
                  <Select value={step.channel} onValueChange={(channel) => setStep(index, { channel, templateName: '', variableMap: [] })}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="whatsapp">WhatsApp</SelectItem>
                      <SelectItem value="sms">SMS</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <TemplateChooser channel={step.channel} value={step.templateName} onChange={(templateName) => setStep(index, { templateName, variableMap: [] })} templates={templates} />
              </div>
              <VariableMapEditor count={countFor(step)} value={step.variableMap} onChange={(variableMap) => setStep(index, { variableMap })} allowColumns={false} />
            </div>
          ))}
          {form.steps.length < 5 && (
            <Button size="sm" variant="outline" onClick={() => set({ steps: [...form.steps, emptyStep(24)] })}>
              <Plus className="size-3.5" /> Add a step
            </Button>
          )}
        </div>

        <div className="min-w-0 space-y-1 border-t pt-4">
          <Label className="text-xs">How these people agreed to hear from you</Label>
          <Input value={form.consentNote} onChange={(event) => set({ consentNote: event.target.value })} placeholder="e.g. They sent an enquiry and agreed to WhatsApp updates" maxLength={300} />
        </div>

        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" needs="write" onClick={save} disabled={busy || !form.name.trim() || form.steps.some((step) => !step.templateName)}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} Save draft
          </Button>
          <Button size="sm" variant="ghost" onClick={onDone} disabled={busy}>
            Cancel
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function Chips({ label, options, value, onToggle }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(options).map(([id, text]) => {
          const on = value.includes(id);
          return (
            <button key={id} type="button" onClick={() => onToggle(id)} className={cn('rounded-full border px-2.5 py-0.5 text-xs', on ? 'border-primary bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted')}>
              {text}
            </button>
          );
        })}
      </div>
    </div>
  );
}
