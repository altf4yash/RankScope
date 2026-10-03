import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, Check, ExternalLink, Film, ImagePlus, Loader2, RotateCcw, Send, Sparkles, Undo2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { StateDot, scoreTone } from '@/components/shell';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { humanize } from './fields';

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

/** Choose where and when, then schedule (or publish now, where the channel allows). */
function ScheduleForm({ siteId, content, onDone }) {
  const [destinations, setDestinations] = useState(null);
  const [channelId, setChannelId] = useState('');
  const [date, setDate] = useState(content.scheduledDate ?? '');
  const [time, setTime] = useState(content.scheduledTime ?? '');
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    api
      .contentDestinations(siteId, content.id)
      .then((data) => {
        setDestinations(data.destinations);
        // The first channel that can take it, else by hand
        const usable = data.destinations.find((entry) => entry.ok && entry.channelId);
        setChannelId(usable?.channelId ?? '');
      })
      .catch((err) => toast.error(err.message));
  }, [siteId, content.id]);

  const chosen = destinations?.find((entry) => (entry.channelId ?? '') === channelId);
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
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <select
          aria-label="Where to publish"
          value={channelId}
          onChange={(event) => setChannelId(event.target.value)}
          className="h-8 w-full min-w-0 rounded-md border border-input bg-background px-2 text-[13px]"
        >
          {destinations.map((entry) => (
            <option key={entry.channelId ?? 'manual'} value={entry.channelId ?? ''} disabled={!entry.ok}>
              {entry.channelId ? `${entry.name} · ${entry.network} via ${entry.connector}` : entry.name}
              {entry.ok ? '' : ' (not possible)'}
            </option>
          ))}
        </select>
        <input aria-label="Date" type="date" value={date} onChange={(event) => setDate(event.target.value)} className="h-8 rounded-md border border-input bg-background px-2 text-[13px]" />
        <input aria-label="Time" type="time" value={time} onChange={(event) => setTime(event.target.value)} className="h-8 rounded-md border border-input bg-background px-2 text-[13px]" />
      </div>
      {destinations.some((entry) => !entry.ok) && (
        <ul className="space-y-0.5 text-xs text-muted-foreground">
          {destinations
            .filter((entry) => !entry.ok)
            .map((entry) => (
              <li key={entry.channelId}>
                {entry.name}: {entry.reason}
              </li>
            ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        {!channelId
          ? 'It waits here until its time, then shows as due: copy it, post it yourself, and mark it posted.'
          : chosen?.holdsTime
            ? `This app keeps it and publishes it through ${chosen.connector} when it is due (checked every 15 minutes), in the brand's timezone.`
            : `${chosen?.connector ?? 'The service'} holds the post and publishes it at that time, in the brand's timezone.`}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={Boolean(busy) || !date || !time} onClick={() => run('schedule', () => api.scheduleContent(siteId, content.id, { channelId: channelId || null, date, time }), 'Scheduled')}>
          {busy === 'schedule' ? <Loader2 className="animate-spin" /> : <CalendarClock />} Schedule
        </Button>
        {channelId && chosen?.publishNow && (
          <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => run('now', () => api.publishContentNow(siteId, content.id, { channelId }), `Sent to ${chosen.connector}`)}>
            {busy === 'now' ? <Loader2 className="animate-spin" /> : <Send />} Publish now
          </Button>
        )}
      </div>
    </div>
  );
}

function PostedForm({ siteId, content, onDone }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await api.markContentPosted(siteId, content.id, { url: url || null });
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
      <Button size="sm" variant="outline" disabled={busy} onClick={submit}>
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
export function WorkflowPanel({ siteId, view, onChanged }) {
  const { content, channel } = view;
  const [note, setNote] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(null);
  const isArticle = view.spec?.route === 'draft';

  const run = async (name, work, success) => {
    setBusy(name);
    try {
      await work();
      if (success) toast.success(success);
      setRejecting(false);
      setNote('');
      onChanged();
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
  const where = channel ? `on ${channel.name}` : 'to post by hand';

  switch (content.status) {
    case 'pending_approval':
      return (
        <Box tone="info">
          <p>Passed the AI review and waits for a person. Approving it approves exactly this version{content.media?.some((item) => !item.url) ? ', with the images attached so far' : ''}.</p>
          {rejecting ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input autoFocus aria-label="Why it is rejected" placeholder="Why, so whoever picks it up knows what to change" value={note} onChange={(event) => setNote(event.target.value)} className="h-8 text-[13px]" />
              <Button size="sm" variant="destructive" disabled={Boolean(busy) || !note.trim()} onClick={() => run('reject', () => api.rejectContent(siteId, content.id, { note }), 'Rejected')}>
                {busy === 'reject' ? <Loader2 className="animate-spin" /> : <X />} Reject
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setRejecting(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={Boolean(busy)} onClick={() => run('approve', () => api.approveContent(siteId, content.id, { expectedHash: view.hash }), 'Approved')}>
                {busy === 'approve' ? <Loader2 className="animate-spin" /> : <Check />} Approve
              </Button>
              <Button size="sm" variant="outline" onClick={() => setRejecting(true)}>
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
    case 'approved':
      return (
        <Box tone="success">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Approved{approver ? ` by ${approver}` : ''}
              {content.reviewNote ? ` — “${content.reviewNote}”` : ''}. Schedule it:
            </span>
            <Button size="sm" variant="ghost" className="h-7 text-muted-foreground" disabled={Boolean(busy)} onClick={() => run('withdraw', () => api.withdrawApproval(siteId, content.id), 'Approval withdrawn')}>
              <Undo2 className="size-3.5" /> Withdraw approval
            </Button>
          </div>
          <ScheduleForm siteId={siteId} content={content} onDone={onChanged} />
        </Box>
      );
    case 'scheduled': {
      const due = !content.channelId && content.publishAt && new Date(content.publishAt) <= new Date();
      return (
        <Box tone={due ? 'warning' : 'info'}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {due ? 'Due to post now' : 'Scheduled'} for {localWhen(content)} · {where}
              {approver ? ` · approved by ${approver}` : ''}
            </span>
            <Button size="sm" variant="ghost" className="h-7 text-muted-foreground" disabled={Boolean(busy)} onClick={() => run('unschedule', () => api.unscheduleContent(siteId, content.id), 'Unscheduled; it stays approved')}>
              {busy === 'unschedule' ? <Loader2 className="animate-spin" /> : <Undo2 className="size-3.5" />} Unschedule
            </Button>
          </div>
          {!content.channelId && (
            <>
              <p className="text-xs text-muted-foreground">Copy the text (below), post it with its images, then record it here.</p>
              <PostedForm siteId={siteId} content={content} onDone={onChanged} />
            </>
          )}
        </Box>
      );
    }
    case 'publishing':
      return (
        <Box tone="info">
          <span className="inline-flex items-center gap-1.5">
            <Loader2 className="size-3.5 animate-spin" /> Sent to {channel?.name ?? 'the service'}; waiting for it to confirm the post is live. The status check runs every 15 minutes.
          </span>
        </Box>
      );
    case 'publish_failed':
      return (
        <Box tone="danger">
          <p className="text-red-700 dark:text-red-400">{content.error ?? 'Publishing failed.'}</p>
          <div className="flex flex-wrap gap-2">
            {content.channelId && (
              <Button size="sm" disabled={Boolean(busy)} onClick={() => run('retry', () => api.retryContent(siteId, content.id), 'Trying again')}>
                {busy === 'retry' ? <Loader2 className="animate-spin" /> : <RotateCcw />} Retry
              </Button>
            )}
            <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => run('unschedule', () => api.unscheduleContent(siteId, content.id), 'Back to approved')}>
              <Undo2 /> Back to approved
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Or, if it did go out (or you posted it yourself):</p>
          <PostedForm siteId={siteId} content={content} onDone={onChanged} />
        </Box>
      );
    case 'published':
      return (
        <Box tone="success">
          Published{content.publishedAt ? ` ${timeAgo(content.publishedAt)}` : ''}
          {channel ? ` on ${channel.name}` : ''}
          {content.publishedUrl && (
            <>
              {' · '}
              <a href={content.publishedUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                view the post <ExternalLink className="size-3" />
              </a>
            </>
          )}
        </Box>
      );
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

/** The media a piece needs, with the real image attached (or a field to attach one). */
export function MediaList({ siteId, content, onChanged }) {
  const editable = !LOCKED_STATUSES.has(content.status) && content.status !== 'generating';
  const [urls, setUrls] = useState({});
  const [busy, setBusy] = useState(null);

  const attach = async (index, url) => {
    setBusy(index);
    try {
      await api.attachContentImage(siteId, content.id, index, url);
      toast.success(url ? 'Attached' : 'Removed');
      setUrls((current) => ({ ...current, [index]: '' }));
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <ul className="space-y-1.5">
      {content.media.map((item, index) => (
        <li key={index} className="space-y-1.5 rounded-md bg-muted/40 p-2 text-[13px]">
          <div>
            <span className="font-medium">{humanize(item.type)}</span> <span className="text-muted-foreground">· {item.aspectRatio}</span>
            <p>{item.description}</p>
            {item.altText && <p className="text-xs text-muted-foreground">Alt text: {item.altText}</p>}
          </div>
          {item.url ? (
            <div className="flex items-center gap-2">
              {item.kind === 'video' ? (
                <span className="flex size-14 shrink-0 items-center justify-center rounded border bg-muted">
                  <Film className="size-5 text-muted-foreground" />
                </span>
              ) : (
                <img src={item.url} alt={item.altText || ''} className="size-14 shrink-0 rounded border object-cover" loading="lazy" />
              )}
              <div className="min-w-0 flex-1 text-xs text-muted-foreground">
                <a href={item.url} target="_blank" rel="noreferrer" className="block truncate hover:underline">
                  {item.name ?? item.url}
                </a>
                <div>
                  {item.kind === 'video'
                    ? `video · ${item.format}${item.size ? ` · ${(item.size / 1048576).toFixed(1)} MB` : ''}`
                    : `${item.width}×${item.height} ${item.format}`}
                </div>
              </div>
              {editable && (
                <Button size="sm" variant="ghost" className="h-7 text-muted-foreground" disabled={busy === index} onClick={() => attach(index, null)}>
                  Remove
                </Button>
              )}
            </div>
          ) : (
            editable && (
              <div className="flex gap-2">
                <Input
                  aria-label={`Image URL for ${humanize(item.type)} ${index + 1}`}
                  placeholder="Public link to the image or video (JPEG, PNG, MP4…)"
                  value={urls[index] ?? ''}
                  onChange={(event) => setUrls((current) => ({ ...current, [index]: event.target.value }))}
                  className="h-8 min-w-0 text-[13px]"
                />
                <Button size="sm" variant="outline" disabled={busy === index || !urls[index]?.trim()} onClick={() => attach(index, urls[index].trim())}>
                  {busy === index ? <Loader2 className="animate-spin" /> : <ImagePlus />} Attach
                </Button>
              </div>
            )
          )}
        </li>
      ))}
    </ul>
  );
}

const DECISION_TONE = { approved: 'success', rejected: 'danger', withdrawn: 'warning' };
const ATTEMPT_LABEL = { schedule: 'Scheduled', publish: 'Published', cancel: 'Cancelled', status: 'Status check', manual: 'Marked as posted' };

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
                  <StateDot tone={attempt.result === 'ok' ? 'success' : 'danger'}>
                    <span className="font-medium">
                      {ATTEMPT_LABEL[attempt.action] ?? attempt.action}
                      {attempt.result === 'ok' ? '' : ' failed'}
                    </span>
                  </StateDot>
                  <span className="text-xs text-muted-foreground">
                    {attempt.connector} · {attempt.actorName ?? 'system'} · {timeAgo(attempt.createdAt)}
                  </span>
                </div>
                {attempt.error && <p className="mt-1 text-red-600 dark:text-red-400">{attempt.error}</p>}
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
