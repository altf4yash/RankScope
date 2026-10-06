import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, ExternalLink, Link2, Loader2, Plus, RefreshCw, Send, Trash2, Unplug } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CONTENT_STATUS, ContentDetailDialog } from '@/components/marketing/ContentDetail';
import { PlatformBadge } from '@/components/marketing/PlanCalendar';
import { NoSites, SiteSelect, useMarketingSite } from '@/components/marketing/useMarketingSite';
import { DataTable, Metric, MetricRow, PageTitle, Panel, PanelHeader, StateDot, Td, Th } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Marketing agent, phase 4: what is approved, scheduled and published, and the accounts it goes to.
 *
 * Nothing is published from this screen directly — a piece is approved and scheduled in its own
 * dialog, where the person can see exactly what they are approving. This is the overview, plus the
 * place to connect a publishing service.
 */

const TABS = [
  { id: 'queue', label: 'Queue' },
  { id: 'channels', label: 'Channels' },
];

const QUEUE_FILTERS = [
  { id: 'upcoming', label: 'Upcoming', statuses: ['approved', 'scheduled', 'publishing'] },
  { id: 'attention', label: 'Needs attention', statuses: ['publish_failed'], partlyFailed: true },
  { id: 'published', label: 'Published', statuses: ['published'] },
];

export function MarketingPublishingPage() {
  const { siteId, sites, empty } = useMarketingSite('publishing');
  if (empty) {
    return (
      <>
        <PageTitle title="Publishing" />
        <NoSites />
      </>
    );
  }
  if (!siteId) return <Skeleton className="h-96 rounded-lg" />;
  return <SitePublishing key={siteId} siteId={siteId} sites={sites} />;
}

function SitePublishing({ siteId, sites }) {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some((entry) => entry.id === params.get('tab')) ? params.get('tab') : 'queue';
  const setParam = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const site = sites.find((entry) => entry.id === siteId);

  // The OAuth callback comes back here with the outcome in the query; say it once, then tidy the URL
  useEffect(() => {
    const error = params.get('error');
    const connected = params.get('connected');
    if (!error && !connected) return;
    if (error) toast.error(error);
    else toast.success('Connected. Choose the brand to post as if asked, and check the channels.');
    const next = new URLSearchParams(params);
    next.delete('error');
    next.delete('connected');
    setParams(next, { replace: true });
  }, [params, setParams]);

  return (
    <div className="space-y-4">
      <PageTitle
        title="Publishing"
        description={`${site?.name ?? ''} · approved posts, when they go out, and where`}
        actions={<SiteSelect siteId={siteId} sites={sites} section="publishing" />}
      />
      <div className="min-h-9 max-w-full overflow-x-auto overflow-y-hidden">
        <Tabs value={tab} onValueChange={(next) => setParam('tab', next === 'queue' ? null : next)}>
          <TabsList className="h-8">
            {TABS.map((entry) => (
              <TabsTrigger key={entry.id} value={entry.id} className="text-[13px]">
                {entry.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
      {tab === 'queue' ? <Queue siteId={siteId} params={params} setParam={setParam} /> : <Channels siteId={siteId} />}
    </div>
  );
}

/** Where a queued piece goes: one account's name, "N destinations", or by hand. */
const whereOf = (row) => {
  const list = row.deliveries ?? [];
  if (list.length > 1) return `${list.length} destinations${row.failedDeliveries ? ` · ${row.failedDeliveries} failed` : ''}`;
  if (list[0]) return list[0].channel?.name ?? 'by hand';
  return row.status === 'approved' ? 'not chosen' : row.channel?.name ?? 'by hand';
};

const whenOf = (row) => (row.scheduledDate ? `${row.scheduledDate}${row.scheduledTime ? ` ${row.scheduledTime}` : ''}` : '—');

function Queue({ siteId, params, setParam }) {
  const filter = QUEUE_FILTERS.find((entry) => entry.id === params.get('show')) ?? QUEUE_FILTERS[0];
  const openId = params.get('open');
  const [rows, setRows] = useState(null);
  const [formats, setFormats] = useState([]);

  const load = useCallback(async () => {
    try {
      setRows(await api.publishingQueue(siteId));
    } catch (err) {
      toast.error(err.message);
    }
  }, [siteId]);

  useEffect(() => {
    load();
    api.marketingFormats(siteId).then(setFormats).catch(() => setFormats([]));
  }, [siteId, load]);

  const counts = useMemo(() => {
    const all = rows ?? [];
    const count = (statuses) => all.filter((row) => statuses.includes(row.status)).length;
    return {
      approved: count(['approved']),
      scheduled: count(['scheduled', 'publishing']),
      due: all.filter((row) => row.dueByHand).length,
      failed: all.filter((row) => row.status === 'publish_failed' || row.failedDeliveries > 0).length,
      published: count(['published']),
    };
  }, [rows]);

  // A piece posted to some accounts and failed on others needs attention too
  const shown = (rows ?? []).filter((row) => filter.statuses.includes(row.status) || (filter.partlyFailed && row.failedDeliveries > 0));
  const ordered = filter.id === 'published' ? [...shown].reverse() : shown;

  return (
    <>
      <MetricRow>
        <Metric label="Approved" value={counts.approved} hint="not scheduled yet" />
        <Metric label="Scheduled" value={counts.scheduled} hint={counts.due ? `${counts.due} due to post by hand` : 'with a time'} tone={counts.due ? 'text-amber-600 dark:text-amber-400' : undefined} />
        <Metric label="Failed" value={counts.failed} hint="need a decision" tone={counts.failed ? 'text-red-600 dark:text-red-400' : undefined} />
        <Metric label="Published" value={counts.published} hint="all time" tone={counts.published ? 'text-emerald-600 dark:text-emerald-400' : undefined} />
      </MetricRow>

      <div className="flex flex-wrap gap-1.5">
        {QUEUE_FILTERS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => setParam('show', entry.id === 'upcoming' ? null : entry.id)}
            className={cn('h-7 rounded-md px-2.5 text-xs font-medium', filter.id === entry.id ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60')}
          >
            {entry.label}
            {entry.id === 'attention' && counts.failed > 0 && <span className="ml-1 tabular-nums text-red-600 dark:text-red-400">{counts.failed}</span>}
          </button>
        ))}
      </div>

      {!rows ? (
        <Skeleton className="h-64 rounded-lg" />
      ) : !ordered.length ? (
        <Panel>
          <div className="p-8">
            <EmptyState
              icon={Send}
              title={filter.id === 'upcoming' ? 'Nothing approved yet' : filter.id === 'attention' ? 'Nothing needs attention' : 'Nothing published yet'}
              description={
                filter.id === 'upcoming'
                  ? 'Approve a piece in Marketing → Content and it appears here, ready to schedule.'
                  : filter.id === 'attention'
                    ? 'Posts that fail to publish show up here with the reason.'
                    : 'Published posts are listed here with a link to each.'
              }
            />
          </div>
        </Panel>
      ) : (
        <Panel>
          <DataTable>
            <thead>
              <tr>
                <Th className="w-32">When</Th>
                <Th className="min-w-[240px]">Piece</Th>
                {/* On a phone, where and status move under the title instead of off the edge of the screen */}
                <Th className="hidden min-w-[150px] sm:table-cell">Where</Th>
                <Th className="hidden min-w-[130px] sm:table-cell">Status</Th>
              </tr>
            </thead>
            <tbody>
              {ordered.map((row) => (
                <tr key={row.id} className="cursor-pointer align-top transition-colors hover:bg-muted/40" onClick={() => setParam('open', row.id)}>
                  <Td className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                    {row.status === 'published' && row.publishedAt ? timeAgo(row.publishedAt) : whenOf(row)}
                    {row.timezone && row.status !== 'published' && <div className="text-[10px]">{row.timezone}</div>}
                  </Td>
                  <Td>
                    <div className="w-0 min-w-full">
                      <PlatformBadge platform={row.platform} />
                      <div className="mt-0.5 truncate font-medium">{row.title}</div>
                      {row.approvedBy && <div className="truncate text-[11px] text-muted-foreground">approved by {row.approvedBy}</div>}
                      <div className="mt-1 sm:hidden">
                        <StateDot tone={row.dueByHand ? 'warning' : CONTENT_STATUS[row.status]?.tone ?? 'neutral'}>
                          <span className="text-xs">
                            {row.dueByHand ? 'Due to post' : CONTENT_STATUS[row.status]?.label ?? row.status} · {whereOf(row)}
                          </span>
                        </StateDot>
                      </div>
                    </div>
                  </Td>
                  <Td className="hidden text-xs sm:table-cell">
                    {row.deliveries?.length > 1 ? (
                      <span className="inline-flex items-center gap-1" title={row.deliveries.map((delivery) => delivery.channel?.name ?? 'by hand').join(', ')}>
                        <Link2 className="size-3 text-muted-foreground" />
                        {whereOf(row)}
                      </span>
                    ) : row.channel ? (
                      <span className="inline-flex items-center gap-1">
                        <Link2 className="size-3 text-muted-foreground" />
                        {row.channel.name}
                      </span>
                    ) : row.status === 'approved' ? (
                      <span className="text-muted-foreground">not chosen</span>
                    ) : (
                      <span className="text-muted-foreground">by hand</span>
                    )}
                  </Td>
                  <Td className="hidden sm:table-cell">
                    <StateDot tone={row.dueByHand ? 'warning' : CONTENT_STATUS[row.status]?.tone ?? 'neutral'}>
                      <span className="text-xs">{row.dueByHand ? 'Due to post' : CONTENT_STATUS[row.status]?.label ?? row.status}</span>
                    </StateDot>
                    {(row.status === 'publish_failed' || row.failedDeliveries > 0) && row.error && <div className="line-clamp-2 text-[11px] text-red-600 dark:text-red-400">{row.error}</div>}
                    {row.publishedUrl && (
                      <a href={row.publishedUrl} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()} className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline">
                        view <ExternalLink className="size-3" />
                      </a>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </Panel>
      )}

      <ContentDetailDialog siteId={siteId} contentId={openId} formats={formats} onClose={() => setParam('open', null)} onChanged={load} />
    </>
  );
}

function Channels({ siteId }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(null);
  const [dataCentre, setDataCentre] = useState('in');

  const load = useCallback(async () => {
    try {
      setData(await api.connections(siteId));
    } catch (err) {
      toast.error(err.message);
    }
  }, [siteId]);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (name, work, success) => {
    setBusy(name);
    try {
      await work();
      if (success) toast.success(success);
      await load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const connect = async (connector) => {
    setBusy(`connect-${connector.id}`);
    try {
      const { url } = await api.startConnection(siteId, connector.id, { dataCentre });
      window.location.assign(url);
    } catch (err) {
      toast.error(err.message);
      setBusy(null);
    }
  };

  if (!data) return <Skeleton className="h-64 rounded-lg" />;

  return (
    <div className="space-y-4">
      {data.connectors.map((connector) => {
        const connection = data.connections.find((row) => row.connector === connector.id);
        return (
          <Panel key={connector.id}>
            <PanelHeader
              title={connector.label}
              description={
                connection
                  ? `${connection.accountLabel ?? 'Account'} · connected by ${connection.connectedBy ?? 'someone'}${connection.lastSyncedAt ? ` · channels synced ${timeAgo(connection.lastSyncedAt)}` : ''}`
                  : CONNECTOR_BLURB[connector.id] ?? 'Publish approved posts through this service.'
              }
              actions={
                connection ? (
                  <div className="flex flex-wrap gap-2">
                    {connection.status === 'connected' && (
                      <Button size="sm" variant="outline" className="h-8" disabled={Boolean(busy)} onClick={() => run('sync', () => api.syncConnection(siteId, connection.id), 'Channels refreshed')}>
                        {busy === 'sync' ? <Loader2 className="animate-spin" /> : <RefreshCw />} Sync channels
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 text-muted-foreground hover:text-destructive"
                      disabled={Boolean(busy)}
                      onClick={() => {
                        if (window.confirm(`Disconnect ${connector.label}? Its saved sign-in is deleted.`)) run('disconnect', () => api.disconnectConnection(siteId, connection.id), 'Disconnected');
                      }}
                    >
                      <Unplug /> Disconnect
                    </Button>
                  </div>
                ) : null
              }
            />
            <div className="space-y-3 p-4">
              {!connection &&
                (connector.auth === 'n8n' ? (
                  <N8nConnectForm
                    siteId={siteId}
                    connector={connector}
                    busy={busy === `connect-${connector.id}`}
                    onConnect={(body) => run(`connect-${connector.id}`, () => api.connectService(siteId, connector.id, body), 'n8n connected')}
                  />
                ) : connector.auth === 'token' ? (
                  <TokenConnectForm
                    connector={connector}
                    busy={busy === `connect-${connector.id}`}
                    onConnect={(token) => run(`connect-${connector.id}`, () => api.connectWithToken(siteId, connector.id, token), `${connector.label} connected`)}
                  />
                ) : (
                  <ConnectForm connector={connector} dataCentre={dataCentre} setDataCentre={setDataCentre} busy={busy === `connect-${connector.id}`} onConnect={() => connect(connector)} />
                ))}
              {connection && connection.status !== 'connected' && (
                <ConnectionProblem connection={connection} busy={busy} onChoose={(optionId) => run('choose', () => api.chooseConnectionAccount(siteId, connection.id, optionId), 'Brand chosen')} onReconnect={() => connect(connector)} />
              )}
              {connection?.status === 'connected' && connection.error && (
                <p className="flex items-start gap-1.5 text-xs text-amber-600 dark:text-amber-400">
                  <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                  {connection.error}
                </p>
              )}
              {connection?.status === 'connected' && connector.id === 'n8n' && (
                <N8nAccounts
                  connection={connection}
                  busy={busy === 'accounts'}
                  onSave={(accounts) => run('accounts', () => api.updateConnectionAccounts(siteId, connection.id, accounts), 'Accounts saved')}
                />
              )}
              {connection?.channels?.length > 0 && connector.id !== 'n8n' && (
                <ChannelList channels={connection.channels} busy={busy} onToggle={(channel, enabled) => run(`channel-${channel.id}`, () => api.updateChannel(siteId, channel.id, { enabled }))} />
              )}
              {connection?.status === 'connected' && connector.id === 'n8n' && <N8nHooks siteId={siteId} connector={connector} connection={connection} />}
              {connection?.status === 'connected' && !connection.channels?.length && (
                <p className="text-sm text-muted-foreground">
                  {connector.id === 'n8n'
                    ? 'No accounts yet. Add the Pages and profiles the workflow posts to above.'
                    : connector.auth === 'token'
                    ? 'No Facebook Page, Instagram Business account or YouTube channel is connected in Zapier yet. Connect them at zapier.com/app/connections, then sync.'
                    : 'No channels on this brand yet. Connect social accounts to it in Zoho Social, then sync.'}
                </p>
              )}
            </div>
          </Panel>
        );
      })}

      <Panel>
        <PanelHeader title="Post by hand" description="Always available, for every platform and format." />
        <p className="p-4 text-[13px] text-muted-foreground">
          Schedule an approved piece without a channel and it waits here until its time, then shows as “Due to post”. Copy it, post it yourself, and
          mark it posted with the link. Stories, and anything no connected service can post, go this way. The approval check is the
          same: a piece edited after approval cannot be marked posted.
        </p>
      </Panel>
    </div>
  );
}

const CONNECTOR_BLURB = {
  n8n: 'Publish approved posts through your own n8n workflow, and let n8n send metrics, leads and comments back.',
  zapier: 'Publish approved posts to your Facebook Page, Instagram Business account and YouTube channel through your Zapier account.',
  'zoho-social': 'Publish and schedule approved posts on the networks connected to your Zoho Social brand.',
};

const N8N_PLATFORM_LABELS = { facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn', x: 'X', youtube: 'YouTube', google_business: 'Google Business' };

/** A random secret the person copies into n8n's Header Auth credential. Generated in the browser. */
function generateSecret() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * n8n: the person chooses the workflow's webhook path, a shared secret and the platforms it posts to,
 * downloads the starter workflow, imports it into n8n, then connects (the app pings the workflow).
 */
function N8nConnectForm({ siteId, connector, busy, onConnect }) {
  const [webhookPath, setWebhookPath] = useState('/webhook/rankscope-publish');
  const [secret, setSecret] = useState('');
  const [platforms, setPlatforms] = useState(['linkedin', 'facebook', 'instagram']);
  const toggle = (platform) => setPlatforms((current) => (current.includes(platform) ? current.filter((entry) => entry !== platform) : [...current, platform]));
  const copy = (text) => navigator.clipboard.writeText(text).then(() => toast.success('Copied')).catch(() => toast.error('Could not copy; select it instead'));

  return (
    <div className="space-y-3">
      {connector.blocked && (
        <p className="flex items-start gap-1.5 rounded-md bg-amber-500/10 p-2 text-[13px] text-amber-700 dark:text-amber-400">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>Cannot connect yet: {connector.blocked}</span>
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor="n8n-path" className="text-sm font-medium">Webhook path</label>
          <input id="n8n-path" value={webhookPath} onChange={(event) => setWebhookPath(event.target.value)} className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-[13px]" />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="n8n-secret" className="text-sm font-medium">Shared secret</label>
          <div className="flex gap-2">
            <input id="n8n-secret" value={secret} onChange={(event) => setSecret(event.target.value)} placeholder="Generate one" className="h-8 w-full min-w-0 rounded-md border border-input bg-background px-2.5 font-mono text-[12px]" />
            <Button type="button" size="sm" variant="outline" className="h-8 shrink-0" onClick={() => setSecret(generateSecret())}>Generate</Button>
            <Button type="button" size="sm" variant="ghost" className="h-8 shrink-0" disabled={!secret} onClick={() => copy(secret)}>Copy</Button>
          </div>
        </div>
      </div>
      <div className="space-y-1.5">
        <div className="text-sm font-medium">Platforms the workflow posts to</div>
        <div className="flex flex-wrap gap-1.5">
          {Object.entries(N8N_PLATFORM_LABELS).map(([platform, label]) => (
            <button
              key={platform}
              type="button"
              aria-pressed={platforms.includes(platform)}
              onClick={() => toggle(platform)}
              className={cn('h-7 rounded-md border px-2.5 text-xs', platforms.includes(platform) ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted/60')}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <ol className="list-decimal space-y-1 pl-5 text-[13px] text-muted-foreground">
        <li>
          <a href={api.n8nWorkflowUrl(siteId, { path: webhookPath, platforms })} className="text-primary hover:underline" download>
            Download the starter workflow
          </a>{' '}
          and import it in n8n (Workflows → Import from file).
        </li>
        <li>In n8n, create a Header Auth credential named <code className="rounded bg-muted px-1 text-[11px]">X-RankScope-Secret</code> with the secret above, and select it on the Webhook node.</li>
        <li>Facebook and Instagram come ready-built: give their Graph nodes the &quot;Meta access token&quot; credential (the note in the workflow says how). Other platforms: add their node in its branch.</li>
        <li>In n8n, <span className="font-medium text-foreground">Save, then Publish</span> the workflow. Then press Connect: the app pings it and checks the answer.</li>
        <li>After connecting, add every Page and profile it posts to, with its ID.</li>
      </ol>
      <Button size="sm" className="h-8" disabled={busy || Boolean(connector.blocked) || secret.length < 24 || !platforms.length} onClick={() => onConnect({ webhookPath, secret, platforms })}>
        {busy ? <Loader2 className="animate-spin" /> : <Link2 />} Connect n8n
      </Button>
    </div>
  );
}

const ID_HINT = {
  facebook: 'Page ID',
  instagram: 'Instagram account ID',
  linkedin: 'Organisation or person ID',
  x: 'Account ID or handle',
  youtube: 'Channel ID',
  google_business: 'Location ID',
};

/** The accounts a connection holds; an older one stored only platforms. */
const accountsFrom = (connection) =>
  connection.settings?.accounts?.length
    ? connection.settings.accounts
    : (connection.settings?.platforms ?? []).map((platform) => ({ platform, name: connection.settings?.names?.[platform] ?? N8N_PLATFORM_LABELS[platform], targetId: null }));

/**
 * The Pages, profiles and accounts the n8n workflow posts to: several per platform, each with the
 * platform's own ID, which the workflow posts to. Each becomes a destination a piece can be sent to.
 */
function N8nAccounts({ connection, busy, onSave }) {
  const saved = useMemo(() => accountsFrom(connection), [connection]);
  const [rows, setRows] = useState(() => saved.map((account) => ({ ...account, targetId: account.targetId ?? '' })));
  useEffect(() => setRows(saved.map((account) => ({ ...account, targetId: account.targetId ?? '' }))), [saved]);

  const channelFor = (account) =>
    connection.channels?.find((channel) => channel.externalId === (account.targetId ? `n8n:${account.platform}:${account.targetId}` : `n8n:${account.platform}`));
  const set = (index, patch) => setRows((current) => current.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  const dirty = JSON.stringify(rows.map((row) => [row.platform, row.name, row.targetId || null])) !== JSON.stringify(saved.map((row) => [row.platform, row.name, row.targetId || null]));
  const field = 'h-8 w-full min-w-0 rounded-md border border-input bg-background px-2 text-[13px]';

  return (
    <div className="space-y-2">
      <div>
        <div className="text-sm font-medium">Accounts this workflow posts to</div>
        <p className="text-xs text-muted-foreground">
          Every Facebook Page, Instagram account and LinkedIn profile is its own destination: a piece can go to one, several or all of them. With
          more than one on a platform, each needs its ID.
        </p>
      </div>
      <ul className="space-y-2">
        {rows.map((row, index) => {
          const channel = channelFor(row);
          return (
            <li key={index} className="grid gap-2 rounded-md border p-2 sm:grid-cols-[150px_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-center sm:border-0 sm:p-0">
              <select aria-label="Platform" value={row.platform} onChange={(event) => set(index, { platform: event.target.value })} className={field}>
                {Object.entries(N8N_PLATFORM_LABELS).map(([platform, label]) => (
                  <option key={platform} value={platform}>
                    {label}
                  </option>
                ))}
              </select>
              <input aria-label="Name" placeholder="Name people know it by" value={row.name} onChange={(event) => set(index, { name: event.target.value })} className={field} />
              <input
                aria-label={ID_HINT[row.platform]}
                placeholder={ID_HINT[row.platform]}
                value={row.targetId}
                onChange={(event) => set(index, { targetId: event.target.value.trim() })}
                className={cn(field, 'font-mono text-[12px]')}
              />
              <div className="flex items-center justify-between gap-2 sm:justify-end">
                {channel?.scheduled > 0 && <span className="text-[11px] text-muted-foreground">{channel.scheduled} waiting</span>}
                <Button size="icon" variant="ghost" className="size-8 text-muted-foreground hover:text-destructive" aria-label={`Remove ${row.name || 'account'}`} onClick={() => setRows((current) => current.filter((_, at) => at !== index))}>
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" className="h-8" onClick={() => setRows((current) => [...current, { platform: current.at(-1)?.platform ?? 'facebook', name: '', targetId: '' }])}>
          <Plus /> Add account
        </Button>
        <Button size="sm" className="h-8" disabled={busy || !dirty || !rows.length} onClick={() => onSave(rows.map((row) => ({ platform: row.platform, name: row.name, targetId: row.targetId || null })))}>
          {busy ? <Loader2 className="animate-spin" /> : null} Save accounts
        </Button>
        {dirty && (
          <Button size="sm" variant="ghost" className="h-8 text-muted-foreground" onClick={() => setRows(saved.map((account) => ({ ...account, targetId: account.targetId ?? '' })))}>
            Undo changes
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Facebook Page IDs: Graph API Explorer → <code className="rounded bg-muted px-1">me/accounts</code>. Instagram account ID:{' '}
        <code className="rounded bg-muted px-1">{'{page-id}?fields=instagram_business_account'}</code>. The workflow fetches each Page’s own token, so adding a Page
        needs no change in n8n.
      </p>
    </div>
  );
}

/** Where a connected n8n reports back, and what it has sent lately. */
function N8nHooks({ siteId, connector, connection }) {
  const [calls, setCalls] = useState(null);
  useEffect(() => {
    api.inboundCalls(siteId).then(setCalls).catch(() => setCalls([]));
  }, [siteId]);
  const base = connector.hookBase;
  return (
    <div className="space-y-2 rounded-md border bg-muted/20 p-3 text-[13px]">
      <div className="font-medium">n8n sends back to</div>
      <ul className="space-y-1 text-xs text-muted-foreground">
        {['result', 'metrics', 'lead', 'comment'].map((kind) => (
          <li key={kind} className="break-all">
            <span className="inline-block w-16 text-foreground">{kind}</span> <code>POST {base}/{kind}</code>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        With the header <code className="rounded bg-muted px-1">X-RankScope-Secret</code>.{' '}
        <a href={api.n8nWorkflowUrl(siteId, { path: connection.settings?.webhookPath })} className="text-primary hover:underline" download>
          Download the starter workflow again
        </a>{' '}
        (it lists the accounts above; Facebook and Instagram need no change in n8n when you add one)
      </p>
      {calls?.length > 0 && (
        <div className="space-y-1 pt-1">
          <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Last calls from n8n</div>
          <ul className="space-y-0.5 text-xs">
            {calls.slice(0, 6).map((call) => (
              <li key={call.id} className="flex flex-wrap gap-x-2">
                <span className={cn(call.status === 'rejected' ? 'text-red-600 dark:text-red-400' : 'text-foreground')}>{call.kind}</span>
                <span className="text-muted-foreground">{call.status}{call.error ? ` · ${call.error}` : ''}</span>
                <span className="text-muted-foreground">{timeAgo(call.createdAt)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Zapier MCP: the person creates a server for "other" clients at mcp.zapier.com and pastes its token. */
function TokenConnectForm({ connector, busy, onConnect }) {
  const [token, setToken] = useState('');
  return (
    <div className="space-y-3">
      {connector.blocked && (
        <p className="flex items-start gap-1.5 rounded-md bg-amber-500/10 p-2 text-[13px] text-amber-700 dark:text-amber-400">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>Cannot connect yet: {connector.blocked}</span>
        </p>
      )}
      <ol className="list-decimal space-y-1 pl-5 text-[13px] text-muted-foreground">
        <li>
          In Zapier, connect the accounts to post to: a Facebook Page, an Instagram Business account (linked to that Page) and a YouTube channel (
          <a href="https://zapier.com/app/connections" target="_blank" rel="noreferrer" className="text-primary hover:underline">
            zapier.com/app/connections
          </a>
          ).
        </li>
        <li>
          At{' '}
          <a href="https://mcp.zapier.com" target="_blank" rel="noreferrer" className="text-primary hover:underline">
            mcp.zapier.com
          </a>
          , create a new MCP server for an <span className="font-medium text-foreground">other</span> client and generate its connection token. It is
          shown once.
        </li>
        <li>Paste it here. It is checked with Zapier, stored encrypted, and never shown again.</li>
      </ol>
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();
          onConnect(token.trim());
        }}
      >
        <input
          type="password"
          autoComplete="off"
          aria-label="Zapier MCP connection token"
          placeholder="Connection token"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          className="h-8 w-full min-w-0 shrink-0 rounded-md border border-input bg-background px-2.5 text-[13px] sm:w-auto sm:flex-1"
        />
        <Button size="sm" className="h-8" type="submit" disabled={busy || Boolean(connector.blocked) || token.trim().length < 16}>
          {busy ? <Loader2 className="animate-spin" /> : <Link2 />} Connect {connector.label}
        </Button>
      </form>
    </div>
  );
}

function ConnectForm({ connector, dataCentre, setDataCentre, busy, onConnect }) {
  return (
    <div className="space-y-3">
      {connector.blocked ? (
        <p className="flex items-start gap-1.5 rounded-md bg-amber-500/10 p-2 text-[13px] text-amber-700 dark:text-amber-400">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>Cannot connect yet: {connector.blocked}</span>
        </p>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        {connector.dataCentres && (
          <select
            aria-label="Zoho data centre"
            value={dataCentre}
            onChange={(event) => setDataCentre(event.target.value)}
            className="h-8 rounded-md border border-input bg-background px-2 text-[13px]"
          >
            {connector.dataCentres.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </select>
        )}
        <Button size="sm" className="h-8" disabled={busy || Boolean(connector.blocked)} onClick={onConnect}>
          {busy ? <Loader2 className="animate-spin" /> : <Link2 />} Connect {connector.label}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        You sign in at Zoho and grant access; the tokens are stored encrypted and never shown again.
        {connector.redirectUri && (
          <>
            {' '}
            The OAuth client must list this redirect URI: <code className="break-all rounded bg-muted px-1 py-0.5 text-[11px]">{connector.redirectUri}</code>
          </>
        )}
      </p>
    </div>
  );
}

function ConnectionProblem({ connection, busy, onChoose, onReconnect }) {
  const options = connection.settings?.options ?? [];
  if (connection.status === 'pending' && options.length > 1) {
    return (
      <div className="space-y-2">
        <p className="text-[13px]">This account has several brands. Which one is this site?</p>
        <div className="flex flex-wrap gap-2">
          {options.map((option) => (
            <Button key={option.id} size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => onChoose(option.id)}>
              {option.label}
            </Button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <p className="flex items-start gap-1.5 text-[13px] text-red-600 dark:text-red-400">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
        {connection.error ?? 'The connection is not finished.'}
      </p>
      <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={onReconnect}>
        <RefreshCw /> Reconnect
      </Button>
    </div>
  );
}

function ChannelList({ channels, busy, onToggle }) {
  return (
    <ul className="divide-y rounded-md border">
      {channels.map((channel) => {
        const unusable = !channel.platform || channel.details?.sharedNetwork || (channel.details?.status && channel.details.status !== 'token_active');
        return (
          <li key={channel.id} className="flex items-center gap-3 px-3 py-2">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                {channel.platform ? <PlatformBadge platform={channel.platform} /> : null}
                <span className="truncate text-[13px] font-medium">{channel.name}</span>
                <span className="text-[11px] text-muted-foreground">{channel.details?.label ?? channel.network}</span>
              </div>
              {unusable && (
                <p className="text-[11px] text-amber-600 dark:text-amber-400">
                  {!channel.platform
                    ? 'The content engine does not write for this network.'
                    : channel.details?.sharedNetwork
                      ? 'Two channels on this network in one brand: the API would post to both, so it is not used.'
                      : 'Needs reconnecting in Zoho Social.'}
                </p>
              )}
              {channel.scheduled > 0 && <p className="text-[11px] text-muted-foreground">{channel.scheduled} scheduled</p>}
            </div>
            <Switch
              aria-label={`Publish to ${channel.name}`}
              checked={channel.enabled}
              disabled={busy === `channel-${channel.id}`}
              onCheckedChange={(enabled) => onToggle(channel, enabled)}
            />
          </li>
        );
      })}
    </ul>
  );
}
