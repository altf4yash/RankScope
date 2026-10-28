import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AlertTriangle, Ban, Copy, KeyRound, Loader2, MessageSquareText, RefreshCw, Send, Webhook } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { DataTable, Loading, Metric, MetricRow, PageTitle, Panel, PanelHeader, StateDot, Td, Th } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { Pager, rangeLabel } from '@/components/marketing/TrackerKit';
import { InboxPanel } from '@/components/messaging/InboxPanel';
import { TemplatesPanel } from '@/components/messaging/TemplatesPanel';
import { CampaignsPanel } from '@/components/messaging/CampaignsPanel';
import { JourneysPanel } from '@/components/messaging/JourneysPanel';
import { LearningPanel } from '@/components/messaging/LearningPanel';
import { SendTestDialog } from '@/components/messaging/SendTestDialog';
import { useSites } from '@/hooks/useSites';
import { useCan } from '@/lib/auth';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

/**
 * Messaging: WhatsApp templates and SMS through the site's MSG91 company. Every message the app sends is
 * here with the status MSG91 reports (sent → delivered → read), and the replies that come back. The AI
 * calling agent sends through it when its WhatsApp route is MSG91. The AuthKey is saved sealed and never
 * shown again; the webhook address is shown to managers only.
 */

const LAST_SITE_KEY = 'rankscope.messaging.site';
const remember = (id) => {
  try {
    localStorage.setItem(LAST_SITE_KEY, id);
  } catch {
    // Private windows: nothing to remember
  }
};
const recall = () => {
  try {
    return localStorage.getItem(LAST_SITE_KEY);
  } catch {
    return null;
  }
};

const STATUS = {
  sending: { tone: 'warning', label: 'Sending' },
  sent: { tone: 'info', label: 'Sent' },
  delivered: { tone: 'success', label: 'Delivered' },
  read: { tone: 'success', label: 'Read' },
  failed: { tone: 'danger', label: 'Failed' },
  unknown: { tone: 'warning', label: 'Unknown' },
  blocked: { tone: 'neutral', label: 'Not sent (opted out)' },
  received: { tone: 'info', label: 'Reply' },
};
const PURPOSE = {
  test: 'Test',
  'missed-call': 'Missed call',
  details: 'Details after a call',
  'advisor-alert': 'Advisor alert',
  'callback-reminder': 'Callback reminder',
  calling: 'AI calling',
  reply: 'Inbox reply',
};
const FILTERS = ['all', 'sent', 'delivered', 'read', 'failed', 'unknown', 'blocked', 'received'];
const PAGE_SIZE = 50;

const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const showNumber = (number) => (number ? `+${String(number).slice(0, 2)} ${String(number).slice(2, 7)} ${String(number).slice(7)}` : '—');

export function MessagingPage() {
  const { siteId } = useParams();
  const navigate = useNavigate();
  const { sites } = useSites();

  useEffect(() => {
    if (siteId || !sites?.length) return;
    const pick = sites.find((site) => site.id === recall()) ?? sites[0];
    navigate(`/messaging/${pick.id}`, { replace: true });
  }, [siteId, sites, navigate]);

  if (sites && !sites.length) {
    return (
      <>
        <PageTitle title="Messaging" />
        <EmptyState
          icon={MessageSquareText}
          title="No sites yet"
          description="Add a site first. Each site sends WhatsApp and SMS through its own MSG91 account."
          action={
            <Button asChild needs="admin" size="sm">
              <Link to="/sites">Add a site</Link>
            </Button>
          }
        />
      </>
    );
  }
  if (!siteId) return <Loading label="Loading messaging…" className="min-h-96" />;
  return <SiteMessaging key={siteId} siteId={siteId} sites={sites ?? []} />;
}

function SiteMessaging({ siteId, sites }) {
  const navigate = useNavigate();
  const site = sites.find((s) => s.id === siteId);
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState(null);
  const [templateSeed, setTemplateSeed] = useState(null);
  const [testOpen, setTestOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const next = await api.messaging(siteId);
      setStatus(next);
      setError(null);
      // Not set up yet: open on Settings, where the setup is
      setTab((current) => current ?? (next.ready.whatsapp ? 'inbox' : 'settings'));
    } catch (err) {
      setError(err.message);
    }
  }, [siteId]);

  useEffect(() => {
    remember(siteId);
    load();
  }, [siteId, load]);

  const title = (
    <PageTitle
      title="Messaging"
      description={site ? `${site.name} · WhatsApp and SMS through your MSG91 account, with what MSG91 reports back` : null}
      actions={
        <>
          {sites.length > 1 && (
            <Select value={siteId} onValueChange={(id) => navigate(`/messaging/${id}`)}>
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
          {status && (
            <Button size="sm" needs="approve" onClick={() => setTestOpen(true)} disabled={!status.ready.whatsapp && !status.ready.sms}>
              <Send className="size-3.5" /> Send a test
            </Button>
          )}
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
          <AlertTitle>Could not load Messaging</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </>
    );
  }
  if (!status || !tab) {
    return (
      <>
        {title}
        <Loading label="Loading messaging…" className="min-h-96" />
      </>
    );
  }

  const tabs = [
    ['inbox', 'Inbox'],
    ['messages', 'Messages'],
    ['campaigns', 'Campaigns'],
    ['journeys', 'Journeys'],
    ['templates', 'Templates'],
    ['learning', 'Learning'],
    ['opt-outs', 'Opted out'],
    ['settings', 'Settings'],
  ];

  return (
    <div className="space-y-4">
      {title}

      {!status.ready.whatsapp && (
        <Alert>
          <KeyRound className="size-4" />
          <AlertTitle>Connect MSG91 to start</AlertTitle>
          <AlertDescription>
            Add {status.ready.missing.join(' and ')} in Settings below. Then paste the webhook address into MSG91, so delivery reports and replies come back here.
          </AlertDescription>
        </Alert>
      )}

      <MetricRow>
        <Metric label="WhatsApp number" value={status.settings.whatsappNumber ? showNumber(status.settings.whatsappNumber) : 'Not set'} hint={status.ready.whatsapp ? 'Connected' : 'Not connected yet'} info="The MSG91 number your WhatsApp messages come from." />
        <Metric label="SMS sender" value={status.settings.smsSender || 'Not set'} hint={status.ready.sms ? 'DLT header' : 'Add the DLT header to send SMS'} info="The 6-letter header approved on DLT (e.g. NOVATF) and added in MSG91." />
        <Metric label="MSG91 AuthKey" value={status.hasAuthKey ? 'Saved' : 'Missing'} hint="Stored encrypted, never shown" info={null} />
        <Metric label="Replies & reports" value={status.hasWebhook ? 'Ready' : 'Not yet'} hint="Paste the webhook address in MSG91" info={null} />
      </MetricRow>

      <div className="flex flex-wrap items-center gap-1.5" role="tablist">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => {
              setTab(id);
              setTemplateSeed(null);
            }}
            className={cn('inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[13px]', tab === id ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground')}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'inbox' && <InboxPanel siteId={siteId} ready={status.ready.whatsapp} />}
      {tab === 'messages' && <MessagesTab siteId={siteId} />}
      {tab === 'campaigns' && <CampaignsPanel siteId={siteId} ready={status.ready.whatsapp || status.ready.sms} />}
      {tab === 'journeys' && <JourneysPanel siteId={siteId} ready={status.ready.whatsapp || status.ready.sms} />}
      {tab === 'templates' && <TemplatesPanel key={templateSeed ? templateSeed.name : 'plain'} siteId={siteId} ready={status.ready.whatsapp} seed={templateSeed} />}
      {tab === 'learning' && (
        <LearningPanel
          siteId={siteId}
          onDraftTemplate={(seed) => {
            setTemplateSeed(seed);
            setTab('templates');
          }}
        />
      )}
      {tab === 'opt-outs' && <OptOutsTab siteId={siteId} />}
      {tab === 'settings' && <SettingsTab siteId={siteId} status={status} onSaved={(next) => setStatus(next)} />}

      <SendTestDialog
        open={testOpen}
        onOpenChange={setTestOpen}
        siteId={siteId}
        status={status}
        topic={String(site?.categories?.[0] ?? '').toLowerCase() || 'your enquiry'}
        brand={site?.name ?? 'our team'}
        onSent={() => setTab('messages')}
      />
    </div>
  );
}

function MessagesTab({ siteId }) {
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [list, setList] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const status = filter === 'all' || filter === 'received' ? '' : filter;
      const direction = filter === 'received' ? 'inbound' : '';
      setList(await api.messagingMessages(siteId, { status, direction, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoading(false);
    }
  }, [siteId, filter, page]);

  useEffect(() => {
    load();
  }, [load]);

  const pages = list ? Math.max(1, Math.ceil(list.total / PAGE_SIZE)) : 1;

  return (
    <Panel>
      <PanelHeader
        title="Messages"
        description={list ? rangeLabel(page, PAGE_SIZE, list.total) : null}
        info="Every WhatsApp and SMS the app sent through MSG91, newest first, with the status MSG91 reported, and the replies people sent."
        actions={
          <Button size="sm" variant="ghost" onClick={load} disabled={loading} aria-label="Refresh messages">
            {loading ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
          </Button>
        }
      />
      <div className="flex flex-wrap gap-1.5 border-b px-4 py-2">
        {FILTERS.map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setFilter(id);
              setPage(1);
            }}
            className={cn('rounded-full border px-2.5 py-0.5 text-xs', filter === id ? 'border-primary bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted')}
          >
            {id === 'all' ? 'All' : STATUS[id]?.label ?? id}
          </button>
        ))}
      </div>
      {!list ? (
        <Loading label="Loading messages…" inset />
      ) : !list.messages.length ? (
        <p className="px-4 py-10 text-center text-sm text-muted-foreground">No messages yet. Send a test, or turn on MSG91 for the AI calling agent's WhatsApp messages.</p>
      ) : (
        <>
          <DataTable>
            <thead>
              <tr>
                <Th>When</Th>
                <Th>Number</Th>
                <Th>Message</Th>
                <Th>Status</Th>
                <Th>Why</Th>
              </tr>
            </thead>
            <tbody>
              {list.messages.map((message) => (
                <tr key={message.id}>
                  <Td className="whitespace-nowrap text-muted-foreground">{when(message.createdAt)}</Td>
                  <Td className="whitespace-nowrap tabular-nums">{showNumber(message.number)}</Td>
                  <Td className="min-w-48">
                    <div className="w-0 min-w-full">
                      {message.direction === 'inbound' ? (
                        <p className="[overflow-wrap:anywhere]">“{message.body || '(no text)'}”</p>
                      ) : (
                        <p className="[overflow-wrap:anywhere]">
                          <span className="font-medium">{message.channel === 'sms' ? 'SMS' : 'WhatsApp'}</span> · {message.template ?? message.body}
                          {message.params?.length ? <span className="text-muted-foreground"> ({message.params.join(', ')})</span> : null}
                        </p>
                      )}
                      {message.error && <p className="mt-0.5 text-xs text-red-600 [overflow-wrap:anywhere] dark:text-red-400">{message.error}</p>}
                    </div>
                  </Td>
                  <Td>
                    <StateDot tone={STATUS[message.status]?.tone ?? 'neutral'}>{STATUS[message.status]?.label ?? message.status}</StateDot>
                  </Td>
                  <Td className="whitespace-nowrap text-muted-foreground">{message.direction === 'inbound' ? 'Reply' : PURPOSE[message.purpose] ?? message.purpose ?? '—'}</Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
          <Pager page={page} pages={pages} onPage={setPage} />
        </>
      )}
    </Panel>
  );
}

function OptOutsTab({ siteId }) {
  const [contacts, setContacts] = useState(null);
  const [number, setNumber] = useState('');
  const [saving, setSaving] = useState(false);
  const canWrite = useCan('write');

  const load = useCallback(async () => {
    try {
      setContacts((await api.messagingOptOuts(siteId)).contacts);
    } catch (err) {
      toast.error(err.message);
    }
  }, [siteId]);

  useEffect(() => {
    load();
  }, [load]);

  const change = async (value, optedOut) => {
    setSaving(true);
    try {
      await api.setMessagingOptOut(siteId, { number: value, optedOut });
      toast.success(optedOut ? 'Opted out: nothing more is sent to this number.' : 'Opted back in.');
      setNumber('');
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel>
      <PanelHeader title="Opted out" info="Numbers that replied STOP (or were opted out by hand). Nothing is sent to them until they reply START or someone opts them back in." />
      <div className="flex flex-wrap items-end gap-2 border-b p-4">
        <div className="min-w-0 flex-1 space-y-1 sm:max-w-xs">
          <Label className="text-xs">Opt a number out by hand</Label>
          <Input value={number} onChange={(event) => setNumber(event.target.value)} placeholder="e.g. 9876543210" inputMode="tel" />
        </div>
        <Button needs="write" variant="outline" onClick={() => change(number, true)} disabled={!number.trim() || saving}>
          <Ban className="size-3.5" /> Opt out
        </Button>
      </div>
      {!contacts ? (
        <Loading label="Loading opt-outs…" inset />
      ) : !contacts.length ? (
        <p className="px-4 py-10 text-center text-sm text-muted-foreground">Nobody has opted out.</p>
      ) : (
        <DataTable>
          <thead>
            <tr>
              <Th>Number</Th>
              <Th>Since</Th>
              <Th>How</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {contacts.map((contact) => (
              <tr key={contact.id}>
                <Td className="whitespace-nowrap tabular-nums">{showNumber(contact.number)}</Td>
                <Td className="whitespace-nowrap text-muted-foreground">{when(contact.optedOutAt)}</Td>
                <Td className="text-muted-foreground">{contact.optNote ?? '—'}</Td>
                <Td className="text-right">
                  <Button size="sm" variant="ghost" needs="write" onClick={() => change(contact.number, false)} disabled={saving || !canWrite}>
                    Opt back in
                  </Button>
                </Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </Panel>
  );
}

/** The settings form's values from what was saved. */
const formFrom = (settings) => ({
  authkey: '',
  whatsappNumber: settings.whatsappNumber ?? '',
  whatsappLanguage: settings.whatsappLanguage ?? 'en',
  smsSender: settings.smsSender ?? '',
  optOutWords: (settings.optOutWords ?? []).join(', '),
  autoDraft: Boolean(settings.autoDraft),
  callbacks: settings.callbacks ?? 'calling',
  holdingReply: settings.holdingReply ?? '',
  ctaUrls: (settings.ctaUrls ?? []).join(', '),
  ctaNumbers: (settings.ctaNumbers ?? []).join(', '),
  dailyLimit: String(settings.dailyLimit ?? 1000),
  priceUtility: String(settings.prices?.whatsappUtility ?? 0.115),
  priceMarketing: String(settings.prices?.whatsappMarketing ?? 0.88),
  priceSms: String(settings.prices?.sms ?? 0.25),
  hoursFrom: String(settings.sendingHours?.from ?? 10),
  hoursTo: String(settings.sendingHours?.to ?? 21),
});

function SettingsTab({ siteId, status, onSaved }) {
  const [form, setForm] = useState(() => formFrom(status.settings));
  const [saving, setSaving] = useState(false);
  const [webhook, setWebhook] = useState(null);
  const [loadingWebhook, setLoadingWebhook] = useState(false);
  const canManage = useCan('manage');

  const set = (patch) => setForm((current) => ({ ...current, ...patch }));

  const saved = status.settings;
  const words = (text) => text.split(',').map((word) => word.trim()).filter(Boolean).join(',');
  const dirty = !status.hasWebhook || Boolean(form.authkey.trim())
    || form.whatsappNumber.trim() !== (saved.whatsappNumber ?? '')
    || form.whatsappLanguage.trim() !== (saved.whatsappLanguage ?? 'en')
    || form.smsSender.trim() !== (saved.smsSender ?? '')
    || words(form.optOutWords) !== (saved.optOutWords ?? []).join(',')
    || form.autoDraft !== Boolean(saved.autoDraft)
    || form.callbacks !== (saved.callbacks ?? 'calling')
    || form.holdingReply.trim() !== (saved.holdingReply ?? '')
    || words(form.ctaUrls) !== (saved.ctaUrls ?? []).join(',')
    || words(form.ctaNumbers) !== (saved.ctaNumbers ?? []).join(',')
    || Number(form.dailyLimit) !== (saved.dailyLimit ?? 1000)
    || Number(form.priceUtility) !== (saved.prices?.whatsappUtility ?? 0.115)
    || Number(form.priceMarketing) !== (saved.prices?.whatsappMarketing ?? 0.88)
    || Number(form.priceSms) !== (saved.prices?.sms ?? 0.25)
    || Number(form.hoursFrom) !== (saved.sendingHours?.from ?? 10)
    || Number(form.hoursTo) !== (saved.sendingHours?.to ?? 21);

  const save = async () => {
    setSaving(true);
    try {
      const body = {
        whatsappNumber: form.whatsappNumber,
        whatsappLanguage: form.whatsappLanguage,
        smsSender: form.smsSender,
        optOutWords: form.optOutWords,
        autoDraft: form.autoDraft,
        callbacks: form.callbacks,
        holdingReply: form.holdingReply,
        ctaUrls: form.ctaUrls,
        ctaNumbers: form.ctaNumbers,
        dailyLimit: Number(form.dailyLimit),
        prices: { whatsappUtility: form.priceUtility, whatsappMarketing: form.priceMarketing, sms: form.priceSms },
        sendingHours: { from: Number(form.hoursFrom), to: Number(form.hoursTo) },
      };
      if (form.authkey.trim()) body.authkey = form.authkey.trim();
      const next = await api.saveMessaging(siteId, body);
      setForm(formFrom(next.settings));
      onSaved(next);
      toast.success('Messaging settings saved.');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const showWebhook = async () => {
    setLoadingWebhook(true);
    try {
      setWebhook(await api.messagingWebhook(siteId));
    } catch (err) {
      toast.error(err.message);
    } finally {
      setLoadingWebhook(false);
    }
  };

  const copy = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Copied.');
    } catch {
      toast.error('Could not copy: select the text and copy it.');
    }
  };

  return (
    <div className="space-y-4">
      <Panel>
        <PanelHeader title="MSG91 account" info="The MSG91 company this site sends from. Each company has its own AuthKey, wallet, numbers and templates." />
        <div className="space-y-4 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-1">
              <Label className="text-xs">AuthKey</Label>
              <Input
                type="password"
                autoComplete="off"
                value={form.authkey}
                onChange={(event) => set({ authkey: event.target.value })}
                placeholder={status.hasAuthKey ? 'Saved. Type a new one to replace it' : 'From AuthKey at the top of the MSG91 dashboard'}
                disabled={!canManage}
              />
              <p className="text-xs text-muted-foreground">Create one named “RankScope” in the right MSG91 company. It is stored encrypted and never shown again.</p>
            </div>
            <div className="min-w-0 space-y-1">
              <Label className="text-xs">WhatsApp number</Label>
              <Input value={form.whatsappNumber} onChange={(event) => set({ whatsappNumber: event.target.value })} placeholder="e.g. 917758832655" inputMode="tel" disabled={!canManage} />
              <p className="text-xs text-muted-foreground">As MSG91 shows it under WhatsApp → Number.</p>
            </div>
            <div className="min-w-0 space-y-1">
              <Label className="text-xs">Template language</Label>
              <Input value={form.whatsappLanguage} onChange={(event) => set({ whatsappLanguage: event.target.value })} placeholder="en" disabled={!canManage} />
            </div>
            <div className="min-w-0 space-y-1">
              <Label className="text-xs">SMS sender ID (DLT header)</Label>
              <Input value={form.smsSender} onChange={(event) => set({ smsSender: event.target.value.toUpperCase() })} placeholder="e.g. NOVATF" maxLength={6} disabled={!canManage} />
            </div>
          </div>
          <div className="min-w-0 space-y-1">
            <Label className="text-xs">Opt-out words (a reply that is exactly one of these stops all messages)</Label>
            <Input value={form.optOutWords} onChange={(event) => set({ optOutWords: event.target.value })} disabled={!canManage} />
          </div>
          <div className="space-y-3 border-t pt-4">
            <p className="text-[13px] font-medium">SMS: DLT whitelist (CTA)</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="min-w-0 space-y-1">
                <Label className="text-xs">Whitelisted links</Label>
                <Input value={form.ctaUrls} onChange={(event) => set({ ctaUrls: event.target.value })} placeholder="https://tommyandfurry.com" disabled={!canManage} />
              </div>
              <div className="min-w-0 space-y-1">
                <Label className="text-xs">Whitelisted call-back numbers</Label>
                <Input value={form.ctaNumbers} onChange={(event) => set({ ctaNumbers: event.target.value })} placeholder="8470067555" inputMode="tel" disabled={!canManage} />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">Exactly as whitelisted on the DLT portal (CTA), separated by commas. An SMS template may show only these; DLT blocks any other link or number.</p>
          </div>
          <div className="space-y-3 border-t pt-4">
            <p className="text-[13px] font-medium">Campaigns and journeys</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="min-w-0 space-y-1">
                <Label className="text-xs">Messages a day, at most</Label>
                <Input type="number" min={1} value={form.dailyLimit} onChange={(event) => set({ dailyLimit: event.target.value })} disabled={!canManage} />
                <p className="text-xs text-muted-foreground">Keep it under your WhatsApp tier (2,000 people a day for a new number).</p>
              </div>
              <div className="min-w-0 space-y-1">
                <Label className="text-xs">Send from (hour)</Label>
                <Input type="number" min={10} max={20} value={form.hoursFrom} onChange={(event) => set({ hoursFrom: event.target.value })} disabled={!canManage} />
              </div>
              <div className="min-w-0 space-y-1">
                <Label className="text-xs">Until (hour)</Label>
                <Input type="number" min={11} max={21} value={form.hoursTo} onChange={(event) => set({ hoursTo: event.target.value })} disabled={!canManage} />
                <p className="text-xs text-muted-foreground">Within 10:00–21:00, in the brand's time zone.</p>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="min-w-0 space-y-1">
                <Label className="text-xs">₹ per WhatsApp utility message</Label>
                <Input type="number" step="0.001" min={0} value={form.priceUtility} onChange={(event) => set({ priceUtility: event.target.value })} disabled={!canManage} />
              </div>
              <div className="min-w-0 space-y-1">
                <Label className="text-xs">₹ per WhatsApp marketing message</Label>
                <Input type="number" step="0.001" min={0} value={form.priceMarketing} onChange={(event) => set({ priceMarketing: event.target.value })} disabled={!canManage} />
              </div>
              <div className="min-w-0 space-y-1">
                <Label className="text-xs">₹ per SMS</Label>
                <Input type="number" step="0.001" min={0} value={form.priceSms} onChange={(event) => set({ priceSms: event.target.value })} disabled={!canManage} />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">The prices are for the cost estimate before a campaign is approved: set them to what MSG91 charges your account.</p>
          </div>
          <div className="space-y-3 border-t pt-4">
            <p className="text-[13px] font-medium">Inbox</p>
            <label className="flex items-start gap-2 text-[13px]">
              <Switch checked={form.autoDraft} onCheckedChange={(autoDraft) => set({ autoDraft })} disabled={!canManage} className="mt-0.5" />
              <span>
                Draft a reply as each message arrives
                <span className="block text-xs text-muted-foreground">One AI call per message, so it is off until you turn it on. A person still sends every reply; "Draft a reply" works either way.</span>
              </span>
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="min-w-0 space-y-1">
                <Label className="text-xs">When a customer asks to be called</Label>
                <Select value={form.callbacks} onValueChange={(callbacks) => set({ callbacks })} disabled={!canManage}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="calling">Book a call with the AI calling agent</SelectItem>
                    <SelectItem value="off">Leave it to a person</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">The call follows AI calling's own switch and calling hours.</p>
              </div>
              <div className="min-w-0 space-y-1">
                <Label className="text-xs">Holding reply (when the knowledge has no answer)</Label>
                <Input value={form.holdingReply} onChange={(event) => set({ holdingReply: event.target.value })} placeholder="Thank you for your message. I want to give you the right answer, so one of our advisors will reply here shortly." maxLength={300} disabled={!canManage} />
                <p className="text-xs text-muted-foreground">Empty: the built-in line. The agent never guesses an answer.</p>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button needs="manage" onClick={save} disabled={saving || !dirty}>
              {saving && <Loader2 className="size-3.5 animate-spin" />} Save
            </Button>
            {!dirty && !saving && <span className="text-xs text-muted-foreground">No changes to save</span>}
          </div>
        </div>
      </Panel>

      <Panel>
        <PanelHeader title="Delivery reports and replies" info="MSG91 tells the app what happened to each message (sent, delivered, read, failed) and passes on replies, by calling this address." />
        <div className="space-y-3 p-4 text-[13px] leading-relaxed">
          {!webhook ? (
            <Button variant="outline" needs="manage" onClick={showWebhook} disabled={loadingWebhook || !status.hasWebhook}>
              {loadingWebhook ? <Loader2 className="size-3.5 animate-spin" /> : <Webhook className="size-3.5" />} Show the webhook address
            </Button>
          ) : (
            <>
              {webhook.url ? (
                <div className="flex min-w-0 items-center gap-2 rounded-md border bg-muted/30 px-3 py-2">
                  <code className="min-w-0 flex-1 text-xs [overflow-wrap:anywhere]">{webhook.url}</code>
                  <Button size="sm" variant="ghost" onClick={() => copy(webhook.url)} aria-label="Copy the webhook address">
                    <Copy className="size-3.5" />
                  </Button>
                </div>
              ) : (
                <Alert>
                  <AlertTriangle className="size-4" />
                  <AlertTitle>The server has no public address yet</AlertTitle>
                  <AlertDescription>
                    MSG91 can only reach the deployed server. Set PUBLIC_BASE_URL on the server; the address will then be that URL followed by <code className="[overflow-wrap:anywhere]">{webhook.path}</code>.
                  </AlertDescription>
                </Alert>
              )}
              <p className="text-xs text-muted-foreground">Keep this address private: anyone with it could post reports to this site.</p>
            </>
          )}
          {!status.hasWebhook && <p className="text-xs text-muted-foreground">Save the settings once to create the address.</p>}
          <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
            <li>In MSG91 (the right company): WhatsApp → Webhook (New) → Create Webhook.</li>
            <li>Paste the address above as the URL, method POST, content type JSON.</li>
            <li>Choose the events “Outbound Report” (delivery reports) and “Inbound Request” (replies).</li>
            <li>In the body, include at least the customer number, status, request ID, direction and message text.</li>
            <li>Send a test from the Send a test tab: its status should move from Sent to Delivered and Read.</li>
          </ol>
        </div>
      </Panel>
    </div>
  );
}
