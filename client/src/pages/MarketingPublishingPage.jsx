import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, ExternalLink, Link2, Loader2, RefreshCw, Send, Unplug } from 'lucide-react';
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
  { id: 'attention', label: 'Needs attention', statuses: ['publish_failed'] },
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
      failed: count(['publish_failed']),
      published: count(['published']),
    };
  }, [rows]);

  const shown = (rows ?? []).filter((row) => filter.statuses.includes(row.status));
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
                            {row.dueByHand ? 'Due to post' : CONTENT_STATUS[row.status]?.label ?? row.status} · {row.channel?.name ?? (row.status === 'approved' ? 'no channel yet' : 'by hand')}
                          </span>
                        </StateDot>
                      </div>
                    </div>
                  </Td>
                  <Td className="hidden text-xs sm:table-cell">
                    {row.channel ? (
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
                    {row.status === 'publish_failed' && row.error && <div className="line-clamp-2 text-[11px] text-red-600 dark:text-red-400">{row.error}</div>}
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
                (connector.auth === 'token' ? (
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
              {connection?.channels?.length > 0 && (
                <ChannelList channels={connection.channels} busy={busy} onToggle={(channel, enabled) => run(`channel-${channel.id}`, () => api.updateChannel(siteId, channel.id, { enabled }))} />
              )}
              {connection?.status === 'connected' && !connection.channels?.length && (
                <p className="text-sm text-muted-foreground">
                  {connector.auth === 'token'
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
          mark it posted with the link. Stories, LinkedIn, X and anything a connected service cannot post go this way. The approval check is the
          same: a piece edited after approval cannot be marked posted.
        </p>
      </Panel>
    </div>
  );
}

const CONNECTOR_BLURB = {
  zapier: 'Publish approved posts to your Facebook Page, Instagram Business account and YouTube channel through your Zapier account.',
  'zoho-social': 'Publish and schedule approved posts on the networks connected to your Zoho Social brand.',
};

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
