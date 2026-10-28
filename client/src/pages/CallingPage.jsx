import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, BookOpen, Check, ChevronDown, ChevronRight, Copy, Download, Headphones, Loader2, Pencil, Phone, PhoneCall, Plus, RefreshCw, Search, Sparkles, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { confirmAction } from '@/components/confirm';
import { DataTable, Metric, MetricRow, Panel, PanelHeader, PageTitle, StateDot, Td, Th, Loading } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { Pager, rangeLabel } from '@/components/marketing/TrackerKit';
import { useSites } from '@/hooks/useSites';
import { useAuth, useBlockedReason } from '@/lib/auth';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { CALLING_TEMPLATE_SLOTS, suggestTemplates, templateProblem } from '@/lib/templateSlots';

/**
 * AI calling: the voice agent that calls each new enquiry through Tata Smartflo, answers only from the
 * knowledge base built from the site, retries missed calls within calling hours and sends the WhatsApp
 * and SMS follow-up. The leads stay in the panel; this screen is the agent's settings, its knowledge and
 * the record of every call with what the checks found.
 */

const LAST_SITE_KEY = 'rankscope.calling.site';
const remember = (id) => {
  try {
    localStorage.setItem(LAST_SITE_KEY, id);
  } catch {
    // Storage blocked: remembering the site is only a convenience
  }
};
const recall = () => {
  try {
    return localStorage.getItem(LAST_SITE_KEY);
  } catch {
    return null;
  }
};

const ENGINES = {
  pipeline: { label: 'Pipeline', hint: 'Sarvam + knowledge lookup + Claude' },
  realtime: { label: 'Realtime', hint: 'OpenAI Realtime' },
  muktam: { label: 'Muktam', hint: "Muktam AI's agent, on its own number" },
};

/** A link from a call record (Smartflo or Muktam wrote it): opened only when it is plain http(s). */
const webLink = (url) => (/^https?:\/\//i.test(String(url ?? '')) ? String(url) : null);

const STATUS = {
  scheduled: { tone: 'neutral', label: 'Scheduled' },
  dialing: { tone: 'warning', label: 'Dialling' },
  in_progress: { tone: 'warning', label: 'On the call' },
  completed: { tone: 'success', label: 'Completed' },
  missed: { tone: 'danger', label: 'Not answered' },
  failed: { tone: 'danger', label: 'Failed' },
  skipped: { tone: 'neutral', label: 'Not called' },
  cancelled: { tone: 'neutral', label: 'Cancelled' },
  unknown: { tone: 'warning', label: 'Unknown' },
};
const OUTCOME = {
  interested: 'Interested',
  callback: 'Call back',
  not_interested: 'Not interested',
  wrong_number: 'Wrong number',
  needs_human: 'Wants a person',
  no_conversation: 'No conversation',
};
const FOLLOWUP = {
  whatsapp: 'WhatsApp',
  sms: 'SMS',
  remark: 'Panel remark',
  'advisor-whatsapp': 'Advisor alert (WhatsApp)',
  'advisor-email': 'Advisor alert (email)',
  'reminder-whatsapp': 'Callback reminder (WhatsApp)',
  'reminder-email': 'Callback reminder (email)',
  'details-whatsapp': 'Details to the customer (WhatsApp)',
};
/** An advisor callback's status in words. */
const CALLBACK_STATUS = {
  scheduled: 'Scheduled',
  reminded: 'Advisor reminded',
  dialing: 'Connecting',
  placed: 'Connected through Smartflo',
  failed: 'Could not connect',
  missed: 'Missed (the time passed)',
  unclear: 'Time not clear: advisor asked to call',
  cancelled: 'Cancelled',
};
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const FILTERS = ['all', 'completed', 'missed', 'scheduled', 'failed', 'skipped', 'unknown'];

const maskPhone = (phone) => (phone ? `${String(phone).slice(0, 2)}••••••${String(phone).slice(-2)}` : '—');
const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
/** 113 → "1 min 53 s", the way a call's length is read (a decimal "1.9 min" looked like 1:90). */
const duration = (seconds) => {
  if (seconds == null) return '—';
  const total = Math.round(seconds);
  return total < 60 ? `${total} s` : `${Math.floor(total / 60)} min${total % 60 ? ` ${total % 60} s` : ''}`;
};
/** The attempt that carried the engine's report (Muktam's transcript link, callback time, what it left empty). */
const reportOf = (call) => [...(call.attempts ?? [])].reverse().find((attempt) => attempt.transcriptUrl || attempt.callbackTime || attempt.missing) ?? null;
const hasMedia = (call) => Boolean(call.transcript?.length || webLink(call.recordingUrl) || webLink(reportOf(call)?.transcriptUrl));

/** Where a call's enquiry came from, in words (the backend says it with each enquiry; calling/intro.js). */
const SOURCE_LABELS = {
  'website-journey': 'Website: a quote left unfinished',
  'website-request': 'Website: asked for a call',
  form: 'Enquiry form',
  upload: 'Uploaded by an advisor',
  agent: 'Added by an advisor',
};
/** A finished call from a panel enquiry whose remark has not reached the panel (as the server decides it). */
const remarkPending = (call) =>
  ['completed', 'missed'].includes(call.status) &&
  Boolean(call.enquiryRef) &&
  !['sent', 'gone'].includes([...(call.followups ?? [])].reverse().find((entry) => entry.channel === 'remark')?.status);
/** A follow-up's status in words, where the stored word would read oddly. */
const FOLLOWUP_STATUS = { gone: 'not in the panel any more', unknown: 'may have been sent (MSG91 did not answer in time; not retried)' };
/** Follow-ups with the same channel, status and error in a row (one per Sync), as one line and a count. */
const sameInARow = (followups = []) =>
  followups.reduce((rows, entry) => {
    const last = rows.at(-1);
    if (last && last.entry.channel === entry.channel && last.entry.status === entry.status && (last.entry.error ?? '') === (entry.error ?? '')) last.times += 1;
    else rows.push({ entry, times: 1 });
    return rows;
  }, []);

function sourceLabel(call) {
  const context = call.context ?? {};
  // A call purpose (a partnership list) is named, so the outcome is read against what was pitched
  const purpose = context.purposeName ? ` · Purpose: ${context.purposeName}` : '';
  if (call.source === 'test') return `Test call${purpose}`;
  if (call.source === 'inbound') return 'They called us';
  const label = SOURCE_LABELS[context.source] ?? '—';
  const where = context.source === 'website-journey' && context.step ? ` (stopped at "${context.step}")` : '';
  const who = context.reference ? ` · ${context.reference}` : '';
  // "Call with the AI agent" pressed on the enquiry in the panel
  const started = call.source === 'panel' ? ` · Called from the panel${call.createdBy && call.createdBy !== 'panel' ? ` by ${call.createdBy}` : ''}` : '';
  return `${label}${where}${who}${started}${purpose}`;
}
const listWords = (items) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0] ?? '');
/** Muktam's payload keys as words, for the note about what it sent empty. */
const MUKTAM_FIELD = { outcome: 'outcome', summary: 'summary', insurance_type: 'insurance type', callback_time: 'callback time' };

export function CallingPage() {
  const { siteId } = useParams();
  const navigate = useNavigate();
  const { sites } = useSites();

  useEffect(() => {
    if (siteId || !sites?.length) return;
    const pick = sites.find((site) => site.id === recall()) ?? sites[0];
    navigate(`/calling/${pick.id}`, { replace: true });
  }, [siteId, sites, navigate]);

  if (sites && !sites.length) {
    return (
      <>
        <PageTitle title="AI calling" />
        <EmptyState
          icon={PhoneCall}
          title="No sites yet"
          description="Add a site first. Its enquiries are called by the voice agent, which answers from the site's own pages."
          action={
            <Button asChild needs="admin" size="sm">
              <Link to="/sites">Add a site</Link>
            </Button>
          }
        />
      </>
    );
  }
  if (!siteId) return <Loading label="Loading AI calling…" className="min-h-96" />;
  return <SiteCalling key={siteId} siteId={siteId} sites={sites ?? []} />;
}

function SiteCalling({ siteId, sites }) {
  const navigate = useNavigate();
  const site = sites.find((s) => s.id === siteId);
  const [status, setStatus] = useState(null);
  const [calls, setCalls] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState('calls');
  const [testOpen, setTestOpen] = useState(false);
  const [suggestions, setSuggestions] = useState([]);
  const [callbacks, setCallbacks] = useState([]);
  // Which page of calls is shown: the status chip, the search and the page (thousands of leads can be queued)
  const [query, setQuery] = useState({ status: '', q: '', page: 1, pageSize: 50 });
  const queryRef = useRef(query);
  queryRef.current = query;
  // Any change but the page itself starts again from page 1
  const changeQuery = useCallback((patch) => setQuery((current) => ({ ...current, page: 1, ...patch })), []);

  const load = useCallback(async () => {
    try {
      const [next, list, proposed, booked] = await Promise.all([
        api.calling(siteId),
        api.callingCalls(siteId, queryRef.current),
        // The review agent's suggestions and the advisor callbacks; the page still works if they cannot be read
        api.callingSuggestions(siteId).catch(() => ({ suggestions: [] })),
        api.callingCallbacks(siteId).catch(() => ({ callbacks: [] })),
      ]);
      setStatus(next);
      setCalls(list);
      setSuggestions(proposed.suggestions ?? []);
      setCallbacks(booked.callbacks ?? []);
      setError(null);
    } catch (err) {
      setError(err.message);
    }
  }, [siteId]);

  useEffect(() => {
    remember(siteId);
    load();
  }, [siteId, load]);

  // A new search, chip or page reads only the calls again
  const firstQuery = useRef(true);
  useEffect(() => {
    if (firstQuery.current) {
      firstQuery.current = false;
      return;
    }
    let live = true;
    api
      .callingCalls(siteId, query)
      .then((list) => live && setCalls(list))
      .catch((err) => live && toast.error(err.message));
    return () => {
      live = false;
    };
  }, [siteId, query]);

  // Sync: resend every recent panel remark that has not arrived, then reload what the page shows
  const [syncing, setSyncing] = useState(false);
  const syncAll = async () => {
    setSyncing(true);
    try {
      const result = await api.syncCalling(siteId);
      // Enquiries deleted or replaced in the panel: named once, then they stop waiting
      const gone = result.gone?.length
        ? `${result.gone.join(', ')}: ${result.gone.length === 1 ? 'the enquiry is' : 'the enquiries are'} no longer in the panel, so ${result.gone.length === 1 ? 'its result stays' : 'their results stay'} here only.`
        : '';
      if (!result.pending) toast.success('Up to date: every call result has reached the panel.');
      else if (!result.left) toast.success(`${result.sent ? `${result.sent} ${result.sent === 1 ? 'remark' : 'remarks'} sent to the panel.` : 'Nothing left to send.'}${gone ? ` ${gone}` : ''}`);
      else toast.error(`${result.sent ? `${result.sent} sent, ` : ''}${result.left} still waiting: ${result.reason ?? 'n8n did not take them'}${gone ? ` ${gone}` : ''}`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSyncing(false);
      load();
    }
  };

  const title = (
    <PageTitle
      title="AI calling"
      description={site ? `${site.name} · the voice agent calls each new enquiry and answers only from your website` : null}
      actions={
        <>
          {sites.length > 1 && (
            <Select value={siteId} onValueChange={(id) => navigate(`/calling/${id}`)}>
              <SelectTrigger size="sm" className="h-8 w-40 text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {sites.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button size="sm" variant="outline" needs="write" onClick={syncAll} disabled={syncing}>
            {syncing ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />} Sync
          </Button>
          <Button size="sm" needs="approve" onClick={() => setTestOpen(true)} disabled={!status?.canDial}>
            <Phone className="size-3.5" /> Test call
          </Button>
        </>
      }
    />
  );

  if (error) {
    return (
      <>
        {title}
        <Alert variant="destructive">
          <AlertTriangle className="size-4" />
          <AlertTitle>Could not load AI calling</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </>
    );
  }
  if (!status || !calls) {
    return (
      <>
        {title}
        <Loading label="Loading AI calling…" className="min-h-96" />
      </>
    );
  }

  const flagged = status.flagged ?? 0;
  const openSuggestions = suggestions.filter((item) => item.status === 'open').length;

  return (
    <div className="space-y-4">
      {title}

      {!status.ready && <SetupNeeded status={status} siteId={siteId} />}

      <MetricRow className="lg:grid-cols-5">
        <Metric
          label="Voice engine"
          value={(ENGINES[status.engine] ?? ENGINES.pipeline).label}
          hint={(ENGINES[status.engine] ?? ENGINES.pipeline).hint}
          info="Which engine takes the call. Switch it in Settings → AI calling; the next call uses the new one."
        />
        <Metric label="Completed · 7 days" value={status.week.completed} hint={`${status.week.scheduled} waiting to be called`} />
        <Metric label="Not answered · 7 days" value={status.week.missed} hint="After every attempt" tone={status.week.missed ? 'text-amber-600 dark:text-amber-400' : undefined} />
        <Metric
          label="Calls to check"
          value={flagged}
          hint={flagged ? 'The agent said something not in the knowledge base' : 'Nothing flagged'}
          tone={flagged ? 'text-red-600 dark:text-red-400' : undefined}
          info="Every transcript is checked by code for figures and names the knowledge base does not contain, and for the agent saying it is a person."
        />
        <Metric label="Knowledge" value={status.knowledge.enabled} hint={status.knowledge.builtAt ? `passages · built ${timeAgo(status.knowledge.builtAt)}` : 'passages · not built yet'} />
      </MetricRow>

      <div className="flex flex-wrap items-center gap-1.5" role="tablist">
        {[
          ['calls', `Calls (${calls.counts.all})`],
          ['suggestions', 'Suggestions'],
          ['knowledge', `Knowledge (${status.knowledge.total})`],
          ['settings', 'Settings'],
          ['setup', 'Setup'],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn('inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[13px]', tab === id ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground')}
          >
            {label}
            {id === 'suggestions' && openSuggestions > 0 && (
              <span className="rounded-full bg-primary px-1.5 text-[11px] font-medium leading-4 text-primary-foreground">{openSuggestions}</span>
            )}
          </button>
        ))}
      </div>

      {tab === 'calls' && <CallsTab siteId={siteId} list={calls} query={query} onQuery={changeQuery} callbacks={callbacks} onChange={load} />}
      {tab === 'suggestions' && <SuggestionsTab siteId={siteId} suggestions={suggestions} calls={calls} purposes={status.profile?.purposes ?? []} onChange={load} />}
      {tab === 'knowledge' && <KnowledgeTab siteId={siteId} onChange={load} />}
      {tab === 'settings' && <SettingsTab siteId={siteId} profile={status.profile} maleVoiceSet={status.maleVoice} onSaved={load} />}
      {tab === 'setup' && <SetupTab siteId={siteId} status={status} />}

      <TestCallDialog open={testOpen} onOpenChange={setTestOpen} siteId={siteId} categories={site?.categories ?? []} purposes={status?.profile?.purposes ?? []} onPlaced={load} />
    </div>
  );
}

function SetupNeeded({ status, siteId }) {
  const { appMode, can } = useAuth();
  const admin = !appMode || can('admin');
  return (
    <Alert>
      <AlertTriangle className="size-4" />
      <AlertTitle>Not calling yet: {status.missing.length} thing(s) to set up</AlertTitle>
      <AlertDescription>
        <ul className="mt-1 list-disc space-y-0.5 pl-4">
          {status.missing.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <span className="mt-1 block">
          {admin ? (
            <>
              <Link to="/settings?section=calling" className="font-medium underline">
                Settings → AI calling
              </Link>{' '}
              for the keys and engine;{' '}
              <Link to={`/settings/${siteId}`} className="font-medium underline">
                Settings → Automation
              </Link>{' '}
              to turn calling on.
            </>
          ) : (
            'An admin sets the keys in Settings → AI calling and turns calling on in Settings → Automation.'
          )}
        </span>
      </AlertDescription>
    </Alert>
  );
}

// ---------------------------------------------------------------------------------------------------
// Calls

function CallsTab({ siteId, list, query, onQuery, callbacks = [], onChange }) {
  const { calls, total, page, pageSize, counts } = list;
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState(null);
  const [listening, setListening] = useState(null);
  // The search box is typed into freely; the list is asked for once typing pauses
  const [typed, setTyped] = useState(query.q);
  useEffect(() => {
    if (typed.trim() === query.q) return undefined;
    const timer = setTimeout(() => onQuery({ q: typed.trim() }), 350);
    return () => clearTimeout(timer);
  }, [typed, query.q, onQuery]);
  const rows = calls;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const listened = calls.find((call) => call.id === listening) ?? null;
  // The advisor callback a call led to (newest first from the server, so the first match is the latest)
  const callbackOf = (call) => callbacks.find((item) => item.callId === call.id) ?? null;

  const onCallback = async (callback, action) => {
    if (action === 'now' && !(await confirmAction({ title: `Connect ${callback.advisor?.name ?? 'the advisor'} now?`, description: `Smartflo rings ${callback.advisor?.name ?? 'the advisor'} first, then ${callback.name ?? 'the customer'}. A real call, now, whatever time was agreed.`, confirmLabel: 'Connect now', destructive: false }))) return;
    if (action === 'cancel' && !(await confirmAction({ title: 'Cancel this callback?', description: 'Nobody is rung at the agreed time. The enquiry and its remarks stay in the panel.', confirmLabel: 'Cancel callback' }))) return;
    setBusy(`${callback.id}:${action}`);
    try {
      const { callback: done } = await api.callbackAction(siteId, callback.id, action);
      toast.success(action === 'cancel' ? 'Callback cancelled.' : done?.status === 'placed' ? 'Connecting: the advisor\'s phone rings first.' : (done?.note ?? 'Could not connect.'));
      await onChange();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  // Sync: read a Muktam call again where something is missing, and resend a panel remark that never arrived
  const refresh = async (call) => {
    setBusy(`${call.id}:refresh`);
    try {
      const { done } = await api.syncCall(siteId, call.id);
      const message = done.join(' ');
      if (/not sent|^Muktam:/.test(message)) toast.error(message);
      else toast.success(message);
      await onChange();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const act = async (call, kind) => {
    if (kind === 'call-now' && !(await confirmAction({ title: `Call ${call.name ?? maskPhone(call.phone)} now?`, description: 'The AI agent rings this number now, whatever the calling hours. The call costs Smartflo minutes and voice AI time.', confirmLabel: 'Call now', destructive: false }))) return;
    if (kind === 'cancel' && !(await confirmAction({ title: 'Cancel this call?', description: 'It will not be dialled. The enquiry stays in the panel; a person can still call.', confirmLabel: 'Cancel call' }))) return;
    setBusy(`${call.id}:${kind}`);
    try {
      if (kind === 'call-now') {
        const result = await api.callNow(siteId, call.id);
        if (result.placed) toast.success('Calling now. The result appears here when the call ends.');
        else toast.error(result.reason ?? 'The call was not placed.');
      } else {
        await api.cancelCall(siteId, call.id);
        toast.success('Cancelled.');
      }
      await onChange();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  if (!counts.all && !query.q) {
    return (
      <EmptyState
        icon={PhoneCall}
        title="No calls yet"
        description="Enquiries arrive from n8n once the workflow forwards them (Setup tab). Use Test call to ring your own phone."
      />
    );
  }

  const filter = query.status || 'all';
  return (
    <Panel>
      <PanelHeader
        title="Calls"
        description="Newest first. Open a call for its transcript, the checks and the follow-ups."
      />
      <div className="flex flex-wrap items-center gap-2 px-4 pb-2">
        <div className="relative w-full sm:w-72">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="Search name, number, category" className="h-8 pl-8 text-[13px]" aria-label="Search calls" />
        </div>
        <div className="flex flex-wrap gap-1">
          {FILTERS.map((name) => (
            <button
              key={name}
              type="button"
              onClick={() => onQuery({ status: name === 'all' ? '' : name })}
              className={cn('rounded px-2 py-0.5 text-xs', filter === name ? 'bg-muted font-medium' : 'text-muted-foreground hover:text-foreground')}
            >
              {name === 'all' ? 'All' : STATUS[name].label}
              <span className="ml-1 text-muted-foreground">{counts[name] ?? 0}</span>
            </button>
          ))}
        </div>
      </div>
      {!rows.length && <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">No calls match{query.q ? ` "${query.q}"` : ''}.</p>}
      <DataTable>
        <thead>
          <tr>
            <Th className="w-6" />
            <Th>When</Th>
            <Th>Person</Th>
            <Th className="hidden md:table-cell">Category</Th>
            <Th>Status</Th>
            <Th className="hidden sm:table-cell">Outcome</Th>
            <Th numeric className="hidden md:table-cell">Tries</Th>
            <Th className="text-right">
              <span className="hidden sm:inline">Actions</span>
            </Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((call) => (
            <Fragment key={call.id}>
              <tr className="cursor-pointer hover:bg-muted/40" onClick={() => setOpen(open === call.id ? null : call.id)}>
                <Td>{open === call.id ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}</Td>
                <Td className="sm:whitespace-nowrap">{when(call.createdAt)}</Td>
                <Td>
                  <div className="font-medium">{call.name ?? 'No name'}</div>
                  <div className="text-xs text-muted-foreground">
                    {maskPhone(call.phone)}
                    {call.source === 'test' ? ' · test' : call.source === 'inbound' ? ' · called us' : ''}
                  </div>
                </Td>
                <Td className="hidden capitalize md:table-cell">{call.category ?? '—'}</Td>
                <Td>
                  <StateDot tone={STATUS[call.status]?.tone ?? 'neutral'}>{STATUS[call.status]?.label ?? call.status}</StateDot>
                  {call.status === 'scheduled' && call.nextAttemptAt && <div className="text-xs text-muted-foreground">{when(call.nextAttemptAt)}</div>}
                </Td>
                <Td className="hidden sm:table-cell">
                  {call.outcome ? OUTCOME[call.outcome] ?? call.outcome : '—'}
                  {call.flags?.length > 0 && <div className="text-xs font-medium text-red-600 dark:text-red-400">{call.flags.length} to check</div>}
                </Td>
                <Td numeric className="hidden md:table-cell">
                  {call.attemptCount}/{call.maxAttempts}
                </Td>
                <Td className="text-right" onClick={(event) => event.stopPropagation()}>
                  <div className="flex justify-end gap-1">
                    {hasMedia(call) && (
                      <Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => setListening(call.id)} aria-label="Listen">
                        <Headphones className="size-3" /> <span className="hidden sm:inline">Listen</span>
                      </Button>
                    )}
                    {['scheduled', 'failed', 'unknown', 'missed'].includes(call.status) && (
                      <Button size="sm" variant="outline" needs="approve" className="h-7 px-2 text-xs" onClick={() => act(call, 'call-now')} disabled={Boolean(busy)} aria-label="Call now">
                        {busy === `${call.id}:call-now` ? <Loader2 className="size-3 animate-spin" /> : <Phone className="size-3" />} <span className="hidden sm:inline">Call now</span>
                      </Button>
                    )}
                    {call.status === 'scheduled' && (
                      <Button size="sm" variant="ghost" needs="write" className="h-7 px-2 text-xs" onClick={() => act(call, 'cancel')} disabled={Boolean(busy)}>
                        Cancel
                      </Button>
                    )}
                  </div>
                </Td>
              </tr>
              {open === call.id && (
                <tr>
                  <td colSpan={8} className="bg-muted/20 px-4 py-3">
                    <div className="w-0 min-w-full">
                      <CallDetail
                        call={call}
                        callback={callbackOf(call)}
                        onCallback={onCallback}
                        busy={busy}
                        onListen={() => setListening(call.id)}
                        onRefresh={() => refresh(call)}
                        refreshing={busy === `${call.id}:refresh`}
                      />
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </DataTable>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-xs text-muted-foreground">
        <span>{rangeLabel(page, pageSize, total)}</span>
        <label className="flex items-center gap-1.5">
          Rows
          <select value={pageSize} onChange={(event) => onQuery({ pageSize: Number(event.target.value) })} className="h-7 rounded-md border bg-background px-1.5 text-xs text-foreground">
            {[25, 50, 100].map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
      </div>
      <Pager page={page} pages={pages} onPage={(next) => onQuery({ page: next })} />
      <CallMediaDialog
        key={listened?.id ?? 'none'}
        call={listened}
        onOpenChange={(value) => !value && setListening(null)}
        onRefresh={() => listened && refresh(listened)}
        refreshing={Boolean(listened) && busy === `${listened.id}:refresh`}
      />
    </Panel>
  );
}

/** A call's transcript as a text file, made in the browser from what is stored here. */
function downloadTranscript(call) {
  const lines = (call.transcript ?? []).map((turn) => `${turn.role === 'agent' ? 'Agent' : 'Customer'}: ${turn.text}`);
  const head = [`Call with ${call.name ?? 'no name'} · ${when(call.createdAt)}`, call.summary ? `Summary: ${call.summary}` : null, ''].filter((line) => line !== null);
  const url = URL.createObjectURL(new Blob([[...head, ...lines].join('\n')], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `call-${String(call.createdAt ?? '').slice(0, 10)}-${String(call.name ?? 'call').replace(/[^\w-]+/g, '-').toLowerCase()}.txt`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The recording to play and the transcript to read, each with its own download. */
function CallMediaDialog({ call, onOpenChange, onRefresh, refreshing }) {
  const recordingUrl = webLink(call?.recordingUrl);
  const transcriptUrl = webLink(reportOf(call ?? {})?.transcriptUrl);
  const turns = call?.transcript ?? [];
  const flaggedTurns = new Set((call?.flags ?? []).map((flag) => flag.turn));
  const canReadAgain = call?.engine === 'muktam' && call?.status === 'completed' && transcriptUrl;
  return (
    <Dialog open={Boolean(call)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Call with {call?.name ?? 'no name'}</DialogTitle>
          <DialogDescription>
            {[when(call?.createdAt), call?.durationSeconds != null ? duration(call.durationSeconds) : null, call?.language].filter(Boolean).join(' · ')}
          </DialogDescription>
        </DialogHeader>
        {recordingUrl && (
          <div className="flex min-h-10 shrink-0 items-center gap-2">
            <audio controls preload="metadata" src={recordingUrl} className="h-10 min-w-0 flex-1" />
            <Button asChild size="icon" variant="outline" aria-label="Download the recording" title="Download the recording">
              <a href={recordingUrl} download target="_blank" rel="noreferrer">
                <Download className="size-4" />
              </a>
            </Button>
          </div>
        )}
        <div className="min-w-0">
          <div className="mb-1 flex items-center justify-between gap-2">
            <div className="text-xs font-medium text-muted-foreground">Transcript{turns.length ? ` · ${turns.length} lines` : ''}</div>
            {turns.length > 0 && (
              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => downloadTranscript(call)}>
                <Download className="size-3" /> Download
              </Button>
            )}
          </div>
          {turns.length > 0 ? (
            <ol className="max-h-[50vh] min-h-32 space-y-1 overflow-y-auto rounded-md border p-2 text-[13px]">
              {turns.map((turn, index) => (
                <li
                  key={index}
                  className={cn('rounded px-2 py-1', turn.role === 'agent' ? 'bg-primary/5' : 'bg-background', flaggedTurns.has(index) && 'ring-1 ring-red-400')}
                >
                  <span className="mr-1.5 text-xs font-medium text-muted-foreground">{turn.role === 'agent' ? 'Agent' : 'Customer'}</span>
                  <span className="[overflow-wrap:anywhere]">{turn.text}</span>
                </li>
              ))}
            </ol>
          ) : (
            <div className="space-y-2 rounded-md border p-3 text-[13px] text-muted-foreground">
              <p>{canReadAgain ? 'The transcript is in Muktam and has not been read into RankScope yet.' : 'No transcript for this call.'}</p>
              <div className="flex flex-wrap gap-2">
                {canReadAgain && (
                  <Button size="sm" needs="write" onClick={onRefresh} disabled={refreshing}>
                    {refreshing ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />} Sync
                  </Button>
                )}
                {transcriptUrl && (
                  <Button asChild size="sm" variant="outline">
                    <a href={transcriptUrl} target="_blank" rel="noreferrer">
                      <Download className="size-3.5" /> Muktam's file
                    </a>
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CallDetail({ call, callback = null, onCallback, busy = null, onListen, onRefresh, refreshing }) {
  // Muktam's transcript link, callback time and what it left empty are on the attempt it reported
  const reported = reportOf(call);
  const recordingUrl = webLink(call.recordingUrl);
  const muktamDone = call.engine === 'muktam' && call.status === 'completed';
  const lines = call.transcript?.length ?? 0;
  // An empty field is only a setup problem when the call should have filled it: no callback time is right when
  // no callback was agreed, and no insurance type is right on a call purpose (a partnership call)
  const expected = (key) =>
    key === 'callback_time' ? call.outcome === 'callback' : key === 'insurance_type' ? !call.context?.purposeName : true;
  const emptyFromMuktam = (reported?.missing ?? []).filter((key) => MUKTAM_FIELD[key] && expected(key)).map((key) => MUKTAM_FIELD[key]);
  const written = reported?.writtenByRankScope ?? [];
  const canReadAgain = muktamDone && webLink(reported?.transcriptUrl) && (!lines || !call.summary || !call.language);
  // Sync also resends a panel remark that never arrived (server: remarkPending)
  const canSync = canReadAgain || remarkPending(call);
  return (
    <div className="grid gap-4 text-[13px] lg:grid-cols-3">
      <div className="min-w-0 space-y-3 lg:col-span-2">
        {call.summary ? (
          <div>
            <div className="text-xs font-medium text-muted-foreground">Summary</div>
            <p className="[overflow-wrap:anywhere]">{call.summary}</p>
            {written.length > 0 && <p className="text-xs text-muted-foreground">Written by RankScope from the transcript ({listWords(written)}): Muktam sent none.</p>}
          </div>
        ) : (
          call.status === 'completed' && (
            <div>
              <div className="text-xs font-medium text-muted-foreground">Summary</div>
              <p className="text-muted-foreground">No summary for this call yet.</p>
            </div>
          )
        )}
        {muktamDone && emptyFromMuktam.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Muktam sent no {listWords(emptyFromMuktam)}. Add these as Variable Extraction on its Start box (Calling → Setup)
            {written.length ? '; until then RankScope writes them from the transcript.' : '.'}
          </p>
        )}
        {reported?.callbackTime && (
          <div>
            <div className="text-xs font-medium text-muted-foreground">Callback</div>
            <p className="[overflow-wrap:anywhere]">{reported.callbackTime}</p>
          </div>
        )}
        {call.message && (
          <div>
            <div className="text-xs font-medium text-muted-foreground">What they wrote</div>
            <p className="[overflow-wrap:anywhere]">{call.message}</p>
          </div>
        )}
        {call.context?.introLine && (
          <div>
            <div className="text-xs font-medium text-muted-foreground">How the call opened</div>
            <p className="[overflow-wrap:anywhere]">{call.context.introLine}</p>
          </div>
        )}
        {call.reason && (
          <div>
            <div className="text-xs font-medium text-muted-foreground">Why</div>
            <p className="[overflow-wrap:anywhere]">{call.reason}</p>
          </div>
        )}
        {reported?.transcriptError && <p className="text-xs text-amber-700 [overflow-wrap:anywhere] dark:text-amber-400">{reported.transcriptError}</p>}
        {hasMedia(call) || canSync ? (
          <div className="flex flex-wrap gap-2">
            {hasMedia(call) && (
              <Button size="sm" variant="outline" onClick={onListen}>
                <Headphones className="size-3.5" /> {recordingUrl ? 'Recording' : ''}
                {recordingUrl && lines ? ' & ' : ''}
                {lines ? `transcript (${lines} lines)` : recordingUrl ? '' : 'Transcript'}
              </Button>
            )}
            {canSync && (
              <Button size="sm" variant="ghost" needs="write" onClick={onRefresh} disabled={refreshing}>
                {refreshing ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />} Sync
              </Button>
            )}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">No transcript: the voice agent reports one when an answered call ends.</p>
        )}
      </div>
      <div className="min-w-0 space-y-3">
        {call.flags?.length > 0 && (
          <div>
            <div className="text-xs font-medium text-red-600 dark:text-red-400">Checks</div>
            <ul className="space-y-1">
              {call.flags.map((flag, index) => (
                <li key={index} className="[overflow-wrap:anywhere]">
                  {flag.detail} {Number.isInteger(flag.turn) && <span className="text-xs text-muted-foreground">(line {flag.turn + 1})</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt className="text-muted-foreground">From</dt>
          <dd className="[overflow-wrap:anywhere]">{sourceLabel(call)}</dd>
          <dt className="text-muted-foreground">Engine</dt>
          <dd>{call.engine ?? '—'}</dd>
          {call.context?.voice && (
            <>
              <dt className="text-muted-foreground">Voice</dt>
              <dd>{call.context.voice === 'male' ? 'Male' : 'Female'}{call.context.gender && call.context.gender !== 'unknown' ? ` (name read as ${call.context.gender})` : ''}</dd>
            </>
          )}
          {call.context?.agentName && (
            <>
              <dt className="text-muted-foreground">Agent's name</dt>
              <dd>{call.context.agentName}</dd>
            </>
          )}
          {call.context?.language && (
            <>
              <dt className="text-muted-foreground">Opened in</dt>
              <dd className="[overflow-wrap:anywhere]">
                {CALL_LANGUAGE_LABELS[call.context.language] ?? call.context.language}
                {call.context.languageWhy && <span className="text-xs text-muted-foreground"> ({call.context.languageWhy})</span>}
              </dd>
            </>
          )}
          <dt className="text-muted-foreground">Language</dt>
          <dd>{call.language ?? '—'}</dd>
          <dt className="text-muted-foreground">Length</dt>
          <dd>{duration(call.durationSeconds)}</dd>
          <dt className="text-muted-foreground">Cost</dt>
          <dd>{call.costUsd != null ? `$${call.costUsd.toFixed(3)}` : call.engine === 'muktam' ? 'Billed in Muktam' : '—'}</dd>
          <dt className="text-muted-foreground">Enquiry</dt>
          <dd className="[overflow-wrap:anywhere]">{call.enquiryRef ?? (call.source === 'test' ? 'Test call (no enquiry)' : '—')}</dd>
        </dl>
        {call.attempts?.length > 0 && (
          <div>
            <div className="text-xs font-medium text-muted-foreground">Attempts</div>
            <ul className="space-y-0.5">
              {call.attempts.map((attempt) => (
                <li key={attempt.n} className="[overflow-wrap:anywhere]">
                  {attempt.n}. {when(attempt.at)} · {attempt.status ?? `waiting for ${call.engine === 'muktam' ? 'Muktam' : 'Smartflo'}`}
                  {attempt.durationSeconds ? ` · ${attempt.durationSeconds}s` : ''}
                  {attempt.error ? ` · ${attempt.error}` : ''}
                </li>
              ))}
            </ul>
          </div>
        )}
        {callback && (
          <div className="space-y-1">
            <div className="text-xs font-medium text-muted-foreground">Advisor callback</div>
            <p className="[overflow-wrap:anywhere]">
              {CALLBACK_STATUS[callback.status] ?? callback.status}
              {callback.dueAt ? ` · ${new Date(callback.dueAt).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}
              {callback.advisor?.name ? ` · ${callback.advisor.name}` : ''}
            </p>
            <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
              They said: &quot;{callback.said}&quot;{callback.note ? ` · ${callback.note}` : ''}
            </p>
            {['scheduled', 'reminded', 'unclear', 'failed', 'missed'].includes(callback.status) && (
              <div className="flex flex-wrap gap-2 pt-1">
                <Button size="sm" variant="outline" needs="approve" disabled={Boolean(busy)} onClick={() => onCallback(callback, 'now')}>
                  {busy === `${callback.id}:now` ? <Loader2 className="size-3.5 animate-spin" /> : <PhoneCall className="size-3.5" />} Connect now
                </Button>
                {['scheduled', 'reminded', 'unclear'].includes(callback.status) && (
                  <Button size="sm" variant="ghost" needs="write" disabled={Boolean(busy)} onClick={() => onCallback(callback, 'cancel')}>
                    Cancel
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
        {call.context?.whatsappConsent && (
          <div>
            <div className="text-xs font-medium text-muted-foreground">WhatsApp details</div>
            <p className="[overflow-wrap:anywhere]">
              {call.context.whatsappConsent.given
                ? `Agreed on the call (lines ${call.context.whatsappConsent.proof.map((line) => line.n).join(', ')})`
                : `Not agreed${call.context.whatsappConsent.reason ? `: ${call.context.whatsappConsent.reason}` : ''}`}
            </p>
          </div>
        )}
        {call.followups?.length > 0 && (
          <div>
            <div className="text-xs font-medium text-muted-foreground">Follow-ups</div>
            <ul className="space-y-0.5">
              {sameInARow(call.followups).map(({ entry, times }, index) => (
                <li key={index} className="[overflow-wrap:anywhere]">
                  {FOLLOWUP[entry.channel] ?? entry.channel}: {FOLLOWUP_STATUS[entry.status] ?? entry.status}
                  {times > 1 ? ` (${times} times)` : null}
                  {entry.error ? <span className="text-muted-foreground"> · {entry.error}</span> : null}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------
// Knowledge

const SOURCE = { manual: 'Added here', fact: 'Brand → Facts', crawl: 'Website' };

function KnowledgeTab({ siteId, onChange }) {
  const [passages, setPassages] = useState(null);
  const [busy, setBusy] = useState(null);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState(null);
  const [fact, setFact] = useState({ title: '', text: '' });
  const toggleBlocked = useBlockedReason('write');

  const load = useCallback(async () => {
    try {
      setPassages((await api.callingKnowledge(siteId)).passages);
    } catch (err) {
      toast.error(err.message);
    }
  }, [siteId]);

  useEffect(() => {
    load();
  }, [load]);

  const build = async () => {
    setBusy('build');
    try {
      const result = await api.buildCallingKnowledge(siteId);
      setPassages(result.passages);
      toast.success(`${result.built.crawl} passage(s) from the crawl of ${String(result.built.crawledAt).slice(0, 10)}, ${result.built.facts} verified fact(s).`);
      onChange();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const ask = async (event) => {
    event.preventDefault();
    if (!question.trim()) return;
    setBusy('ask');
    try {
      setAnswer(await api.callingLookup(siteId, { query: question }));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const add = async (event) => {
    event.preventDefault();
    setBusy('add');
    try {
      await api.addCallingKnowledge(siteId, fact);
      setFact({ title: '', text: '' });
      toast.success('Added. The agent can use it on the next call.');
      await load();
      onChange();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const toggle = async (passage, enabled) => {
    setPassages((rows) => rows.map((row) => (row.id === passage.id ? { ...row, enabled } : row)));
    try {
      await api.updateCallingKnowledge(siteId, passage.id, { enabled });
      onChange();
    } catch (err) {
      toast.error(err.message);
      load();
    }
  };

  const remove = async (passage) => {
    if (!(await confirmAction({ title: 'Remove this fact?', description: 'The agent stops using it on the next call. Facts from the website and Brand → Facts are switched off instead.' }))) return;
    try {
      await api.removeCallingKnowledge(siteId, passage.id);
      await load();
      onChange();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel>
          <PanelHeader
            title="Test a question"
            description="What the agent would find. Nothing found means it says the fallback line."
            info="The pipeline engine looks this up before every answer. The realtime engine carries the best passages for the enquiry's category in its instructions."
          />
          <form onSubmit={ask} className="space-y-3 px-4 pb-4">
            <div className="flex gap-2">
              <Input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="e.g. Does the plan cover ambulance charges?" />
              <Button type="submit" size="sm" variant="outline" disabled={busy === 'ask'}>
                {busy === 'ask' ? <Loader2 className="size-3.5 animate-spin" /> : <Search className="size-3.5" />} Find
              </Button>
            </div>
            {answer && (
              <div className="space-y-2 text-[13px]">
                <StateDot tone={answer.found ? 'success' : 'warning'}>{answer.found ? 'Found: the agent can answer from this' : 'Not found: the agent says the fallback line'}</StateDot>
                {answer.results.map((result) => (
                  <div key={result.id} className="rounded border bg-background px-3 py-2">
                    <div className="mb-0.5 text-xs text-muted-foreground">
                      {SOURCE[result.source] ?? result.source} · {Math.round((result.coverage ?? 0) * 100)}% of the question's words
                    </div>
                    <p className="[overflow-wrap:anywhere]">{result.text}</p>
                  </div>
                ))}
              </div>
            )}
          </form>
        </Panel>
        <Panel>
          <PanelHeader title="Add a fact" description="Something the website does not say, written as the agent may say it." />
          <form onSubmit={add} className="space-y-2 px-4 pb-4">
            <Input value={fact.title} onChange={(event) => setFact({ ...fact, title: event.target.value })} placeholder="Title (optional), e.g. Office hours" />
            <Textarea value={fact.text} onChange={(event) => setFact({ ...fact, text: event.target.value })} placeholder="e.g. Our advisors call back between 10am and 7pm, Monday to Saturday." rows={3} />
            <Button type="submit" size="sm" needs="write" disabled={busy === 'add' || fact.text.trim().length < 20}>
              {busy === 'add' ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />} Add fact
            </Button>
          </form>
        </Panel>
      </div>

      <KnowledgeList
        siteId={siteId}
        passages={passages}
        busy={busy}
        onBuild={build}
        onToggle={toggle}
        onRemove={remove}
        onReload={load}
        onChange={onChange}
        toggleBlocked={toggleBlocked}
      />
    </div>
  );
}

const REASON_LABEL = { figures: 'Figures', promise: 'A promise' };
const WEBSITE_WIDE = '\u0000website';
const pageKeyOf = (passage) => (passage.source === 'crawl' ? passage.url ?? WEBSITE_WIDE : `\u0000${passage.source}`);

/** One passage: its switch, where it came from, its text, and (in "Needs a look") why and "Looks right". */
function PassageRow({ passage, onToggle, onRemove, onReviewed, toggleBlocked, showPage = true }) {
  return (
    <li className={cn('flex gap-3 px-4 py-2 text-[13px]', passage.enabled === false && 'opacity-50')}>
      <Switch checked={passage.enabled !== false} onCheckedChange={(value) => onToggle(passage, value)} disabled={Boolean(toggleBlocked)} title={toggleBlocked ?? 'Use this passage'} className="mt-0.5 shrink-0" />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          <span>
            {SOURCE[passage.source]}
            {showPage && (passage.url ? ` · ${passage.url.replace(/^https?:\/\//, '')}` : passage.title ? ` · ${passage.title}` : '')}
          </span>
          {(passage.reasons ?? []).map((reason) => (
            <span key={reason} className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
              {REASON_LABEL[reason] ?? reason}
            </span>
          ))}
          {passage.usedCount > 0 && <span className="rounded bg-primary/10 px-1.5 py-0.5 font-medium text-primary">Used on {passage.usedCount} call{passage.usedCount === 1 ? '' : 's'}</span>}
          {passage.reviewedAt && <span className="text-emerald-700 dark:text-emerald-400">Looked at{passage.reviewedBy ? ` by ${passage.reviewedBy}` : ''}</span>}
        </div>
        <p className="[overflow-wrap:anywhere]">{passage.text}</p>
        {onReviewed && !passage.reviewedAt && (
          <Button size="sm" variant="outline" needs="write" className="h-7" onClick={() => onReviewed(passage)}>
            <Check className="size-3.5" /> Looks right
          </Button>
        )}
      </div>
      {passage.source === 'manual' && (
        <Button size="icon" variant="ghost" needs="write" className="size-7 shrink-0" onClick={() => onRemove(passage)} title="Remove">
          <Trash2 className="size-3.5" />
        </Button>
      )}
    </li>
  );
}

/**
 * What the agent may say, reviewed by exception: "Needs a look" (figures and promises not yet looked at), "Used on
 * calls" (what real answers relied on, most used first), every page with one switch each, and what is switched off.
 * Nobody reads 700 passages; the agent repeats figures and promises word for word, so those are the ones to read.
 */
function KnowledgeList({ siteId, passages, busy, onBuild, onToggle, onRemove, onReload, onChange, toggleBlocked }) {
  const [view, setView] = useState(null);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(() => new Set());
  const [shown, setShown] = useState(50);
  const [downloading, setDownloading] = useState(false);
  const [rows, setRows] = useState(passages);
  useEffect(() => setRows(passages), [passages]);

  const all = rows ?? [];
  const needsLook = all.filter((passage) => passage.enabled !== false && (passage.reasons ?? []).length && !passage.reviewedAt);
  const used = all.filter((passage) => passage.usedCount > 0).sort((a, b) => b.usedCount - a.usedCount);
  const off = all.filter((passage) => passage.enabled === false);
  const current = view ?? (needsLook.length ? 'look' : 'pages');
  const query = search.trim().toLowerCase();
  const matches = (passage) => !query || `${passage.title ?? ''} ${passage.url ?? ''} ${passage.text}`.toLowerCase().includes(query);

  const groups = useMemo(() => {
    const map = new Map();
    for (const passage of all) {
      const key = pageKeyOf(passage);
      if (!map.has(key)) {
        const label = passage.source === 'crawl' ? (passage.url ? passage.title || passage.url : 'Across the website') : SOURCE[passage.source];
        map.set(key, { key, label, url: passage.source === 'crawl' ? passage.url ?? null : undefined, page: passage.source === 'crawl', items: [] });
      }
      map.get(key).items.push(passage);
    }
    const rank = (group) => (!group.page ? 0 : group.url === null ? 1 : 2);
    return [...map.values()].sort((a, b) => rank(a) - rank(b) || String(a.url ?? a.label).localeCompare(String(b.url ?? b.label)));
  }, [all]);

  const reviewed = async (passage) => {
    setRows((list) => list.map((row) => (row.id === passage.id ? { ...row, reviewedAt: new Date().toISOString() } : row)));
    try {
      await api.updateCallingKnowledge(siteId, passage.id, { reviewed: true });
    } catch (err) {
      toast.error(err.message);
      onReload();
    }
  };

  const togglePage = async (group, enabled) => {
    setRows((list) => list.map((row) => (pageKeyOf(row) === group.key ? { ...row, enabled } : row)));
    try {
      await api.callingKnowledgePage(siteId, { url: group.url, enabled });
      onChange();
    } catch (err) {
      toast.error(err.message);
      onReload();
    }
  };

  const download = async () => {
    setDownloading(true);
    try {
      const { filename, text } = await api.exportCallingKnowledge(siteId);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      toast.success('Downloaded. In Muktam: Files → replace the knowledge file, then publish the agent.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setDownloading(false);
    }
  };

  const views = [
    ['look', `Needs a look (${needsLook.length})`],
    ['used', `Used on calls (${used.length})`],
    ['pages', `By page (${groups.filter((group) => group.page).length})`],
    ['off', `Switched off (${off.length})`],
  ];
  const flat = current === 'look' ? needsLook : current === 'used' ? used : current === 'off' ? off : null;

  return (
    <Panel>
      <PanelHeader
        title="What the agent may say"
        description="Built from your website's latest crawl (cleaned: repeated menus and footers kept once, careers, privacy and sign-in pages skipped), verified Brand → Facts, and facts added here."
      />
      {/* In the body, not the header: two buttons beside the title ran off a phone screen */}
      <div className="flex flex-wrap gap-2 px-4 pb-3">
        <Button size="sm" needs="write" onClick={onBuild} disabled={Boolean(busy)}>
          {busy === 'build' ? <Loader2 className="size-3.5 animate-spin" /> : <BookOpen className="size-3.5" />} Build from latest crawl
        </Button>
        <Button size="sm" variant="outline" onClick={download} disabled={downloading || !all.length}>
          {downloading ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />} Download for Muktam
        </Button>
      </div>
      {!rows ? (
        <Loading label="Loading…" inset className="m-4 min-h-40" />
      ) : !all.length ? (
        <p className="px-4 pb-4 text-[13px] text-muted-foreground">Empty. Press &quot;Build from latest crawl&quot; (crawl the site first if it has never been crawled).</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 border-b px-4 pb-3">
            <div className="flex flex-wrap gap-1">
              {views.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setView(key);
                    setShown(50);
                  }}
                  className={cn('rounded-md border px-2.5 py-1 text-xs', current === key ? 'border-primary bg-primary/10 font-medium' : 'text-muted-foreground')}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="relative ml-auto w-full sm:w-64">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search passages" className="h-8 pl-8 text-[13px]" />
            </div>
          </div>
          <p className="px-4 pt-3 text-xs text-muted-foreground">
            {current === 'look'
              ? 'Passages with a figure (an amount, a percentage, lakh or crore) or a promise: the agent repeats them word for word, so these are the ones to read. "Looks right" takes one off this list; switch off anything wrong.'
              : current === 'used'
                ? "What the agent's answers on real calls relied on, most used first. If one of these is wrong, it is being said."
                : current === 'off'
                  ? 'Switched off: the agent does not use these. A rebuild keeps them off.'
                  : "Every page the agent may use, with one switch for the whole page. Open a page to see its passages."}
          </p>
          {flat ? (
            <>
              {!flat.filter(matches).length && (
                <p className="px-4 py-4 text-[13px] text-muted-foreground">
                  {current === 'look' ? 'Nothing left to look at.' : current === 'used' ? 'No calls have used the knowledge base yet.' : 'Nothing is switched off.'}
                </p>
              )}
              <ul className="divide-y">
                {flat.filter(matches).slice(0, shown).map((passage) => (
                  <PassageRow key={passage.id} passage={passage} onToggle={onToggle} onRemove={onRemove} onReviewed={current === 'look' ? reviewed : null} toggleBlocked={toggleBlocked} />
                ))}
              </ul>
              {flat.filter(matches).length > shown && (
                <div className="px-4 py-2">
                  <Button size="sm" variant="ghost" onClick={() => setShown(shown + 50)}>
                    Show more ({flat.filter(matches).length - shown} left)
                  </Button>
                </div>
              )}
            </>
          ) : (
            <ul className="divide-y">
              {groups
                .filter((group) => !query || group.items.some(matches) || group.label.toLowerCase().includes(query))
                .map((group) => {
                  const on = group.items.filter((item) => item.enabled !== false).length;
                  const expanded = open.has(group.key) || Boolean(query);
                  return (
                    <li key={group.key}>
                      <div className="flex items-center gap-3 px-4 py-2 text-[13px]">
                        {group.page ? (
                          <Switch checked={on > 0} onCheckedChange={(value) => togglePage(group, value)} disabled={Boolean(toggleBlocked)} title={toggleBlocked ?? 'Use this page'} className="shrink-0" />
                        ) : (
                          <span className="w-8 shrink-0" />
                        )}
                        <button
                          type="button"
                          onClick={() => setOpen((set) => {
                            const next = new Set(set);
                            if (next.has(group.key)) next.delete(group.key);
                            else next.add(group.key);
                            return next;
                          })}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          {expanded ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{group.label}</span>
                            {group.url && <span className="block truncate text-xs text-muted-foreground">{group.url.replace(/^https?:\/\//, '')}</span>}
                          </span>
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {on === group.items.length ? `${on} passage${on === 1 ? '' : 's'}` : `${on} of ${group.items.length} on`}
                          </span>
                        </button>
                      </div>
                      {expanded && (
                        <ul className="divide-y border-t bg-muted/20">
                          {group.items.filter(matches).map((passage) => (
                            <PassageRow key={passage.id} passage={passage} onToggle={onToggle} onRemove={onRemove} toggleBlocked={toggleBlocked} showPage={false} />
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
            </ul>
          )}
        </>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------------------------------------------
// Settings

// ---------------------------------------------------------------------------------------------------
// Suggestions (the call review agent)

const SUGGESTION_KIND = { brief: 'Brief', muktam: "Muktam's prompt", hint: 'To consider' };
/** "19 Oct" in the viewer's own time. */
const formatDay = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '');
const SUGGESTION_STATUS = { accepted: 'Accepted', done: 'Done', dismissed: 'Dismissed' };

/**
 * What the review agent proposes after reading answered calls: a better brief (Accept saves it), a rule for
 * Muktam's prompt (copy it there, then mark it done), or something to consider. Each shows the problem and
 * the transcript lines that prove it.
 */
function SuggestionsTab({ siteId, suggestions, purposes, onChange }) {
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(null);
  const open = suggestions.filter((item) => item.status === 'open');
  const decided = suggestions.filter((item) => item.status !== 'open');

  const review = async () => {
    setReviewing(true);
    try {
      const result = await api.reviewCalls(siteId);
      if (!result.reviewed) toast.info('No new answered calls to review. Each call is read once.');
      else if (!result.created && !result.updated) toast.success(`Read ${result.reviewed} ${result.reviewed === 1 ? 'call' : 'calls'}: nothing to fix.`);
      else toast.success(`Read ${result.reviewed} ${result.reviewed === 1 ? 'call' : 'calls'}: ${result.created} new ${result.created === 1 ? 'suggestion' : 'suggestions'}${result.updated ? `, ${result.updated} updated` : ''}.`);
      await onChange();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setReviewing(false);
    }
  };

  const decide = async (item, action) => {
    setBusy(`${item.id}:${action}`);
    try {
      await api.decideCallingSuggestion(siteId, item.id, action);
      if (action === 'accept') toast.success('Saved into the purpose. The next call uses it.');
      await onChange();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-3">
      <Panel>
        <PanelHeader
          title="Suggestions"
          info={null}
          description="The review agent reads answered calls, finds where the agent went wrong, and proposes a fix with the lines that show it. Nothing changes until you accept."
          actions={
            <Button size="sm" variant="outline" needs="write" onClick={review} disabled={reviewing}>
              {reviewing ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />} Review now
            </Button>
          }
        />
        <p className="px-4 py-3 text-xs text-muted-foreground">
          Review now reads the answered calls not read yet: up to 40, 8 to an AI call (about 2 cents each). Each call is read once. To review
          every day,{' '}
          <Link to={`/settings/${siteId}`} className="underline underline-offset-2">
            turn on "Review AI calls" in Settings → Automation
          </Link>
          .
        </p>
      </Panel>

      {!open.length && <p className="px-1 text-[13px] text-muted-foreground">No open suggestions. After a few answered calls, press Review now.</p>}
      {open.map((item) => (
        <SuggestionCard key={item.id} item={item} purposes={purposes} busy={busy} onDecide={(action) => decide(item, action)} />
      ))}

      {decided.length > 0 && (
        <div className="space-y-2 pt-2">
          <div className="px-1 text-xs font-medium text-muted-foreground">Decided</div>
          {decided.slice(0, 15).map((item) => (
            <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[13px]">
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <span className="text-muted-foreground">{SUGGESTION_KIND[item.kind]}:</span> {item.title}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {SUGGESTION_STATUS[item.status] ?? item.status}
                {item.decidedBy ? ` by ${item.decidedBy}` : ''} · {timeAgo(item.decidedAt ?? item.updatedAt)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SuggestionCard({ item, purposes, busy, onDecide }) {
  const purpose = item.kind === 'brief' ? purposes.find((entry) => entry.id === item.target) : null;
  const working = (action) => busy === `${item.id}:${action}`;
  return (
    <Panel>
      <div className="space-y-3 p-4 text-[13px]">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium text-primary">
              {SUGGESTION_KIND[item.kind]}
              {purpose ? `: ${purpose.name}` : ''}
            </span>
            {(item.change?.seen ?? 0) > 1 && <span className="rounded-full bg-amber-100 px-2 font-medium text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">Seen in {item.change.seen} calls</span>}
          </div>
          <div className="font-medium [overflow-wrap:anywhere]">{item.title}</div>
          {item.problem && <p className="text-muted-foreground [overflow-wrap:anywhere]">{item.problem}</p>}
        </div>

        {item.change?.recurring && (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 [overflow-wrap:anywhere] dark:bg-amber-950/40 dark:text-amber-300">
            {item.change.recurring.status === 'dismissed' ? (
              <>Dismissed on {formatDay(item.change.recurring.since)}, but still happening in later calls.</>
            ) : (
              <>
                Still happening after the fix of {formatDay(item.change.recurring.since)} (&quot;{item.change.recurring.title}&quot;).{' '}
                {item.kind === 'muktam' || item.change.recurring.status === 'done'
                  ? 'Check the rule was pasted into Muktam and the workflow published.'
                  : 'The accepted fix was not enough on these later calls.'}
              </>
            )}
          </p>
        )}

        {(item.evidence ?? []).length > 0 && (
          <div className="space-y-2">
            {item.evidence.map((proof, index) => (
              <div key={index} className="rounded-md border-l-2 border-amber-400 bg-muted/40 px-3 py-2">
                <div className="mb-1 text-xs text-muted-foreground">
                  From the call with {proof.name ?? 'a customer'}
                  {proof.at ? `, ${formatDay(proof.at)}` : ''}
                </div>
                {proof.lines.map((line) => (
                  <p key={line.n} className="[overflow-wrap:anywhere]">
                    <span className="mr-1.5 text-xs font-medium text-muted-foreground">{line.role === 'agent' ? 'Agent' : 'Person'}</span>
                    {line.text}
                  </p>
                ))}
              </div>
            ))}
          </div>
        )}

        {item.kind === 'brief' && (
          <div className="grid gap-3 lg:grid-cols-2">
            <div className="min-w-0 space-y-1">
              <div className="text-xs font-medium text-muted-foreground">Brief now</div>
              <div className="max-h-64 overflow-y-auto rounded-md border p-2 text-xs whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{item.change?.before}</div>
            </div>
            <div className="min-w-0 space-y-1">
              <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">Suggested brief</div>
              <div className="max-h-64 overflow-y-auto rounded-md border border-emerald-300 p-2 text-xs whitespace-pre-wrap [overflow-wrap:anywhere] dark:border-emerald-800">{item.change?.after}</div>
            </div>
          </div>
        )}
        {item.kind === 'muktam' && (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">Add to Muktam&apos;s agent prompt, {item.change?.where}. Muktam has no API for its prompt: paste it there, publish, then mark it done.</p>
            <CopyLine label="Rule to add" value={item.change?.text ?? ''} />
          </div>
        )}
        {item.kind === 'hint' && <p className="rounded-md border p-2 [overflow-wrap:anywhere]">{item.change?.text}</p>}

        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="ghost" needs="write" disabled={Boolean(busy)} onClick={() => onDecide('dismiss')}>
            {working('dismiss') && <Loader2 className="size-3.5 animate-spin" />} Dismiss
          </Button>
          {item.kind === 'brief' ? (
            <Button size="sm" needs="manage" disabled={Boolean(busy)} onClick={() => onDecide('accept')}>
              {working('accept') ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} Accept
            </Button>
          ) : (
            <Button size="sm" needs="write" disabled={Boolean(busy)} onClick={() => onDecide('done')}>
              {working('done') ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} Mark as done
            </Button>
          )}
        </div>
      </div>
    </Panel>
  );
}

/** A purpose being edited on screen: `key` is only React's; a saved one keeps its server `id`. */
let purposeKeys = 0;
const editablePurpose = (purpose = {}) => ({ key: `p${(purposeKeys += 1)}`, id: purpose.id ?? '', name: purpose.name ?? '', audience: purpose.audience ?? '', opening: purpose.opening ?? '', brief: purpose.brief ?? '' });

/**
 * Call purposes: what an uploaded list is called about when it is not an enquiry (a partnership pitch to vet
 * clinics, say). The panel's upload dialog lists them; the agent gets the brief with each call.
 */
const PLACEHOLDER = /\[[^\]\n]{2,120}\]/g;
const placeholdersIn = (text) => [...new Set(String(text ?? '').match(PLACEHOLDER) ?? [])];

function PurposesPanel({ purposes, onEdit, onRemove, saving }) {
  return (
    <Panel>
      <PanelHeader
        title="Call purposes"
        description="For lists that are not enquiries, e.g. vet clinics to partner with. Pick one in the panel's Upload Excel dialog; the agent follows its brief instead of pitching insurance."
        info={null}
        actions={
          <Button type="button" size="sm" variant="outline" needs="manage" disabled={purposes.length >= 20 || saving} onClick={() => onEdit(null)}>
            <Plus className="size-3.5" /> Add a purpose
          </Button>
        }
      />
      {!purposes.length ? (
        <p className="px-4 py-4 text-[13px] text-muted-foreground">None yet. Without a purpose, an uploaded list is called as an insurance enquiry.</p>
      ) : (
        <ul className="divide-y">
          {purposes.map((purpose) => (
            <li key={purpose.key} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="text-[13px] font-medium [overflow-wrap:anywhere]">{purpose.name || 'Untitled purpose'}</div>
                {purpose.audience && <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">Calling: {purpose.audience}</div>}
                {purpose.opening && <p className="line-clamp-1 text-xs text-muted-foreground">&ldquo;{purpose.opening}&rdquo;</p>}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button type="button" size="sm" variant="outline" needs="manage" disabled={saving} onClick={() => onEdit(purpose)}>
                  <Pencil className="size-3.5" /> Edit
                </Button>
                <Button type="button" size="sm" variant="ghost" needs="manage" disabled={saving} onClick={() => onRemove(purpose)}>
                  <Trash2 className="size-3.5" /> Remove
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/**
 * Add or edit one call purpose. Write with AI sits beside the name: type a name and it fills who we are calling
 * (when empty), the opening line and the brief from the brand profile. Save saves this purpose only.
 */
function PurposeDialog({ siteId, purpose, onClose, onSave }) {
  const open = purpose !== undefined;
  const [form, setForm] = useState(() => editablePurpose(purpose ?? {}));
  const [start, setStart] = useState(form);
  const [drafting, setDrafting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [checks, setChecks] = useState({ figures: [], missing: [] });
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const changed = JSON.stringify([form.name, form.audience, form.opening, form.brief]) !== JSON.stringify([start.name, start.audience, start.opening, start.brief]);

  useEffect(() => {
    if (!open) return;
    const next = purpose ? { ...purpose } : editablePurpose();
    setForm(next);
    setStart(next);
    setChecks({ figures: [], missing: [] });
  }, [open, purpose]);

  const close = async () => {
    if (changed && !(await confirmAction({ title: 'Discard this purpose\'s changes?', description: 'What you typed in this dialog is not saved.', confirmLabel: 'Discard' }))) return;
    onClose();
  };

  // "Write with AI": who is called (when empty), the opening line and the brief, from the name and the brand
  const draft = async () => {
    if (form.opening.trim() && form.brief.trim()) {
      const ok = await confirmAction({
        title: 'Rewrite the opening line and brief?',
        description: 'What you typed is given to the AI as notes and kept in the draft where it can, but both fields are replaced. Nothing is saved until you press Save.',
        confirmLabel: 'Write with AI',
        destructive: false,
      });
      if (!ok) return;
    }
    setDrafting(true);
    try {
      const result = await api.draftCallingPurpose(siteId, { name: form.name, audience: form.audience, opening: form.opening, brief: form.brief });
      setForm((current) => ({ ...current, audience: current.audience.trim() || result.audience || '', opening: result.opening, brief: result.brief }));
      setChecks({ figures: result.checkFigures ?? [], missing: result.missing ?? [] });
      toast.success('Drafted. Read it through, then save.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setDrafting(false);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      await onSave(form);
      onClose();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const brackets = placeholdersIn(`${form.opening}\n${form.brief}`);
  const named = form.name.trim().length >= 3;
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{purpose ? 'Edit call purpose' : 'Add a call purpose'}</DialogTitle>
          <DialogDescription>Type a name, then Write with AI fills in who we are calling, the opening line and the brief from your brand profile.</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-3">
          <div className="space-y-1">
            <Label className="text-xs">Name (shown in the upload dialog)</Label>
            <div className="flex flex-wrap gap-2">
              <Input className="min-w-0 flex-1 basis-56" value={form.name} maxLength={60} onChange={(event) => set({ name: event.target.value })} placeholder="e.g. Vet clinic partnership" />
              <Button type="button" variant="outline" needs="manage" disabled={drafting || saving || !named} onClick={draft}>
                {drafting ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />} Write with AI
              </Button>
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Who we are calling</Label>
            <Input value={form.audience} maxLength={120} onChange={(event) => set({ audience: event.target.value })} placeholder="e.g. Owners and doctors of veterinary clinics" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Opening line (said after the agent's name)</Label>
            <Input value={form.opening} maxLength={200} onChange={(event) => set({ opening: event.target.value })} placeholder="e.g. I'm calling to see if your clinic would like to partner with us on pet insurance." />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">What to pitch and what to ask for</Label>
            <Textarea
              value={form.brief}
              maxLength={1500}
              rows={8}
              onChange={(event) => set({ brief: event.target.value })}
              placeholder="What we offer them, the two or three points to make, and the next step to ask for (e.g. a 15-minute meeting with our partnerships team). Only facts you are sure of: the agent repeats them."
            />
            <p className="text-xs text-muted-foreground">{form.brief.length}/1500. The agent still says it is an AI when asked and ends politely if they are not interested.</p>
            {/* Only brackets someone typed: a draft never has them (the server turns its gaps into general words) */}
            {brackets.length > 0 && (
              <p className="text-xs text-amber-700 [overflow-wrap:anywhere] dark:text-amber-400">Fill in before saving: {brackets.join(', ')}. The agent says the brief as written.</p>
            )}
            {checks.missing.length > 0 && (
              <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                You may want to add (the draft leaves these to a follow-up call, it saves as it is): {checks.missing.join('; ')}.
              </p>
            )}
            {checks.figures.length > 0 && (
              <p className="text-xs text-amber-700 dark:text-amber-400">Check these figures, they are not in your notes or the brand profile: {checks.figures.join(', ')}.</p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={close} disabled={saving}>
            Cancel
          </Button>
          <Button type="button" needs="manage" disabled={saving || drafting || !named || !form.brief.trim()} onClick={save}>
            {saving && <Loader2 className="size-3.5 animate-spin" />} Save purpose
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** An advisor being edited on screen: `key` is only React's; a saved one keeps its server `id`. */
let advisorKeys = 0;
const editableAdvisor = (advisor = {}) => ({ key: `a${(advisorKeys += 1)}`, id: advisor.id ?? '', name: advisor.name ?? '', phone: advisor.phone ?? '', email: advisor.email ?? '' });

/**
 * The advisors who take over from the agent, and how they are told. The first is alerted after every call
 * worth acting on and connected to the customer at the callback time they agreed. Kept here, not in code, so
 * a number can change any time.
 */
/**
 * With MSG91 as the route, the site's approved WhatsApp templates are read from Messaging and each empty
 * template field is filled once with the one that fits (by name and number of variables): the person sees
 * them as unsaved changes and saves. A field typed by hand is never replaced, only checked.
 */
function useMsg91Templates(siteId, form, setForm) {
  const on = form.advisorAlerts?.whatsappVia === 'msg91';
  const [state, setState] = useState({ templates: null, error: null, loading: false, filled: [] });
  const filledFor = useRef(null);

  const load = useCallback(async ({ refresh = false } = {}) => {
    setState((current) => ({ ...current, loading: true, error: null }));
    try {
      const [{ templates }, studio] = await Promise.all([api.messagingTemplates(siteId, { refresh }), api.messagingStudio(siteId).catch(() => ({ templates: [] }))]);
      // SMS templates approved on DLT and added to MSG91 (Messaging → Templates), for the missed-call SMS
      const sms = studio.templates
        .filter((row) => row.channel === 'sms' && row.status === 'approved' && row.msg91TemplateId)
        .map(({ name, body, msg91TemplateId, variableCount }) => ({ name, body, msg91TemplateId, variableCount }));
      setState((current) => ({ ...current, templates, sms, loading: false }));
    } catch (err) {
      setState((current) => ({ ...current, templates: null, error: err.message, loading: false }));
    }
  }, [siteId]);

  useEffect(() => {
    if (on) load();
  }, [on, load]);

  // Fill once per site and list: clearing a field afterwards must not bring the template back
  useEffect(() => {
    if (!on || !state.templates || filledFor.current === siteId) return;
    filledFor.current = siteId;
    const current = {
      missed: form.followups.whatsappTemplate,
      details: form.followups.detailsTemplate,
      alert: form.advisorAlerts.whatsappTemplate,
      reminder: form.advisorAlerts.reminderTemplate,
    };
    const picks = suggestTemplates(state.templates, current);
    // The missed-call SMS sends the name and the enquiry: a two-variable template, by name first
    if (!form.followups.smsTemplateId) {
      const fits = (state.sms ?? []).filter((row) => row.variableCount === 2);
      const sms = fits.find((row) => row.name === 'missed_call_followup') ?? fits.find((row) => /miss/.test(row.name));
      if (sms) picks.sms = sms;
    }
    const keys = Object.keys(picks);
    if (!keys.length) return;
    setForm((prev) => ({
      ...prev,
      followups: {
        ...prev.followups,
        ...(picks.missed ? { whatsappTemplate: picks.missed.name, whatsappLanguage: prev.followups.whatsappLanguage || picks.missed.language } : {}),
        ...(picks.details ? { detailsTemplate: picks.details.name } : {}),
        ...(picks.sms ? { smsTemplateId: picks.sms.msg91TemplateId, smsText: smsTextFor(picks.sms.body) } : {}),
      },
      advisorAlerts: {
        ...prev.advisorAlerts,
        ...(picks.alert ? { whatsappTemplate: picks.alert.name } : {}),
        ...(picks.reminder ? { reminderTemplate: picks.reminder.name } : {}),
        language: prev.advisorAlerts.language || (picks.alert ?? picks.reminder)?.language || 'en',
      },
    }));
    setState((prev) => ({ ...prev, filled: keys }));
  }, [on, state.templates, siteId, form, setForm]);

  const reload = () => {
    filledFor.current = null;
    load({ refresh: true });
  };
  return { on, ...state, reload };
}

/** A DLT text as the missed-call SMS writes it: its first variable is the name, the second the enquiry. */
const smsTextFor = (body) => {
  const names = ['{name}', '{category}'];
  let n = 0;
  return String(body ?? '').replace(/\{#[a-z]{2,20}#\}/gi, () => names[n++] ?? '{…}');
};

const NO_TEMPLATE = '__none__';

/**
 * A template field: with MSG91's list read, a choice of the approved templates (those with the variables this
 * message sends first; the rest shown but not choosable, with why), else the typed name as before.
 */
function TemplateField({ msg91, slot, value, onChange, placeholder }) {
  if (!msg91?.on || !msg91.templates) {
    return <Input value={value ?? ''} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} />;
  }
  const wanted = CALLING_TEMPLATE_SLOTS.find((item) => item.key === slot)?.variables;
  const approved = msg91.templates.filter((template) => template.status === 'APPROVED');
  const names = [...new Set(approved.map((template) => template.name))];
  const fits = names.filter((name) => approved.some((template) => template.name === name && template.variables === wanted));
  const others = names.filter((name) => !fits.includes(name));
  const current = String(value ?? '').trim();
  return (
    <Select value={current || NO_TEMPLATE} onValueChange={(next) => onChange(next === NO_TEMPLATE ? '' : next)}>
      <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value={NO_TEMPLATE}>Don't send this message</SelectItem>
        {current && !names.includes(current) && <SelectItem value={current}>{current} (not approved in MSG91)</SelectItem>}
        {fits.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
        {others.map((name) => {
          const count = approved.find((template) => template.name === name)?.variables ?? 0;
          return <SelectItem key={name} value={name} disabled={name !== current}>{name} ({count} variable{count === 1 ? '' : 's'}, needs {wanted})</SelectItem>;
        })}
      </SelectContent>
    </Select>
  );
}

/** An amber line under a template field when MSG91 would refuse what is typed there. */
function TemplateProblem({ msg91, slot, name }) {
  if (!msg91?.on) return null;
  const problem = templateProblem(msg91.templates, slot, name);
  if (!problem) return null;
  return <p className="flex items-start gap-1 text-xs text-amber-600 dark:text-amber-400"><AlertTriangle className="mt-0.5 size-3 shrink-0" /> {problem}</p>;
}

/** Where the template fields came from, under the route choice. */
function Msg91TemplateNote({ msg91 }) {
  if (!msg91?.on) return null;
  if (msg91.loading) return <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="size-3 animate-spin" /> Reading the approved templates from MSG91…</p>;
  if (msg91.error) return <p className="text-xs text-amber-600 dark:text-amber-400">Could not read the templates from MSG91: {msg91.error}</p>;
  if (!msg91.templates) return null;
  const count = msg91.templates.filter((template) => template.status === 'APPROVED').length;
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      <span>
        {count} approved template{count === 1 ? '' : 's'} in MSG91.
        {msg91.filled.length > 0 && ` Filled ${msg91.filled.length} empty field${msg91.filled.length === 1 ? '' : 's'} from them: check and save.`}
      </span>
      <button type="button" className="text-primary hover:underline" onClick={msg91.reload}>Read again</button>
    </p>
  );
}

function AdvisorsPanel({ advisors, onChange, alerts, onAlerts, followups, onFollowups, msg91 }) {
  const update = (key, patch) => onChange(advisors.map((advisor) => (advisor.key === key ? { ...advisor, ...patch } : advisor)));
  const remove = async (advisor) => {
    const ok = await confirmAction({
      title: `Remove ${advisor.name || 'this advisor'}?`,
      description: 'Once you save, they get no more alerts and new callbacks go to the next advisor. Callbacks already booked for them still ring them.',
      confirmLabel: 'Remove',
    });
    if (ok) onChange(advisors.filter((item) => item.key !== advisor.key));
  };
  return (
    <Panel>
      <PanelHeader
        title="Advisors"
        info={null}
        description="Who takes over after the agent: the first advisor gets the result of every call worth acting on, and at a callback time the customer agreed, Smartflo rings the advisor first and then the customer."
        actions={
          <Button type="button" size="sm" variant="outline" needs="manage" disabled={advisors.length >= 10} onClick={() => onChange([...advisors, editableAdvisor()])}>
            <Plus className="size-3.5" /> Add an advisor
          </Button>
        }
      />
      <div className="space-y-3 px-4 pt-4 pb-4">
        {!advisors.length && <p className="text-[13px] text-muted-foreground">None yet. Without an advisor, results reach the panel as remarks only and no callback is booked.</p>}
        {advisors.map((advisor, index) => (
          <div key={advisor.key} className="grid items-end gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
            <div className="min-w-0 space-y-1">
              <Label className="text-xs">{index === 0 ? 'Name (gets the alerts and callbacks)' : 'Name'}</Label>
              <Input value={advisor.name} maxLength={60} onChange={(event) => update(advisor.key, { name: event.target.value })} placeholder="e.g. Ashok Kumar" />
            </div>
            <div className="min-w-0 space-y-1">
              <Label className="text-xs">Mobile (rung for callbacks, WhatsApp alerts)</Label>
              <Input value={advisor.phone} inputMode="tel" onChange={(event) => update(advisor.key, { phone: event.target.value })} placeholder="10-digit mobile" />
            </div>
            <div className="min-w-0 space-y-1">
              <Label className="text-xs">Email (alerts)</Label>
              <Input value={advisor.email} type="email" onChange={(event) => update(advisor.key, { email: event.target.value })} placeholder="name@company.com" />
            </div>
            <Button type="button" size="sm" variant="ghost" needs="manage" onClick={() => remove(advisor)}>
              <Trash2 className="size-3.5" /> Remove
            </Button>
          </div>
        ))}
        <div className="grid gap-3 border-t pt-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="min-w-0 space-y-1">
            <Label className="text-xs">WhatsApp template: alert after a call</Label>
            <TemplateField msg91={msg91} slot="alert" value={alerts.whatsappTemplate} onChange={(whatsappTemplate) => onAlerts({ whatsappTemplate })} placeholder="e.g. advisor_call_alert" />
            <TemplateProblem msg91={msg91} slot="alert" name={alerts.whatsappTemplate} />
          </div>
          <div className="min-w-0 space-y-1">
            <Label className="text-xs">WhatsApp template: callback reminder</Label>
            <TemplateField msg91={msg91} slot="reminder" value={alerts.reminderTemplate} onChange={(reminderTemplate) => onAlerts({ reminderTemplate })} placeholder="e.g. advisor_callback_reminder" />
            <TemplateProblem msg91={msg91} slot="reminder" name={alerts.reminderTemplate} />
          </div>
          <div className="min-w-0 space-y-1">
            <Label className="text-xs">Template language</Label>
            <Input value={alerts.language} onChange={(event) => onAlerts({ language: event.target.value })} placeholder="en" />
          </div>
          <label className="flex items-center gap-2 self-end pb-2 text-[13px]">
            <Switch checked={alerts.email} onCheckedChange={(value) => onAlerts({ email: value })} /> Email the advisor too
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr]">
          <div className="min-w-0 space-y-1">
            <Label className="text-xs">WhatsApp template: details for a customer who agreed on the call</Label>
            <TemplateField msg91={msg91} slot="details" value={followups.detailsTemplate} onChange={(detailsTemplate) => onFollowups({ detailsTemplate })} placeholder="e.g. call_details (sent only after a clear yes)" />
            <TemplateProblem msg91={msg91} slot="details" name={followups.detailsTemplate} />
          </div>
          <div className="min-w-0 space-y-1">
            <Label className="text-xs">Send these WhatsApp messages through</Label>
            <Select value={alerts.whatsappVia ?? 'n8n'} onValueChange={(value) => onAlerts({ whatsappVia: value })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="msg91">MSG91 (Messaging): also the missed-call WhatsApp and SMS</SelectItem>
                <SelectItem value="panel">Your panel's provider (MSG91)</SelectItem>
                <SelectItem value="n8n">n8n (Meta's WhatsApp Cloud API)</SelectItem>
              </SelectContent>
            </Select>
            <Msg91TemplateNote msg91={msg91} />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          Templates are created and approved where the messages are sent from: MSG91 → WhatsApp → Templates, or Meta's WhatsApp Manager (the Setup tab shows the wording).
          Empty: that message is not sent. Alert variables: name, mobile, about, outcome, summary, callback. Reminder: name, mobile, time, about. Details: name, about.
        </p>
      </div>
    </Panel>
  );
}

/** The languages a call can open in (server: calling/locale.js CALL_LANGUAGES), by Muktam's code. */
const CALL_LANGUAGE_LABELS = { en: 'English', hi: 'Hindi', mr: 'Marathi', gu: 'Gujarati', ta: 'Tamil', te: 'Telugu', kn: 'Kannada', bn: 'Bengali' };
const REGIONAL = Object.keys(CALL_LANGUAGE_LABELS).filter((code) => code !== 'en');
const METROS_BUILT_IN = '110 Delhi, 400 Mumbai, 560 Bengaluru, 600 Chennai, 700 Kolkata, 500 Hyderabad, 411 Pune, 380 Ahmedabad';
const METRO_NAMES = 'Delhi, Mumbai, Bengaluru, Chennai, Kolkata, Hyderabad, Pune, Ahmedabad';
/** Which region speaks which language (server: locale.js REGION_LANGUAGE), as shown on screen. */
const REGION_EXAMPLES = 'Maharashtra → Marathi, Gujarat → Gujarati, Tamil Nadu → Tamil, Telangana and Andhra → Telugu, Karnataka → Kannada, West Bengal → Bengali, the Hindi belt → Hindi';
/** The groups names are read against when a site sets none (server: persona.js DEFAULT_GROUPS). */
const GROUPS_BUILT_IN = 'Hindu, Muslim, Sikh, Christian';

/**
 * An agent name being edited on screen: `key` is only React's; `groupsText` is the comma list as shown;
 * `suggestedFor` is the name the AI last read (groups filled from it are marked until edited by hand).
 */
let personaKeys = 0;
const editablePersona = (persona = {}) => ({
  key: `n${(personaKeys += 1)}`,
  name: persona.name ?? '',
  voice: persona.voice === 'male' ? 'male' : 'female',
  groupsText: (persona.groups ?? []).join(', '),
  agentId: persona.agentId ?? '',
  everyone: Boolean(persona.everyone),
  suggestedFor: null,
});

/**
 * Who calls: the voice is the opposite of the customer's; among that voice's names, the one whose groups the
 * customer's name suits (the server's guess, used for the choice only and never kept), else the voice's name for
 * everyone else; each name can have its own Muktam agent, i.e. its own voice. A name's groups are suggested by AI
 * from the name itself, against one shared list, and can be changed. The language can follow the PIN code.
 */
function PersonaPanel({ siteId, personas, onPersonas, groupsText, onGroups, local, onLocal, maleVoiceSet }) {
  const [reading, setReading] = useState({});
  const toggleLanguage = (code) =>
    onLocal({ ...local, exclude: local.exclude.includes(code) ? local.exclude.filter((item) => item !== code) : [...local.exclude, code] });
  const [tuning, setTuning] = useState(false);
  const tuned = local.exclude.length > 0 || Boolean(local.metroText.trim());
  // `onPersonas` takes an updater: a suggestion arrives after the person may have typed elsewhere
  const update = (key, patch) => onPersonas((current) => current.map((persona) => (persona.key === key ? { ...persona, ...patch } : persona)));
  const remove = async (persona) => {
    const ok = await confirmAction({
      title: `Remove "${persona.name || 'this name'}"?`,
      description: 'Once you save, calls stop using it. Calls already made keep the name they used.',
      confirmLabel: 'Remove',
    });
    if (ok) onPersonas((current) => current.filter((item) => item.key !== persona.key));
  };

  // The AI reads the agent name against the group list and fills its groups; a name common to most is "everyone else"
  const suggest = async (persona, { force = false } = {}) => {
    const name = persona.name.trim();
    if (name.length < 2 || reading[persona.key]) return;
    const handTyped = persona.groupsText.trim() && persona.suggestedFor === null;
    if (!force && (handTyped || persona.suggestedFor === name)) return;
    setReading((current) => ({ ...current, [persona.key]: true }));
    try {
      const result = await api.suggestPersonaGroups(siteId, { names: [name], groups: groupsText });
      const answer = result.suggestions?.[0] ?? { groups: [], neutral: false };
      onPersonas((current) => {
        const othersEveryone = current.some((item) => item.key !== persona.key && item.voice === persona.voice && item.everyone);
        return current.map((item) =>
          item.key === persona.key
            ? { ...item, groupsText: answer.groups.join(', '), suggestedFor: name, everyone: item.everyone || (answer.neutral && !othersEveryone) }
            : item,
        );
      });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setReading((current) => ({ ...current, [persona.key]: false }));
    }
  };

  const missingDefault = ['female', 'male'].filter(
    (voice) => personas.some((persona) => persona.voice === voice) && !personas.some((persona) => persona.voice === voice && (persona.everyone || !persona.groupsText.trim())),
  );
  const maleReady = maleVoiceSet || personas.some((persona) => persona.voice === 'male' && persona.agentId.trim());
  return (
    <Panel>
      <PanelHeader
        title="Voice, name and language"
        info={null}
        description="A man hears a female voice and a woman a male one (from Mr/Ms, else the first name). Among that voice's names, the agent introduces itself with the one your customer's name suits."
        actions={
          <Button type="button" size="sm" variant="outline" needs="manage" disabled={personas.length >= 20} onClick={() => onPersonas((current) => [...current, editablePersona()])}>
            <Plus className="size-3.5" /> Add a name
          </Button>
        }
      />
      <div className="space-y-5 px-4 pt-4 pb-4">
        <div className="space-y-1">
          <Label className="text-xs">Groups names are read against</Label>
          <Input value={groupsText} onChange={(event) => onGroups(event.target.value)} placeholder={`Empty: ${GROUPS_BUILT_IN}`} />
          <p className="text-xs text-muted-foreground">The AI fills each agent name&apos;s groups from this list, and reads each customer&apos;s name against the same list.</p>
        </div>
        <div className="space-y-3">
          {!personas.length && (
            <p className="text-[13px] text-muted-foreground">No names yet: every call uses the main agent and its own greeting. Add your agents&apos; names; the AI fills in who each one suits.</p>
          )}
          {personas.map((persona) => (
            <div key={persona.key} className="space-y-2 rounded-lg border p-3">
              <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_7rem_minmax(0,1.3fr)_minmax(0,1.6fr)_auto]">
                <div className="min-w-0 space-y-1">
                  <Label className="text-xs">Name</Label>
                  <Input value={persona.name} maxLength={40} onChange={(event) => update(persona.key, { name: event.target.value })} onBlur={() => suggest(persona)} placeholder="e.g. Sakina" />
                </div>
                <div className="min-w-0 space-y-1">
                  <Label className="text-xs">Voice</Label>
                  <Select value={persona.voice} onValueChange={(voice) => update(persona.key, { voice })}>
                    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="female">Female</SelectItem>
                      <SelectItem value="male">Male</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="min-w-0 space-y-1">
                  <Label className="text-xs">Suits customers whose names are usually</Label>
                  <div className="relative">
                    <Input
                      value={persona.groupsText}
                      onChange={(event) => update(persona.key, { groupsText: event.target.value, suggestedFor: null })}
                      placeholder={reading[persona.key] ? 'Reading the name…' : 'e.g. Muslim'}
                      disabled={reading[persona.key]}
                    />
                    {reading[persona.key] && <Loader2 className="absolute top-1/2 right-3 size-3.5 -translate-y-1/2 animate-spin text-muted-foreground" />}
                  </div>
                </div>
                <div className="min-w-0 space-y-1">
                  <Label className="text-xs">Its Muktam agent ID (its voice)</Label>
                  <Input value={persona.agentId} onChange={(event) => update(persona.key, { agentId: event.target.value.trim() })} placeholder="Empty: the main agent for this voice" />
                </div>
                <Button type="button" size="sm" variant="ghost" needs="manage" onClick={() => remove(persona)}>
                  <Trash2 className="size-3.5" /> Remove
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                <label className="flex items-center gap-2">
                  <Switch checked={persona.everyone} onCheckedChange={(everyone) => update(persona.key, { everyone })} /> For everyone else (a name that suits no group, or could be anyone)
                </label>
                {persona.suggestedFor && persona.suggestedFor === persona.name.trim() && (
                  <span className="text-muted-foreground">Groups suggested by AI from the name; change them if they are wrong.</span>
                )}
                {persona.name.trim().length >= 2 && (
                  <button type="button" className="text-primary hover:underline disabled:opacity-50" disabled={reading[persona.key]} onClick={() => suggest(persona, { force: true })}>
                    Suggest again
                  </button>
                )}
              </div>
            </div>
          ))}
          {missingDefault.length > 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              Mark a {missingDefault.join(' and a ')} name &quot;For everyone else&quot;: a customer whose name suits no group, or could be anyone, gets it.
            </p>
          )}
          {!maleReady && personas.some((persona) => persona.voice === 'male') && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              No male voice is set up yet: give a male name its Muktam agent ID, or set Settings → AI calling → Muktam agent ID (male voice). Until then everyone hears a female voice.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            For each call an AI reads the customer&apos;s full name and says which group it usually belongs to, or that it can&apos;t tell; that guess only picks the name and is never saved,
            shown or said. The name is sent to Muktam as {'{{agent_name}}'}, and a name with its own agent ID is called through that agent, so it speaks in that agent&apos;s voice. The
            agent still says it is an AI assistant whenever asked.
          </p>
        </div>
        <div className="space-y-2 border-t pt-4">
          <label className="flex items-center gap-2 text-[13px] font-medium">
            <Switch checked={local.enabled} onCheckedChange={(enabled) => onLocal({ ...local, enabled })} /> Open in the customer&apos;s regional language (from their PIN code)
          </label>
          {local.enabled && (
            <div className="space-y-3 pl-1">
              <p className="text-xs text-muted-foreground">
                Automatic: each lead hears the language of the place in their PIN code ({REGION_EXAMPLES}). Metro and Tier 1 cities ({METRO_NAMES}) get English; other regions, and
                leads with no PIN code, get the starting language (Settings → AI calling). The greeting stays as written in Muktam; the agent speaks the language from its next line.
              </p>
              {!tuning && !tuned ? (
                <button type="button" className="text-xs text-primary hover:underline" onClick={() => setTuning(true)}>
                  Leave a language out or change the metro list (optional)
                </button>
              ) : (
                <>
                  <div className="space-y-1">
                    <Label className="text-xs">Languages used (tap one to leave it out)</Label>
                    <div className="flex flex-wrap gap-1">
                      {REGIONAL.map((code) => {
                        const on = !local.exclude.includes(code);
                        return (
                          <button
                            key={code}
                            type="button"
                            aria-pressed={on}
                            onClick={() => toggleLanguage(code)}
                            className={cn('rounded-md border px-2.5 py-1 text-xs', on ? 'border-primary bg-primary/10 font-medium' : 'text-muted-foreground line-through')}
                          >
                            {CALL_LANGUAGE_LABELS[code]}
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-xs text-muted-foreground">A language left out is replaced by the starting language for that region, e.g. if the Muktam agent does not speak it well.</p>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Metro and Tier 1 cities (always English): first three digits of their PIN codes</Label>
                    <Input value={local.metroText} onChange={(event) => onLocal({ ...local, metroText: event.target.value })} placeholder={`Empty: the built-in list (${METROS_BUILT_IN})`} />
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </Panel>
  );
}

/** The Settings form as the screen edits it, from a saved profile. */
const formOf = (profile) => ({
  ...profile,
  categoriesText: (profile.categories ?? []).join(', '),
  purposes: (profile.purposes ?? []).map(editablePurpose),
  advisors: (profile.advisors ?? []).map(editableAdvisor),
  agentPersonas: (profile.agentPersonas ?? []).map(editablePersona),
  agentGroupsText: (profile.agentGroups ?? []).join(', '),
  localLanguage: {
    enabled: Boolean(profile.localLanguage?.enabled),
    exclude: profile.localLanguage?.exclude ?? [],
    metroText: (profile.localLanguage?.metroPrefixes ?? []).join(', '),
  },
});

/** What Save sends (and what "unsaved changes" compares): the form without screen-only fields. */
function payloadOf(form) {
  const { categoriesText, excludedUrls, purposes, advisors, agentPersonas, agentGroupsText, localLanguage, ...rest } = form;
  return {
    ...rest,
    agentPersonas: (agentPersonas ?? []).map(({ name, voice, groupsText, agentId, everyone }) => ({
      name: name.trim(),
      voice,
      groups: groupsText.split(',').map((group) => group.trim()).filter(Boolean),
      agentId: agentId.trim(),
      everyone: Boolean(everyone),
    })),
    agentGroups: String(agentGroupsText ?? '').split(',').map((group) => group.trim()).filter(Boolean),
    localLanguage: {
      enabled: Boolean(localLanguage?.enabled),
      exclude: localLanguage?.exclude ?? [],
      metroPrefixes: String(localLanguage?.metroText ?? '').split(/[\s,]+/).map((value) => value.trim()).filter(Boolean),
    },
    categories: categoriesText.split(',').map((value) => value.trim()).filter(Boolean),
    purposes: purposes.map(({ id, name, audience, opening, brief }) => ({ ...(id ? { id } : {}), name, audience, opening, brief })),
    advisors: (advisors ?? []).map(({ id, name, phone, email }) => ({ ...(id ? { id } : {}), name, phone, email })),
    maxAttempts: Number(form.maxAttempts),
    retryMinutes: Number(form.retryMinutes),
    ringSeconds: Number(form.ringSeconds),
    maxCallSeconds: Number(form.maxCallSeconds),
    dedupeHours: Number(form.dedupeHours),
  };
}

/** How many settings differ between two payloads (a purpose list counts as one). Pure. */
const changedCount = (now, saved) => Object.keys({ ...now, ...saved }).filter((key) => JSON.stringify(now[key]) !== JSON.stringify(saved[key])).length;

function SettingsTab({ siteId, profile, maleVoiceSet, onSaved }) {
  const [form, setForm] = useState(() => formOf(profile));
  // What was last saved, to count unsaved changes against (as Settings → App settings shows them)
  const [saved, setSaved] = useState(() => payloadOf(formOf(profile)));
  const [saving, setSaving] = useState(false);
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const setFollowups = (patch) => setForm((current) => ({ ...current, followups: { ...current.followups, ...patch } }));
  const unsaved = changedCount(payloadOf(form), saved);
  const msg91 = useMsg91Templates(siteId, form, setForm);

  const save = async (event) => {
    event?.preventDefault();
    setSaving(true);
    try {
      const result = await api.saveCallingProfile(siteId, payloadOf(form));
      // Start again from what the server kept (a new purpose gets its id there)
      const next = formOf(result.profile ?? payloadOf(form));
      setForm(next);
      setSaved(payloadOf(next));
      toast.success('Saved. The next call uses these settings.');
      onSaved();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  // A call purpose is saved on its own from its dialog (or removed from the list), with the settings as last
  // saved: other unsaved edits on this screen stay unsaved, in the form
  const [editing, setEditing] = useState(undefined);
  const [savingPurposes, setSavingPurposes] = useState(false);
  const savePurposes = async (purposes) => {
    setSavingPurposes(true);
    try {
      const payload = { ...saved, purposes: payloadOf({ ...form, purposes }).purposes };
      const result = await api.saveCallingProfile(siteId, payload);
      const kept = formOf(result.profile ?? payload);
      setSaved((current) => ({ ...current, purposes: payloadOf(kept).purposes }));
      setForm((current) => ({ ...current, purposes: kept.purposes }));
      onSaved();
    } finally {
      setSavingPurposes(false);
    }
  };
  const savePurpose = async (purpose) => {
    const known = form.purposes.some((item) => item.key === purpose.key);
    await savePurposes(known ? form.purposes.map((item) => (item.key === purpose.key ? purpose : item)) : [...form.purposes, purpose]);
    toast.success("Purpose saved. Pick it in the panel's Upload Excel dialog.");
  };
  const removePurpose = async (purpose) => {
    const ok = await confirmAction({
      title: `Remove "${purpose.name || 'this purpose'}"?`,
      description: 'Leads already uploaded for it and still waiting are not called. Calls already made keep their record.',
      confirmLabel: 'Remove',
    });
    if (!ok) return;
    try {
      await savePurposes(form.purposes.filter((item) => item.key !== purpose.key));
      toast.success('Purpose removed.');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const discard = async () => {
    if (!(await confirmAction({ title: 'Discard the unsaved changes?', description: 'The settings go back to what was last saved.', confirmLabel: 'Discard' }))) return;
    setForm(formOf(profile));
    setSaved(payloadOf(formOf(profile)));
  };

  const number = (key, label, hint) => (
    <div className="space-y-1">
      <Label htmlFor={key} className="text-xs">
        {label}
      </Label>
      <Input id={key} type="number" value={form[key]} onChange={(event) => set({ [key]: event.target.value })} />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );

  return (
    <form onSubmit={save} className="space-y-4">
      <Panel>
        <PanelHeader title="When to call" description={`Times are ${form.timezone}. Calls may only be made between 09:00 and 21:00.`} />
        <div className="grid gap-4 px-4 pt-4 pb-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <Label className="text-xs">From</Label>
            <Input type="time" value={form.hours.start} onChange={(event) => set({ hours: { ...form.hours, start: event.target.value } })} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Until</Label>
            <Input type="time" value={form.hours.end} onChange={(event) => set({ hours: { ...form.hours, end: event.target.value } })} />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label className="text-xs">Days</Label>
            <div className="flex flex-wrap gap-1">
              {DAYS.map((label, day) => {
                const on = form.days.includes(day);
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => set({ days: on ? form.days.filter((value) => value !== day) : [...form.days, day].sort() })}
                    className={cn('rounded-md border px-2.5 py-1 text-xs', on ? 'border-primary bg-primary/10 font-medium' : 'text-muted-foreground')}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
          {number('maxAttempts', 'Attempts per enquiry', '1 to 5')}
          {number('retryMinutes', 'Minutes between attempts', 'Moved into calling hours')}
          {number('ringSeconds', 'Seconds to ring', '10 to 30')}
          {number('maxCallSeconds', 'Longest call (seconds)', 'The call ends after this')}
          {number('dedupeHours', 'Hours before the same number is called again', 'A second enquiry inside this is not called')}
          <div className="space-y-1 sm:col-span-2 lg:col-span-3">
            <Label className="text-xs">Categories to call</Label>
            <Input value={form.categoriesText} onChange={(event) => set({ categoriesText: event.target.value })} placeholder="Empty: every enquiry. Or e.g. motor, health" />
            <p className="text-xs text-muted-foreground">The enquiry's type as the panel sends it. Start the pilot with one.</p>
          </div>
        </div>
      </Panel>

      <Panel>
        <PanelHeader title="What the agent says" />
        <div className="grid gap-4 px-4 pt-4 pb-4 sm:grid-cols-3">
          <div className="space-y-1 sm:col-span-3">
            <Label className="text-xs">Fallback line, said word for word when the answer is not in the knowledge base</Label>
            <Textarea value={form.fallbackLine} onChange={(event) => set({ fallbackLine: event.target.value })} rows={2} />
          </div>
        </div>
      </Panel>

      <PersonaPanel
        siteId={siteId}
        personas={form.agentPersonas}
        onPersonas={(next) => setForm((current) => ({ ...current, agentPersonas: typeof next === 'function' ? next(current.agentPersonas) : next }))}
        groupsText={form.agentGroupsText}
        onGroups={(agentGroupsText) => set({ agentGroupsText })}
        local={form.localLanguage}
        onLocal={(localLanguage) => set({ localLanguage })}
        maleVoiceSet={maleVoiceSet}
      />

      <PurposesPanel purposes={form.purposes} saving={savingPurposes} onEdit={setEditing} onRemove={removePurpose} />
      <PurposeDialog siteId={siteId} purpose={editing} onClose={() => setEditing(undefined)} onSave={savePurpose} />

      <AdvisorsPanel
        advisors={form.advisors}
        onChange={(advisors) => set({ advisors })}
        alerts={form.advisorAlerts}
        onAlerts={(patch) => setForm((current) => ({ ...current, advisorAlerts: { ...current.advisorAlerts, ...patch } }))}
        followups={form.followups}
        onFollowups={setFollowups}
        msg91={msg91}
      />

      <Panel>
        <PanelHeader
          title="After a missed call"
          description={`One WhatsApp and one SMS after the first missed attempt, sent by ${form.advisorAlerts.whatsappVia === 'msg91' ? 'MSG91 (Messaging)' : 'n8n'}.`}
        />
        <div className="grid gap-4 px-4 pt-4 pb-4 sm:grid-cols-2">
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-[13px]">
              <Switch checked={form.followups.whatsapp} onCheckedChange={(value) => setFollowups({ whatsapp: value })} /> WhatsApp
            </label>
            <TemplateField msg91={msg91} slot="missed" value={form.followups.whatsappTemplate} onChange={(whatsappTemplate) => setFollowups({ whatsappTemplate })} placeholder="Approved template name, e.g. missed_call_followup" />
            <TemplateProblem msg91={msg91} slot="missed" name={form.followups.whatsappTemplate} />
            <Input value={form.followups.whatsappLanguage} onChange={(event) => setFollowups({ whatsappLanguage: event.target.value })} placeholder="Template language, e.g. en" />
            <p className="text-xs text-muted-foreground">Its variables are filled with: name, brand, category.</p>
          </div>
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-[13px]">
              <Switch checked={form.followups.sms} onCheckedChange={(value) => setFollowups({ sms: value })} /> SMS
            </label>
            <Textarea value={form.followups.smsText} onChange={(event) => setFollowups({ smsText: event.target.value })} rows={2} placeholder="The DLT-registered text, e.g. Hi {name}, {brand} tried to call you about your {category} enquiry." />
            {msg91.on && msg91.sms?.length ? (
              <Select
                value={form.followups.smsTemplateId || NO_TEMPLATE}
                onValueChange={(id) => {
                  const row = msg91.sms.find((item) => item.msg91TemplateId === id);
                  setFollowups(row ? { smsTemplateId: row.msg91TemplateId, smsText: smsTextFor(row.body) } : { smsTemplateId: '' });
                }}
              >
                <SelectTrigger className="w-full" aria-label="SMS template">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_TEMPLATE}>Choose an SMS template</SelectItem>
                  {msg91.sms.map((row) => (
                    <SelectItem key={row.msg91TemplateId} value={row.msg91TemplateId} disabled={row.variableCount !== 2}>
                      {row.name}
                      {row.variableCount !== 2 ? ` (${row.variableCount} variables, needs 2)` : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Input value={form.followups.smsTemplateId} onChange={(event) => setFollowups({ smsTemplateId: event.target.value })} placeholder="DLT template ID (n8n), or the MSG91 template ID (MSG91: variables ##var1## name, ##var2## enquiry)" />
            )}
          </div>
        </div>
      </Panel>

      {unsaved > 0 && (
        // As in Settings: the bar sticks to the bottom of the screen while there is something to save, so
        // Save is in reach from any field. bottom-20 clears the assistant's floating button (bottom-5, 48px)
        <div className="sticky bottom-20 z-20 flex items-center justify-between gap-3 rounded-lg border bg-card px-4 py-2 shadow-lg">
          <span className="min-w-0 truncate text-[13px]">
            {unsaved} unsaved {unsaved === 1 ? 'change' : 'changes'}
            <span className="hidden sm:inline"> in AI calling settings</span>
          </span>
          <div className="flex shrink-0 items-center gap-1">
            <Button type="button" size="sm" variant="ghost" className="h-8" disabled={saving} onClick={discard}>
              Discard
            </Button>
            <Button type="submit" size="sm" className="h-8" needs="manage" disabled={saving}>
              {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />} Save
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}

// ---------------------------------------------------------------------------------------------------
// Setup

const SMARTFLO_BODY = JSON.stringify(
  {
    ref_id: '$ref_id',
    call_id: '$call_id',
    status: '$call_status',
    customer_number: '$customer_number',
    duration: '$duration',
    billsec: '$billsec',
    hangup_cause: '$hangup_cause',
    recording_url: '$recording_url',
    direction: '$direction',
  },
  null,
  2,
);

function CopyLine({ label, value }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success('Copied');
    } catch {
      toast.error('Could not copy: select the text instead.');
    }
  };
  return (
    <div className="space-y-1">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="flex items-start gap-2">
        <code className="min-w-0 flex-1 rounded bg-muted px-2 py-1 text-xs [overflow-wrap:anywhere] whitespace-pre-wrap">{value}</code>
        <Button size="icon" variant="ghost" className="size-7 shrink-0" onClick={copy} title="Copy">
          <Copy className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}

function Step({ done, title, children }) {
  return (
    <li className="flex gap-3">
      <span className={cn('mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-[11px]', done ? 'bg-emerald-500 text-white' : 'bg-muted text-muted-foreground')}>
        {done ? <Check className="size-3" /> : '•'}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <div className="font-medium">{title}</div>
        {children}
      </div>
    </li>
  );
}

/**
 * The n8n address and secret the panel's backend puts in its .env (and Smartflo's webhook sends as its
 * header). The secret is shown nowhere else after n8n is connected: admins only, and each reveal is audited.
 */
function BackendSettings({ siteId }) {
  const [shown, setShown] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const reveal = async () => {
    setBusy(true);
    setError(null);
    try {
      setShown(await api.callingBackendSettings(siteId));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (!shown) {
    return (
      <div className="space-y-2">
        <Button size="sm" variant="outline" needs="manage" disabled={busy} onClick={reveal}>
          {busy && <Loader2 className="size-3.5 animate-spin" />}
          Show the lines
        </Button>
        {error && <p className="text-amber-600 [overflow-wrap:anywhere] dark:text-amber-400">{error}</p>}
      </div>
    );
  }

  const lines = [
    `N8N_CALLING_URL=${shown.url ?? `<n8n's address>${shown.path}`}`,
    `N8N_CALLING_SECRET=${shown.secret}`,
    // The upload dialog's list of call purposes (Settings → Call purposes), read with the same secret
    `RANKSCOPE_CALLING_PURPOSES_URL=${shown.purposesUrl ?? `<this app's public address>/api/hooks/calling/${siteId}/purposes`}`,
  ].join('\n');
  return (
    <div className="space-y-2">
      <CopyLine label="For the panel backend's .env" value={lines} />
      {!shown.url && <p className="text-amber-600 dark:text-amber-400">Put n8n's public address (e.g. https://n8n.example.com) in front of the path.</p>}
      {!shown.purposesUrl && <p className="text-amber-600 dark:text-amber-400">Put this app's public address in front of /api/hooks (PUBLIC_BASE_URL is not a public address here).</p>}
      <CopyLine label="The secret alone (Smartflo webhook header X-RankScope-Secret)" value={shown.secret} />
      <Button size="sm" variant="ghost" onClick={() => setShown(null)}>Hide</Button>
    </div>
  );
}

function SetupTab({ siteId, status }) {
  return (
    <Panel>
      <PanelHeader title="Setting up" description="Once per site. The leads stay in your panel; RankScope only calls and writes the result back." />
      <ol className="space-y-5 px-4 pb-5 text-[13px]">
        {status.engine === 'muktam' ? <MuktamSteps status={status} /> : <SmartfloSteps status={status} />}
        <Step done={!status.n8n} title="4. n8n: forward new enquiries, send follow-ups, write results to the panel">
          <p className="text-muted-foreground">
            When the panel saves an enquiry it posts it to n8n, and n8n forwards it here with the same secret header. Fields read: name, mobile (or phone), insurance_type (or category),
            message, source_table and source_id.
          </p>
          <CopyLine label="Enquiry address" value={status.hooks.enquiry} />
          {status.n8n && <p className="text-amber-600 dark:text-amber-400">{status.n8n}</p>}
        </Step>
        <Step done={false} title="5. Your panel's backend: three lines for its .env">
          <p className="text-muted-foreground">
            The backend posts each new enquiry to this site's n8n webhook and takes the AI's remark back, both checked with this site's n8n secret. The secret is shown only here, to
            admins, and each time it is shown is recorded in the audit trail.
          </p>
          <BackendSettings siteId={siteId} />
        </Step>
        <Step done={status.enabled} title={status.engine === 'muktam' ? '6. Turn calling on' : '6. Build the knowledge base and turn calling on'}>
          <p className="text-muted-foreground">
            {status.engine === 'muktam'
              ? "Muktam answers from the knowledge file uploaded in its own dashboard (Files), not from this screen's Knowledge tab. "
              : 'Knowledge tab → Build from latest crawl, and switch off anything wrong. '}
            Then Settings → Automation → AI calling → Every 15 min. Start with one category (Settings tab) and a test call to your own phone.
          </p>
        </Step>
        <Step done={(status.profile?.advisors ?? []).length > 0} title="7. The advisor: alerts, callbacks and WhatsApp details">
          <p className="text-muted-foreground">
            Add the advisor in the Settings tab (name, mobile, email). After a call worth acting on they get its result; at a callback time the customer agreed they are reminded 10
            minutes before, then Smartflo rings them first and connects the customer. In n8n, &quot;Calling settings&quot; → <code>panelRemarkUrl</code> must be the panel backend&apos;s{' '}
            <code>…/api/calling/remark</code>: the advisor&apos;s email and the connected call use the same address (<code>…/notify</code>, <code>…/advisor-call</code>, and <code>…/whatsapp</code> when WhatsApp goes through the panel). A workflow set up
            before this needs Set up n8n again (Marketing → Publishing).
          </p>
          <p className="text-muted-foreground">
            For the agent to ask for WhatsApp consent, add this variable to Muktam&apos;s Start box (step 2) and the line below to its prompt. Only a clear yes counts, and RankScope keeps the
            lines where it was asked and answered as proof.
          </p>
          <CopyLine label="Ask on the call (it names the business and WhatsApp, which makes a yes valid opt-in)" value={CONSENT_QUESTION} />
          <p className="text-muted-foreground">Create these templates, category Utility, where WhatsApp is sent from (MSG91 → WhatsApp → Templates, or Meta&apos;s WhatsApp Manager), then put their names in the Settings tab:</p>
          {META_TEMPLATES.map(([label, text]) => (
            <CopyLine key={label} label={label} value={text} />
          ))}
        </Step>
      </ol>
    </Panel>
  );
}

/** Steps 1–3 when Muktam dials and talks: its keys, what it extracts, and its Webhook node. */
function MuktamSteps({ status }) {
  return (
    <>
      <Step done={status.muktam} title="1. Muktam: the agent, its API key and its ID">
        <p className="text-muted-foreground">
          Build the agent in Muktam with its knowledge file (Files) attached. RankScope sends {'{{customer_name}}'}, {'{{agent_name}}'} (the name for this call's voice and language,
          Settings tab → Voice, name and language), {'{{call_language}}'}, {'{{intro_line}}'} (why we are calling: a website journey, a callback request, an enquiry),
          {'{{insurance_type}}'} and {'{{call_id}}'} with every call. Then Webhook Trigger → Get your API key, and copy the ID at the end of its API endpoint. Put both
          in Settings → AI calling, with Voice engine = muktam.
        </p>
        <CopyLine label="Greeting (English; the agent follows the customer's language after it)" value={MUKTAM_GREETING} />
        <p className="text-muted-foreground">
          For call purposes (Settings tab → Call purposes, e.g. a partnership pitch to vet clinics), RankScope also sends {'{{call_brief}}'}: empty for an enquiry, the purpose&apos;s
          brief otherwise. Add this to the agent&apos;s prompt, above its own instructions:
        </p>
        <CopyLine label="Add to Muktam's agent prompt" value={MUKTAM_BRIEF_RULE} />
        <p className="text-muted-foreground">So the agent speaks the customer's regional language (Settings tab → Voice, name and language), add this line to the prompt too:</p>
        <CopyLine label="Add to Muktam's agent prompt (language)" value={MUKTAM_LANGUAGE_RULE} />
        <p className="text-muted-foreground">
          More voices: Muktam cannot change a voice per call, so each voice is a copy of the agent (Duplicate, then choose the voice in its workflow settings). Put each copy&apos;s
          ID next to its name in the Settings tab → Voice, name and language (or one male copy in Settings → AI calling → Muktam agent ID (male voice)). Every copy uses the same
          greeting with {'{{agent_name}}'} and the same prompt: paste a prompt change into each copy, then publish them all.
        </p>
      </Step>
      <Step done={false} title="2. Muktam: what it notes from each call">
        <p className="text-muted-foreground">
          Start box → Enable Variable Extraction, then <strong>add each variable as its own field</strong> (name + what to fill in): switching extraction on without fields
          extracts nothing. The names must match: the webhook below reads them. If Muktam still sends them empty, RankScope writes the outcome and summary from the transcript.
        </p>
        <CopyLine label="Variables to extract" value={MUKTAM_VARIABLES} />
      </Step>
      <Step done={false} title="3. Muktam: a Webhook node that reports each call here">
        <p className="text-muted-foreground">
          + → Webhook. Basic: POST to the address below. Headers: <code>X-RankScope-Secret</code> with this site's n8n secret (step 5 shows it). Payload: the JSON below, as it is.
        </p>
        <CopyLine label="Endpoint URL" value={status.hooks.muktam} />
        <CopyLine label="Payload" value={JSON.stringify(status.muktamPayload ?? {}, null, 2)} />
      </Step>
    </>
  );
}

/** Steps 1–3 when our own voice agent talks over Smartflo. */
function SmartfloSteps({ status }) {
  return (
    <>
      <Step done={status.smartflo} title="1. Smartflo: a VOICE Bot and an API key that sends calls to it">
        <p className="text-muted-foreground">
          Channels Hub → VOICE Bot → Add VOICE Bot, with the voice agent's wss address. Then API Connect → Click to Call Support API → Generate New API Key, with that VOICE Bot as the
          destination. Paste the key and Smartflo's API token in Settings → AI calling.
        </p>
      </Step>
      <Step done={status.agentToken} title="2. The voice agent">
        <p className="text-muted-foreground">
          Set the voice agent token in Settings → AI calling, and the same value in the voice agent's own settings. It reaches RankScope here:
        </p>
        <CopyLine label="Voice agent address (RANKSCOPE_VOICE_URL)" value={status.hooks.voice} />
        <p className="text-muted-foreground">{status.engineNeeds} Start it with <code>npm run voice</code> (or pm2 on the server); Smartflo's VOICE Bot points at its wss://…/smartflo address.</p>
      </Step>
      <Step done={false} title="3. Smartflo webhook: how each call ended">
        <p className="text-muted-foreground">
          Smartflo → Webhooks → add one for "Call answered by Customer (Click to Call)" and "Call missed by Customer (Click to Call)" (or "Call hangup"). Method POST, JSON body as below,
          and a header <code>X-RankScope-Secret</code> with this site's n8n secret.
        </p>
        <CopyLine label="Webhook address" value={status.hooks.smartflo} />
        <CopyLine label="JSON body" value={SMARTFLO_BODY} />
      </Step>
    </>
  );
}

/** The greeting for Muktam's Start box: its name, the business, then why we are calling ({{intro_line}}, built by RankScope). */
const MUKTAM_GREETING = 'Hi {{customer_name}}, this is {{agent_name}} from <your company>. {{intro_line}} Is this a good time to talk for two minutes?';

/** What Muktam's prompt needs so the call continues in the language chosen from the customer's PIN code. */
const MUKTAM_LANGUAGE_RULE =
  'LANGUAGE: after the greeting, speak {{call_language}}. If the customer answers in another language or asks for one, switch to theirs and stay in it. Keep product names and the word "pet" in English letters.';

/** What Muktam's prompt needs so a call purpose's brief ({{call_brief}}) changes the pitch. */
const MUKTAM_BRIEF_RULE = [
  'CALL BRIEF: {{call_brief}}',
  'If the call brief above is not empty, this call is NOT about an insurance enquiry the person sent. Follow the brief: who they are, what we offer them and what we ask for. Do not pitch insurance products unless the brief says to.',
  'If it is empty, this is a reply to their enquiry: follow your usual instructions.',
  'Either way: say you are an AI assistant whenever asked, never claim to be a person, and end politely if they are not interested.',
].join('\n');

/** The variables Muktam's Start box extracts, read by its Webhook node as {{gathered_context.*}}. */
const MUKTAM_VARIABLES = [
  'outcome: one of interested, callback, not_interested, wrong_number, needs_human, no_conversation',
  'insurance_type: the insurance the customer is interested in, e.g. health, motor, pet',
  'callback_time: when the customer wants an advisor to call back, in their words (empty if none)',
  "summary: one or two sentences: what the customer needs, for whom, and the agreed next step",
  'whatsapp_consent: yes only if the customer clearly agreed to get details on WhatsApp from the business, no if they refused, empty if it was not asked',
].join('\n');

/** The line the agent should ask so a "yes" is valid WhatsApp opt-in (it names the business and WhatsApp). */
const CONSENT_QUESTION = 'Can <your company> send you these details on WhatsApp?';

/** Suggested wording for the three Meta templates (Utility). Variables in order, as RankScope fills them. */
const META_TEMPLATES = [
  ['Alert after a call (to the advisor)', 'New AI call result: {{1}} ({{2}}) about {{3}}. Outcome: {{4}}. Summary: {{5}} Callback: {{6}}.'],
  ['Callback reminder (to the advisor)', 'Reminder: your callback with {{1}} ({{2}}) is at {{3}}, about {{4}}. Your phone will ring first, then the customer is connected.'],
  ['Details (to a customer who agreed on the call)', 'Hi {{1}}, as discussed on our call, here are the details about {{2}}. Reply here with any question, or STOP to stop these messages.'],
];

// ---------------------------------------------------------------------------------------------------
// Test call

/** The Select's value for "no purpose": an ordinary enquiry call. */
const NO_PURPOSE = 'enquiry';

function TestCallDialog({ open, onOpenChange, siteId, categories, purposes = [], onPlaced }) {
  const [form, setForm] = useState({ phone: '', name: '', category: '', purpose: NO_PURPOSE, pincode: '' });
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      const { purpose, ...rest } = form;
      const result = await api.testCall(siteId, { ...rest, ...(purpose !== NO_PURPOSE ? { purpose } : {}) });
      if (result.placed) toast.success('Calling now. Pick up and talk to the agent; the transcript appears in Calls when it ends.');
      else toast.error(result.reason ?? 'The call was not placed.');
      onOpenChange(false);
      onPlaced();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Test call</DialogTitle>
          <DialogDescription>The AI agent calls this number now, whatever the calling hours. Use your own phone. It costs Smartflo minutes and voice AI time.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-1">
            <Label className="text-xs">Mobile number</Label>
            <Input value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} placeholder="98765 43210" inputMode="tel" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Name the agent greets</Label>
            <Input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Your name" />
            <p className="text-xs text-muted-foreground">Add Mr or Ms to hear the voice that customer would get.</p>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">PIN code (optional)</Label>
            <Input value={form.pincode} onChange={(event) => setForm({ ...form, pincode: event.target.value })} placeholder="e.g. 415001 to hear a Satara lead's call" inputMode="numeric" maxLength={7} />
          </div>
          {purposes.length > 0 && (
            <div className="space-y-1">
              <Label className="text-xs">What the call is about</Label>
              <Select value={form.purpose} onValueChange={(value) => setForm({ ...form, purpose: value })}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_PURPOSE}>An insurance enquiry (usual call)</SelectItem>
                  {purposes.map((purpose) => (
                    <SelectItem key={purpose.id} value={purpose.id}>
                      {purpose.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {form.purpose === NO_PURPOSE && (
            <div className="space-y-1">
              <Label className="text-xs">Enquiry category</Label>
              <Input value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} placeholder={categories[0] ? `e.g. ${String(categories[0]).split(' ')[0].toLowerCase()}` : 'e.g. health'} />
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            <Button type="submit" needs="approve" disabled={busy || form.phone.replace(/\D/g, '').length < 10}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Phone className="size-3.5" />} Call now
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
