import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, CalendarClock, Check, Copy, Loader2, Plus, Sparkles, SkipForward, Trash2, UserRoundPlus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { PlatformBadge } from '@/components/marketing/PlanCalendar';
import { NoSites, SiteSelect, useMarketingSite } from '@/components/marketing/useMarketingSite';
import { PageTitle, Panel, PanelHeader, Loading } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { api } from '@/lib/api';
import { useDataChanged } from '@/lib/assistant';
import { useBlockedReason } from '@/lib/auth';
import { timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { confirmAction } from '@/components/confirm';

/**
 * Marketing agent, phase 7: the leads pipeline. People who wrote to the brand (from the Lead Qualifier,
 * from n8n, or added by hand), what was said both ways, and the follow-ups planned for them.
 *
 * Nothing here sends a message: a follow-up is a drafted message with a time, which a person sends and
 * marks sent. The app keeps the rules (10:00–21:00, one a day, four a month, nothing after STOP).
 */

const STAGES = [
  { id: 'new', label: 'New', tone: 'border-l-amber-500' },
  { id: 'contacted', label: 'Contacted', tone: 'border-l-sky-500' },
  { id: 'qualified', label: 'Qualified', tone: 'border-l-primary' },
  { id: 'won', label: 'Won', tone: 'border-l-emerald-500' },
  { id: 'lost', label: 'Lost', tone: 'border-l-red-500' },
];
const CHANNELS = ['WhatsApp', 'Instagram DM', 'Facebook', 'LinkedIn', 'Phone call', 'Email', 'Website', 'In person'];
const PLATFORMS = { instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', x: 'X', youtube: 'YouTube', google_business: 'Google Business', website: 'Website' };
const INTENT_TONE = { hot: 'bg-red-500/10 text-red-600 dark:text-red-400', warm: 'bg-amber-500/10 text-amber-700 dark:text-amber-400', cold: 'bg-sky-500/10 text-sky-700 dark:text-sky-400' };
const field = 'h-8 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-[13px]';

const when = (iso) => new Date(iso).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('Copied');
  } catch {
    toast.error('Could not copy; select the text instead');
  }
}

export function MarketingLeadsPage() {
  const { siteId, sites, empty } = useMarketingSite('leads');
  if (empty) {
    return (
      <>
        <PageTitle title="Leads" />
        <NoSites />
      </>
    );
  }
  if (!siteId) return <Loading label="Loading leads…" className="min-h-96" />;
  return <SiteLeads key={siteId} siteId={siteId} sites={sites} />;
}

function SiteLeads({ siteId, sites }) {
  const site = sites.find((entry) => entry.id === siteId);
  const [params, setParams] = useSearchParams();
  const stage = params.get('stage');
  const openId = params.get('lead');
  const [data, setData] = useState(null);
  const [adding, setAdding] = useState(false);
  const setParam = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  const load = useCallback(async () => {
    try {
      setData(await api.leads(siteId));
    } catch (err) {
      toast.error(err.message);
    }
  }, [siteId]);
  // Leads the assistant scored show at once
  useDataChanged('leads', load);

  useEffect(() => {
    load();
  }, [load]);

  if (!data) return <Loading label="Loading leads…" className="min-h-96" />;
  const shown = data.leads.filter((lead) => !stage || lead.stage === stage);

  return (
    <div className="space-y-4">
      <PageTitle
        title="Leads"
        description={`${site?.name ?? ''} · people who wrote to you, and what to send them next`}
        actions={
          <div className="flex flex-wrap gap-2">
            <SiteSelect siteId={siteId} sites={sites} section="leads" />
            <Button size="sm" needs="write" onClick={() => setAdding((value) => !value)}>
              <UserRoundPlus /> Add a lead
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        <button type="button" aria-pressed={!stage} onClick={() => setParam('stage', null)} className={cn('rounded-md border bg-card px-3 py-2 text-left', !stage && 'border-primary ring-1 ring-primary')}>
          <div className="text-xl font-semibold tabular-nums">{data.total}</div>
          <div className="text-[11px] uppercase tracking-wide text-muted-foreground">All</div>
        </button>
        {STAGES.map((entry) => (
          <button key={entry.id} type="button" aria-pressed={stage === entry.id} onClick={() => setParam('stage', stage === entry.id ? null : entry.id)} className={cn('rounded-md border border-l-4 bg-card px-3 py-2 text-left', entry.tone, stage === entry.id && 'ring-1 ring-primary')}>
            <div className="text-xl font-semibold tabular-nums">{data.counts[entry.id] ?? 0}</div>
            <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{entry.label}</div>
          </button>
        ))}
      </div>

      {adding && (
        <AddLead
          siteId={siteId}
          onDone={(lead) => {
            setAdding(false);
            load();
            if (lead) setParam('lead', lead.id);
          }}
        />
      )}

      {data.due.length > 0 && <DueToday siteId={siteId} due={data.due} onChanged={load} onOpen={(id) => setParam('lead', id)} />}

      {!shown.length ? (
        <Panel>
          <div className="p-8">
            <EmptyState
              icon={UserRoundPlus}
              title={stage ? `No ${stage} leads` : 'No leads yet'}
              description={
                <>
                  Run the <Link to={`/marketing/${siteId}/tools?tool=qualify`} className="text-primary hover:underline">Lead Qualifier</Link> on a DM or comment and save it here, add one by hand, or send them from n8n.
                </>
              }
            />
          </div>
        </Panel>
      ) : (
        <div className="space-y-2">
          {shown.map((lead) => (
            <button key={lead.id} type="button" onClick={() => setParam('lead', lead.id)} className={cn('block w-full rounded-md border border-l-4 bg-card p-3 text-left transition-colors hover:bg-muted/40', STAGES.find((entry) => entry.id === lead.stage)?.tone)}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 truncate text-[13px] font-semibold">{lead.name}</span>
                {lead.platform && <PlatformBadge platform={lead.platform} />}
                {lead.intent && <span className={cn('rounded-full px-1.5 py-0.5 text-[10px] font-medium uppercase', INTENT_TONE[lead.intent])}>{lead.intent}</span>}
                <span className="text-[11px] capitalize text-muted-foreground">{lead.stage}</span>
                {lead.optedOut && <span className="rounded bg-red-500/10 px-1.5 py-0.5 text-[10px] text-red-600 dark:text-red-400">opted out</span>}
                {lead.plan?.replanNeeded && <span className="text-[11px] text-amber-700 dark:text-amber-400">replied since the plan</span>}
              </div>
              <div className="mt-1 truncate text-xs text-muted-foreground">
                {[lead.segment, lead.need].filter(Boolean).join(' · ') || lead.activity?.at(-1)?.text || 'No details yet'}
              </div>
              <div className="mt-1 text-[11px] text-muted-foreground">
                {lead.source ?? 'by hand'} · {timeAgo(lead.createdAt)}
                {lead.nextDue ? ` · next follow-up ${when(lead.nextDue)}` : ''}
              </div>
            </button>
          ))}
        </div>
      )}

      <LeadDialog siteId={siteId} leadId={openId} timezone={data.timezone} onClose={() => setParam('lead', null)} onChanged={load} />
    </div>
  );
}

function AddLead({ siteId, onDone }) {
  const [form, setForm] = useState({ name: '', contact: '', phone: '', email: '', platform: 'instagram', message: '' });
  const [busy, setBusy] = useState(false);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      const lead = await api.createLead(siteId, { ...form, message: form.message || null });
      toast.success(`Added "${lead.name}"`);
      onDone(lead);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel>
      <PanelHeader title="Add a lead" />
      <form className="grid gap-3 p-4 sm:grid-cols-2" onSubmit={submit}>
        <input aria-label="Name or handle" placeholder="Name or handle" required value={form.name} onChange={set('name')} className={field} />
        <select aria-label="Where they came from" value={form.platform} onChange={set('platform')} className={field}>
          {Object.entries(PLATFORMS).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <input aria-label="Phone" placeholder="Phone (optional)" value={form.phone} onChange={set('phone')} className={field} />
        <input aria-label="Email" placeholder="Email (optional)" value={form.email} onChange={set('email')} className={field} />
        <textarea aria-label="What they wrote" placeholder="What they wrote (optional)" rows={2} value={form.message} onChange={set('message')} className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-[13px] sm:col-span-2" />
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" size="sm" needs="write" disabled={busy || !form.name.trim()}>
            {busy ? <Loader2 className="animate-spin" /> : <Plus />} Add
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => onDone(null)}>
            Cancel
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function FollowupActions({ siteId, leadId, followup, onChanged, showText = true }) {
  const [busy, setBusy] = useState(null);
  const act = async (change, success) => {
    setBusy(change);
    try {
      await api.setLeadFollowup(siteId, leadId, followup.id, change);
      toast.success(success);
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-2">
      {showText && <p className="whitespace-pre-wrap break-words text-[13px]">{followup.text}</p>}
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="outline" className="h-7" onClick={() => copy(followup.text)}>
          <Copy className="size-3.5" /> Copy
        </Button>
        <Button size="sm" className="h-7" needs="write" disabled={Boolean(busy)} onClick={() => act('sent', 'Marked as sent')}>
          {busy === 'sent' ? <Loader2 className="animate-spin" /> : <Check className="size-3.5" />} Mark sent
        </Button>
        <Button size="sm" variant="ghost" className="h-7" needs="write" disabled={Boolean(busy)} onClick={() => act('snooze', 'Moved to tomorrow')}>
          <CalendarClock className="size-3.5" /> Tomorrow
        </Button>
        <Button size="sm" variant="ghost" className="h-7 text-muted-foreground" needs="write" disabled={Boolean(busy)} onClick={() => act('skipped', 'Skipped')}>
          <SkipForward className="size-3.5" /> Skip
        </Button>
      </div>
    </div>
  );
}

function DueToday({ siteId, due, onChanged, onOpen }) {
  return (
    <Panel>
      <PanelHeader info="Messages the rules say are due today, between 10:00 and 21:00 brand time. Copy and send them yourself; nothing here sends." title={`Follow-ups due today (${due.length})`} description="Send them yourself, then mark them sent" />
      <ul className="divide-y">
        {due.map((followup) => (
          <li key={followup.id} className="space-y-1.5 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button type="button" onClick={() => onOpen(followup.leadId)} className="text-[13px] font-semibold hover:underline">
                {followup.leadName}
              </button>
              <span className={cn('rounded px-1.5 py-0.5', followup.late ? 'bg-red-500/10 text-red-600 dark:text-red-400' : 'bg-muted text-muted-foreground')}>{followup.late ? 'Due now' : when(followup.due)}</span>
              <span className="text-muted-foreground">{followup.channel}</span>
              {followup.purpose && <span className="text-muted-foreground">· {followup.purpose}</span>}
              {followup.onlyIf && <span className="text-muted-foreground">· only if {followup.onlyIf.replace(/^only if /i, '')}</span>}
            </div>
            <FollowupActions siteId={siteId} leadId={followup.leadId} followup={followup} onChanged={onChanged} />
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function LeadDialog({ siteId, leadId, timezone, onClose, onChanged }) {
  const [lead, setLead] = useState(null);
  const [log, setLog] = useState({ dir: 'in', channel: 'WhatsApp', text: '' });
  const [own, setOwn] = useState('');
  const [busy, setBusy] = useState(null);
  const blocked = useBlockedReason('write');

  const refresh = useCallback(async () => {
    if (!leadId) return;
    try {
      const data = await api.leads(siteId);
      setLead(data.leads.find((entry) => entry.id === leadId) ?? null);
    } catch (err) {
      toast.error(err.message);
    }
  }, [siteId, leadId]);

  useEffect(() => {
    setLead(null);
    refresh();
  }, [refresh]);

  const run = async (name, work, success) => {
    setBusy(name);
    try {
      const updated = await work();
      if (updated) setLead((current) => ({ ...current, ...updated }));
      if (success) toast.success(success);
      onChanged();
      await refresh();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const changed = () => {
    onChanged();
    refresh();
  };

  const plan = lead?.plan;
  const pending = (lead?.followups ?? []).filter((followup) => followup.status === 'pending').sort((a, b) => a.due.localeCompare(b.due));
  const done = (lead?.followups ?? []).filter((followup) => followup.status !== 'pending');

  return (
    <Dialog open={Boolean(leadId)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        {!lead ? (
          <>
            <DialogHeader>
              <DialogTitle>Loading…</DialogTitle>
              <DialogDescription>Fetching the lead.</DialogDescription>
            </DialogHeader>
            <Loading label="Loading the lead…" inset className="min-h-48" />
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="leading-snug">{lead.name}</DialogTitle>
              <DialogDescription asChild>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {lead.platform && <PlatformBadge platform={lead.platform} />}
                  {lead.intent && <span className={cn('rounded-full px-1.5 py-0.5 text-[10px] font-medium uppercase', INTENT_TONE[lead.intent])}>{lead.intent}</span>}
                  {lead.segment && <span>{lead.segment}</span>}
                  <span>· {lead.source ?? 'by hand'}</span>
                  {lead.optedOut && <span className="text-red-600 dark:text-red-400">· opted out</span>}
                </div>
              </DialogDescription>
            </DialogHeader>

            <div className="min-h-0 space-y-4 overflow-y-auto">
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="lead-stage" className="text-xs text-muted-foreground">
                  Stage
                </label>
                <select id="lead-stage" value={lead.stage} onChange={(event) => run('stage', () => api.updateLead(siteId, lead.id, { stage: event.target.value }), 'Stage changed')} disabled={Boolean(blocked)} title={blocked ?? undefined} className="h-8 rounded-md border border-input bg-background px-2 text-[13px] disabled:cursor-not-allowed disabled:opacity-50">
                  {STAGES.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                </select>
                {[lead.contact, lead.phone, lead.email].filter(Boolean).map((value) => (
                  <span key={value} className="rounded bg-muted px-1.5 py-0.5 text-xs">
                    {value}
                  </span>
                ))}
              </div>
              {lead.need && <p className="text-[13px]">Needs: {lead.need}</p>}
              {lead.notes && <p className="whitespace-pre-wrap rounded-md bg-muted/40 p-2 text-xs">{lead.notes}</p>}
              {lead.optedOut && (
                <p className="flex items-start gap-1.5 rounded-md bg-red-500/10 p-2 text-[13px] text-red-600 dark:text-red-400">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> They asked not to be contacted. No follow-ups are planned or sent.
                </p>
              )}

              <section className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[13px] font-semibold">Follow-ups</h3>
                  {!lead.optedOut && (
                    <Button size="sm" variant="outline" className="h-7" needs="write" disabled={Boolean(busy)} title="One AI call, about a cent" onClick={() => run('plan', () => api.planLead(siteId, lead.id), 'Follow-ups planned')}>
                      {busy === 'plan' ? <Loader2 className="animate-spin" /> : <Sparkles className="size-3.5" />} {plan ? 'Plan again' : 'Plan follow-ups'}
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">Sent 10:00–21:00 ({timezone}), at most one a day and four a month. Nothing is sent by the app.</p>
                {plan?.replanNeeded && <p className="text-xs text-amber-700 dark:text-amber-400">They replied since this plan. Plan again to take it into account.</p>}
                {pending.length > 0 ? (
                  <ul className="space-y-2">
                    {pending.map((followup) => (
                      <li key={followup.id} className="space-y-1.5 rounded-md border p-3">
                        <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                          <span className="font-medium text-foreground">{when(followup.due)}</span>
                          <span>{followup.channel}</span>
                          {followup.purpose && <span>· {followup.purpose}</span>}
                          {followup.onlyIf && <span>· only if {followup.onlyIf.replace(/^only if /i, '')}</span>}
                        </div>
                        <FollowupActions siteId={siteId} leadId={lead.id} followup={followup} onChanged={changed} />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted-foreground">None pending.</p>
                )}
                {plan?.dropped?.length > 0 && <p className="text-xs text-muted-foreground">Left out by the rules: {plan.dropped.join(' ')}</p>}
                {!lead.optedOut && (
                  <form
                    className="flex flex-col gap-2 sm:flex-row"
                    onSubmit={(event) => {
                      event.preventDefault();
                      run('own', () => api.addLeadFollowup(siteId, lead.id, { text: own, channel: 'WhatsApp' }), 'Follow-up added').then(() => setOwn(''));
                    }}
                  >
                    <input aria-label="Write a follow-up" placeholder="Write a follow-up yourself" value={own} onChange={(event) => setOwn(event.target.value)} className={cn(field, 'sm:flex-1')} />
                    <Button size="sm" type="submit" variant="outline" className="h-8" needs="write" disabled={Boolean(busy) || !own.trim()}>
                      <Plus /> Add
                    </Button>
                  </form>
                )}
              </section>

              {plan && (
                <section className="space-y-2 rounded-md border p-3 text-[13px]">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-semibold">How to close</h3>
                    <span className="text-xs text-muted-foreground">
                      {plan.closing?.probability ?? 0}% likely in 30 days · planned {timeAgo(plan.plannedAt)}
                    </span>
                  </div>
                  {plan.profile?.summary && <p>{plan.profile.summary}</p>}
                  {plan.closing?.nextBestAction && <p className="font-medium">Next: {plan.closing.nextBestAction}</p>}
                  {plan.closing?.blockers?.length > 0 && (
                    <ul className="space-y-1">
                      {plan.closing.blockers.map((row) => (
                        <li key={row.blocker}>
                          <span className="font-medium">{row.blocker}:</span> {row.answer}
                        </li>
                      ))}
                    </ul>
                  )}
                  {plan.person?.facts?.length > 0 && <p className="text-xs text-muted-foreground">Known: {plan.person.facts.join(' · ')}</p>}
                  {plan.closing?.closingMessage && (
                    <div className="space-y-1.5 rounded-md bg-muted/40 p-2">
                      <p className="whitespace-pre-wrap">{plan.closing.closingMessage}</p>
                      <Button size="sm" variant="outline" className="h-7" onClick={() => copy(plan.closing.closingMessage)}>
                        <Copy className="size-3.5" /> Copy closing message
                      </Button>
                    </div>
                  )}
                </section>
              )}

              <section className="space-y-2">
                <h3 className="text-[13px] font-semibold">Conversation</h3>
                <form
                  className="grid gap-2 sm:grid-cols-[110px_130px_minmax(0,1fr)_auto]"
                  onSubmit={(event) => {
                    event.preventDefault();
                    run('log', () => api.logLeadActivity(siteId, lead.id, log), log.dir === 'in' ? 'Their message logged' : 'Logged').then(() => setLog((current) => ({ ...current, text: '' })));
                  }}
                >
                  <select aria-label="Who" value={log.dir} onChange={(event) => setLog((current) => ({ ...current, dir: event.target.value }))} className={field}>
                    <option value="in">They said</option>
                    <option value="out">We said</option>
                  </select>
                  <select aria-label="Channel" value={log.channel} onChange={(event) => setLog((current) => ({ ...current, channel: event.target.value }))} className={field}>
                    {CHANNELS.map((channel) => (
                      <option key={channel}>{channel}</option>
                    ))}
                  </select>
                  <input aria-label="What was said" placeholder="What was said" value={log.text} onChange={(event) => setLog((current) => ({ ...current, text: event.target.value }))} className={field} />
                  <Button size="sm" type="submit" variant="outline" className="h-8" needs="write" disabled={Boolean(busy) || !log.text.trim()}>
                    Log
                  </Button>
                </form>
                <ul className="space-y-1.5">
                  {[...(lead.activity ?? [])].reverse().map((entry, index) => (
                    <li key={index} className={cn('flex gap-2 rounded-md p-2 text-[13px]', entry.dir === 'in' ? 'bg-muted/50' : 'bg-primary/5')}>
                      {entry.dir === 'in' ? <ArrowDownLeft className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" /> : <ArrowUpRight className="mt-0.5 size-3.5 shrink-0 text-primary" />}
                      <div className="min-w-0">
                        <p className="whitespace-pre-wrap break-words">{entry.text}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {entry.channel} · {timeAgo(entry.at)}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
                {done.length > 0 && <p className="text-xs text-muted-foreground">{done.length} follow-up(s) sent or skipped.</p>}
              </section>

              <Button
                size="sm"
                variant="ghost"
                className="text-muted-foreground hover:text-destructive"
                needs="write"
                disabled={Boolean(busy)}
                onClick={async () => {
                  if (await confirmAction({ title: `Delete ${lead.name}?`, description: 'Their history goes too. This cannot be undone.' })) {
                    api
                      .deleteLead(siteId, lead.id)
                      .then(() => {
                        toast.success('Deleted');
                        onChanged();
                        onClose();
                      })
                      .catch((err) => toast.error(err.message));
                  }
                }}
              >
                <Trash2 /> Delete lead
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
