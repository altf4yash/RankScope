import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, ExternalLink, Inbox, Loader2, Send, Sparkles, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/InfoTip';
import { Panel } from '@/components/shell';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { CopyButton } from './ToolkitResults';
import { Pager, rangeLabel } from './TrackerKit';

/**
 * The Inbox (M10): comments and messages that came in, each with the reply the agent drafted. A person
 * edits if needed and approves: the reply is posted through n8n, or copied and marked replied where the
 * workflow cannot post it. Nothing goes out on its own.
 */

const PAGE_SIZE = 10;
const RISK = { high: 'bg-red-500/10 text-red-700 dark:text-red-300', medium: 'bg-amber-500/10 text-amber-700 dark:text-amber-300', low: 'bg-muted text-muted-foreground' };
const FILTERS = [
  ['open', 'To answer'],
  ['done', 'Answered'],
  ['dismissed', 'Dismissed'],
  ['all', 'All'],
];
const PLATFORM = { facebook: 'Facebook', instagram: 'Instagram', youtube: 'YouTube', linkedin: 'LinkedIn', x: 'X', google_business: 'Google Business' };

const POST_WORD = { youtube: 'video', facebook: 'post', instagram: 'post', linkedin: 'post', x: 'post', google_business: 'post' };

/**
 * Which post a comment is on (the server's `post`): our piece's title, or a YouTube video's title and thumbnail, with
 * a link to open it there, and our piece in the app when it is one we published.
 */
function PostLine({ post, platform, siteId }) {
  const label = post.title || `the ${PLATFORM[platform] ?? platform} ${POST_WORD[platform] ?? 'post'}`;
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      {post.thumbnail && <img src={post.thumbnail} alt="" loading="lazy" className="h-9 w-16 shrink-0 rounded object-cover" />}
      <span className="min-w-0 [overflow-wrap:anywhere]">
        On{' '}
        {post.url ? (
          <a href={post.url} target="_blank" rel="noreferrer" className="font-medium text-foreground hover:underline">
            {label}
            <ExternalLink className="ml-1 inline size-3 align-[-1px]" />
          </a>
        ) : (
          <span className="font-medium text-foreground">{label}</span>
        )}
        {post.contentId && (
          <>
            {' · '}
            <Link to={`/marketing/${siteId}/content?status=all&open=${post.contentId}`} className="text-primary hover:underline">
              Open our piece
            </Link>
          </>
        )}
      </span>
    </div>
  );
}

function InboxItem({ item, siteId, canSend, onChanged }) {
  const [reply, setReply] = useState(item.reply ?? '');
  const [busy, setBusy] = useState(null);
  useEffect(() => setReply(item.reply ?? ''), [item.reply]);
  const act = async (name, work, message) => {
    setBusy(name);
    try {
      await work();
      if (message) toast.success(message);
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };
  const open = ['new', 'drafted', 'failed'].includes(item.status);
  const postable = canSend && ['facebook', 'instagram', 'youtube'].includes(item.platform);
  return (
    <li className="space-y-2 px-4 py-3 text-[13px]">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium">{item.author ?? 'Someone'}</span>
        <span className="text-xs text-muted-foreground">
          {PLATFORM[item.platform] ?? item.platform} {item.channel} · {timeAgo(item.receivedAt ?? item.createdAt)}
        </span>
        {item.risk && item.risk !== 'low' && <span className={cn('rounded px-1.5 py-0.5 text-[10px] font-medium', RISK[item.risk])}>{item.risk} risk</span>}
        {(item.flags ?? []).filter((flag) => ['lead', 'question', 'complaint'].includes(flag)).map((flag) => (
          <span key={flag} className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            {flag}
          </span>
        ))}
        {!open && <span className="ml-auto text-xs text-muted-foreground">{item.status === 'sent' ? `Replied ${timeAgo(item.sentAt)}` : item.status === 'replied' ? 'Replied by hand' : 'Dismissed'}</span>}
      </div>
      {item.post && <PostLine post={item.post} platform={item.platform} siteId={siteId} />}
      <p className="w-0 min-w-full whitespace-pre-wrap rounded-md bg-muted/40 px-3 py-2 [overflow-wrap:anywhere]">{item.message}</p>
      {item.escalation && (
        <p className="flex items-start gap-1.5 text-xs text-red-700 dark:text-red-300">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {item.escalation}
        </p>
      )}
      {open && (
        <>
          {item.status === 'new' ? (
            <Button size="sm" variant="outline" className="h-7" needs="write" disabled={Boolean(busy)} onClick={() => act('draft', () => api.draftInbox(siteId, [item.id]), 'Reply drafted')}>
              {busy === 'draft' ? <Loader2 className="animate-spin" /> : <Sparkles />} Draft a reply
            </Button>
          ) : (
            <div className="space-y-2">
              <textarea value={reply} onChange={(event) => setReply(event.target.value)} rows={3} className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-[13px]" aria-label="Reply" />
              {item.privateReply && (
                <div className="flex items-start justify-between gap-2 text-xs">
                  <p className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">
                    <span className="font-medium text-foreground">Then by direct message: </span>
                    {item.privateReply}
                  </p>
                  <CopyButton text={item.privateReply} />
                </div>
              )}
              {item.error && <p className="text-xs text-red-600 [overflow-wrap:anywhere] dark:text-red-400">{item.error}</p>}
              <div className="flex flex-wrap gap-1.5">
                {postable ? (
                  <Button size="sm" className="h-7" needs="approve" disabled={Boolean(busy) || !reply.trim()} onClick={() => act('send', () => api.sendInboxReply(siteId, item.id, reply), `Replied on ${PLATFORM[item.platform]}`)}>
                    {busy === 'send' ? <Loader2 className="animate-spin" /> : <Send />} Approve & reply
                  </Button>
                ) : (
                  <CopyButton text={reply} label="Copy reply" />
                )}
                {!postable && (
                  <Button size="sm" variant="outline" className="h-7" needs="write" disabled={Boolean(busy)} onClick={() => act('replied', () => api.markInboxReplied(siteId, item.id), 'Marked replied')}>
                    <Check /> I replied
                  </Button>
                )}
                {reply !== (item.reply ?? '') && (
                  <Button size="sm" variant="ghost" className="h-7" needs="write" disabled={Boolean(busy)} onClick={() => act('save', () => api.updateInboxItem(siteId, item.id, { reply }), 'Saved')}>
                    Save edit
                  </Button>
                )}
              </div>
            </div>
          )}
          <Button size="sm" variant="ghost" className="h-7 text-muted-foreground" needs="write" disabled={Boolean(busy)} onClick={() => act('dismiss', () => api.dismissInboxItem(siteId, item.id))}>
            <X /> No reply needed
          </Button>
        </>
      )}
    </li>
  );
}

export function InboxPanel({ siteId }) {
  const [data, setData] = useState(null);
  const [filter, setFilter] = useState('open');
  const [page, setPage] = useState(1);
  const [drafting, setDrafting] = useState(false);
  const load = useCallback(() => {
    api
      .inbox(siteId)
      .then(setData)
      .catch((err) => toast.error(err.message));
  }, [siteId]);
  useEffect(() => load(), [load]);

  const items = useMemo(() => {
    const all = data?.items ?? [];
    if (filter === 'open') return all.filter((item) => ['new', 'drafted', 'failed', 'sending'].includes(item.status));
    if (filter === 'done') return all.filter((item) => ['sent', 'replied'].includes(item.status));
    if (filter === 'dismissed') return all.filter((item) => item.status === 'dismissed');
    return all;
  }, [data, filter]);
  useEffect(() => setPage(1), [filter]);
  if (!data) return null;
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const shown = items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const draftAll = async () => {
    setDrafting(true);
    try {
      const result = await api.draftInbox(siteId);
      toast.success(`Drafted ${result.drafted} repl${result.drafted === 1 ? 'y' : 'ies'}`);
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setDrafting(false);
    }
  };

  return (
    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 text-[13px] font-semibold">
            <Inbox className="size-4 text-primary" /> Inbox
            <InfoTip text="Comments on your posts arrive with the daily results collection (and any n8n pushes in). The agent reads each for risk, drafts a reply, and you approve it. Turn on “Answer the inbox” in Settings → Automation to have replies drafted every day." />
          </h2>
          <p className="text-xs text-muted-foreground">
            {data.counts.new} new · {data.counts.drafted} drafted, waiting for you · {data.counts.sent + data.counts.replied} answered
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Show" value={filter} onChange={(event) => setFilter(event.target.value)} className="h-8 rounded-md border border-input bg-background px-2 text-[13px]">
            {FILTERS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          {data.counts.new > 0 && (
            <Button size="sm" needs="write" disabled={drafting} onClick={draftAll}>
              {drafting ? <Loader2 className="animate-spin" /> : <Sparkles />} Draft all {data.counts.new}
            </Button>
          )}
        </div>
      </div>
      {data.sendBlocker && (
        <p className="border-b bg-amber-500/5 px-4 py-2 text-xs">
          Replies can’t be posted from here yet ({data.sendBlocker}); copy each one and mark it replied.{' '}
          <Link to={`/marketing/${siteId}/publishing`} className="text-primary underline-offset-2 hover:underline">
            Open Publishing
          </Link>
        </p>
      )}
      {shown.length ? (
        <ul className="divide-y">
          {shown.map((item) => (
            <InboxItem key={item.id} item={item} siteId={siteId} canSend={!data.sendBlocker} onChanged={load} />
          ))}
        </ul>
      ) : (
        <p className="px-4 py-6 text-center text-xs text-muted-foreground">
          {filter === 'open' ? 'Nothing waiting. New comments arrive with the daily results collection.' : 'Nothing here.'}
        </p>
      )}
      {items.length > PAGE_SIZE && <div className="px-4 pt-2 text-right text-xs text-muted-foreground">{rangeLabel(page, PAGE_SIZE, items.length)}</div>}
      <Pager page={page} pages={pages} onPage={setPage} />
    </Panel>
  );
}

/** Leads that arrived with a message and no score yet, scored onto each lead in one click. */
export function LeadQueue({ siteId }) {
  const [leads, setLeads] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    api
      .leadsToQualify(siteId)
      .then((data) => setLeads(data.leads))
      .catch(() => setLeads([]));
  }, [siteId]);
  useEffect(() => load(), [load]);
  if (!leads) return null;
  const qualify = async () => {
    setBusy(true);
    try {
      const result = await api.qualifyLeads(siteId);
      toast.success(`Scored ${result.qualified} lead(s)${result.waiting ? `, ${result.waiting} still waiting` : ''}`, { action: { label: 'Open leads', onClick: () => window.location.assign(`/marketing/${siteId}/leads`) } });
      load();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 text-[13px] font-semibold">
            New leads to score
            <InfoTip text="Leads that came in (n8n forms, lead ads, DMs) with a message and no score yet. Scoring writes the segment, intent, need, next message and any red flags onto each lead; a hot lead also gets its follow-ups planned. The “Answer the inbox” automation does this daily." />
          </h2>
          <p className="text-xs text-muted-foreground">{leads.length ? `${leads.length} waiting` : 'None waiting: every lead with a message has a score.'}</p>
        </div>
        {leads.length > 0 && (
          <Button size="sm" needs="write" disabled={busy} onClick={qualify}>
            {busy ? <Loader2 className="animate-spin" /> : <Sparkles />} Score {Math.min(leads.length, 10)}
          </Button>
        )}
      </div>
      {leads.length > 0 && (
        <ul className="divide-y">
          {leads.slice(0, 10).map((lead) => (
            <li key={lead.id} className="px-4 py-2.5 text-[13px]">
              <div className="flex flex-wrap items-center gap-x-2">
                <span className="font-medium">{lead.name}</span>
                <span className="text-xs text-muted-foreground">
                  {lead.platform ?? 'unknown source'} · {timeAgo(lead.createdAt)}
                </span>
              </div>
              {lead.message && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">{lead.message}</p>}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
