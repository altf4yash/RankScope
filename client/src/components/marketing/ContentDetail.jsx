import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, ChevronDown, Copy, ExternalLink, Loader2, Plus, Repeat2, RotateCcw, Save, Trash2, Wand2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { StateDot, scoreTone } from '@/components/shell';
import { api } from '@/lib/api';
import { timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { humanize } from './fields';
import { formatName } from './FormatPicker';
import { PlatformBadge } from './PlanCalendar';
import { LOCKED_STATUSES, MediaList, PublishingHistory, ReachSection, scriptSlotShown, WorkflowPanel } from './PublishPanel';
import { VisualsPanel } from './VisualsPanel';
import { DesignOptions } from './DesignOptions';
import { VideoOptions } from './VideoOptions';
import { ManualMaker } from './ManualMaker';
import { PlatformPreview, previewKind } from './PlatformPreview';
import { hasVideoScript, VideoMaker } from './VideoMaker';
import { confirmAction } from '@/components/confirm';

/**
 * One content item: preview, edit, the AI review, and its history.
 *
 * The editor is built from the platform spec's field list, so a LinkedIn post, an Instagram carousel,
 * a Reel script and a landing page are all edited by the same component — the same principle as the
 * engine on the server. Saving creates a new version and re-runs the AI review.
 */

export const CONTENT_STATUS = {
  generating: { label: 'Writing…', tone: 'info' },
  draft: { label: 'Needs changes', tone: 'warning' },
  pending_approval: { label: 'Pending approval', tone: 'info' },
  failed: { label: 'Writing failed', tone: 'danger' },
  approved: { label: 'Approved', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
  scheduled: { label: 'Scheduled', tone: 'info' },
  publishing: { label: 'Publishing…', tone: 'info' },
  published: { label: 'Published', tone: 'success' },
  publish_failed: { label: 'Publishing failed', tone: 'danger' },
};

/** Sub-fields of the repeated-item kinds, in the order a person reads them. */
const ITEM_KEYS = {
  slides: ['heading', 'body'],
  scenes: ['seconds', 'visual', 'voiceover', 'onScreenText'],
  chapters: ['time', 'heading', 'script', 'broll'],
  frames: ['text', 'visual'],
  sections: ['heading', 'directAnswer', 'body'],
  faq: ['question', 'answer'],
};
const LONG_KEYS = new Set(['body', 'script', 'voiceover', 'visual', 'answer', 'directAnswer']);

function ItemListEditor({ kind, value = [], onChange }) {
  // Only the keys this piece actually has (a LinkedIn article's sections have no direct answer)
  const present = new Set(value.flatMap((item) => Object.keys(item ?? {})));
  const keys = ITEM_KEYS[kind].filter((key) => !value.length || present.has(key));
  const update = (index, key, next) => onChange(value.map((item, i) => (i === index ? { ...item, [key]: key === 'seconds' ? Number(next) || 0 : next } : item)));

  return (
    <div className="space-y-2">
      {value.map((item, index) => (
        <div key={index} className="space-y-1.5 rounded-md border p-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              {humanize(kind.replace(/s$/, ''))} {index + 1}
            </span>
            <Button type="button" size="icon" variant="ghost" className="size-6 text-muted-foreground hover:text-destructive" aria-label="Remove" onClick={() => onChange(value.filter((_entry, i) => i !== index))}>
              <X className="size-3.5" />
            </Button>
          </div>
          {keys.map((key) =>
            LONG_KEYS.has(key) ? (
              <Textarea key={key} aria-label={humanize(key)} placeholder={humanize(key)} rows={2} value={item?.[key] ?? ''} onChange={(event) => update(index, key, event.target.value)} />
            ) : (
              <Input key={key} aria-label={humanize(key)} placeholder={humanize(key)} type={key === 'seconds' ? 'number' : 'text'} value={item?.[key] ?? ''} onChange={(event) => update(index, key, event.target.value)} />
            ),
          )}
        </div>
      ))}
      <Button type="button" size="sm" variant="outline" onClick={() => onChange([...value, Object.fromEntries(ITEM_KEYS[kind].map((key) => [key, key === 'seconds' ? 3 : '']))])}>
        <Plus className="size-3.5" /> Add {kind.replace(/s$/, '')}
      </Button>
    </div>
  );
}

/** One field of the spec, edited in the control its kind needs. */
function FieldEditor({ field, value, onChange }) {
  const id = `field-${field.key}`;
  let control;
  if (ITEM_KEYS[field.kind]) control = <ItemListEditor kind={field.kind} value={value ?? []} onChange={onChange} />;
  else if (field.kind === 'textarea') control = <Textarea id={id} rows={field.key === 'body' || field.key === 'caption' ? 6 : 3} value={value ?? ''} onChange={(event) => onChange(event.target.value)} />;
  else if (field.kind === 'list') {
    control = (
      <Textarea id={id} rows={3} value={(value ?? []).join('\n')} onChange={(event) => onChange(event.target.value.split('\n').map((line) => line.trim()).filter(Boolean))} />
    );
  } else if (field.kind === 'hashtags') {
    control = (
      <Input
        id={id}
        value={(value ?? []).map((tag) => `#${tag}`).join(' ')}
        onChange={(event) => onChange(event.target.value.split(/[\s,]+/).map((tag) => tag.replace(/^#+/, '')).filter(Boolean))}
      />
    );
  } else control = <Input id={id} value={value ?? ''} onChange={(event) => onChange(event.target.value)} />;

  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {field.label}
      </label>
      {control}
    </div>
  );
}

const MADE_WORDS = { video: 'the video', slides: 'the slides', story: 'the Story frames', card: 'the picture' };
const VIDEO_SLOT = /video|reel|short|clip|footage/i;
const PLATFORM_LABELS = { instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', youtube: 'YouTube', x: 'X', google_business: 'Google' };

/**
 * A piece's media: whether it is ready to publish, what the media agent did, the media itself, and the
 * tools to make it again (folded away once everything is there: the agent made it, a person approves it).
 */
function MediaSection({ content, draft, siteId, onChanged }) {
  const editable = !draft && !LOCKED_STATUSES.has(content.status) && content.status !== 'generating';
  const media = content.media ?? [];
  const video = hasVideoScript(content);
  // A script is one video, however many slots the writer described (older pieces have one per scene)
  const missing = media.filter((item, index) => !item.url && scriptSlotShown(content, item, index) && !(video && VIDEO_SLOT.test(item.type ?? ''))).length + (video && !media.some((item) => item.kind === 'video' && item.url) ? 1 : 0);
  const ready = media.length > 0 && missing === 0;
  const agent = content.mediaAgent;
  const working = agent?.status === 'working' && Date.now() - Date.parse(agent.at) < 45 * 60_000;
  const [tools, setTools] = useState(null);
  const [retrying, setRetrying] = useState(false);
  const showTools = tools ?? !ready;
  if (!media.length && !editable) return null;

  const retry = async () => {
    setRetrying(true);
    try {
      const { mediaAgent } = await api.retryAutoMedia(siteId, content.id);
      if (mediaAgent?.status === 'failed') toast.error(`Still could not make it: ${mediaAgent.note}`);
      else toast.success(mediaAgent?.status === 'working' ? 'Making it now' : 'Made');
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setRetrying(false);
    }
  };

  const what = MADE_WORDS[agent?.kind] ?? 'the media';
  let note = null;
  if (!ready && working) note = { tone: 'info', text: `The media agent is making ${what}…` };
  else if (!ready && agent?.status === 'working') note = { tone: 'warning', retry: true, text: `The media agent was interrupted making ${what}. It tries again within 15 minutes.` };
  else if (!ready && agent?.status === 'failed') note = { tone: 'danger', retry: true, text: `The media agent could not make ${what}: ${String(agent.note ?? '').replace(/\.$/, '')}. ${(agent.attempts ?? 1) < 3 ? 'It tries again within the hour.' : 'Make it below, or upload your own.'}` };
  else if (!ready && agent?.status === 'stopped') note = { tone: 'warning', retry: true, text: `Making ${what} was stopped. It is not made again on its own: try again or make it below when you are ready.` };
  else if (agent?.status === 'done' && agent.note && agent.kind !== 'video') note = { tone: 'warning', text: agent.note };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Media</div>
        {media.length > 0 &&
          (ready ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
              <Check className="size-3" /> Ready to publish
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">
              {working ? <Loader2 className="size-3 animate-spin" /> : null} {working ? 'Being made' : `${missing} still to make`}
            </span>
          ))}
      </div>
      {note && (
        <div
          className={cn(
            'flex flex-wrap items-start gap-x-3 gap-y-1.5 rounded-md px-2.5 py-1.5 text-xs',
            note.tone === 'info' && 'bg-primary/5 text-foreground',
            note.tone === 'warning' && 'bg-amber-500/10 text-amber-800 dark:text-amber-300',
            note.tone === 'danger' && 'bg-red-500/10 text-red-700 dark:text-red-300',
          )}
        >
          <p className="flex min-w-0 flex-1 basis-60 items-start gap-1.5 [overflow-wrap:anywhere]">
            {note.tone === 'info' ? <Loader2 className="mt-px size-3.5 shrink-0 animate-spin" /> : <AlertTriangle className="mt-px size-3.5 shrink-0" />}
            <span>{note.text}</span>
          </p>
          {note.retry && editable && (
            <Button size="sm" variant="outline" className="h-7 shrink-0 bg-background text-foreground" needs="write" disabled={retrying} onClick={retry}>
              {retrying ? <Loader2 className="animate-spin" /> : <RotateCcw />} Try again now
            </Button>
          )}
        </div>
      )}
      <MediaList siteId={siteId} content={content} onChanged={onChanged} allowAdd={!draft && showTools} />
      {!draft && <DesignOptions siteId={siteId} content={content} editable={editable} onChanged={onChanged} />}
      {!draft && <VideoOptions siteId={siteId} content={content} editable={editable} onChanged={onChanged} />}
      {editable && (
        <div className="space-y-2">
          {ready && (
            <Button size="sm" variant="ghost" className="h-8 text-muted-foreground" aria-expanded={showTools} onClick={() => setTools(!showTools)}>
              <Wand2 /> {showTools ? 'Hide the tools' : 'Change the media'} <ChevronDown className={cn('transition-transform', showTools && 'rotate-180')} />
            </Button>
          )}
          {showTools && (
            <>
              {video && <VideoMaker key={`video-${content.id}`} siteId={siteId} content={content} onChanged={onChanged} />}
              <VisualsPanel key={content.id} siteId={siteId} content={content} onChanged={onChanged} />
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** How the piece reads: as posted on its network (the default where there is one), or its full text and script. */
function Preview({ content, draft, siteId, onChanged, caption, identity }) {
  const network = !draft && previewKind(content);
  const [mode, setMode] = useState('posted');
  const posted = network && mode === 'posted';
  return (
    <div className="space-y-4">
      {draft && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-2 text-[13px]">
          <span>
            Written as an article in the content pipeline · <span className="text-muted-foreground">{draft.status}</span>
          </span>
          <Link to={`/pipeline/${siteId}/drafts/${draft.id}`} className="inline-flex items-center gap-1 text-primary hover:underline">
            Open the draft <ExternalLink className="size-3" />
          </Link>
        </div>
      )}
      {network && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-md border bg-muted/40 p-0.5 text-xs" role="radiogroup" aria-label="Preview">
            {[
              ['posted', `As posted on ${PLATFORM_LABELS[content.platform] ?? 'the network'}`],
              ['text', content.body?.scenes?.length || content.body?.chapters?.length ? 'Script and text' : 'Full text'],
            ].map(([id, label]) => (
              <button key={id} type="button" role="radio" aria-checked={mode === id} onClick={() => setMode(id)} className={cn('rounded px-2.5 py-1 font-medium', mode === id ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}>
                {label}
              </button>
            ))}
          </div>
          {posted && <span className="text-[11px] text-muted-foreground">A likeness: the real post may differ slightly</span>}
        </div>
      )}
      {posted ? (
        <PlatformPreview content={content} caption={caption} identity={identity} />
      ) : (
        <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap rounded-md border bg-card p-3 font-sans text-[13px] leading-relaxed">{content.text || '—'}</pre>
      )}
      <MediaSection content={content} draft={draft} siteId={siteId} onChanged={onChanged} />
      {content.brief && (
        <details className="group rounded-md bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          <summary className="flex cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
            <span className="shrink-0 text-[11px] font-medium uppercase tracking-wide">Written from</span>
            <span className="line-clamp-1 min-w-0 flex-1 [overflow-wrap:anywhere] group-open:hidden">{content.brief.angle || content.brief.opportunity?.title || ''}</span>
            <ChevronDown className="ml-auto size-3.5 shrink-0 transition-transform group-open:rotate-180" />
          </summary>
          <div className="space-y-1 pt-1.5">
            {content.brief.angle && <p className="text-[13px] text-foreground">{content.brief.angle}</p>}
            {content.brief.campaign && <p>Campaign: {content.brief.campaign.name}</p>}
            {content.brief.opportunity && <p>Evidence: {content.brief.opportunity.title} ({content.brief.opportunity.source})</p>}
            {content.brief.evidence?.length > 0 && <p>{content.brief.evidence.slice(0, 3).join(' · ')}</p>}
            {content.brief.instruction && <p>Last instruction: {content.brief.instruction}</p>}
          </div>
        </details>
      )}
    </div>
  );
}

function Review({ quality }) {
  if (!quality) return <p className="text-sm text-muted-foreground">Not reviewed yet.</p>;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-3">
        <span className={cn('text-2xl font-semibold tabular-nums', scoreTone(quality.score))}>{quality.score}</span>
        <span className="text-sm">{quality.passed ? 'Passes the AI review' : 'Does not pass: fix the items marked "fail"'}</span>
      </div>
      {quality.scores && (
        <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
          {Object.entries(quality.scores).map(([pillar, score]) => (
            <span key={pillar}>
              {pillar.toUpperCase()} <span className={cn('font-medium', scoreTone(score))}>{score ?? '—'}</span>
            </span>
          ))}
        </div>
      )}
      {quality.issues.length ? (
        <ul className="space-y-2">
          {quality.issues.map((issue, index) => (
            <li key={`${issue.id}-${index}`} className="rounded-md border p-2 text-[13px]">
              <StateDot tone={issue.severity === 'fail' ? 'danger' : 'warning'}>
                <span className="font-medium">{issue.severity}</span>
              </StateDot>{' '}
              {issue.message}
              <p className="text-xs text-muted-foreground">{issue.fix}</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No findings: compliance rules, platform limits and voice all pass.</p>
      )}
      <p className="text-xs text-muted-foreground">
        The review is rule-based, not a second AI: banned terms and claims, required disclaimers, platform limits, stock phrases,
        emoji policy and facts still to supply. Only a piece that passes can be approved.
      </p>
    </div>
  );
}

/**
 * Keyword density of the copy (the server's `keywords`, measured by the SEO audit's keyword engine): the focus keyword
 * when the piece has one, the most used words and repeated phrases, and notes when something reads as stuffed.
 */
function KeywordDensity({ keywords }) {
  if (!keywords?.wordCount) return null;
  const { focus, notes } = keywords;
  const list = (title, entries) =>
    entries.length > 0 && (
      <div className="min-w-0">
        <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{title}</div>
        <ul className="space-y-0.5 text-[13px]">
          {entries.map((entry) => (
            <li key={entry.term} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate">{entry.term}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {entry.count}× · {entry.density}%
              </span>
            </li>
          ))}
        </ul>
      </div>
    );
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-[13px] font-medium">Keyword density</h4>
        <span className="text-xs text-muted-foreground">{keywords.wordCount} words, hashtags left out</span>
      </div>
      {focus && (
        <p className="text-[13px]">
          Focus keyword <span className="font-medium">“{focus.term}”</span>: {focus.count}× · {focus.density}%{' '}
          <span className={focus.inOpening ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
            {focus.count ? (focus.inOpening ? '· in the opening' : '· not in the opening') : ''}
          </span>
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        {list('Most used words', keywords.keywords.slice(0, 6))}
        {list('Repeated phrases', keywords.phrases.slice(0, 6))}
      </div>
      {notes.length > 0 && (
        <ul className="space-y-1">
          {notes.map((note) => (
            <li key={note} className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {note}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function History({ siteId, contentId, versions }) {
  const [open, setOpen] = useState(null);
  const show = async (version) => {
    if (open?.id === version.id) return setOpen(null);
    try {
      setOpen(await api.contentVersion(siteId, contentId, version.id));
    } catch (err) {
      toast.error(err.message);
    }
  };
  return (
    <ul className="space-y-1.5">
      {versions.map((version) => (
        <li key={version.id}>
          <button type="button" onClick={() => show(version)} className="flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left text-[13px] hover:bg-muted/40">
            <span>
              Version {version.version} · <span className="text-muted-foreground">{version.reason}</span>
            </span>
            <span className="text-xs text-muted-foreground">
              {version.createdBy ? `${version.createdBy} · ` : ''}
              {timeAgo(version.createdAt)}
            </span>
          </button>
          {open?.id === version.id && <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-muted/40 p-3 font-sans text-xs">{open.text}</pre>}
        </li>
      ))}
    </ul>
  );
}

function Repurpose({ siteId, content, formats, onDone }) {
  const [targets, setTargets] = useState([]);
  const [busy, setBusy] = useState(false);
  const options = formats.filter((format) => !(format.platform === content.platform && format.format === content.format));
  const key = (format) => `${format.platform}/${format.format}`;
  const toggle = (format) => setTargets((current) => (current.includes(key(format)) ? current.filter((entry) => entry !== key(format)) : [...current, key(format)].slice(0, 5)));

  const run = async () => {
    setBusy(true);
    try {
      const result = await api.repurposeContent(siteId, {
        contentId: content.id,
        targets: targets.map((entry) => ({ platform: entry.split('/')[0], format: entry.split('/')[1] })),
      });
      toast.success(`Writing ${result.queued.length} repurposed piece(s); they appear in the list as they finish`);
      onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 rounded-md border bg-muted/20 p-3">
      <div className="text-[13px] font-medium">Repurpose for up to 5 formats. Facts and claims carry over; nothing new is added.</div>
      {/* One row per platform: twenty formats in one block was a wall of buttons */}
      <div className="space-y-2">
        {[...new Set(options.map((format) => format.platform))].map((platform) => (
          <div key={platform} className="flex flex-wrap items-center gap-1.5">
            {/* Its own line on a phone, beside its buttons on wider screens */}
            <span className="w-full shrink-0 text-[11px] font-medium uppercase tracking-wide text-muted-foreground sm:w-24">{humanize(platform)}</span>
            {options
              .filter((format) => format.platform === platform)
              .map((format) => (
                <button
                  key={key(format)}
                  type="button"
                  aria-pressed={targets.includes(key(format))}
                  onClick={() => toggle(format)}
                  className={cn(
                    'h-7 rounded-md border px-2 text-xs',
                    targets.includes(key(format)) ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted/60',
                  )}
                >
                  {formatName(format)}
                </button>
              ))}
          </div>
        ))}
      </div>
      {targets.length > 0 && <p className="text-xs text-muted-foreground">{targets.length} of 5 chosen</p>}
      <Button size="sm" needs="write" disabled={busy || !targets.length} onClick={run}>
        {busy ? <Loader2 className="animate-spin" /> : <Repeat2 />} Repurpose
      </Button>
    </div>
  );
}

export function ContentDetailDialog({ siteId, contentId, formats, onClose, onChanged }) {
  const [view, setView] = useState(null);
  const [tab, setTab] = useState('preview');
  const [form, setForm] = useState(null);
  const [instruction, setInstruction] = useState('');
  const [panel, setPanel] = useState(null); // 'regenerate' | 'repurpose'
  const panelRef = useRef(null);

  // The Regenerate and Repurpose panels open at the top of the piece (the user, 2026-10-26: at the bottom of a long
  // dialog they were out of sight), so the dialog scrolls up to them
  useEffect(() => {
    if (!panel) return undefined;
    const frame = requestAnimationFrame(() => panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    return () => cancelAnimationFrame(frame);
  }, [panel]);
  const [busy, setBusy] = useState(null);

  // The dialog stays open while another piece is opened in it: nothing of the last piece carries over (found
  // 2026-10-26: the Rewrite box and its typed instruction showed on the next piece)
  useEffect(() => {
    setView(null);
    setPanel(null);
    setInstruction('');
    setTab('preview');
  }, [contentId]);

  const load = useCallback(async () => {
    try {
      const data = await api.contentPiece(siteId, contentId);
      setView(data);
      setForm(data.content.body ?? {});
    } catch (err) {
      toast.error(err.message);
    }
  }, [siteId, contentId]);

  useEffect(() => {
    if (contentId) load();
  }, [contentId, load]);

  // Poll while it is being written
  useEffect(() => {
    if (view?.content.status !== 'generating') return undefined;
    const timer = setInterval(load, 4000);
    return () => clearInterval(timer);
  }, [view?.content.status, load]);

  const act = async (name, work, success) => {
    setBusy(name);
    try {
      await work();
      if (success) toast.success(success);
      await load();
      onChanged();
      return true;
    } catch (err) {
      toast.error(err.message);
      return false;
    } finally {
      setBusy(null);
    }
  };

  const content = view?.content;
  const spec = view?.spec;
  const editable = spec?.route === 'social' && content?.status !== 'generating' && !LOCKED_STATUSES.has(content?.status);
  const locked = LOCKED_STATUSES.has(content?.status);
  const refresh = () => {
    load();
    onChanged();
  };

  return (
    <Dialog open={Boolean(contentId)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-3xl">
        {!view ? (
          <>
            <DialogHeader>
              <DialogTitle>Loading…</DialogTitle>
              <DialogDescription>Fetching the piece.</DialogDescription>
            </DialogHeader>
            <Skeleton className="h-64" />
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="leading-snug">{content.title}</DialogTitle>
              <DialogDescription asChild>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <PlatformBadge platform={content.platform} />
                  <span>{spec?.label}</span>
                  <StateDot tone={CONTENT_STATUS[content.status]?.tone ?? 'neutral'}>{CONTENT_STATUS[content.status]?.label ?? content.status}</StateDot>
                  {content.scheduledDate && <span>· {content.scheduledDate} {content.scheduledTime ?? ''}</span>}
                  <span>· v{content.version}</span>
                  {content.costUsd != null && <span>· ${content.costUsd.toFixed(3)}</span>}
                </div>
              </DialogDescription>
            </DialogHeader>

            {content.status === 'generating' ? (
              <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> Writing this piece. It takes 10–40 seconds; this updates on its own.
              </div>
            ) : (
              <>
                {/* Regenerate / Repurpose: opened from the footer, shown here at the top */}
                <div ref={panelRef} className="scroll-mt-2 empty:hidden">
                  {panel === 'regenerate' && (
                    <div className="space-y-2 rounded-md border bg-muted/20 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="regen-instruction" className="text-[13px] font-medium">
                          Rewrite it. Optionally say how:
                        </label>
                        <Button size="icon-sm" variant="ghost" className="text-muted-foreground" aria-label="Close" onClick={() => setPanel(null)}>
                          <X />
                        </Button>
                      </div>
                      <Input id="regen-instruction" autoFocus value={instruction} onChange={(event) => setInstruction(event.target.value)} placeholder="Shorter, and lead with the waiting-period question" />
                      <Button
                        size="sm"
                        needs="write"
                        disabled={Boolean(busy)}
                        onClick={() =>
                          act('regenerate', () => api.regenerateContentPiece(siteId, content.id, { instruction: instruction || null }), 'Rewriting; the previous version stays in History').then((done) => {
                            if (!done) return;
                            setPanel(null);
                            setInstruction('');
                          })
                        }
                      >
                        {busy === 'regenerate' ? <Loader2 className="animate-spin" /> : <RotateCcw />} Regenerate
                      </Button>
                    </div>
                  )}
                  {panel === 'repurpose' && (
                    <Repurpose
                      siteId={siteId}
                      content={content}
                      formats={formats.filter((format) => format.route === 'social')}
                      onDone={() => {
                        setPanel(null);
                        onChanged();
                      }}
                    />
                  )}
                </div>
                {/* A publishing failure is explained per destination in the panel below */}
                {content.error && !['publish_failed', 'published'].includes(content.status) && (
                  <p className="rounded-md bg-red-500/10 p-2 text-[13px] text-red-600 [overflow-wrap:anywhere] dark:text-red-400">{content.error}</p>
                )}
                <WorkflowPanel
                  siteId={siteId}
                  view={view}
                  onChanged={refresh}
                  onRemoved={() => {
                    onChanged();
                    onClose();
                  }}
                />
                {/* min-h: inside the dialog's grid, a row that clips its own overflow can be squeezed to
                    zero height when the content outgrows a phone screen, and the tabs vanish */}
                <div className="min-h-9 max-w-full shrink-0 overflow-x-auto overflow-y-hidden">
                  <Tabs value={tab} onValueChange={setTab}>
                    <TabsList className="h-8">
                      <TabsTrigger value="preview" className="text-[13px]">Preview</TabsTrigger>
                      {editable && <TabsTrigger value="edit" className="text-[13px]">Edit</TabsTrigger>}
                      {spec?.route === 'social' && <TabsTrigger value="manual" className="text-[13px]">Manual</TabsTrigger>}
                      <TabsTrigger value="review" className="text-[13px]">
                        AI review {content.quality ? `(${content.quality.score})` : ''}
                      </TabsTrigger>
                      <TabsTrigger value="history" className="text-[13px]">History ({view.versions.length})</TabsTrigger>
                      <TabsTrigger value="publishing" className="text-[13px]">
                        Approval{view.approvals?.length || view.attempts?.length ? ` (${(view.approvals?.length ?? 0) + (view.attempts?.length ?? 0)})` : ''}
                      </TabsTrigger>
                    </TabsList>
                  </Tabs>
                </div>

                {tab === 'preview' && <Preview key={content.id} content={content} draft={view.draft} siteId={siteId} onChanged={refresh} caption={view.caption} identity={view.identity} />}
                {tab === 'edit' && editable && form && (
                  <div className="space-y-3">
                    {spec.fields.map((field) => (
                      <FieldEditor key={field.key} field={field} value={form[field.key]} onChange={(value) => setForm((current) => ({ ...current, [field.key]: value }))} />
                    ))}
                  </div>
                )}
                {tab === 'review' && (
                  <div className="space-y-3">
                    <Review quality={content.quality} />
                    <KeywordDensity keywords={view.keywords} />
                    <ReachSection reach={view.reach} last={content.quality?.reach} />
                  </div>
                )}
                {tab === 'manual' && spec?.route === 'social' && <ManualMaker key={content.id} siteId={siteId} content={content} editable={editable} onChanged={refresh} />}
                {tab === 'history' && <History siteId={siteId} contentId={content.id} versions={view.versions} />}
                {tab === 'publishing' && <PublishingHistory view={view} />}

                <DialogFooter className="sticky -bottom-5 -mx-5 -mb-5 flex-wrap border-t bg-background px-5 py-3">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground hover:text-destructive sm:mr-auto"
                    needs="write"
                    disabled={Boolean(busy) || content.status === 'scheduled' || content.status === 'publishing'}
                    title={content.status === 'scheduled' ? 'Unschedule it first' : undefined}
                    onClick={async () => {
                      const live = ['published', 'partially_published'].includes(content.status);
                      const ok = await confirmAction({
                        title: `Delete "${content.title}"?`,
                        description: live
                          ? 'It stays on the platform where it was posted (delete it there too if you want it gone); here its versions, approvals and numbers are removed. This cannot be undone.'
                          : 'Its versions, review and approvals are removed. This cannot be undone.',
                      });
                      if (ok) act('delete', () => api.removeContentPiece(siteId, content.id), 'Deleted').then((done) => done && onClose());
                    }}
                  >
                    <Trash2 /> Delete
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      navigator.clipboard
                        .writeText(content.text ?? '')
                        .then(() => toast.success('Copied'))
                        .catch(() => toast.error('Could not copy; select the text instead'))
                    }
                  >
                    <Copy /> Copy
                  </Button>
                  {spec?.route === 'social' && (
                    <Button size="sm" variant="outline" needs="write" onClick={() => setPanel(panel === 'repurpose' ? null : 'repurpose')}>
                      <Repeat2 /> Repurpose
                    </Button>
                  )}
                  {!locked && (
                    <Button size="sm" variant="outline" needs="write" onClick={() => setPanel(panel === 'regenerate' ? null : 'regenerate')}>
                      <RotateCcw /> Regenerate
                    </Button>
                  )}
                  {tab === 'edit' && editable && (
                    <Button size="sm" needs="write" disabled={Boolean(busy)} onClick={() => act('save', () => api.editContentPiece(siteId, content.id, { body: form }), 'Saved as a new version and re-reviewed')}>
                      {busy === 'save' ? <Loader2 className="animate-spin" /> : <Save />} Save
                    </Button>
                  )}
                </DialogFooter>
              </>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
