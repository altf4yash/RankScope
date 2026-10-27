import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Ban, Check, Eye, Loader2, Pause, Play, Plus, RefreshCw, Rocket, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { confirmAction } from '@/components/confirm';
import { Loading, Metric, MetricRow, Panel, PanelHeader, StateDot } from '@/components/shell';
import { Pager } from '@/components/marketing/TrackerKit';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { inr, listColumns, SendingOffNote, TemplateChooser, useSendableTemplates, useSendingOn, VariableMapEditor } from './sendKit';

/**
 * Bulk campaigns: one approved template to an audience. A person sets it up and previews who gets it and
 * what it costs; a person with the Approve level approves exactly that; the scheduler sends a batch every
 * 15 minutes within sending hours and the daily limit. Any change to an approved campaign needs approving again.
 */

const STATUS = {
  draft: { tone: 'neutral', label: 'Draft' },
  approving: { tone: 'warning', label: 'Approving' },
  sending: { tone: 'info', label: 'Sending' },
  paused: { tone: 'warning', label: 'Paused' },
  done: { tone: 'success', label: 'Done' },
  cancelled: { tone: 'neutral', label: 'Cancelled' },
};
const RECIPIENT = { pending: 'Waiting', sending: 'Sending', sent: 'Sent', failed: 'Failed', unknown: 'Unknown', blocked: 'Opted out', skipped: 'Skipped' };
const SOURCES = { enquiries: "AI calling's enquiries", conversations: 'People who wrote on WhatsApp', list: 'A list (paste or upload)' };
const OUTCOMES = { interested: 'Interested', callback: 'Wants a callback', not_interested: 'Not interested', needs_human: 'Needs a person', no_conversation: 'No conversation', wrong_number: 'Wrong number' };

export function CampaignsPanel({ siteId, ready }) {
  const [list, setList] = useState(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(null); // a campaign id, or 'new'
  const templates = useSendableTemplates(siteId);
  const sendingOn = useSendingOn(siteId);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setList((await api.messagingCampaigns(siteId)).campaigns);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [siteId]);

  useEffect(() => {
    load();
  }, [load]);

  if (open === 'new') return <CampaignForm siteId={siteId} templates={templates} onDone={(campaign) => { setOpen(campaign?.id ?? null); load(); }} />;
  if (open) return <CampaignDetail siteId={siteId} id={open} templates={templates} sendingOn={sendingOn} onBack={() => { setOpen(null); load(); }} />;

  return (
    <Panel>
      <PanelHeader
        title="Campaigns"
        info="One approved template sent to many people. Nothing is sent until a person with the Approve level approves it, and only within sending hours and the daily limit."
        description={list ? `${list.length} campaign${list.length === 1 ? '' : 's'}` : null}
        actions={
          <Button size="sm" variant="ghost" onClick={load} disabled={loading} aria-label="Refresh campaigns">
            {loading ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
          </Button>
        }
      />
      <SendingOffNote siteId={siteId} on={sendingOn} />
      <div className="flex flex-wrap gap-1.5 border-b px-4 py-2">
        <Button size="sm" needs="write" onClick={() => setOpen('new')} disabled={!ready}>
          <Plus className="size-3.5" /> New campaign
        </Button>
        {!ready && <span className="self-center text-xs text-muted-foreground">Connect MSG91 in Settings first.</span>}
      </div>
      {!list ? (
        <Loading label="Loading campaigns…" inset />
      ) : !list.length ? (
        <p className="px-4 py-10 text-center text-sm text-muted-foreground">No campaigns yet. A campaign sends one approved template to an audience you choose.</p>
      ) : (
        <ul className="divide-y">
          {list.map((campaign) => {
            const status = STATUS[campaign.status] ?? { tone: 'neutral', label: campaign.status };
            const sent = (campaign.counts?.sent ?? 0) + (campaign.counts?.failed ?? 0) + (campaign.counts?.blocked ?? 0) + (campaign.counts?.unknown ?? 0);
            return (
              <li key={campaign.id}>
                <button type="button" onClick={() => setOpen(campaign.id)} className="flex w-full min-w-0 flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-muted/50">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium">{campaign.name}</p>
                    <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                      {campaign.channel === 'sms' ? 'SMS' : 'WhatsApp'} · {campaign.templateName} · {SOURCES[campaign.audience?.source] ?? '—'}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-muted-foreground">
                    {campaign.total > 0 ? <span className="tabular-nums">{sent} / {campaign.total} sent</span> : campaign.estimate ? <span className="tabular-nums">{campaign.estimate.recipients} people · {inr(campaign.estimate.costInr)}</span> : null}
                    <StateDot tone={status.tone}>{status.label}</StateDot>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function emptyForm() {
  return { name: '', channel: 'whatsapp', templateName: '', variableMap: [], audience: { source: 'enquiries', filters: { sinceDays: 90, categories: [], outcomes: [] }, list: '' }, consentNote: '' };
}

function CampaignForm({ siteId, templates, campaign = null, onDone }) {
  const [form, setForm] = useState(() =>
    campaign
      ? { name: campaign.name, channel: campaign.channel, templateName: campaign.templateName, variableMap: campaign.variableMap ?? [], audience: { ...emptyForm().audience, ...campaign.audience, filters: { ...emptyForm().audience.filters, ...(campaign.audience?.filters ?? {}) } }, consentNote: campaign.consentNote ?? '' }
      : emptyForm(),
  );
  const [busy, setBusy] = useState(false);
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const setAudience = (patch) => setForm((current) => ({ ...current, audience: { ...current.audience, ...patch } }));
  const setFilters = (patch) => setForm((current) => ({ ...current, audience: { ...current.audience, filters: { ...current.audience.filters, ...patch } } }));
  const list = (form.channel === 'sms' ? templates.sms : templates.whatsapp) ?? [];
  const count = list.find((template) => template.name === form.templateName)?.variables ?? 0;

  const readFile = async (file) => {
    if (!file) return;
    if (file.size > 1_500_000) return toast.error('The file is too big: at most 10,000 rows.');
    setAudience({ list: await file.text() });
  };

  const save = async () => {
    setBusy(true);
    try {
      const body = { ...form, variableMap: Array.from({ length: count }, (_, index) => form.variableMap[index] ?? { source: index === 0 ? 'name' : 'text', value: '' }) };
      const result = campaign ? await api.updateMessagingCampaign(siteId, campaign.id, body) : await api.createMessagingCampaign(siteId, body);
      toast.success(campaign ? 'Saved. Preview it before you approve it.' : 'Campaign saved as a draft. Preview it next.');
      onDone(result.campaign);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel>
      <PanelHeader title={campaign ? 'Edit campaign' : 'New campaign'} info={null} />
      <div className="space-y-4 px-4 py-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="min-w-0 space-y-1">
            <Label className="text-xs">Name</Label>
            <Input value={form.name} onChange={(event) => set({ name: event.target.value })} placeholder="e.g. Diwali pet safety tips" />
          </div>
          <div className="min-w-0 space-y-1">
            <Label className="text-xs">Channel</Label>
            <Select value={form.channel} onValueChange={(channel) => set({ channel, templateName: '', variableMap: [] })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="whatsapp">WhatsApp</SelectItem>
                <SelectItem value="sms">SMS</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <TemplateChooser channel={form.channel} value={form.templateName} onChange={(templateName) => set({ templateName, variableMap: [] })} templates={templates} />
        {templates.error && form.channel === 'whatsapp' && <p className="text-xs text-amber-700 dark:text-amber-400">{templates.error}</p>}

        <div className="space-y-3 border-t pt-4">
          <div className="min-w-0 space-y-1">
            <Label className="text-xs">Who gets it</Label>
            <Select value={form.audience.source} onValueChange={(source) => setAudience({ source })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(SOURCES).map(([id, label]) => (
                  <SelectItem key={id} value={id}>{label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {form.audience.source !== 'list' && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="min-w-0 space-y-1">
                <Label className="text-xs">From the last … days</Label>
                <Input type="number" min={1} value={form.audience.filters.sinceDays ?? ''} onChange={(event) => setFilters({ sinceDays: event.target.value ? Number(event.target.value) : null })} placeholder="All time" />
              </div>
              {form.audience.source === 'enquiries' && (
                <div className="min-w-0 space-y-1">
                  <Label className="text-xs">Categories (comma-separated, empty = all)</Label>
                  <Input value={form.audience.filters.categories.join(', ')} onChange={(event) => setFilters({ categories: event.target.value.split(',').map((value) => value.trim()).filter(Boolean) })} placeholder="e.g. pet, health" />
                </div>
              )}
            </div>
          )}
          {form.audience.source === 'enquiries' && (
            <div className="space-y-1">
              <Label className="text-xs">Call outcomes (none ticked = all)</Label>
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(OUTCOMES).map(([id, label]) => {
                  const on = form.audience.filters.outcomes.includes(id);
                  return (
                    <button key={id} type="button" onClick={() => setFilters({ outcomes: on ? form.audience.filters.outcomes.filter((item) => item !== id) : [...form.audience.filters.outcomes, id] })} className={cn('rounded-full border px-2.5 py-0.5 text-xs', on ? 'border-primary bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted')}>
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {form.audience.source === 'list' && (
            <div className="space-y-1">
              <Label className="text-xs">The list: one number a line, or a CSV with a "phone" column (and "name", and any others)</Label>
              <Textarea value={form.audience.list} onChange={(event) => setAudience({ list: event.target.value })} rows={5} placeholder={'name,phone,city\nRahul Kumar,9812345678,Pune'} />
              <input type="file" accept=".csv,.txt,text/csv,text/plain" onChange={(event) => readFile(event.target.files?.[0])} className="block text-xs text-muted-foreground file:mr-2 file:rounded-md file:border file:bg-background file:px-2 file:py-1 file:text-xs" aria-label="Upload a CSV" />
            </div>
          )}
        </div>

        {count > 0 && (
          <div className="border-t pt-4">
            <VariableMapEditor count={count} value={form.variableMap} onChange={(variableMap) => set({ variableMap })} columns={form.audience.source === 'list' ? listColumns(form.audience.list) : []} allowColumns={form.audience.source === 'list'} />
          </div>
        )}

        <div className="min-w-0 space-y-1 border-t pt-4">
          <Label className="text-xs">How these people agreed to hear from you</Label>
          <Input value={form.consentNote} onChange={(event) => set({ consentNote: event.target.value })} placeholder="e.g. They sent an enquiry on our website and ticked the WhatsApp box" maxLength={300} />
          <p className="text-xs text-muted-foreground">WhatsApp and TRAI require consent. It is kept with the approval. Opted-out numbers are always left out.</p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" needs="write" onClick={save} disabled={busy || !form.name.trim() || !form.templateName}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} Save draft
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onDone(campaign)} disabled={busy}>
            Cancel
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function CampaignDetail({ siteId, id, templates, sendingOn, onBack }) {
  const [data, setData] = useState(null);
  const [preview, setPreview] = useState(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(null);
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);
  const [people, setPeople] = useState(null);

  const load = useCallback(async () => {
    try {
      setData(await api.messagingCampaign(siteId, id));
    } catch (err) {
      toast.error(err.message);
    }
  }, [siteId, id]);

  useEffect(() => {
    load();
  }, [load]);

  const started = data && ['sending', 'paused', 'done', 'cancelled'].includes(data.campaign.status);
  useEffect(() => {
    if (!started) return;
    api.messagingRecipients(siteId, id, { status: filter, page }).then(setPeople).catch((err) => toast.error(err.message));
  }, [siteId, id, started, filter, page, data?.total]);

  if (!data) return <Panel><Loading label="Loading the campaign…" inset /></Panel>;
  if (editing) return <CampaignForm siteId={siteId} templates={templates} campaign={data.campaign} onDone={() => { setEditing(false); setPreview(null); load(); }} />;

  const { campaign, counts, report, total } = data;
  const status = STATUS[campaign.status] ?? { tone: 'neutral', label: campaign.status };

  const run = async (kind, work) => {
    setBusy(kind);
    try {
      await work();
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const doPreview = () => run('preview', async () => setPreview(await api.previewMessagingCampaign(siteId, id)));

  const approve = () =>
    run('approve', async () => {
      const current = preview ?? (await api.previewMessagingCampaign(siteId, id));
      setPreview(current);
      if (current.problem) throw new Error(current.problem);
      const ok = await confirmAction({
        title: `Approve and send to ${current.estimate.recipients} people?`,
        description: `About ${inr(current.estimate.costInr)} from the MSG91 wallet (${inr(current.estimate.perMessage)} a message), over about ${current.estimate.days} day${current.estimate.days === 1 ? '' : 's'} at the daily limit. Consent: "${campaign.consentNote}". By approving you confirm these people agreed to hear from you. It cannot be unsent; you can pause it.`,
        confirmLabel: 'Approve and send',
        destructive: false,
      });
      if (!ok) return;
      await api.approveMessagingCampaign(siteId, id, { consentConfirmed: true });
      toast.success(sendingOn === false ? 'Approved. Turn on sending in Settings → Automation to start.' : 'Approved. The first batch goes out on the next check (within 15 minutes, inside sending hours).');
    });

  // Removing leaves the screen, so it does not reload the campaign it just deleted
  const remove = async () => {
    if (!(await confirmAction({ title: `Remove "${campaign.name}"?`, description: 'The draft is deleted. Nothing was sent.', confirmLabel: 'Remove' }))) return;
    try {
      await api.removeMessagingCampaign(siteId, id);
      toast.success('Removed.');
      onBack();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const act = (kind, call, words, confirm) =>
    run(kind, async () => {
      if (confirm && !(await confirmAction(confirm))) return;
      await call();
      toast.success(words);
    });

  return (
    <div className="space-y-4">
      <Panel>
        <div className="flex flex-wrap items-start justify-between gap-2 border-b px-4 py-3">
          <div className="flex min-w-0 items-start gap-2">
            <Button size="sm" variant="ghost" className="-ml-2" onClick={onBack} aria-label="Back to campaigns">
              <ArrowLeft className="size-4" />
            </Button>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{campaign.name}</p>
              <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {campaign.channel === 'sms' ? 'SMS' : 'WhatsApp'} · {campaign.templateName} · {SOURCES[campaign.audience?.source]}
                {campaign.audience?.listRows != null && ` (${campaign.audience.listRows} rows)`}
              </p>
            </div>
          </div>
          <StateDot tone={status.tone}>{status.label}</StateDot>
        </div>
        <SendingOffNote siteId={siteId} on={['sending', 'draft'].includes(campaign.status) ? sendingOn : null} />
        {campaign.pausedReason && campaign.status === 'paused' && <p className="border-b px-4 py-2 text-xs text-amber-700 dark:text-amber-400 [overflow-wrap:anywhere]">Paused: {campaign.pausedReason}</p>}
        <div className="flex flex-wrap gap-1.5 px-4 py-3">
          {campaign.status === 'draft' && (
            <>
              <Button size="sm" variant="outline" onClick={doPreview} disabled={busy != null}>
                {busy === 'preview' ? <Loader2 className="size-3.5 animate-spin" /> : <Eye className="size-3.5" />} Preview
              </Button>
              <Button size="sm" needs="approve" onClick={approve} disabled={busy != null}>
                {busy === 'approve' ? <Loader2 className="size-3.5 animate-spin" /> : <Rocket className="size-3.5" />} Approve and send
              </Button>
              <Button size="sm" variant="outline" needs="write" onClick={() => setEditing(true)} disabled={busy != null}>
                Edit
              </Button>
              <Button size="sm" variant="ghost" needs="write" onClick={remove} disabled={busy != null} aria-label="Remove campaign">
                <Trash2 className="size-3.5" />
              </Button>
            </>
          )}
          {campaign.status === 'sending' && (
            <Button size="sm" variant="outline" needs="write" onClick={() => act('pause', () => api.pauseMessagingCampaign(siteId, id), 'Paused.')} disabled={busy != null}>
              <Pause className="size-3.5" /> Pause
            </Button>
          )}
          {campaign.status === 'paused' && (
            <Button size="sm" needs="approve" onClick={() => act('resume', () => api.resumeMessagingCampaign(siteId, id), 'Resumed.')} disabled={busy != null}>
              <Play className="size-3.5" /> Resume
            </Button>
          )}
          {['sending', 'paused'].includes(campaign.status) && (
            <Button size="sm" variant="ghost" needs="write" onClick={() => act('cancel', () => api.cancelMessagingCampaign(siteId, id), 'Cancelled.', { title: 'Cancel this campaign?', description: 'Nobody else gets it. What was sent stays sent. This cannot be undone.', confirmLabel: 'Cancel campaign' })} disabled={busy != null}>
              <Ban className="size-3.5" /> Cancel
            </Button>
          )}
        </div>
      </Panel>

      {(preview || (!started && campaign.estimate)) && !started && <PreviewCard preview={preview ?? { estimate: campaign.estimate, sample: [] }} />}

      {started && (
        <>
          <MetricRow>
            <Metric label="Sent" value={`${report.sent} / ${total}`} hint={`${counts.pending ?? 0} waiting`} info={null} />
            <Metric label="Delivered" value={report.delivered} hint={`${report.read} read`} info={null} />
            <Metric label="Replies" value={report.replies} hint={`${report.callbacks} asked for a call`} info="People who wrote back within 3 days of their message." />
            <Metric label="Cost" value={inr(report.costInr)} hint={report.costPerReply != null ? `${inr(report.costPerReply)} a reply` : `${inr(report.perMessage)} a message`} info="What MSG91 charges for the messages sent, at the prices in Settings." />
          </MetricRow>
          <Panel>
            <PanelHeader title="People" description={people ? `${people.total} ${filter ? (RECIPIENT[filter] ?? filter).toLowerCase() : 'in this campaign'}` : null} info={null} />
            <div className="flex flex-wrap gap-1.5 border-b px-4 py-2">
              {['', 'pending', 'sent', 'failed', 'blocked', 'skipped'].map((value) => (
                <button key={value || 'all'} type="button" onClick={() => { setFilter(value); setPage(1); }} className={cn('rounded-full border px-2.5 py-0.5 text-xs', filter === value ? 'border-primary bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted')}>
                  {value ? RECIPIENT[value] : 'All'}
                  {value && counts[value] ? <span className="ml-1 opacity-70">{counts[value]}</span> : null}
                </button>
              ))}
            </div>
            {!people ? (
              <Loading label="Loading people…" inset />
            ) : (
              <>
                <ul className="divide-y">
                  {people.recipients.map((row) => (
                    <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-[13px]">
                      <span className="min-w-0">
                        <span className="tabular-nums">{row.number}</span>
                        {row.name && <span className="text-muted-foreground"> · {row.name}</span>}
                        {row.error && <span className="block text-xs text-red-700 [overflow-wrap:anywhere] dark:text-red-400">{row.error}</span>}
                      </span>
                      <span className="text-xs text-muted-foreground">{RECIPIENT[row.status] ?? row.status}</span>
                    </li>
                  ))}
                </ul>
                <Pager page={page} pages={Math.max(1, Math.ceil(people.total / people.pageSize))} onPage={setPage} />
              </>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}

function PreviewCard({ preview }) {
  const { estimate, sample = [], problem } = preview;
  const excluded = estimate.excluded ?? {};
  const left = [
    excluded.optedOut ? `${excluded.optedOut} opted out` : null,
    excluded.duplicate ? `${excluded.duplicate} repeated` : null,
    excluded.invalid ? `${excluded.invalid} not a mobile number` : null,
    excluded.missingValue ? `${excluded.missingValue} without a value for a variable` : null,
  ].filter(Boolean);
  return (
    <Panel>
      <PanelHeader title="Preview" info={null} description={estimate.at ? `as of ${new Date(estimate.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : null} />
      <div className="space-y-2 px-4 py-3 text-[13px]">
        <p>
          <span className="font-semibold">{estimate.recipients} people</span> · about <span className="font-semibold">{inr(estimate.costInr)}</span> ({inr(estimate.perMessage)} a message) · about {estimate.days} day{estimate.days === 1 ? '' : 's'} at the daily limit
        </p>
        {left.length > 0 && <p className="text-xs text-muted-foreground">Left out: {left.join(', ')}.</p>}
        {problem && <p className="text-xs text-red-700 dark:text-red-400">{problem}</p>}
        {sample.length > 0 && (
          <ul className="space-y-0.5 text-xs text-muted-foreground">
            {sample.map((row) => (
              <li key={row.number} className="[overflow-wrap:anywhere]">
                <span className="tabular-nums">{row.number}</span>
                {row.name ? ` · ${row.name}` : ''}: {row.params.map((value, index) => `{{${index + 1}}} ${value}`).join(' · ')}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
