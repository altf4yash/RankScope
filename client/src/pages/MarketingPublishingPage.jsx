import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, ExternalLink, Link2, Loader2, Plus, RefreshCw, Send, Trash2, Unplug, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CONTENT_STATUS, ContentDetailDialog } from '@/components/marketing/ContentDetail';
import { PlatformBadge } from '@/components/marketing/PlanCalendar';
import { NoSites, SiteSelect, useMarketingSite } from '@/components/marketing/useMarketingSite';
import { DataTable, Metric, MetricRow, PageTitle, Panel, PanelHeader, StateDot, Td, Th, Loading } from '@/components/shell';
import { EmptyState } from '@/components/shared';
import { api } from '@/lib/api';
import { useAssistantFields } from '@/lib/assistant';
import { timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { confirmAction } from '@/components/confirm';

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
  if (!siteId) return <Loading label="Loading publishing…" className="min-h-96" />;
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
        <Metric info="Approved pieces not yet given a time." label="Approved" value={counts.approved} hint="not scheduled yet" />
        <Metric info="Pieces with a time, waiting to go out." label="Scheduled" value={counts.scheduled} hint={counts.due ? `${counts.due} due to post by hand` : 'with a time'} tone={counts.due ? 'text-amber-600 dark:text-amber-400' : undefined} />
        <Metric info="Posts the platform refused. A passing failure is retried; an unclear one is not, because the post may exist." label="Failed" value={counts.failed} hint="need a decision" tone={counts.failed ? 'text-red-600 dark:text-red-400' : undefined} />
        <Metric info="Pieces confirmed live on at least one platform." label="Published" value={counts.published} hint="all time" tone={counts.published ? 'text-emerald-600 dark:text-emerald-400' : undefined} />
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
        <Loading label="Loading the queue…" className="min-h-64" />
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

  if (!data) return <Loading label="Loading channels…" className="min-h-64" />;

  return (
    <div className="space-y-4">
      {data.connectors.map((connector) => {
        const connection = data.connections.find((row) => row.connector === connector.id);
        return (
          <Panel key={connector.id}>
            <PanelHeader
              info="The connection that posts for you. n8n holds the platform sign-ins and posts what this app sends it; only approved pieces are sent."
              title={connector.label}
              description={
                connection
                  ? `${connection.accountLabel ?? 'Account'} · connected by ${connection.connectedBy ?? 'someone'}${connection.lastSyncedAt ? ` · channels synced ${timeAgo(connection.lastSyncedAt)}` : ''}`
                  : CONNECTOR_BLURB[connector.id] ?? 'Publish approved posts through this service.'
              }
              actions={
                connection ? (
                  <div className="flex flex-wrap gap-2">
                    {connector.editorUrl && connection.settings?.n8n?.workflowId && (
                      <Button size="sm" variant="outline" className="h-8" asChild>
                        <a href={`${connector.editorUrl}/workflow/${connection.settings.n8n.workflowId}`} target="_blank" rel="noreferrer">
                          <ExternalLink /> Open in n8n
                        </a>
                      </Button>
                    )}
                    {connection.status === 'connected' && (
                      <Button size="sm" variant="outline" className="h-8" needs="manage" disabled={Boolean(busy)} onClick={() => run('sync', () => api.syncConnection(siteId, connection.id), 'Channels refreshed')}>
                        {busy === 'sync' ? <Loader2 className="animate-spin" /> : <RefreshCw />} Sync channels
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 text-muted-foreground hover:text-destructive"
                      needs="manage"
                      disabled={Boolean(busy)}
                      onClick={async () => {
                        if (await confirmAction({ title: `Disconnect ${connector.label}?`, description: 'Its saved sign-in is deleted, and nothing is posted through it until it is connected again.', confirmLabel: 'Disconnect' })) run('disconnect', () => api.disconnectConnection(siteId, connection.id), 'Disconnected');
                      }}
                    >
                      <Unplug /> Disconnect
                    </Button>
                  </div>
                ) : null
              }
            />
            <div className="space-y-3 p-4">
              {connection && connection.status !== 'connected' && (
                <p className="flex items-start gap-1.5 text-[13px] text-red-600 dark:text-red-400">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                  {connection.error ?? 'The connection is not finished.'} Connect again below.
                </p>
              )}
              {connection?.status !== 'connected' &&
                (connector.autoSetup ? (
                  <div className="space-y-3">
                    <N8nAutoSetup siteId={siteId} connector={connector} connection={null} onDone={load} />
                    <details className="rounded-md border p-3">
                      <summary className="cursor-pointer text-[13px] font-medium">Or set it up by hand</summary>
                      <div className="pt-3">
                        <N8nConnectForm
                          siteId={siteId}
                          connector={connector}
                          busy={busy === `connect-${connector.id}`}
                          onConnect={(body) => run(`connect-${connector.id}`, () => api.connectService(siteId, connector.id, body), 'n8n connected')}
                        />
                      </div>
                    </details>
                  </div>
                ) : (
                  <N8nConnectForm
                    siteId={siteId}
                    connector={connector}
                    busy={busy === `connect-${connector.id}`}
                    onConnect={(body) => run(`connect-${connector.id}`, () => api.connectService(siteId, connector.id, body), 'n8n connected')}
                  />
                ))}
              {connection?.status === 'connected' && connection.error && (
                <p className="flex items-start gap-1.5 text-xs text-amber-600 dark:text-amber-400">
                  <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                  {connection.error}
                </p>
              )}
              {connection?.status === 'connected' && (
                <N8nAccounts
                  connection={connection}
                  busy={busy === 'accounts'}
                  onSave={(accounts) => run('accounts', () => api.updateConnectionAccounts(siteId, connection.id, accounts), 'Accounts saved')}
                />
              )}
              {connection?.status === 'connected' && connector.autoSetup && (
                <details className="rounded-md border p-3">
                  <summary className="cursor-pointer text-[13px] font-medium">{connection.settings?.n8n?.managed ? 'Rebuild the workflow in n8n' : 'Let RankScope build the workflow in n8n'}</summary>
                  <div className="pt-3">
                    <N8nAutoSetup siteId={siteId} connector={connector} connection={connection} onDone={load} />
                  </div>
                </details>
              )}
              {connection?.status === 'connected' && <N8nHooks siteId={siteId} connector={connector} connection={connection} />}
              {connection?.status === 'connected' && !connection.channels?.length && (
                <p className="text-sm text-muted-foreground">No accounts yet. Add the Pages and profiles the workflow posts to above.</p>
              )}
            </div>
          </Panel>
        );
      })}

      <Panel>
        <PanelHeader info="For a platform with no automatic connection: copy the approved text and media, post it yourself, then mark it published." title="Post by hand" description="Always available, for every platform and format." />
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
      <Button size="sm" className="h-8" needs="manage" disabled={busy || Boolean(connector.blocked) || secret.length < 24 || !platforms.length} onClick={() => onConnect({ webhookPath, secret, platforms })}>
        {busy ? <Loader2 className="animate-spin" /> : <Link2 />} Connect n8n
      </Button>
    </div>
  );
}

const ID_HINT = {
  facebook: 'Page ID',
  instagram: 'Instagram account ID',
  linkedin: 'urn:li:organization:… or urn:li:person:…',
  x: 'Handle (to tell accounts apart)',
  youtube: 'Channel ID',
  google_business: 'Location ID',
};

/** The accounts a connection holds; an older one stored only platforms. */
const accountsFrom = (connection) =>
  connection?.settings?.accounts?.length
    ? connection.settings.accounts
    : (connection?.settings?.platforms ?? []).map((platform) => ({ platform, name: connection.settings?.names?.[platform] ?? N8N_PLATFORM_LABELS[platform], targetId: null }));

const toRows = (accounts) => accounts.map((account) => ({ ...account, targetId: account.targetId ?? '' }));
const fromRows = (rows) => rows.map((row) => ({ platform: row.platform, name: row.name, targetId: row.targetId || null }));
const rowField = 'h-8 w-full min-w-0 rounded-md border border-input bg-background px-2 text-[13px]';

/** The platform a word names: its key or its label ("LinkedIn", "Google Business", "Twitter" is x). */
const platformNamed = (text) => {
  const squash = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const word = squash(text);
  if (!word) return null;
  if (word === 'twitter') return 'x';
  return Object.entries(N8N_PLATFORM_LABELS).find(([key, label]) => squash(key) === word || squash(label) === word || word.startsWith(squash(label)))?.[0] ?? null;
};

/** Editable account rows: platform, the name people know it by, and the platform's own ID. */
function AccountRows({ rows, setRows, channelFor = () => null }) {
  const set = (index, patch) => setRows((current) => current.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  // The assistant can fill these ("add Facebook Tommy and Furry 5890…"): one line per account. An ID is kept
  // only if the person gave it (a fact column), so none is ever invented; the person still presses Save or Set up
  useAssistantFields([
    {
      id: 'publishing.accounts',
      label: 'Accounts to post to (one per line: name | platform | ID)',
      value: rows.map((row) => [row.name, row.platform, row.targetId ?? ''].join(' | ')).join('\n'),
      limit: 3000,
      columns: [
        { name: 'name' },
        { name: 'platform', options: Object.keys(N8N_PLATFORM_LABELS), match: { x: ['twitter'], google_business: ['google', 'gbp'] } },
        { name: 'id', fact: true },
      ],
      apply: (value) => {
        const next = String(value)
          .split('\n')
          .map((line) => line.split('|').map((part) => part.trim()))
          .filter(([name]) => name)
          .map(([name, platform = '', targetId = '']) => ({ name, platform: platformNamed(platform), targetId }))
          .filter((row) => row.platform)
          .slice(0, 20);
        if (!next.length) return false;
        setRows(next);
        return true;
      },
    },
  ]);
  return (
    <>
      <ul className="space-y-2">
        {rows.map((row, index) => {
          const channel = channelFor(row);
          return (
            <li key={index} className="grid gap-2 rounded-md border p-2 sm:grid-cols-[150px_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-center sm:border-0 sm:p-0">
              <select aria-label="Platform" value={row.platform} onChange={(event) => set(index, { platform: event.target.value })} className={rowField}>
                {Object.entries(N8N_PLATFORM_LABELS).map(([platform, label]) => (
                  <option key={platform} value={platform}>
                    {label}
                  </option>
                ))}
              </select>
              <input aria-label="Name" placeholder="Name people know it by" value={row.name} onChange={(event) => set(index, { name: event.target.value })} className={rowField} />
              <input
                aria-label={ID_HINT[row.platform]}
                placeholder={ID_HINT[row.platform]}
                value={row.targetId}
                onChange={(event) => set(index, { targetId: event.target.value.trim() })}
                className={cn(rowField, 'font-mono text-[12px]')}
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
      <Button size="sm" variant="outline" className="h-8" onClick={() => setRows((current) => [...current, { platform: current.at(-1)?.platform ?? 'facebook', name: '', targetId: '' }])}>
        <Plus /> Add account
      </Button>
    </>
  );
}

const ID_HELP = (
  <p className="text-xs text-muted-foreground">
    Facebook Page IDs: Graph API Explorer → <code className="rounded bg-muted px-1">me/accounts</code>. Instagram account ID:{' '}
    <code className="rounded bg-muted px-1">{'{page-id}?fields=instagram_business_account'}</code>. LinkedIn: the page&apos;s number as{' '}
    <code className="rounded bg-muted px-1">urn:li:organization:123</code>.
  </p>
);

/**
 * One-click n8n: RankScope builds the workflow and its credentials in n8n through n8n's API, publishes it
 * and connects. The Meta token goes straight to n8n; it is never kept here. Run again to rebuild.
 *
 * A first setup takes its accounts here. A rebuild uses the saved accounts ("Accounts this workflow posts
 * to"), so there is one list to keep, not two that drift apart.
 */
function N8nAutoSetup({ siteId, connector, connection, onDone }) {
  const managed = connection?.settings?.n8n?.managed;
  const [draft, setDraft] = useState(() => toRows([{ platform: 'facebook', name: '', targetId: '' }, { platform: 'instagram', name: '', targetId: '' }]));
  const saved = useMemo(() => (connection ? toRows(accountsFrom(connection)) : null), [connection]);
  const rows = saved ?? draft;
  const [token, setToken] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const needsMeta = rows.some((row) => row.platform === 'facebook' || row.platform === 'instagram');
  const keepsToken = Boolean(connection?.settings?.n8n?.metaCredentialId);

  const submit = async () => {
    setBusy(true);
    try {
      const out = await api.setupN8n(siteId, { accounts: fromRows(rows), metaToken: token || undefined });
      setToken('');
      setReplacing(false);
      setResult(out);
      toast.success(managed ? 'Workflow rebuilt in n8n' : 'n8n set up and connected');
      onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-[13px] text-muted-foreground">
        {connection && !managed
          ? 'This connection was set up by hand. Setting it up here builds a new workflow in n8n with the saved accounts above (and the newest steps, such as LinkedIn images), creates its credentials, and switches RankScope over to it. Then switch the old workflow off in n8n.'
          : connection
          ? 'Rebuild after adding X or YouTube accounts, to change the Meta token, or to get new workflow steps (LinkedIn images). It uses the saved accounts above; the secret, the address and the sign-ins chosen in n8n stay the same.'
          : 'RankScope creates the workflow and its credentials in your n8n, publishes it and connects. Add the accounts it posts to:'}
      </p>
      {saved ? (
        <ul className="flex flex-wrap gap-1.5">
          {saved.map((row, index) => (
            <li key={index} className="rounded-md bg-muted px-2 py-0.5 text-xs">
              {N8N_PLATFORM_LABELS[row.platform]} · {row.name || 'unnamed'}
            </li>
          ))}
        </ul>
      ) : (
        <>
          <AccountRows rows={draft} setRows={setDraft} />
          {ID_HELP}
        </>
      )}
      {needsMeta && keepsToken && !replacing && (
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className="font-medium">Meta access token</span>
          <span className="flex items-center gap-1 text-muted-foreground">
            <CheckCircle2 className="size-3.5 text-emerald-500" /> saved in n8n, used again on every rebuild
          </span>
          <Button size="sm" variant="outline" className="h-7" needs="manage" onClick={() => setReplacing(true)}>
            Replace
          </Button>
        </div>
      )}
      {needsMeta && (!keepsToken || replacing) && (
        <div className="space-y-1.5">
          <label htmlFor="n8n-meta-token" className="text-sm font-medium">
            {replacing ? 'New Meta access token' : 'Meta access token'}
          </label>
          <input
            id="n8n-meta-token"
            type="password"
            autoComplete="off"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            placeholder="A system user token (or your long-lived user token while testing)"
            className="h-8 w-full rounded-md border border-input bg-background px-2.5 text-[13px]"
          />
          <p className="text-xs text-muted-foreground">
            Sent to n8n as a credential and never stored by RankScope, so this box is always empty: paste a token only to replace it (when it expires).
            {replacing && (
              <>
                {' '}
                <button type="button" className="underline" onClick={() => { setReplacing(false); setToken(''); }}>
                  Keep the current one
                </button>
              </>
            )}
          </p>
        </div>
      )}
      <Button size="sm" className="h-8" needs="manage" disabled={busy || Boolean(connector.blocked) || !rows.length || (needsMeta && (!keepsToken || replacing) && !token.trim())} onClick={submit}>
        {busy ? <Loader2 className="animate-spin" /> : <Wand2 />} {managed ? 'Rebuild in n8n' : 'Set up n8n'}
      </Button>
      {result?.needsSignIn?.length > 0 && (
        <p className="flex items-start gap-1.5 rounded-md bg-amber-500/10 p-2 text-[13px] text-amber-700 dark:text-amber-400">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {result.needsSignIn.map((platform) => N8N_PLATFORM_LABELS[platform]).join(', ')} sign in through their own screens: open the workflow in n8n, add the
            credential on each of those nodes, then Save and Publish.{' '}
            <a href={result.workflowUrl} target="_blank" rel="noreferrer" className="underline">
              Open in n8n
            </a>
          </span>
        </p>
      )}
    </div>
  );
}

/**
 * The Pages, profiles and accounts the n8n workflow posts to: several per platform, each with the
 * platform's own ID, which the workflow posts to. Each becomes a destination a piece can be sent to.
 */
function N8nAccounts({ connection, busy, onSave }) {
  const saved = useMemo(() => accountsFrom(connection), [connection]);
  const [rows, setRows] = useState(() => toRows(saved));
  useEffect(() => setRows(toRows(saved)), [saved]);

  const channelFor = (account) =>
    connection.channels?.find((channel) => channel.externalId === (account.targetId ? `n8n:${account.platform}:${account.targetId}` : `n8n:${account.platform}`));
  const dirty = JSON.stringify(fromRows(rows)) !== JSON.stringify(fromRows(toRows(saved)));

  return (
    <div className="space-y-2">
      <div>
        <div className="text-sm font-medium">Accounts this workflow posts to</div>
        <p className="text-xs text-muted-foreground">
          Every Facebook Page, Instagram account and LinkedIn profile is its own destination: a piece can go to one, several or all of them. With
          more than one on a platform, each needs its ID.
        </p>
      </div>
      <AccountRows rows={rows} setRows={setRows} channelFor={channelFor} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="h-8" needs="manage" disabled={busy || !dirty || !rows.length} onClick={() => onSave(fromRows(rows))}>
          {busy ? <Loader2 className="animate-spin" /> : null} Save accounts
        </Button>
        {dirty && (
          <Button size="sm" variant="ghost" className="h-8 text-muted-foreground" onClick={() => setRows(toRows(saved))}>
            Undo changes
          </Button>
        )}
      </div>
      {ID_HELP}
      <p className="text-xs text-muted-foreground">Facebook, Instagram and LinkedIn need no change in n8n when you add one. A new X or YouTube account needs its own sign-in node: save, then rebuild the workflow below.</p>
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
