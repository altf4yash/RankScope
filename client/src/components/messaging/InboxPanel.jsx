import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Ban, Check, Clock, Loader2, PhoneCall, RefreshCw, RotateCcw, Search, Send, Sparkles, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { confirmAction } from '@/components/confirm';
import { Loading, Panel, PanelHeader } from '@/components/shell';
import { Pager } from '@/components/marketing/TrackerKit';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

/**
 * The inbox: every number that wrote to the site's WhatsApp is a conversation. The agent drafts a reply
 * from the site's knowledge, code checks it, and a person sends it, inside WhatsApp's 24-hour window
 * only. "Call me" goes to the AI calling agent. The list and the open conversation refresh on their own.
 */

const LIST_REFRESH_MS = 20_000;
const THREAD_REFRESH_MS = 15_000;
const FILTERS = [
  ['open', 'Open'],
  ['done', 'Done'],
  ['all', 'All'],
];
const INTENT = {
  question: 'Question',
  callback: 'Wants a call',
  human: 'Wants a person',
  thanks: 'Thanks',
  greeting: 'Greeting',
  media: 'Photo or file',
  'opt-out': 'Opted out',
  'opt-in': 'Opted back in',
};

const showNumber = (number) => (number ? `+${String(number).slice(0, 2)} ${String(number).slice(2, 7)} ${String(number).slice(7)}` : '—');
const shortTime = (iso) => {
  if (!iso) return '';
  const date = new Date(iso);
  const today = new Date();
  return date.toDateString() === today.toDateString()
    ? date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
};
const fullTime = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const windowWords = (state) => {
  if (!state?.open) return 'Reply window closed';
  const hours = Math.floor(state.minutesLeft / 60);
  return hours >= 1 ? `${hours}h left to reply` : `${state.minutesLeft} min left to reply`;
};

export function InboxPanel({ siteId, ready }) {
  const [filter, setFilter] = useState('open');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [list, setList] = useState(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(null);

  const load = useCallback(
    async ({ quiet = false } = {}) => {
      if (!quiet) setLoading(true);
      try {
        setList(await api.messagingConversations(siteId, { status: filter, q: query, page }));
      } catch (err) {
        if (!quiet) toast.error(err.message);
      } finally {
        if (!quiet) setLoading(false);
      }
    },
    [siteId, filter, query, page],
  );

  useEffect(() => {
    load();
    const timer = setInterval(() => load({ quiet: true }), LIST_REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const pages = list ? Math.max(1, Math.ceil(list.total / list.pageSize)) : 1;
  const counts = list?.counts ?? {};

  const listPanel = (
    <Panel className={cn('min-w-0', open && 'hidden lg:block')}>
      <PanelHeader
        title="Conversations"
        info="Everyone who wrote to your WhatsApp number, latest first. Open means someone still has to look at it; mark it done when it is handled. A new message opens it again."
        description={list ? `${counts.needsReply ?? 0} waiting for a reply` : null}
        actions={
          <Button size="sm" variant="ghost" onClick={() => load()} disabled={loading} aria-label="Refresh conversations">
            {loading ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
          </Button>
        }
      />
      <div className="space-y-2 border-b px-3 py-2">
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setFilter(id);
                setPage(1);
              }}
              className={cn('rounded-full border px-2.5 py-0.5 text-xs', filter === id ? 'border-primary bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted')}
            >
              {label}
              {counts[id] != null && <span className="ml-1 tabular-nums opacity-70">{counts[id]}</span>}
            </button>
          ))}
        </div>
        <form
          className="relative"
          onSubmit={(event) => {
            event.preventDefault();
            setQuery(q.trim());
            setPage(1);
          }}
        >
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(event) => setQ(event.target.value)} placeholder="Name, number or words" className="h-8 pl-8 text-[13px]" aria-label="Search conversations" />
        </form>
      </div>
      {!list ? (
        <Loading label="Loading conversations…" inset />
      ) : !list.conversations.length ? (
        <p className="px-4 py-10 text-center text-sm text-muted-foreground">
          {query ? 'Nothing matches.' : filter === 'open' ? 'No open conversations. When someone writes to your WhatsApp number, it appears here.' : 'Nothing here yet.'}
        </p>
      ) : (
        <>
          <ul className="divide-y">
            {list.conversations.map((row) => (
              <li key={row.number}>
                <button
                  type="button"
                  onClick={() => setOpen(row.number)}
                  className={cn('flex w-full min-w-0 items-start gap-3 px-3 py-2.5 text-left hover:bg-muted/50', open === row.number && 'bg-muted/70')}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className={cn('min-w-0 truncate text-[13px]', row.unread > 0 ? 'font-semibold' : 'font-medium')}>{row.name || showNumber(row.number)}</span>
                      <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{shortTime(row.lastMessageAt)}</span>
                    </div>
                    <p className="line-clamp-1 text-xs text-muted-foreground">
                      {row.lastDirection === 'outbound' && <span>You: </span>}
                      {row.lastPreview || '—'}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      {row.unread > 0 && <span className="rounded-full bg-primary px-1.5 text-[10px] font-medium text-primary-foreground tabular-nums">{row.unread}</span>}
                      {row.hasDraft && <span className="rounded-full bg-emerald-500/10 px-1.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">Draft ready</span>}
                      {row.lastIntent && row.lastIntent !== 'question' && row.lastDirection === 'inbound' && (
                        <span className="rounded-full bg-muted px-1.5 text-[10px] text-muted-foreground">{INTENT[row.lastIntent] ?? row.lastIntent}</span>
                      )}
                      {row.optedOut && <span className="rounded-full bg-red-500/10 px-1.5 text-[10px] text-red-700 dark:text-red-400">Opted out</span>}
                      {!row.window.open && row.conversation !== 'done' && <span className="rounded-full bg-amber-500/10 px-1.5 text-[10px] text-amber-700 dark:text-amber-400">Window closed</span>}
                    </div>
                  </div>
                </button>
              </li>
            ))}
          </ul>
          <Pager page={page} pages={pages} onPage={setPage} />
        </>
      )}
    </Panel>
  );

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
      {listPanel}
      {open ? (
        <Conversation
          key={open}
          siteId={siteId}
          number={open}
          ready={ready}
          onBack={() => setOpen(null)}
          onChanged={() => load({ quiet: true })}
        />
      ) : (
        <Panel className="hidden min-h-64 lg:flex lg:items-center lg:justify-center">
          <p className="px-6 text-center text-sm text-muted-foreground">Pick a conversation to read it and reply.</p>
        </Panel>
      )}
    </div>
  );
}

function Conversation({ siteId, number, ready, onBack, onChanged }) {
  const [data, setData] = useState(null);
  const [text, setText] = useState('');
  const [draftId, setDraftId] = useState(null);
  const [busy, setBusy] = useState(null);
  const [pendingChecks, setPendingChecks] = useState(null);
  const bottom = useRef(null);
  const typed = useRef(false);

  const load = useCallback(
    async ({ quiet = false } = {}) => {
      try {
        const next = await api.messagingConversation(siteId, number);
        setData(next);
        // A new draft fills the box, unless the person is typing their own
        if (next.draft && next.draft.id !== draftId && !typed.current) {
          setDraftId(next.draft.id);
          setText(next.draft.body);
          setPendingChecks(null);
        }
        if (!next.draft && draftId) setDraftId(null);
      } catch (err) {
        if (!quiet) toast.error(err.message);
      }
    },
    [siteId, number, draftId],
  );

  useEffect(() => {
    load();
    const timer = setInterval(() => load({ quiet: true }), THREAD_REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  // Opening a conversation reads it (once per batch of new messages, not on every render)
  const marking = useRef(false);
  const unread = data?.contact?.unread ?? 0;
  useEffect(() => {
    if (unread <= 0 || marking.current) return;
    marking.current = true;
    api
      .updateMessagingConversation(siteId, number, { read: true })
      .then(() => {
        setData((current) => (current ? { ...current, contact: { ...current.contact, unread: 0 } } : current));
        onChanged();
      })
      .catch(() => {})
      .finally(() => {
        marking.current = false;
      });
  }, [unread, siteId, number, onChanged]);

  const messageCount = data?.messages?.length ?? 0;
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'nearest' });
  }, [messageCount]);

  if (!data) {
    return (
      <Panel>
        <Loading label="Loading the conversation…" inset />
      </Panel>
    );
  }

  const { contact, messages, draft, enquiry } = data;
  const replyWindow = contact.window;
  const canReply = ready && replyWindow.open && !contact.optedOut;
  const checks = pendingChecks ?? (draft && text === draft.body ? draft.checks : null);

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

  const redraft = () =>
    run('draft', async () => {
      const { reply } = await api.draftMessagingReply(siteId, number);
      typed.current = false;
      setDraftId(reply.id);
      setText(reply.body);
      setPendingChecks(null);
      toast.success(reply.by === 'holding' ? 'Nothing in the knowledge answers this: the holding reply was drafted.' : 'Reply drafted. Read it before you send.');
      await load({ quiet: true });
      onChanged();
    });

  const send = (acknowledge = false) =>
    run('send', async () => {
      const result = await api.sendMessagingReply(siteId, number, { text, replyId: draft && draftId === draft.id ? draft.id : null, acknowledge });
      if (result.status === 'needs-ack') {
        setPendingChecks(result.checks);
        return;
      }
      if (result.status === 'sent') toast.success('Reply sent.');
      else if (result.status === 'blocked') toast.error('Not sent: this number opted out.');
      else toast.error(result.message?.error ? `Not sent: ${result.message.error}` : `Status: ${result.status}. It may or may not have gone; it is not sent again.`);
      typed.current = false;
      setText('');
      setDraftId(null);
      setPendingChecks(null);
      await load({ quiet: true });
      onChanged();
    });

  const discard = () =>
    run('discard', async () => {
      const ok = await confirmAction({ title: 'Discard this draft?', description: 'The draft is thrown away and nothing is sent. You can draft another one any time.', confirmLabel: 'Discard' });
      if (!ok) return;
      await api.discardMessagingReply(siteId, draft.id);
      typed.current = false;
      setText('');
      setDraftId(null);
      setPendingChecks(null);
      await load({ quiet: true });
      onChanged();
    });

  const callBack = () =>
    run('call', async () => {
      const ok = await confirmAction({
        title: 'Book a call with the AI calling agent?',
        description: 'The agent calls this number under its own rules: calling hours, the AI calling switch and the duplicate check. What happened is noted in this conversation.',
        confirmLabel: 'Book the call',
        destructive: false,
      });
      if (!ok) return;
      const result = await api.messagingCallback(siteId, number);
      toast[result.action === 'skip' ? 'error' : 'success'](result.words);
      await load({ quiet: true });
    });

  const setState = (conversation) =>
    run('state', async () => {
      await api.updateMessagingConversation(siteId, number, { conversation });
      toast.success(conversation === 'done' ? 'Marked done.' : 'Opened again.');
      await load({ quiet: true });
      onChanged();
    });

  return (
    <Panel className="min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b px-4 py-3">
        <div className="flex min-w-0 items-start gap-2">
          <Button size="sm" variant="ghost" className="-ml-2 lg:hidden" onClick={onBack} aria-label="Back to conversations">
            <ArrowLeft className="size-4" />
          </Button>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{contact.name || showNumber(contact.number)}</p>
            <p className="text-xs text-muted-foreground">
              {contact.name && <span className="tabular-nums">{showNumber(contact.number)} · </span>}
              <span className={cn(replyWindow.open ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400')}>
                <Clock className="mr-0.5 inline size-3 align-[-2px]" />
                {windowWords(replyWindow)}
              </span>
              {enquiry && (
                <>
                  {' · '}
                  <Link to={`/calling/${siteId}`} className="text-primary hover:underline">
                    Enquiry{enquiry.category ? `: ${enquiry.category}` : ''} in AI calling
                  </Link>
                </>
              )}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" needs="approve" onClick={callBack} disabled={busy != null || contact.optedOut}>
            {busy === 'call' ? <Loader2 className="size-3.5 animate-spin" /> : <PhoneCall className="size-3.5" />} Call back
          </Button>
          {contact.conversation === 'done' ? (
            <Button size="sm" variant="outline" needs="write" onClick={() => setState('open')} disabled={busy != null}>
              <RotateCcw className="size-3.5" /> Open again
            </Button>
          ) : (
            <Button size="sm" variant="outline" needs="write" onClick={() => setState('done')} disabled={busy != null}>
              <Check className="size-3.5" /> Mark done
            </Button>
          )}
        </div>
      </div>

      <div className="max-h-[55vh] min-h-48 space-y-2 overflow-y-auto bg-muted/30 px-3 py-3 sm:px-4">
        {messages.map((message) => (
          <MessageLine key={message.id} message={message} />
        ))}
        <div ref={bottom} />
      </div>

      <div className="space-y-2 border-t px-4 py-3">
        {contact.optedOut ? (
          <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
            <Ban className="size-3.5" /> This number opted out: nothing can be sent until they reply START.
          </p>
        ) : !replyWindow.open ? (
          <p className="text-[13px] text-muted-foreground">
            WhatsApp's 24-hour reply window has closed. Only an approved template can go now: use <span className="font-medium text-foreground">Send a test</span>, or wait for them to write again.
          </p>
        ) : !ready ? (
          <p className="text-[13px] text-muted-foreground">Connect MSG91 in Settings to reply.</p>
        ) : null}

        {draft && draftId === draft.id && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1 font-medium text-foreground">
              <Sparkles className="size-3.5 text-primary" /> {draft.draftedBy === 'agent' ? 'Drafted by the agent' : 'Draft'}
            </span>
            {draft.sources?.length ? (
              <span className="min-w-0">
                from{' '}
                {draft.sources.map((source, index) => (
                  <span key={source.id}>
                    {index > 0 && ', '}
                    {source.url ? (
                      <a href={source.url} target="_blank" rel="noreferrer" className="text-primary hover:underline [overflow-wrap:anywhere]">
                        {source.title || 'a page'}
                      </a>
                    ) : (
                      source.title || 'a fact'
                    )}
                  </span>
                ))}
              </span>
            ) : (
              <span>holding reply: nothing in the knowledge answers this</span>
            )}
          </div>
        )}

        <Textarea
          value={text}
          onChange={(event) => {
            typed.current = true;
            setText(event.target.value);
            setPendingChecks(null);
          }}
          rows={4}
          placeholder={canReply ? 'Write a reply, or let the agent draft one' : ''}
          disabled={!canReply || busy === 'send'}
          aria-label="Reply"
        />

        {checks?.length > 0 && (
          <ul className="space-y-1">
            {checks.map((check, index) => (
              <li key={`${check.code}-${index}`} className={cn('flex items-start gap-1.5 text-xs', check.level === 'block' ? 'text-red-700 dark:text-red-400' : 'text-amber-700 dark:text-amber-400')}>
                <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                <span className="[overflow-wrap:anywhere]">{check.words}</span>
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" needs="approve" onClick={() => send(Boolean(pendingChecks))} disabled={!canReply || !text.trim() || busy != null || checks?.some((check) => check.level === 'block')}>
            {busy === 'send' ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />} {pendingChecks ? 'Send anyway' : 'Send'}
          </Button>
          <Button size="sm" variant="outline" needs="write" onClick={redraft} disabled={!canReply || busy != null}>
            {busy === 'draft' ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />} {draft ? 'Draft again' : 'Draft a reply'}
          </Button>
          {draft && (
            <Button size="sm" variant="ghost" needs="write" onClick={discard} disabled={busy != null}>
              <Trash2 className="size-3.5" /> Discard
            </Button>
          )}
          {pendingChecks && <span className="text-xs text-muted-foreground">Read the points above: send anyway, or edit the reply.</span>}
        </div>
      </div>
    </Panel>
  );
}

function MessageLine({ message }) {
  if (message.direction === 'note') {
    return (
      <div className="flex justify-center">
        <p className="max-w-[90%] rounded-md bg-background px-2.5 py-1 text-center text-[11px] text-muted-foreground ring-1 ring-border [overflow-wrap:anywhere]">
          {message.body} · {fullTime(message.createdAt)}
        </p>
      </div>
    );
  }
  const inbound = message.direction === 'inbound';
  const words = message.body || (message.template ? `Template “${message.template}”${message.params?.length ? `: ${message.params.join(' · ')}` : ''}` : inbound ? 'Sent a photo or file' : '');
  return (
    <div className={cn('flex', inbound ? 'justify-start' : 'justify-end')}>
      <div className={cn('max-w-[85%] rounded-lg px-3 py-2 text-[13px] shadow-xs', inbound ? 'bg-background ring-1 ring-border' : 'bg-primary/10')}>
        <p className={cn('whitespace-pre-wrap [overflow-wrap:anywhere]', !message.body && 'italic text-muted-foreground')}>{words}</p>
        <p className="mt-1 text-right text-[10px] text-muted-foreground">
          {fullTime(message.createdAt)}
          {!inbound && message.status && <span> · {STATUS_WORDS[message.status] ?? message.status}</span>}
        </p>
        {message.error && <p className="mt-0.5 text-[11px] text-red-700 [overflow-wrap:anywhere] dark:text-red-400">{message.error}</p>}
      </div>
    </div>
  );
}

const STATUS_WORDS = { sending: 'Sending', sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Failed', unknown: 'Unknown', blocked: 'Not sent' };
