import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, ClipboardCopy, Loader2, Pencil, Plus, RefreshCw, Send, Sparkles, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { confirmAction } from '@/components/confirm';
import { Loading, Panel, PanelHeader, StateDot } from '@/components/shell';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

/**
 * The template studio. The agent drafts a WhatsApp or SMS template from what it is for; code checks it
 * against Meta's and DLT's rules (shown under it); a manager submits it. WhatsApp goes to Meta through
 * MSG91 and its approval is read back here. SMS has no API: copy the text to the DLT portal, then paste
 * the DLT template ID (and MSG91's template ID) back.
 */

const STATUS = {
  draft: { tone: 'neutral', label: 'Draft' },
  submitting: { tone: 'warning', label: 'Submitting' },
  submitted: { tone: 'warning', label: 'With Meta for review' },
  registered: { tone: 'warning', label: 'Registered on DLT, waiting' },
  approved: { tone: 'success', label: 'Approved' },
  rejected: { tone: 'danger', label: 'Rejected' },
  paused: { tone: 'warning', label: 'Paused by Meta' },
};
const CHANNEL = { whatsapp: 'WhatsApp', sms: 'SMS (DLT)' };
const CATEGORY = { UTILITY: 'Utility', MARKETING: 'Marketing', 'service-implicit': 'Service Implicit' };

export function TemplatesPanel({ siteId, ready, seed = null }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  // A seed (from Learning: a better version of a template) opens the draft form filled in
  const [mode, setMode] = useState(seed ? 'draft' : null); // 'draft' | 'add' | null
  const [channelFilter, setChannelFilter] = useState('all');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api.messagingStudio(siteId));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [siteId]);

  useEffect(() => {
    load();
  }, [load]);

  const rows = (data?.templates ?? []).filter((row) => channelFilter === 'all' || row.channel === channelFilter);

  return (
    <div className="space-y-4">
      <Panel>
        <PanelHeader
          title="Templates"
          info="Every message the business starts needs an approved template: WhatsApp templates are approved by Meta, SMS templates by DLT. The agent drafts them; code checks each against the rules before it is submitted."
          description={data ? `${data.templates.length} in the studio${data.fromMsg91.length ? `, ${data.fromMsg91.length} more in MSG91` : ''}` : null}
          actions={
            <Button size="sm" variant="ghost" onClick={load} disabled={loading} aria-label="Refresh templates">
              {loading ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
            </Button>
          }
        />
        <div className="flex flex-wrap gap-1.5 border-b px-4 py-2">
          <Button size="sm" needs="write" onClick={() => setMode(mode === 'draft' ? null : 'draft')}>
            <Sparkles className="size-3.5" /> Draft with the agent
          </Button>
          <Button size="sm" variant="outline" needs="write" onClick={() => setMode(mode === 'add' ? null : 'add')}>
            <Plus className="size-3.5" /> Add by hand
          </Button>
        </div>
        {mode === 'draft' && <DraftForm siteId={siteId} seed={seed} onDone={(template) => { setMode(null); if (template) load(); }} />}
        {mode === 'add' && <AddForm siteId={siteId} onDone={(template) => { setMode(null); if (template) load(); }} />}
        {data?.syncError && (
          <p className="flex items-start gap-1.5 border-b px-4 py-2 text-xs text-amber-700 dark:text-amber-400">
            <AlertTriangle className="mt-0.5 size-3 shrink-0" /> Could not read the templates from MSG91, so WhatsApp approvals may be out of date: {data.syncError}
          </p>
        )}
        {!ready && <p className="border-b px-4 py-2 text-xs text-muted-foreground">Connect MSG91 in Settings to submit WhatsApp templates and read their approval.</p>}
        <div className="flex flex-wrap gap-1.5 border-b px-4 py-2">
          {[['all', 'All'], ['whatsapp', 'WhatsApp'], ['sms', 'SMS (DLT)']].map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setChannelFilter(id)}
              className={cn('rounded-full border px-2.5 py-0.5 text-xs', channelFilter === id ? 'border-primary bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted')}
            >
              {label}
            </button>
          ))}
        </div>
        {!data ? (
          <Loading label="Loading templates…" inset />
        ) : !rows.length ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">No templates here yet. Draft one with the agent, or add one you already have.</p>
        ) : (
          <ul className="divide-y">
            {rows.map((template) => (
              <TemplateRow key={template.id} siteId={siteId} template={template} onChanged={load} />
            ))}
          </ul>
        )}
      </Panel>

      {data?.fromMsg91?.length > 0 && (
        <Panel>
          <PanelHeader title="Also in MSG91" info="WhatsApp templates on your number that were made in MSG91 itself. They can be used by the app; the studio does not track them." />
          <ul className="divide-y">
            {data.fromMsg91.map((template) => (
              <li key={`${template.name}-${template.language}`} className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium [overflow-wrap:anywhere]">{template.name}</span>
                  <span className="text-xs text-muted-foreground">{template.language}</span>
                  <StateDot tone={STATUS[template.status]?.tone ?? 'neutral'}>{STATUS[template.status]?.label ?? template.status}</StateDot>
                </div>
                {template.body && <p className="mt-1 text-xs whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{template.body}</p>}
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}

function DraftForm({ siteId, seed = null, onDone }) {
  const [channel, setChannel] = useState(seed?.channel ?? 'whatsapp');
  const [purpose, setPurpose] = useState(seed ? `A clearer version of ${seed.name}, with the point first and a reason to reply: ` : '');
  const [category, setCategory] = useState('UTILITY');
  const [language, setLanguage] = useState('en');
  const [busy, setBusy] = useState(false);

  const draft = async () => {
    setBusy(true);
    try {
      const { template } = await api.draftMessagingTemplate(siteId, { channel, purpose, category, language });
      toast.success(`Drafted "${template.name}". Read it and its checks before you submit.`);
      onDone(template);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 border-b bg-muted/30 px-4 py-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="min-w-0 space-y-1">
          <Label className="text-xs">Channel</Label>
          <Select value={channel} onValueChange={setChannel}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="whatsapp">WhatsApp</SelectItem>
              <SelectItem value="sms">SMS (DLT)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {channel === 'whatsapp' && (
          <div className="min-w-0 space-y-1">
            <Label className="text-xs">Category</Label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="UTILITY">Utility (about their enquiry, call or policy)</SelectItem>
                <SelectItem value="MARKETING">Marketing (promotes something; costs more)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="min-w-0 space-y-1">
          <Label className="text-xs">Language</Label>
          <Input value={language} onChange={(event) => setLanguage(event.target.value)} placeholder="en" />
        </div>
      </div>
      <div className="min-w-0 space-y-1">
        <Label className="text-xs">What is it for?</Label>
        <Textarea value={purpose} onChange={(event) => setPurpose(event.target.value)} rows={2} placeholder="e.g. Remind a customer the day before their policy renews, and offer a call." />
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" needs="write" onClick={draft} disabled={busy || purpose.trim().length < 10}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />} Draft it
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onDone(null)} disabled={busy}>
          Cancel
        </Button>
        <span className="self-center text-xs text-muted-foreground">One AI call. Nothing is submitted until you submit it.</span>
      </div>
    </div>
  );
}

function AddForm({ siteId, onDone }) {
  const [form, setForm] = useState({ channel: 'sms', name: '', body: '', dltTemplateId: '', msg91TemplateId: '' });
  const [busy, setBusy] = useState(false);
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));

  const add = async () => {
    setBusy(true);
    try {
      const { template } = await api.addMessagingTemplate(siteId, form);
      toast.success(`Added "${template.name}".${template.msg91Linked ? ' It was added to MSG91 too.' : ''}`);
      if (template.msg91Note) toast.warning(`Not in MSG91 yet: ${template.msg91Note}`);
      onDone(template);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 border-b bg-muted/30 px-4 py-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <Label className="text-xs">Channel</Label>
          <Select value={form.channel} onValueChange={(channel) => set({ channel })}>
            <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="sms">SMS (DLT)</SelectItem>
              <SelectItem value="whatsapp">WhatsApp</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-0 space-y-1">
          <Label className="text-xs">Name</Label>
          <Input value={form.name} onChange={(event) => set({ name: event.target.value })} placeholder="e.g. missed_call_followup" />
        </div>
      </div>
      <div className="min-w-0 space-y-1">
        <Label className="text-xs">Text, exactly as registered</Label>
        <Textarea value={form.body} onChange={(event) => set({ body: event.target.value })} rows={3} placeholder={form.channel === 'sms' ? 'Hi {#var#}, we tried to call you about your {#var#} enquiry. … - TommyAndFurry' : 'Hi {{1}}, …'} />
      </div>
      {form.channel === 'sms' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="min-w-0 space-y-1">
            <Label className="text-xs">DLT template ID (if already approved)</Label>
            <Input value={form.dltTemplateId} onChange={(event) => set({ dltTemplateId: event.target.value.replace(/\D/g, '') })} placeholder="19 digits" inputMode="numeric" />
          </div>
          <div className="min-w-0 space-y-1">
            <Label className="text-xs">MSG91 SMS template ID (empty: the app adds it to MSG91)</Label>
            <Input value={form.msg91TemplateId} onChange={(event) => set({ msg91TemplateId: event.target.value.trim() })} placeholder="Only if it is already in MSG91" />
          </div>
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" needs="write" onClick={add} disabled={busy || !form.body.trim()}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />} Add
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onDone(null)} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function TemplateRow({ siteId, template, onChanged }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(null);
  const [ids, setIds] = useState({ dltTemplateId: template.dltTemplateId ?? '', msg91TemplateId: template.msg91TemplateId ?? '' });
  const status = STATUS[template.status] ?? { tone: 'neutral', label: template.status };
  const isSms = template.channel === 'sms';
  const locked = isSms ? template.status === 'approved' : ['submitted', 'submitting', 'approved', 'paused'].includes(template.status);
  const blocking = (template.checks ?? []).some((check) => check.level === 'block');

  const run = async (kind, work) => {
    setBusy(kind);
    try {
      await work();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const submit = () =>
    run('submit', async () => {
      const ok = await confirmAction(
        isSms
          ? { title: 'Mark as registered on DLT?', description: 'Do this after you pasted the text on the DLT portal and submitted it there. Paste the DLT template ID here once it is approved.', confirmLabel: 'Mark registered', destructive: false }
          : { title: `Submit "${template.name}" to Meta?`, description: 'MSG91 sends it to Meta for review (minutes to a day). Its text cannot change after this; a rejected one can be fixed and submitted under a new name.', confirmLabel: 'Submit', destructive: false },
      );
      if (!ok) return;
      await api.submitMessagingTemplate(siteId, template.id);
      toast.success(isSms ? 'Marked as registered on DLT.' : 'Submitted to Meta for review.');
      onChanged();
    });

  const remove = () =>
    run('remove', async () => {
      const inMsg91 = !isSms && template.status !== 'draft';
      const ok = await confirmAction({
        title: `Remove "${template.name}" from the studio?`,
        description: inMsg91 ? 'It stays in MSG91 (and with Meta); only the studio forgets it.' : 'The template is deleted from the studio. Nothing was submitted, so nothing else changes.',
        confirmLabel: 'Remove',
      });
      if (!ok) return;
      await api.removeMessagingTemplate(siteId, template.id);
      onChanged();
    });

  const saveIds = () =>
    run('ids', async () => {
      const { template: saved } = await api.updateMessagingTemplate(siteId, template.id, ids);
      toast.success(saved.msg91Linked ? 'Saved, and added to MSG91.' : 'Saved.');
      if (saved.msg91Note) toast.warning(`Not in MSG91 yet: ${saved.msg91Note}`);
      onChanged();
    });

  const linkMsg91 = () =>
    run('msg91', async () => {
      await api.linkMessagingTemplate(siteId, template.id);
      toast.success('Added to MSG91. It is ready to send.');
      onChanged();
    });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(template.body);
      toast.success('Copied. Paste it on the DLT portal exactly as it is.');
    } catch {
      toast.error('Could not copy: select the text and copy it.');
    }
  };

  if (editing) return <EditRow siteId={siteId} template={template} onDone={(changed) => { setEditing(false); if (changed) onChanged(); }} />;

  return (
    <li className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-[13px] font-semibold [overflow-wrap:anywhere]">{template.name}</span>
          <span className="rounded-full bg-muted px-1.5 text-[10px] text-muted-foreground">{CHANNEL[template.channel]}</span>
          {template.category && <span className="rounded-full bg-muted px-1.5 text-[10px] text-muted-foreground">{CATEGORY[template.category] ?? template.category}</span>}
          <StateDot tone={status.tone}>{status.label}</StateDot>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {isSms && template.status === 'approved' && template.dltTemplateId && !template.msg91TemplateId && (
            <Button size="sm" needs="write" onClick={linkMsg91} disabled={busy != null}>
              {busy === 'msg91' ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />} Add to MSG91
            </Button>
          )}
          {isSms && (
            <Button size="sm" variant="outline" onClick={copy}>
              <ClipboardCopy className="size-3.5" /> Copy text
            </Button>
          )}
          {!locked && (
            <Button size="sm" variant="outline" needs="write" onClick={() => setEditing(true)} disabled={busy != null}>
              <Pencil className="size-3.5" /> Edit
            </Button>
          )}
          {['draft', 'rejected'].includes(template.status) && (
            <Button size="sm" needs="manage" onClick={submit} disabled={busy != null || blocking}>
              {busy === 'submit' ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />} {isSms ? "I've submitted it on DLT" : 'Submit to Meta'}
            </Button>
          )}
          <Button size="sm" variant="ghost" needs="write" onClick={remove} disabled={busy != null} aria-label={`Remove ${template.name}`}>
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      </div>

      {template.purpose && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">For: {template.purpose}</p>}
      <div className="rounded-md bg-muted/40 px-3 py-2 text-[13px]">
        {template.header && <p className="font-semibold [overflow-wrap:anywhere]">{template.header}</p>}
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{template.body}</p>
        {template.footer && <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">{template.footer}</p>}
        {template.buttons?.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {template.buttons.map((button, index) => (
              <span key={index} className="rounded-md border bg-background px-2 py-0.5 text-xs">
                {button.text}
                {button.type === 'URL' && <span className="text-muted-foreground"> · link</span>}
                {button.type === 'PHONE_NUMBER' && <span className="text-muted-foreground"> · call</span>}
              </span>
            ))}
          </div>
        )}
      </div>
      {template.meanings?.length > 0 && (
        <ul className="grid gap-x-4 gap-y-0.5 text-xs text-muted-foreground sm:grid-cols-2">
          {template.meanings.map((meaning, index) => (
            <li key={index} className="[overflow-wrap:anywhere]">
              <span className="font-medium text-foreground">{isSms ? `Variable ${index + 1}` : `{{${index + 1}}}`}</span>: {meaning || '—'}
              {template.samples?.[index] ? ` (e.g. ${template.samples[index]})` : ''}
            </li>
          ))}
        </ul>
      )}
      {template.rejectedReason && <p className="text-xs text-red-700 [overflow-wrap:anywhere] dark:text-red-400">Rejected: {template.rejectedReason}. Edit it to fix it and submit again.</p>}
      {template.checks?.length > 0 && !locked && (
        <ul className="space-y-0.5">
          {template.checks.map((check, index) => (
            <li key={`${check.code}-${index}`} className={cn('flex items-start gap-1.5 text-xs', check.level === 'block' ? 'text-red-700 dark:text-red-400' : 'text-amber-700 dark:text-amber-400')}>
              <AlertTriangle className="mt-0.5 size-3 shrink-0" />
              <span className="[overflow-wrap:anywhere]">{check.words}</span>
            </li>
          ))}
        </ul>
      )}
      {!template.checks?.length && !locked && (
        <p className="flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
          <Check className="size-3" /> Passes the checks.
        </p>
      )}
      {isSms && ['registered', 'approved', 'rejected', 'draft'].includes(template.status) && (
        <div className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <div className="min-w-0 space-y-1">
            <Label className="text-xs">DLT template ID</Label>
            <Input value={ids.dltTemplateId} onChange={(event) => setIds((current) => ({ ...current, dltTemplateId: event.target.value.replace(/\D/g, '') }))} placeholder="19 digits, once approved" inputMode="numeric" />
          </div>
          <div className="min-w-0 space-y-1">
            <Label className="text-xs">MSG91 SMS template ID</Label>
            <Input value={ids.msg91TemplateId} onChange={(event) => setIds((current) => ({ ...current, msg91TemplateId: event.target.value.trim() }))} placeholder="After it is added in MSG91" />
          </div>
          <Button size="sm" variant="outline" needs="write" onClick={saveIds} disabled={busy != null || (ids.dltTemplateId === (template.dltTemplateId ?? '') && ids.msg91TemplateId === (template.msg91TemplateId ?? ''))}>
            {busy === 'ids' ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} Save IDs
          </Button>
        </div>
      )}
    </li>
  );
}

function EditRow({ siteId, template, onDone }) {
  const isSms = template.channel === 'sms';
  const [form, setForm] = useState({
    name: template.name,
    body: template.body,
    header: template.header ?? '',
    footer: template.footer ?? '',
    category: template.category,
    samples: template.samples ?? [],
    meanings: template.meanings ?? [],
  });
  const [busy, setBusy] = useState(false);
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const count = isSms ? (form.body.match(/\{#[a-z]{2,20}#\}/gi) ?? []).length : new Set([...form.body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((match) => match[1])).size;
  const setAt = (key, index, value) => set({ [key]: Array.from({ length: Math.max(count, form[key].length) }, (_, i) => (i === index ? value : form[key][i] ?? '')) });

  const save = async () => {
    setBusy(true);
    try {
      const body = { name: form.name, body: form.body, samples: form.samples.slice(0, count), meanings: form.meanings.slice(0, count) };
      if (!isSms) Object.assign(body, { header: form.header, footer: form.footer, category: form.category });
      const { template: saved } = await api.updateMessagingTemplate(siteId, template.id, body);
      toast.success(saved.name !== template.name ? `Saved as "${saved.name}".` : 'Saved.');
      onDone(true);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="space-y-3 bg-muted/30 px-4 py-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <Label className="text-xs">Name</Label>
          <Input value={form.name} onChange={(event) => set({ name: event.target.value })} />
        </div>
        {!isSms && (
          <div className="min-w-0 space-y-1">
            <Label className="text-xs">Category</Label>
            <Select value={form.category} onValueChange={(category) => set({ category })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="UTILITY">Utility</SelectItem>
                <SelectItem value="MARKETING">Marketing</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
      {!isSms && (
        <div className="min-w-0 space-y-1">
          <Label className="text-xs">Header (optional, no variables)</Label>
          <Input value={form.header} onChange={(event) => set({ header: event.target.value })} maxLength={60} />
        </div>
      )}
      <div className="min-w-0 space-y-1">
        <Label className="text-xs">{isSms ? 'Text ({#var#} for each part that changes)' : 'Message ({{1}}, {{2}} for the parts that change)'}</Label>
        <Textarea value={form.body} onChange={(event) => set({ body: event.target.value })} rows={4} />
      </div>
      {!isSms && (
        <div className="min-w-0 space-y-1">
          <Label className="text-xs">Footer (optional)</Label>
          <Input value={form.footer} onChange={(event) => set({ footer: event.target.value })} maxLength={60} />
        </div>
      )}
      {count > 0 && (
        <div className="space-y-2">
          {Array.from({ length: count }, (_, index) => (
            <div key={index} className="grid gap-2 sm:grid-cols-[auto_1fr_1fr] sm:items-center">
              <span className="text-xs font-medium">{isSms ? `Variable ${index + 1}` : `{{${index + 1}}}`}</span>
              <Input value={form.meanings[index] ?? ''} onChange={(event) => setAt('meanings', index, event.target.value)} placeholder="What fills it" aria-label={`What fills variable ${index + 1}`} />
              <Input value={form.samples[index] ?? ''} onChange={(event) => setAt('samples', index, event.target.value)} placeholder="Sample value" aria-label={`Sample for variable ${index + 1}`} />
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" needs="write" onClick={save} disabled={busy || !form.body.trim()}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} Save
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onDone(false)} disabled={busy}>
          <X className="size-3.5" /> Cancel
        </Button>
        {template.status === 'rejected' && !isSms && <span className="self-center text-xs text-muted-foreground">Saving makes a new draft with a new name: Meta keeps the rejected one.</span>}
      </div>
    </li>
  );
}
