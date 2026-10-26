import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, Check, ExternalLink, Film, ImageIcon, ImagePlus, Loader2, Plus, RotateCcw, Send, Sparkles, Trash2, Undo2, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { StateDot, scoreTone } from '@/components/shell';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { useAuth, useBlockedReason } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { humanize } from './fields';
import { confirmAction } from '@/components/confirm';

/**
 * Marketing agent, phase 4: what happens to a piece after the AI review.
 *
 * The panel shows the one or two things a person can do in the piece's current state, and why it is
 * where it is. Approving sends back the hash the screen was showing, so an approval lands only on
 * the version the approver actually read.
 */

/** Statuses a person cannot change the words of: they are what was approved and scheduled. */
export const LOCKED_STATUSES = new Set(['scheduled', 'publishing', 'published']);

const localWhen = (content) =>
  content.scheduledDate ? `${content.scheduledDate}${content.scheduledTime ? ` ${content.scheduledTime}` : ''}${content.timezone ? ` (${content.timezone})` : ''}` : null;

function Box({ tone = 'neutral', children }) {
  const tones = {
    neutral: 'bg-muted/30',
    success: 'border-emerald-500/30 bg-emerald-500/5',
    warning: 'border-amber-500/30 bg-amber-500/5',
    danger: 'border-red-500/30 bg-red-500/5',
    info: 'border-primary/30 bg-primary/5',
  };
  return <div className={cn('space-y-2 rounded-md border p-3 text-[13px]', tones[tone])}>{children}</div>;
}

const MANUAL = 'manual';
const keyOf = (entry) => entry.channelId ?? MANUAL;

/**
 * Choose where and when, then schedule (or publish now, where every destination allows). A piece goes
 * to any or all of its platform's accounts; each becomes its own delivery, with its own status.
 */
function ScheduleForm({ siteId, content, onDone }) {
  const [destinations, setDestinations] = useState(null);
  const [picked, setPicked] = useState(() => new Set());
  const [date, setDate] = useState(content.scheduledDate ?? '');
  const [time, setTime] = useState(content.scheduledTime ?? '');
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    api
      .contentDestinations(siteId, content.id)
      .then((data) => {
        setDestinations(data.destinations);
        // Every account that can take it, else by hand
        const usable = data.destinations.filter((entry) => entry.ok && entry.channelId);
        setPicked(new Set(usable.length ? usable.map(keyOf) : [MANUAL]));
      })
      .catch((err) => toast.error(err.message));
  }, [siteId, content.id]);

  const accounts = destinations?.filter((entry) => entry.channelId && entry.ok) ?? [];
  const chosen = destinations?.filter((entry) => picked.has(keyOf(entry))) ?? [];
  const channelIds = chosen.map((entry) => entry.channelId);
  const byHand = picked.has(MANUAL);
  const canPublishNow = chosen.length > 0 && !byHand && chosen.every((entry) => entry.publishNow);
  const allPicked = accounts.length > 0 && accounts.every((entry) => picked.has(keyOf(entry)));
  const toggle = (key) =>
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const toggleAll = () =>
    setPicked((current) => {
      const next = new Set(current);
      for (const entry of accounts) {
        if (allPicked) next.delete(keyOf(entry));
        else next.add(keyOf(entry));
      }
      return next;
    });
  const count = chosen.length === 1 ? (chosen[0].channelId ? chosen[0].name : 'by hand') : `${chosen.length} destinations`;

  const run = async (name, work, success) => {
    setBusy(name);
    try {
      await work();
      toast.success(success);
      onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  if (!destinations) return <Loader2 className="size-4 animate-spin text-muted-foreground" />;
  const holders = [...new Set(chosen.filter((entry) => entry.channelId).map((entry) => `${entry.connector}|${entry.holdsTime ? 1 : 0}`))];
  return (
    <div className="space-y-2">
      <fieldset className="space-y-1 rounded-md border bg-background p-2">
        <legend className="px-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Where to post</legend>
        {accounts.length > 1 && (
          <label className="flex cursor-pointer items-center gap-2 border-b pb-1.5 text-[13px] font-medium">
            <input type="checkbox" className="size-4 accent-primary" checked={allPicked} onChange={toggleAll} />
            All {accounts.length} connected accounts
          </label>
        )}
        {destinations.map((entry) => (
          <label
            key={keyOf(entry)}
            className={cn('flex min-w-0 items-start gap-2 py-0.5 text-[13px]', entry.ok ? 'cursor-pointer' : 'cursor-not-allowed text-muted-foreground')}
          >
            <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" disabled={!entry.ok} checked={picked.has(keyOf(entry))} onChange={() => toggle(keyOf(entry))} />
            <span className="min-w-0 break-words">
              {entry.name}
              {entry.channelId && <span className="text-muted-foreground"> · {entry.network}</span>}
              {!entry.ok && <span className="block text-xs">{entry.reason}</span>}
            </span>
          </label>
        ))}
      </fieldset>
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <input aria-label="Date" type="date" value={date} onChange={(event) => setDate(event.target.value)} className="h-8 min-w-0 rounded-md border border-input bg-background px-2 text-[13px]" />
        <input aria-label="Time" type="time" value={time} onChange={(event) => setTime(event.target.value)} className="h-8 min-w-0 rounded-md border border-input bg-background px-2 text-[13px]" />
      </div>
      <ul className="space-y-0.5 text-xs text-muted-foreground">
        {holders.map((holder) => {
          const [connector, holds] = holder.split('|');
          return (
            <li key={holder}>
              {holds === '1'
                ? `This app keeps it and publishes it through ${connector} when it is due (checked every 15 minutes), in the brand's timezone.`
                : `${connector} holds the post and publishes it at that time, in the brand's timezone.`}
            </li>
          );
        })}
        {byHand && <li>By hand: it waits here until its time, then shows as due. Copy it, post it yourself, and mark it posted.</li>}
        {chosen.length > 1 && <li>Each destination is tracked on its own: one failing does not hold back or repeat the others.</li>}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          needs="approve"
          disabled={Boolean(busy) || !date || !time || !chosen.length}
          onClick={() => run('schedule', () => api.scheduleContent(siteId, content.id, { channelIds, date, time }), `Scheduled to ${count}`)}
        >
          {busy === 'schedule' ? <Loader2 className="animate-spin" /> : <CalendarClock />} Schedule{chosen.length > 1 ? ` to ${chosen.length}` : ''}
        </Button>
        {canPublishNow && (
          <Button size="sm" variant="outline" needs="approve" disabled={Boolean(busy)} onClick={() => run('now', () => api.publishContentNow(siteId, content.id, { channelIds }), `Sent to ${count}`)}>
            {busy === 'now' ? <Loader2 className="animate-spin" /> : <Send />} Publish now{chosen.length > 1 ? ` to ${chosen.length}` : ''}
          </Button>
        )}
      </div>
    </div>
  );
}

const DELIVERY_STATE = {
  scheduled: { tone: 'info', label: 'Scheduled' },
  publishing: { tone: 'info', label: 'Sending' },
  published: { tone: 'success', label: 'Posted' },
  publish_failed: { tone: 'danger', label: 'Failed' },
  removed: { tone: 'warning', label: 'Taken down' },
};

const DOT = { info: 'bg-primary', success: 'bg-emerald-500', danger: 'bg-red-500', warning: 'bg-amber-500' };

/**
 * One line per destination: where, its state, its link or failure, and what can be done to that one
 * alone (retry, take off, mark posted, deleted there, post again). The piece's own status is only the
 * summary of these. `again` hides "Post again" where the schedule form below already does that.
 */
function DeliveryList({ siteId, content, deliveries, onChanged, again = true }) {
  const [busy, setBusy] = useState(null);
  const [posting, setPosting] = useState(null);
  if (!deliveries?.length) return null;

  const act = async (key, work, success) => {
    setBusy(key);
    try {
      await work();
      toast.success(success);
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <ul className="divide-y rounded-md border bg-background">
      {deliveries.map((delivery) => {
        const state = delivery.dueByHand ? { tone: 'warning', label: 'Due to post' } : DELIVERY_STATE[delivery.status] ?? { tone: 'info', label: humanize(delivery.status) };
        const name = delivery.channel ? delivery.channel.name : 'By hand';
        const open = delivery.status === 'scheduled' || delivery.status === 'publish_failed';
        const canPost = (delivery.status === 'scheduled' && !delivery.channelId) || delivery.status === 'publish_failed';
        return (
          <li key={delivery.id} className="space-y-1.5 px-3 py-2 text-[13px]">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <div className="flex min-w-0 items-center gap-1.5">
                {delivery.status === 'publishing' ? (
                  <Loader2 className="size-3 shrink-0 animate-spin text-primary" />
                ) : (
                  <span className={cn('size-1.5 shrink-0 rounded-full', DOT[state.tone])} />
                )}
                <span className="min-w-0 truncate font-medium">{name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {state.label}
                  {delivery.status === 'published' && delivery.publishedAt ? ` ${timeAgo(delivery.publishedAt)}` : ''}
                  {delivery.status === 'removed' && delivery.updatedAt ? ` ${timeAgo(delivery.updatedAt)}` : ''}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                {delivery.publishedUrl && delivery.status !== 'removed' && (
                  <a href={delivery.publishedUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                    view <ExternalLink className="size-3" />
                  </a>
                )}
                {delivery.status === 'publish_failed' && delivery.channelId && (
                  <Button size="sm" variant="outline" className="h-7" needs="approve" disabled={Boolean(busy)} onClick={() => act(`retry:${delivery.id}`, () => api.retryContent(siteId, content.id, delivery.id), `Trying ${name} again`)}>
                    {busy === `retry:${delivery.id}` ? <Loader2 className="animate-spin" /> : <RotateCcw className="size-3.5" />} Retry
                  </Button>
                )}
                {canPost && (
                  <Button size="sm" variant="ghost" className="h-7" needs="approve" onClick={() => setPosting(posting === delivery.id ? null : delivery.id)}>
                    <Check className="size-3.5" /> Posted…
                  </Button>
                )}
                {open && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-muted-foreground"
                    needs="approve"
                    disabled={Boolean(busy)}
                    title="Take this destination off; the others are not touched"
                    onClick={() => act(`off:${delivery.id}`, () => api.unscheduleContent(siteId, content.id, delivery.id), `${name} taken off`)}
                  >
                    {busy === `off:${delivery.id}` ? <Loader2 className="animate-spin" /> : <X className="size-3.5" />} Take off
                  </Button>
                )}
                {delivery.status === 'published' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-muted-foreground"
                    needs="approve"
                    disabled={Boolean(busy)}
                    title="It is no longer on the platform (you or the platform deleted it). Facebook, Instagram and YouTube are also checked daily."
                    onClick={() => act(`gone:${delivery.id}`, () => api.markContentRemoved(siteId, content.id, delivery.id), `Marked as taken down on ${name}`)}
                  >
                    {busy === `gone:${delivery.id}` ? <Loader2 className="animate-spin" /> : <Trash2 className="size-3.5" />} Deleted there
                  </Button>
                )}
                {delivery.status === 'removed' && again && (
                  <Button size="sm" variant="outline" className="h-7" needs="approve" disabled={Boolean(busy)} onClick={() => act(`again:${delivery.id}`, () => api.republishContent(siteId, content.id, delivery.id), delivery.channelId ? `Posting it again on ${name}` : 'Back on the list to post by hand')}>
                    {busy === `again:${delivery.id}` ? <Loader2 className="animate-spin" /> : <Send className="size-3.5" />} Post again
                  </Button>
                )}
                {delivery.status === 'removed' && (
                  <Button size="sm" variant="ghost" className="h-7 text-muted-foreground" needs="approve" disabled={Boolean(busy)} onClick={() => act(`live:${delivery.id}`, () => api.restoreContent(siteId, content.id, delivery.id), `Marked as live on ${name}`)}>
                    {busy === `live:${delivery.id}` ? <Loader2 className="animate-spin" /> : <Undo2 className="size-3.5" />} Still live
                  </Button>
                )}
              </div>
            </div>
            {delivery.error && delivery.status === 'publish_failed' && (delivery.help ? <FailureHelp siteId={siteId} help={delivery.help} raw={delivery.error} /> : <p className="text-xs text-red-700 [overflow-wrap:anywhere] dark:text-red-400">{delivery.error}</p>)}
            {delivery.error && delivery.status === 'removed' && <p className="text-xs text-amber-700 [overflow-wrap:anywhere] dark:text-amber-400">{delivery.error}</p>}
            {posting === delivery.id && (
              <PostedForm
                siteId={siteId}
                content={content}
                deliveryId={delivery.id}
                onDone={() => {
                  setPosting(null);
                  onChanged();
                }}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** A failure explained (`help` from the server): what went wrong, why, the steps, and the platform's own words under Details. */
function FailureHelp({ siteId, help, raw }) {
  return (
    <div className="space-y-1.5 rounded-md bg-red-500/5 p-2 text-xs">
      <p className="font-medium text-red-700 dark:text-red-400">{help.title}</p>
      <p className="text-muted-foreground">{help.why}</p>
      <ol className="list-decimal space-y-0.5 pl-4">
        {help.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      {help.link === 'publishing' && (
        <Link to={`/marketing/${siteId}/publishing`} className="inline-flex items-center gap-1 text-primary hover:underline">
          Open Publishing <ExternalLink className="size-3" />
        </Link>
      )}
      <details className="text-muted-foreground">
        <summary className="cursor-pointer select-none">Details</summary>
        <p className="mt-1 font-mono text-[11px] [overflow-wrap:anywhere]">{help.platformSays ?? raw}</p>
      </details>
    </div>
  );
}

function PostedForm({ siteId, content, deliveryId = null, onDone }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await api.markContentPosted(siteId, content.id, { url: url || null, ...(deliveryId ? { deliveryId } : {}) });
      toast.success('Marked as posted');
      onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <Input aria-label="Link to the post" placeholder="Link to the post (optional)" value={url} onChange={(event) => setUrl(event.target.value)} className="h-8 text-[13px]" />
      <Button size="sm" variant="outline" needs="approve" disabled={busy} onClick={submit}>
        {busy ? <Loader2 className="animate-spin" /> : <Check />} Mark as posted
      </Button>
    </div>
  );
}

/**
 * The approval and publishing controls for the piece's current state.
 *
 * @param {object} props `{ siteId, view, onChanged }` — `view` is `GET /content/:id` (content, hash, channel…)
 */
export function WorkflowPanel({ siteId, view, onChanged, onRemoved = null }) {
  const { content, channel } = view;
  const { can, actor } = useAuth();
  const mayApprove = can('approve');
  const [note, setNote] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(null);
  const isArticle = view.spec?.route === 'draft';

  const run = async (name, work, success, { removed = false } = {}) => {
    setBusy(name);
    try {
      await work();
      if (success) toast.success(success);
      setRejecting(false);
      setNote('');
      // A rejected piece is deleted: the dialog closes rather than reloading it
      if (removed && onRemoved) onRemoved();
      else onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  if (isArticle) {
    return (
      <Box>
        Articles are approved and published in the content pipeline’s review queue
        {view.draft && (
          <>
            {' '}
            ·{' '}
            <Link to={`/pipeline/${siteId}/drafts/${view.draft.id}`} className="text-primary hover:underline">
              open the draft
            </Link>
          </>
        )}
        .
      </Box>
    );
  }

  const approver = content.approvedBy && `${content.approvedBy}${content.approvedAt ? ` · ${timeAgo(content.approvedAt)}` : ''}`;
  // What one-click publishing needs first: a video piece its video, a carousel its slides, a Story its frames
  const attached = (content.media ?? []).filter((item) => item.url);
  const notReady =
    (content.body?.scenes?.length || content.body?.chapters?.length) && !attached.some((item) => item.kind === 'video')
      ? 'Make or attach the video first'
      : content.format === 'carousel' && attached.filter((item) => item.kind !== 'video').length < 2
        ? 'Draw or attach the slides first'
        : content.format === 'story' && !attached.length
          ? 'Draw the Story frames (or attach a vertical video) first'
          : null;
  const deliveries = view.deliveries ?? [];
  const where =
    deliveries.length > 1
      ? `to ${deliveries.length} destinations`
      : deliveries[0]
        ? deliveries[0].channel
          ? `on ${deliveries[0].channel.name}`
          : 'to post by hand'
        : channel
          ? `on ${channel.name}`
          : 'to post by hand';

  switch (content.status) {
    case 'pending_approval':
      return (
        <Box tone="info">
          <p>Passed the AI review and waits for a person. Approving it approves exactly this version{content.media?.some((item) => !item.url) ? ', with the images attached so far' : ''}.</p>
          {!mayApprove ? (
            <p className="text-xs text-muted-foreground">Approving and publishing is for approvers and admins; you are signed in as {actor?.role ?? 'a viewer'}.</p>
          ) : rejecting ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input autoFocus aria-label="Why it is rejected" placeholder="Why, so whoever picks it up knows what to change" value={note} onChange={(event) => setNote(event.target.value)} className="h-8 text-[13px]" />
              <Button size="sm" variant="destructive" needs="approve" disabled={Boolean(busy) || !note.trim()} onClick={() => run('reject', () => api.rejectContent(siteId, content.id, { note }), 'Rejected and deleted', { removed: true })}>
                {busy === 'reject' ? <Loader2 className="animate-spin" /> : <X />} Reject and delete
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setRejecting(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                needs="approve"
                disabled={Boolean(busy) || Boolean(notReady)}
                title={notReady ?? 'Approve this version and post it now to every connected account that can take it'}
                onClick={() =>
                  run('publish', async () => {
                    // One click: the approval is bound to this exact version, then it goes to every account
                    // that can take it now (the server re-checks the approval before sending)
                    await api.approveContent(siteId, content.id, { expectedHash: view.hash });
                    const { destinations } = await api.contentDestinations(siteId, content.id);
                    const ready = destinations.filter((entry) => entry.ok && entry.channelId && entry.publishNow);
                    if (!ready.length) {
                      toast.message('Approved. No connected account can post it right now: choose where and when below.');
                      return;
                    }
                    await api.publishContentNow(siteId, content.id, { channelIds: ready.map((entry) => entry.channelId) });
                    toast.success(`Approved and sent to ${ready.length === 1 ? ready[0].name : `${ready.length} accounts`}`);
                  })
                }
              >
                {busy === 'publish' ? <Loader2 className="animate-spin" /> : <Send />} Approve &amp; publish now
              </Button>
              <Button size="sm" variant="outline" needs="approve" disabled={Boolean(busy)} onClick={() => run('approve', () => api.approveContent(siteId, content.id, { expectedHash: view.hash }), 'Approved')}>
                {busy === 'approve' ? <Loader2 className="animate-spin" /> : <Check />} Approve only
              </Button>
              <Button size="sm" variant="outline" needs="approve" onClick={() => setRejecting(true)}>
                <X /> Reject…
              </Button>
              <FinalCheckButton siteId={siteId} content={content} busy={busy} run={run} />
            </div>
          )}
        </Box>
      );
    case 'draft':
      return (
        <Box tone="warning">
          <p>It does not pass the AI review, so it cannot be approved yet. Fix the items marked “fail” (Edit), regenerate it, or try the final check.</p>
          <div className="flex flex-wrap gap-2">
            <FinalCheckButton siteId={siteId} content={content} busy={busy} run={run} />
          </div>
        </Box>
      );
    case 'rejected':
      return (
        <Box tone="danger">
          <p>
            Rejected{content.reviewNote ? `: “${content.reviewNote}”` : ''}. Edit or regenerate it and it goes back for approval.
          </p>
        </Box>
      );
    case 'approved': {
      // Every post of it was taken down on the platform: it is approved again, to publish again
      const removed = deliveries.filter((delivery) => delivery.status === 'removed');
      return (
        <Box tone={removed.length ? 'warning' : 'success'}>
          {removed.length > 0 && (
            <>
              <p>Its post was taken down on the platform, so it is approved again. Publish it again below, or press Still live if it is still there.</p>
              <DeliveryList siteId={siteId} content={content} deliveries={removed} onChanged={onChanged} again={false} />
            </>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Approved{approver ? ` by ${approver}` : ''}
              {content.reviewNote ? ` — “${content.reviewNote}”` : ''}. Schedule it:
            </span>
            <Button size="sm" variant="ghost" className="h-7 text-muted-foreground" needs="approve" disabled={Boolean(busy)} onClick={() => run('withdraw', () => api.withdrawApproval(siteId, content.id), 'Approval withdrawn')}>
              <Undo2 className="size-3.5" /> Withdraw approval
            </Button>
          </div>
          <ScheduleForm siteId={siteId} content={content} onDone={onChanged} />
        </Box>
      );
    }
    case 'scheduled': {
      const due = deliveries.some((delivery) => delivery.dueByHand);
      const several = deliveries.filter((delivery) => ['scheduled', 'publish_failed'].includes(delivery.status)).length > 1;
      return (
        <Box tone={due ? 'warning' : 'info'}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {due ? 'Due to post now' : 'Scheduled'} for {localWhen(content)} · {where}
              {approver ? ` · approved by ${approver}` : ''}
            </span>
            <Button size="sm" variant="ghost" className="h-7 text-muted-foreground" needs="approve" disabled={Boolean(busy)} onClick={() => run('unschedule', () => api.unscheduleContent(siteId, content.id), 'Unscheduled; it stays approved')}>
              {busy === 'unschedule' ? <Loader2 className="animate-spin" /> : <Undo2 className="size-3.5" />} Unschedule{several ? ' all' : ''}
            </Button>
          </div>
          <DeliveryList siteId={siteId} content={content} deliveries={deliveries} onChanged={onChanged} />
          {deliveries.some((delivery) => !delivery.channelId && delivery.status === 'scheduled') && (
            <p className="text-xs text-muted-foreground">By hand: copy the text (below), post it with its images, then press Posted… on that line.</p>
          )}
        </Box>
      );
    }
    case 'publishing':
      return (
        <Box tone="info">
          <span className="inline-flex items-center gap-1.5">
            <Loader2 className="size-3.5 animate-spin" /> Sent to {where.replace(/^on /, '')}; waiting for confirmation that it is live. The status check runs every 15 minutes.
          </span>
          <DeliveryList siteId={siteId} content={content} deliveries={deliveries} onChanged={onChanged} />
        </Box>
      );
    case 'publish_failed':
      return (
        <Box tone="danger">
          <p className="text-red-700 dark:text-red-400">{deliveries.length > 1 ? 'No destination took it. Each one’s reason is below.' : deliveries.length ? 'It did not go out. Why, and what to do, is below.' : content.error ?? 'Publishing failed.'}</p>
          <DeliveryList siteId={siteId} content={content} deliveries={deliveries} onChanged={onChanged} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" needs="approve" disabled={Boolean(busy)} onClick={() => run('unschedule', () => api.unscheduleContent(siteId, content.id), 'Back to approved')}>
              <Undo2 /> Back to approved
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">If one did go out (or you posted it yourself), press Posted… on its line.</p>
        </Box>
      );
    case 'published': {
      const failed = deliveries.filter((delivery) => delivery.status === 'publish_failed').length;
      const posted = deliveries.filter((delivery) => delivery.status === 'published').length;
      const takenDown = deliveries.filter((delivery) => delivery.status === 'removed').length;
      return (
        <Box tone={failed || takenDown ? 'warning' : 'success'}>
          <p>
            {deliveries.length > 1 ? `Posted to ${posted} of ${deliveries.length}` : 'Published'}
            {content.publishedAt ? ` · ${timeAgo(content.publishedAt)}` : ''}
            {deliveries.length <= 1 && channel ? ` on ${channel.name}` : ''}
            {failed ? `; ${failed} failed. Retry it on its own below` : ''}
            {takenDown ? `; ${takenDown} taken down on the platform. Post it again below` : ''}.
          </p>
          {deliveries.length ? (
            <DeliveryList siteId={siteId} content={content} deliveries={deliveries} onChanged={onChanged} />
          ) : (
            content.publishedUrl && (
              <a href={content.publishedUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                view the post <ExternalLink className="size-3" />
              </a>
            )
          )}
        </Box>
      );
    }
    default:
      return null;
  }
}

/**
 * The final check: one AI call proposes keywords, hashtags and a tighter hook; the app keeps it only if
 * its own reach score goes up and the compliance review still passes. About one cent a run.
 */
function FinalCheckButton({ siteId, content, busy, run }) {
  return (
    <Button
      size="sm"
      variant="outline"
      needs="write"
      disabled={Boolean(busy)}
      title="Keywords, hashtags and hook, kept only if the reach score improves"
      onClick={() =>
        run('final', async () => {
          // Either way the attempt is recorded on the piece, so the dialog refreshes to show it
          const { reach } = await api.optimizeContent(siteId, content.id);
          if (reach.kept) toast.success(`Final check applied (reach ${reach.before} → ${reach.after}). Review the new version, then approve it.`);
          else toast.info(reach.reason);
        })
      }
    >
      {busy === 'final' ? <Loader2 className="animate-spin" /> : <Sparkles />} Final check
    </Button>
  );
}

/** Reach, measured by the app on every view, and what the last final check did. */
export function ReachSection({ reach, last }) {
  if (!reach) return null;
  return (
    <div className="space-y-3 border-t pt-3">
      <div className="flex flex-wrap items-baseline gap-3">
        <span className={cn('text-2xl font-semibold tabular-nums', scoreTone(reach.score))}>{reach.score}</span>
        <span className="text-sm">Reach signals</span>
        {last && (
          <span className="text-xs text-muted-foreground">
            last final check {timeAgo(last.at)}: {last.before} → {last.after} · {last.kept ? 'applied' : 'not applied'}
          </span>
        )}
      </div>
      <ul className="grid gap-1.5 sm:grid-cols-2">
        {reach.signals.map((signal) => (
          <li key={signal.id} className="min-w-0 rounded-md border p-2 text-[13px]">
            {/* Not StateDot: it never wraps, and a label with a long keyword overflowed its card */}
            <div className="flex items-start gap-1.5">
              <span className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', signal.passed ? 'bg-emerald-500' : 'bg-amber-500')} />
              <span className="min-w-0 break-words font-medium">{signal.label}</span>
            </div>
            <p className="text-xs text-muted-foreground">{signal.detail}</p>
          </li>
        ))}
      </ul>
      {last?.keywords?.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {last.keywords.map((keyword, index) => (
            <span key={keyword} className={cn('rounded-full border px-2 py-0.5 text-[11px]', index === 0 ? 'border-primary text-primary' : 'text-muted-foreground')}>
              {keyword}
            </span>
          ))}
        </div>
      )}
      {last && (
        <div className="text-xs text-muted-foreground">
          <p>{last.reason}</p>
          {last.fixes?.length > 0 && (
            <ul className="mt-1 list-disc pl-4">
              {last.fixes.map((fix) => (
                <li key={fix}>{fix}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The media a piece needs: each slot as a card, with the real image or video when it is there, else the
 * brief for it and controls to attach one (upload from the computer, or a public link). `allowAdd` offers
 * a slot for media the piece did not describe (a post sent from Tools has none).
 */
export function MediaList({ siteId, content, onChanged, allowAdd = true }) {
  const editable = !LOCKED_STATUSES.has(content.status) && content.status !== 'generating';
  const media = content.media ?? [];
  // A script is one video: an older piece with an empty slot per scene shows only the video's and a thumbnail
  const shown = (item, index) => scriptSlotShown(content, item, index);
  const [urls, setUrls] = useState({});
  const [busy, setBusy] = useState(null);
  const [progress, setProgress] = useState(null);
  const [adding, setAdding] = useState(false);

  const upload = async (index, file) => {
    if (!file) return;
    if (!/^(image|video)\//.test(file.type)) return toast.error('Choose an image (JPEG, PNG, WebP) or a video (MP4, MOV).');
    setBusy(index);
    setProgress(0);
    try {
      await api.uploadContentMedia(siteId, content.id, index, file, setProgress);
      toast.success('Uploaded');
      setAdding(false);
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const attach = async (index, url) => {
    setBusy(index);
    try {
      await api.attachContentImage(siteId, content.id, index, url);
      toast.success(url ? 'Attached' : 'Removed');
      setUrls((current) => ({ ...current, [index]: '' }));
      setAdding(false);
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const remove = async (index, item) => {
    const what = item.kind === 'video' ? 'video' : 'image';
    const ok = await confirmAction({
      title: `Remove this ${what}?`,
      description: `It comes off this piece${content.approvalStatus === 'approved' ? ', which goes back for approval' : ''}. Make it again or upload another any time.`,
      confirmLabel: 'Remove',
    });
    if (ok) attach(index, null);
  };

  const controls = (index, label) => (
    <AttachControls
      label={label}
      busy={busy === index}
      progress={busy === index ? progress : null}
      url={urls[index] ?? ''}
      onUrl={(value) => setUrls((current) => ({ ...current, [index]: value }))}
      onAttach={() => attach(index, urls[index].trim())}
      onUpload={(file) => upload(index, file)}
    />
  );

  // Three or more pictures (a carousel's slides, a Story's frames) show as a grid of thumbnails, not a card each
  const pictures = media.map((item, index) => ({ item, index })).filter(({ item }) => item.url && item.kind !== 'video');
  const grid = pictures.length >= 3;

  return (
    <div className="space-y-2">
      {grid && (
        <div className="space-y-1.5 rounded-lg border bg-card p-2.5 text-[13px]">
          <div className="flex items-center gap-2">
            <ImageIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="font-medium">
              {pictures.length} {humanize(pictures[0].item.type || 'image').toLowerCase()}s
            </span>
            <span className="text-xs text-muted-foreground">
              {[pictures[0].item.width && `${pictures[0].item.width}×${pictures[0].item.height}`, pictures[0].item.drawn && 'drawn in your brand kit'].filter(Boolean).join(' · ')}
            </span>
          </div>
          <ol className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {pictures.map(({ item, index }, order) => (
              <li key={index} className="group relative">
                <a href={item.url} target="_blank" rel="noreferrer" title={item.altText || undefined}>
                  <img src={item.url} alt={item.altText || ''} loading="lazy" className="w-full rounded-md border object-cover" style={{ aspectRatio: item.width && item.height ? `${item.width} / ${item.height}` : '4 / 5' }} />
                </a>
                <span className="absolute left-1 top-1 rounded bg-black/60 px-1.5 text-[10px] font-medium text-white">{order + 1}</span>
                {editable && (
                  <Button
                    size="icon"
                    variant="secondary"
                    className="absolute right-1 top-1 size-6 opacity-90 sm:opacity-0 sm:group-hover:opacity-100"
                    aria-label={`Remove ${order + 1}`}
                    needs="write"
                    disabled={busy === index}
                    onClick={() => remove(index, item)}
                  >
                    {busy === index ? <Loader2 className="size-3 animate-spin" /> : <Trash2 className="size-3" />}
                  </Button>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
      {media.some((item, index) => shown(item, index) && !(grid && item.url && item.kind !== 'video')) && (
        <ul className="space-y-2">
          {media.map((item, index) => shown(item, index) && !(grid && item.url && item.kind !== 'video') && (
            <li key={index} className={cn('rounded-lg p-2.5 text-[13px]', item.url ? 'border bg-card' : 'border border-dashed')}>
              {item.url ? (
                <AttachedMedia item={item} onRemove={editable ? () => remove(index, item) : null} busy={busy === index} />
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <MediaKindIcon item={item} />
                    <span className="font-medium">{humanize(item.type)}</span>
                    {item.aspectRatio && <span className="text-xs text-muted-foreground">{item.aspectRatio}</span>}
                    <span className="ml-auto text-[11px] font-medium text-amber-700 dark:text-amber-400">Not made yet</span>
                  </div>
                  {item.description && <Brief text={item.description} />}
                  {editable && controls(index, `${humanize(item.type)} ${index + 1}`)}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {editable && allowAdd && media.length < 20 &&
        (adding ? (
          <div className="space-y-2 rounded-lg border border-dashed p-2.5 text-[13px]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">{media.length ? 'Add another image or video' : 'Add an image or video'}</span>
              <Button size="icon" variant="ghost" className="size-7 text-muted-foreground" aria-label="Close" onClick={() => setAdding(false)}>
                <X className="size-3.5" />
              </Button>
            </div>
            {controls(media.length, 'new media')}
          </div>
        ) : (
          <Button size="sm" variant="ghost" className="h-8 text-muted-foreground" needs="write" onClick={() => setAdding(true)}>
            <Plus /> Add your own image or video
          </Button>
        ))}
    </div>
  );
}

/**
 * Whether a media slot is real media to make: for a script (one video), the first video slot, a thumbnail and
 * anything attached; other empty slots are scene directions (the server's `oneVideoSlot`).
 */
export function scriptSlotShown(content, item, index) {
  const scripted = (content.body?.scenes?.length ?? 0) > 0 || (content.body?.chapters?.length ?? 0) > 0;
  if (!scripted || item.url || /thumbnail/i.test(`${item.type ?? ''} ${item.description ?? ''}`)) return true;
  return index === (content.media ?? []).findIndex((entry) => !entry.url && /video|reel|short|clip|footage/i.test(entry.type ?? ''));
}

function MediaKindIcon({ item }) {
  const Icon = item.kind === 'video' || /video|reel|short/i.test(item.type ?? '') ? Film : ImageIcon;
  return <Icon className="size-4 shrink-0 text-muted-foreground" />;
}

/** What a slot asks for, two lines at most until it is opened. */
function Brief({ text }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 160;
  return (
    <p className="text-xs text-muted-foreground">
      <span className={cn(!open && long && 'line-clamp-2')}>{text}</span>
      {long && (
        <button type="button" className="mt-0.5 block font-medium text-foreground/70 hover:underline" onClick={() => setOpen((current) => !current)}>
          {open ? 'Less' : 'The full brief'}
        </button>
      )}
    </p>
  );
}

/** An attached image or video: the picture itself, what it is, and how it was made. */
function AttachedMedia({ item, onRemove, busy }) {
  const tall = item.height > item.width;
  const facts =
    item.kind === 'video'
      ? [item.format?.toUpperCase(), item.seconds ? `${Math.round(item.seconds)}s` : null, item.size ? `${(item.size / 1048576).toFixed(1)} MB` : null]
      : [item.width && item.height ? `${item.width}×${item.height}` : null, item.format?.toUpperCase()];
  const made = item.drawn?.template === 'video'
    ? [item.drawn.voice ? 'voiceover' : 'no voice', item.drawn.captions ? 'captions' : null, item.drawn.music ? 'music' : null].filter(Boolean).join(', ')
    : item.drawn
      ? 'drawn in your brand kit'
      : null;
  return (
    <div className="flex items-start gap-3">
      {item.kind === 'video' ? (
        item.format === 'mp4' ? (
          <video src={item.url} controls preload="metadata" playsInline className={cn('shrink-0 rounded-md border bg-black', tall ? 'h-44 w-auto' : 'h-28 w-auto max-w-[60%]')} />
        ) : (
          <span className="flex size-16 shrink-0 items-center justify-center rounded-md border bg-muted">
            <Film className="size-5 text-muted-foreground" />
          </span>
        )
      ) : (
        <a href={item.url} target="_blank" rel="noreferrer" className="shrink-0">
          <img src={item.url} alt={item.altText || ''} className={cn('rounded-md border object-cover', tall ? 'h-28 w-auto' : 'h-20 w-auto max-w-40')} loading="lazy" />
        </a>
      )}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <div className="font-medium">{humanize(item.type || (item.kind === 'video' ? 'video' : 'image'))}</div>
            <div className="text-xs text-muted-foreground">{facts.filter(Boolean).join(' · ')}</div>
          </div>
          {onRemove && (
            <Button size="icon" variant="ghost" className="size-7 shrink-0 text-muted-foreground hover:text-destructive" aria-label="Remove" needs="write" disabled={busy} onClick={onRemove}>
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
            </Button>
          )}
        </div>
        {made && <p className="text-xs text-muted-foreground">Made by the agent: {made}</p>}
        {item.drawn?.voiceSkipped && <p className="text-xs text-amber-700 [overflow-wrap:anywhere] dark:text-amber-400">No voice: {item.drawn.voiceSkipped}.</p>}
        {item.altText && <p className="line-clamp-2 text-xs text-muted-foreground">Alt text: {item.altText}</p>}
        <a href={item.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
          Open <ExternalLink className="size-3" />
        </a>
      </div>
    </div>
  );
}

/** Upload from the computer (with progress) or attach a public link, in one row. */
function AttachControls({ label, busy, progress, url, onUrl, onAttach, onUpload }) {
  const blocked = useBlockedReason('write');
  const uploading = busy && progress !== null;
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap gap-2">
        <label
          title={blocked ?? undefined}
          className={cn(
            'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border bg-background px-2.5 text-[13px] font-medium',
            blocked || busy ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-muted',
          )}
        >
          {uploading ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
          {uploading ? `Uploading ${Math.round(progress * 100)}%` : 'Upload'}
          <input
            type="file"
            aria-label={`Upload ${label}`}
            accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm"
            className="sr-only"
            disabled={Boolean(blocked) || busy}
            onChange={(event) => {
              onUpload(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
        </label>
        <div className="flex min-w-0 flex-1 basis-full gap-2 sm:basis-64">
          <Input aria-label={`Link for ${label}`} placeholder="or paste a public link (JPEG, PNG, MP4…)" value={url} onChange={(event) => onUrl(event.target.value)} className="h-8 min-w-0 text-[13px]" />
          <Button size="sm" variant="outline" needs="write" disabled={busy || !url.trim()} onClick={onAttach}>
            {busy && !uploading ? <Loader2 className="animate-spin" /> : <ImagePlus />} Attach
          </Button>
        </div>
      </div>
      {uploading && (
        <div className="h-1 overflow-hidden rounded bg-muted">
          <div className="h-full bg-primary transition-[width]" style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      )}
    </div>
  );
}

const DECISION_TONE = { approved: 'success', rejected: 'danger', withdrawn: 'warning' };
const ATTEMPT_LABEL = { schedule: 'Scheduled', publish: 'Published', cancel: 'Cancelled', status: 'Status check', manual: 'Marked as posted', removed: 'Taken down' };

/** Who decided what, on which version, and every call made to publish it. */
export function PublishingHistory({ view }) {
  const { approvals = [], attempts = [] } = view;
  if (!approvals.length && !attempts.length) {
    return <p className="text-sm text-muted-foreground">No approval decisions or publishing attempts yet.</p>;
  }
  return (
    <div className="space-y-4">
      {approvals.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Decisions</div>
          <ul className="space-y-1.5">
            {approvals.map((entry) => (
              <li key={entry.id} className="rounded-md border px-3 py-2 text-[13px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StateDot tone={DECISION_TONE[entry.decision] ?? 'neutral'}>
                    <span className="font-medium">{humanize(entry.decision)}</span>
                  </StateDot>
                  <span className="text-xs text-muted-foreground">
                    {entry.actorName} · version {entry.version} · {timeAgo(entry.createdAt)}
                  </span>
                </div>
                {entry.note && <p className="mt-1 text-muted-foreground">“{entry.note}”</p>}
                <p className="mt-1 truncate font-mono text-[10px] text-muted-foreground/70" title={entry.contentHash}>
                  content {entry.contentHash.slice(0, 16)}…
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
      {attempts.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Publishing attempts</div>
          <ul className="space-y-1.5">
            {attempts.map((attempt) => (
              <li key={attempt.id} className="rounded-md border px-3 py-2 text-[13px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <StateDot tone={attempt.action === 'removed' ? 'warning' : attempt.result === 'ok' ? 'success' : 'danger'}>
                    <span className="font-medium">
                      {ATTEMPT_LABEL[attempt.action] ?? attempt.action}
                      {attempt.result === 'ok' ? '' : ' failed'}
                    </span>
                  </StateDot>
                  <span className="text-xs text-muted-foreground">
                    {attempt.connector} · {attempt.actorName ?? 'system'} · {timeAgo(attempt.createdAt)}
                  </span>
                </div>
                {attempt.error && <p className={cn('mt-1 [overflow-wrap:anywhere]', attempt.action === 'removed' ? 'text-amber-700 dark:text-amber-400' : 'text-red-600 dark:text-red-400')}>{attempt.error}</p>}
                {/* It went out, but a step after it did not (a YouTube thumbnail the channel may not set) */}
                {attempt.response?.warning && <p className="mt-1 text-amber-700 dark:text-amber-400">{attempt.response.warning}</p>}
                {attempt.retryable && attempt.result === 'error' && <p className="text-xs text-muted-foreground">A passing failure: the publishing task retries it, up to three times.</p>}
                {attempt.externalUrl && (
                  <a href={attempt.externalUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                    {attempt.externalUrl} <ExternalLink className="size-3" />
                  </a>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
