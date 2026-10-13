import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowUp, Check, ExternalLink, Globe, Loader2, Trash2, Wand2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { dataChanged, useAssistant } from '@/lib/assistant';
import { useBlockedReason } from '@/lib/auth';
import { getSocket } from '@/lib/socket';
import { cn } from '@/lib/utils';
import { confirmAction } from '@/components/confirm';
import { Markdown, wordCount } from './Markdown';
import { useAssistantName } from '@/hooks/useAssistantName';
import { AssistantMark } from './AssistantMark';

/**
 * The AI assistant (M11): a button on every screen, a chat that knows what the app knows and can search the
 * web. Answers can carry ready values for the fields on the screen (Apply puts them in the form), questions
 * for facts only the business has (answer, and it is saved as a verified fact), actions to confirm, and
 * links. Opening it costs nothing: it starts with what needs the person, read without AI.
 */

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const LAST_SITE = 'rankscope:assistant-site';

/** Questions to start with, by screen. */
const STARTERS = [
  [/\/marketing(\/[^/]+)?(\/brand)?\/?$/, ['Fill in the empty brand fields for me', 'What should my positioning say?', 'Which facts are missing, and why do they matter?']],
  [/\/tools/, ['Which tool should I run first, and why?', 'Fill this tool in for me', 'What did the last run find?']],
  [/\/search/, ['Which searches are closest to page one?', 'Why did clicks change this month?', 'Which page should I improve first?']],
  [/\/visibility/, ['Why do AI answers cite competitors instead of us?', 'Which question is easiest to win?']],
  [/\/competitors/, ['What are competitors doing that we are not?', 'Which gap should we close first?']],
  [/\/offpage/, ['How do I get more links from strong sites?', 'Which lost link matters most?']],
  [/\/plan/, ['What should we post next week?', 'Suggest a post idea for this season', 'Fill in this idea for me']],
  [/\/sites/, ['Fill in the empty site details for me', 'Who are our real competitors?', 'Which categories should we track?']],
  [/\/content/, ['Which drafts need my approval?', 'Is anything waiting too long?']],
  [/\/seo|\/aeo-geo|\/crawls/, ['What are the three most important fixes?', 'Explain our GEO score simply']],
  [/./, ['What needs my attention this week?', 'How is the site doing in Google?', 'What should I do next to grow?']],
];

function siteFromPath(pathname) {
  const match = pathname.match(UUID);
  return match && !/\/(crawls|pipeline\/[^/]+\/drafts)\//.test(pathname) ? match[0] : null;
}

/** A field's name without the instructions in brackets that only the model needs. */
const shortLabel = (label) => String(label ?? '').replace(/\s*\(.*$/s, '');
/** A "goal | metric | target" list as people read it: the parts with dots, empty ones left out (older answers). */
const readable = (value) =>
  String(value ?? '')
    .split('\n')
    .map((line) => (line.includes('|') ? line.split('|').map((part) => part.trim()).filter(Boolean).join(' · ') : line))
    .join('\n');
const squashed = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const titled = (text) => String(text ?? '').replace(/_/g, ' ').replace(/^./, (letter) => letter.toUpperCase());

/** One column value of a suggested row, as a small tag: a choice tinted, a priority by weight, a missing target asked for. */
function RowTag({ column, value }) {
  if (column.kind === 'fact') {
    return value ? (
      <span className="rounded-full bg-muted px-2 py-0.5 text-[11px]">
        <span className="text-muted-foreground">{titled(column.name)}</span> {value}
      </span>
    ) : (
      <span className="rounded-full border border-dashed px-2 py-0.5 text-[11px] text-muted-foreground">{titled(column.name)}: yours to set</span>
    );
  }
  if (!value) return null;
  const tone = /^(high|urgent)$/i.test(value)
    ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
    : /^low$/i.test(value)
      ? 'bg-muted text-muted-foreground'
      : 'bg-primary/10 text-primary';
  return (
    <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium', tone)}>
      <span className="font-normal opacity-70">{titled(column.name)}</span> {titled(value)}
    </span>
  );
}

/** A suggestion's value: rows laid out one per line with their tags, or the text as it will go in. */
function FillValue({ fill }) {
  if (fill.table?.rows?.length) {
    return (
      <ol className="space-y-1.5">
        {fill.table.rows.map((row, index) => (
          <li key={index} className="rounded-md border bg-background px-2.5 py-2">
            <p className="text-[13px] leading-snug [overflow-wrap:anywhere]">{row[0]}</p>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {fill.table.columns.slice(1).map((column, columnIndex) => (
                <RowTag key={column.name} column={column} value={row[columnIndex + 1]} />
              ))}
            </div>
          </li>
        ))}
      </ol>
    );
  }
  return <p className="whitespace-pre-wrap rounded-md border bg-background px-2.5 py-2 text-[13px] leading-snug [overflow-wrap:anywhere]">{readable(fill.value)}</p>;
}

/**
 * Ready values for the fields on the screen. Each can be applied into the form, or applied and saved
 * with the screen's own save (its checks and its message), and says where it stands: Applied while the
 * form has it unsaved, Saved once the screen holds it. The state is read from the form itself, so it is
 * still right after the panel is closed and opened again.
 */
function FillCard({ message }) {
  const assistant = useAssistant();
  const [local, setLocal] = useState({});
  const fills = message.data.fills;
  const mark = (ids, status) => setLocal((current) => ({ ...current, ...Object.fromEntries(ids.map((id) => [id, status])) }));

  const statusOf = (fill) => {
    const field = assistant?.fieldState(fill.id);
    const holds = field && squashed(field.value) === squashed(fill.value);
    if (local[fill.id] === 'saving') return 'saving';
    if (local[fill.id] === 'saved' || (holds && field.canSave && !field.dirty)) return 'saved';
    if (local[fill.id] === 'applied' || holds) return 'applied';
    return field ? 'ready' : 'away';
  };
  const canSave = (fill) => Boolean(assistant?.fieldState(fill.id)?.canSave);

  const apply = (list) => {
    const done = list.filter((fill) => assistant?.apply(fill.id, fill.value));
    if (done.length < list.length) toast.error('Part of this is not on the screen any more. Open the screen it belongs to and ask again.');
    mark(
      done.map((fill) => fill.id),
      'applied',
    );
    return done;
  };
  const save = async (list, { applyFirst }) => {
    const done = applyFirst ? apply(list) : list;
    if (!done.length) return;
    const ids = done.map((fill) => fill.id);
    mark(ids, 'saving');
    const ok = await assistant.save(ids);
    mark(ids, ok ? 'saved' : 'applied');
  };

  const pending = fills.filter((fill) => !['saved', 'saving', 'away'].includes(statusOf(fill)));
  const anySave = fills.some(canSave);
  return (
    <div className="space-y-2.5 rounded-xl border bg-muted/30 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Suggested for this screen</span>
        {fills.length > 1 && pending.length > 0 && (
          <div className="flex gap-1.5">
            <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => apply(pending)}>
              Apply all
            </Button>
            {pending.some(canSave) && (
              <Button size="sm" needs="write" className="h-6 px-2 text-[11px]" onClick={() => save(pending.filter(canSave), { applyFirst: true })}>
                Apply all & save
              </Button>
            )}
          </div>
        )}
      </div>
      {fills.map((fill) => {
        const status = statusOf(fill);
        return (
          <div key={fill.id} className="space-y-1.5">
            <div className="flex min-h-6 flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] font-semibold">{shortLabel(fill.label)}</span>
              <div className="flex items-center gap-1.5">
                {status === 'ready' && (
                  <>
                    <Button size="sm" variant={canSave(fill) ? 'outline' : 'default'} className="h-6 px-2 text-[11px]" onClick={() => apply([fill])}>
                      Apply
                    </Button>
                    {canSave(fill) && (
                      <Button size="sm" needs="write" className="h-6 px-2 text-[11px]" onClick={() => save([fill], { applyFirst: true })}>
                        Apply & save
                      </Button>
                    )}
                  </>
                )}
                {status === 'applied' && (
                  <>
                    <span className="flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                      <Check className="size-3" /> Applied{canSave(fill) ? ', not saved' : ''}
                    </span>
                    {canSave(fill) && (
                      <Button size="sm" needs="write" className="h-6 px-2 text-[11px]" onClick={() => save([fill], { applyFirst: false })}>
                        Save
                      </Button>
                    )}
                  </>
                )}
                {status === 'saving' && (
                  <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Loader2 className="size-3 animate-spin" /> Saving…
                  </span>
                )}
                {status === 'saved' && (
                  <span className="flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400">
                    <Check className="size-3" /> Saved
                  </span>
                )}
                {status === 'away' && <span className="text-[11px] text-muted-foreground">Open its screen to apply</span>}
              </div>
            </div>
            <FillValue fill={fill} />
            {fill.why && <p className="text-[11px] leading-snug text-muted-foreground">{fill.why}</p>}
          </div>
        );
      })}
      {!anySave && <p className="text-[11px] text-muted-foreground">Applied values go into the form; press its Save when you are happy.</p>}
    </div>
  );
}

function QuestionCard({ question, siteId, messageId, index, done = null }) {
  // A fact found on the website arrives filled in, with its page: the person checks it and confirms
  const found = Boolean(question.value);
  const [value, setValue] = useState(question.value ?? '');
  // Answered before (the server keeps it on the message): shown as saved, never asked again
  const [saved, setSaved] = useState(done ? done.value || true : false);
  const [busy, setBusy] = useState(false);
  const blocked = useBlockedReason('write');
  const save = async () => {
    setBusy(true);
    try {
      const result = await api.assistantAct(siteId, 'save_fact', { label: question.factLabel || question.question, value, ...(question.factKey ? { key: question.factKey } : {}) }, { messageId, ref: `question:${index}` });
      toast.success(result.message);
      setSaved(value);
      dataChanged('brand');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-1.5 rounded-lg border border-amber-500/40 bg-amber-500/5 p-2.5">
      <p className="text-[13px] font-medium">{question.question}</p>
      {question.example && <p className="text-xs text-muted-foreground">For example: {question.example}</p>}
      {found && /^https?:\/\//.test(question.source ?? '') && !saved && (
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
          Found on{' '}
          <a href={question.source} target="_blank" rel="noreferrer" className="underline underline-offset-2">
            {question.source.replace(/^https?:\/\/(www\.)?/, '')}
          </a>
          . Check it, correct it if needed, and confirm.
        </p>
      )}
      {saved ? (
        <p className="flex items-start gap-1 text-xs text-emerald-700 dark:text-emerald-400 [overflow-wrap:anywhere]">
          <Check className="mt-px size-3.5 shrink-0" />
          <span>
            Saved{typeof saved === 'string' ? ` “${saved}”` : ''} to Brand → Facts as “{question.factLabel}”, verified by you.
          </span>
        </p>
      ) : (
        <div className="flex gap-1.5">
          <input value={value} onChange={(event) => setValue(event.target.value)} placeholder="Your answer" className="h-7 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-[13px]" />
          <Button size="sm" className="h-7" disabled={busy || !value.trim() || Boolean(blocked)} title={blocked ?? 'Saved as a verified fact: every agent uses it from now on'} onClick={save}>
            {busy ? <Loader2 className="animate-spin" /> : null} {found ? 'Confirm' : 'Save'}
          </Button>
        </div>
      )}
    </div>
  );
}

/** The Brand form's own names for what a brand fill adds. */
const FILL_LABELS = {
  summary: 'What the business does',
  positioning: 'Why customers choose it',
  tone: 'Tone',
  traits: 'Personality',
  do: 'Always',
  dont: 'Never',
  preferredTerms: 'Preferred terms',
  bannedTerms: 'Banned words',
  emoji: 'Emoji',
  languages: 'Languages',
  market: 'Market',
  timezone: 'Time zone',
  platforms: 'Platforms',
  formats: 'Formats',
  postsPerWeek: 'Posts per week',
  ctas: 'Calls to action',
  hashtags: 'Hashtags',
  topicsToPrioritize: 'Priority topics',
  topicsToAvoid: 'Topics to avoid',
  regulator: 'Regulator',
  disclaimers: 'Disclaimers',
  bannedClaims: 'Claims to avoid',
};

/** Every value a brand fill will add, for the person to read before Apply. Collapsed until opened. */
function BrandFillReview({ params = {} }) {
  const rows = [];
  for (const field of ['summary', 'positioning']) if (params[field]) rows.push([FILL_LABELS[field], params[field]]);
  for (const section of ['voice', 'contentPreferences', 'compliance']) {
    for (const [key, value] of Object.entries(params[section] ?? {})) rows.push([FILL_LABELS[key] ?? key, Array.isArray(value) ? value.join(' · ') : String(value)]);
  }
  for (const objective of params.objectives ?? []) rows.push(['Objective', `${objective.goal}${objective.metric ? ` (${objective.metric})` : ''}`]);
  for (const offering of params.offerings ?? []) rows.push(['Offering', `${offering.name}${offering.description ? `: ${offering.description}` : ''}`]);
  for (const persona of params.personas ?? []) rows.push(['Persona', `${persona.name}${persona.description ? `: ${persona.description}` : ''}`]);
  if (!rows.length) return null;
  return (
    <details className="group rounded-md border bg-muted/30 text-xs">
      <summary className="cursor-pointer select-none px-2 py-1.5 font-medium">Review the {rows.length} values it adds</summary>
      <dl className="max-h-72 space-y-1.5 overflow-y-auto border-t px-2 py-2">
        {rows.map(([label, value], index) => (
          <div key={index} className="min-w-0">
            <dt className="text-[11px] text-muted-foreground">{label}</dt>
            <dd className="[overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

/**
 * What the brand kit card will set: the logo as the website shows it, and the colours as swatches. An SVG
 * logo is shown through an <img> (never inline markup), so nothing in it can run.
 */
function BrandKitPreview({ params = {} }) {
  const [broken, setBroken] = useState(false);
  const logo = /^https?:\/\//i.test(params.logoUrl ?? '') ? params.logoUrl : params.logoSvg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(params.logoSvg)}` : null;
  const colors = Object.entries(params.colors ?? {}).filter(([, hex]) => /^#[0-9a-f]{6}$/i.test(hex));
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/30 p-2">
      {logo && !broken && (
        <div className="flex h-12 max-w-[160px] items-center rounded border bg-white px-2">
          <img src={logo} alt="Logo from the website" className="max-h-10 max-w-full object-contain" onError={() => setBroken(true)} referrerPolicy="no-referrer" />
        </div>
      )}
      {logo && broken && <span className="text-xs text-muted-foreground">The logo preview did not load; Apply still downloads it from the website.</span>}
      {colors.map(([key, hex]) => (
        <span key={key} className="flex items-center gap-1.5 text-xs">
          <span className="size-5 rounded border" style={{ background: hex }} />
          <span className="capitalize">{key}</span> <code className="text-[11px] text-muted-foreground">{hex}</code>
        </span>
      ))}
    </div>
  );
}

function ActionCard({ action, siteId, messageId, index, done = null }) {
  // Done before (kept on the message by the server): its result is shown and the button is gone, so the same
  // card can never run the action twice
  const [state, setState] = useState(done);
  const [busy, setBusy] = useState(false);
  // What the action needs is the server's (an admin's for automation), shown here as on any other button
  const blocked = useBlockedReason(action.needs ?? 'write');
  const run = async () => {
    // A delete gets the red confirmation and says it cannot be undone; everything else a plain one
    const confirmed = action.destructive
      ? await confirmAction({ title: action.describe, description: `${action.why ? `${action.why} ` : ''}This cannot be undone. A post already published stays on the platform.`, confirmLabel: 'Delete' })
      : await confirmAction({ title: action.describe, description: action.why || null, confirmLabel: action.describe.length <= 28 ? action.describe : 'Go ahead', destructive: false });
    if (!confirmed) return;
    setBusy(true);
    try {
      const result = await api.assistantAct(siteId, action.type, action.params, { messageId, ref: `action:${index}` });
      setState(result);
      toast.success(result.message);
      if (result.changed) dataChanged(result.changed);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };
  // The card's title already says exactly what will happen; the button only names the verb, so a long title
  // (a piece's full name) can never widen the panel
  const buttonLabel = action.destructive ? 'Delete' : action.type === 'run_tool' ? 'Run it' : ['fill_brand', 'apply_brand_kit'].includes(action.type) ? 'Apply' : action.label || 'Go ahead';
  return (
    <div className="min-w-0 space-y-1.5 rounded-lg border p-2.5">
      <p className="text-[13px] font-medium [overflow-wrap:anywhere]">{action.describe}</p>
      {action.why && <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{action.why}</p>}
      {action.type === 'fill_brand' && <BrandFillReview params={action.params} />}
      {action.type === 'apply_brand_kit' && <BrandKitPreview params={action.params} />}
      {state ? (
        <p className="text-xs text-emerald-700 dark:text-emerald-400">
          {state.message}{' '}
          {state.link && (
            <Link to={state.link.path} className="underline underline-offset-2">
              {state.link.label}
            </Link>
          )}
        </p>
      ) : action.missing?.length ? (
        // Said before anything runs: a run without its required input only fails after the confirmation
        <p className="rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
          Needs {action.missing.map((label) => `“${label}”`).join(', ')} first. Tell me and I&apos;ll prepare it again.
        </p>
      ) : (
        <Button
          size="sm"
          variant="outline"
          className={cn('h-auto min-h-7 max-w-full whitespace-normal text-left', action.destructive && 'text-red-600 hover:text-red-700 dark:text-red-400')}
          disabled={busy || Boolean(blocked)}
          title={blocked ?? undefined}
          onClick={run}
        >
          {busy ? <Loader2 className="animate-spin" /> : action.destructive ? <Trash2 /> : <Wand2 />} {buttonLabel}
        </Button>
      )}
    </div>
  );
}

/** How long one word of the reveal takes to settle (`.assistant-word` in index.css). */
const WORD_SETTLE_MS = 450;

/**
 * A new answer appears like Copilot's: word by word, each one rising out of a soft blur with a brief
 * glow in the brand colour, the whole answer in about two seconds however long it is. The cards follow
 * once the last word has settled. History, and anyone who asked their system for less motion, sees it at once.
 */
function useReveal(text, animate) {
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const words = wordCount(text);
  const step = Math.min(45, Math.max(10, Math.round(1800 / Math.max(words, 1))));
  const [done, setDone] = useState(!animate || reduce);
  useEffect(() => {
    if (done) return undefined;
    const timer = setTimeout(() => setDone(true), words * step + WORD_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [done, words, step]);
  return { step: done ? 0 : step, done };
}

function AssistantMessage({ message, siteId, onAsk, animate = false, onShown, onRevealed }) {
  const navigate = useNavigate();
  const data = message.data ?? {};
  const ref = useRef(null);
  const { step, done } = useReveal(message.content ?? '', animate);
  // Once the words have settled (and the cards had their moment), this answer is history: never replayed.
  // The callback is read from a ref, so a parent re-render does not restart the wait
  const revealed = useRef(onRevealed);
  revealed.current = onRevealed;
  useEffect(() => {
    if (!animate || !done) return undefined;
    const timer = setTimeout(() => revealed.current?.(), 600);
    return () => clearTimeout(timer);
  }, [animate, done]);
  useEffect(() => {
    // After the list's own scroll-to-bottom: bring the start of a new answer into view
    if (!animate) return undefined;
    const frame = requestAnimationFrame(() => onShown?.(ref.current));
    return () => cancelAnimationFrame(frame);
  }, [animate, onShown]);
  if (!done) {
    return (
      <div ref={ref} className="space-y-2">
        <Markdown text={message.content} revealStep={step} />
      </div>
    );
  }
  return (
    <div ref={ref} className={cn('space-y-2', animate && 'motion-safe:[&>*:not(:first-child)]:animate-in motion-safe:[&>*:not(:first-child)]:fade-in-0 motion-safe:[&>*:not(:first-child)]:slide-in-from-bottom-1')}>
      <Markdown text={message.content} />
      {data.fills?.length > 0 && <FillCard message={message} />}
      {/* What can be applied comes first, straight under the answer; the questions follow */}
      {data.actions?.map((action, index) => <ActionCard key={index} action={action} siteId={siteId} messageId={message.id} index={index} done={data.done?.[`action:${index}`]} />)}
      {data.questions?.map((question, index) => <QuestionCard key={index} question={question} siteId={siteId} messageId={message.id} index={index} done={data.done?.[`question:${index}`]} />)}
      {data.links?.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {data.links.map((link) => (
            <Button key={link.path} size="sm" variant="outline" className="h-auto min-h-6 max-w-full whitespace-normal px-2 text-left text-[11px]" onClick={() => navigate(link.path)}>
              {link.label}
            </Button>
          ))}
        </div>
      )}
      {data.sources?.length > 0 && (
        <div className="space-y-0.5 text-[11px] text-muted-foreground">
          {data.sources.map((source) => (
            <a key={source.url} href={source.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 hover:text-foreground">
              <Globe className="size-3 shrink-0" />
              <span className="truncate">{source.title || source.url}</span>
            </a>
          ))}
        </div>
      )}
      {data.used?.length > 0 && <p className="text-[10px] uppercase tracking-wide text-muted-foreground/70">Looked at: {[...new Set(data.used)].join(', ').replace(/_/g, ' ')}</p>}
      {data.followUps?.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {data.followUps.map((text) => (
            <button key={text} type="button" onClick={() => onAsk(text)} className="rounded-full border px-2.5 py-1 text-left text-[11px] text-muted-foreground hover:bg-muted/60 hover:text-foreground">
              {text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function AssistantWidget({ pageLabel }) {
  const location = useLocation();
  const assistant = useAssistant();
  const assistantName = useAssistantName();
  const [open, setOpen] = useState(false);
  const [siteId, setSiteId] = useState(null);
  const [siteName, setSiteName] = useState('');
  const [state, setState] = useState(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(null);
  const [freshId, setFreshId] = useState(null);
  const listRef = useRef(null);
  // A new answer's first line at the top of the list (or the bottom, when the whole answer fits)
  const showStart = useCallback((element) => {
    const list = listRef.current;
    if (!list || !element) return;
    const top = list.scrollTop + element.getBoundingClientRect().top - list.getBoundingClientRect().top - 12;
    list.scrollTo({ top, behavior: 'smooth' });
  }, []);

  // The site: the one in the URL, else the last one used, else the first
  useEffect(() => {
    const fromPath = siteFromPath(location.pathname);
    if (fromPath) {
      setSiteId(fromPath);
      try {
        localStorage.setItem(LAST_SITE, fromPath);
      } catch {
        // private window: the URL still names the site
      }
    } else if (!siteId) {
      let remembered = null;
      try {
        remembered = localStorage.getItem(LAST_SITE);
      } catch {
        remembered = null;
      }
      api
        .listSites()
        .then((sites) => {
          const site = sites.find((entry) => entry.id === remembered) ?? sites[0];
          if (site) setSiteId(site.id);
        })
        .catch(() => {});
    }
  }, [location.pathname, siteId]);

  useEffect(() => {
    if (!siteId) return;
    api
      .listSites()
      .then((sites) => setSiteName(sites.find((entry) => entry.id === siteId)?.name ?? ''))
      .catch(() => {});
  }, [siteId]);

  const load = useCallback(() => {
    if (!siteId) return;
    api
      .assistant(siteId)
      .then(setState)
      .catch((err) => setState({ messages: [], status: { ready: false, reason: err.message }, brief: { items: [] } }));
  }, [siteId]);
  useEffect(() => {
    if (open) load();
    // An answer is revealed once, when it arrives: closing the panel ends that, so reopening shows it at once
    else setFreshId(null);
  }, [open, load]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [state?.messages?.length, busy, step]);

  // Opening the panel lands on the latest message, at once: the conversation's length has not changed
  // since it was closed, so the scroll above never fires, and the list opened at the oldest message.
  // Twice: on the first render with what was already loaded, and again when the reload arrives
  const jumpsLeft = useRef(0);
  useEffect(() => {
    if (open) jumpsLeft.current = 2;
  }, [open]);
  useEffect(() => {
    if (!open || !jumpsLeft.current || !state?.messages?.length) return undefined;
    jumpsLeft.current -= 1;
    const frame = requestAnimationFrame(() => {
      const list = listRef.current;
      if (list) list.scrollTop = list.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [open, state]);

  const starters = useMemo(() => (STARTERS.find(([pattern]) => pattern.test(location.pathname)) ?? STARTERS.at(-1))[1], [location.pathname]);

  const ask = async (text) => {
    const message = String(text ?? input).trim();
    if (!message || busy || !siteId) return;
    setInput('');
    setBusy(true);
    setStep({ label: 'Thinking' });
    setState((current) => ({ ...current, messages: [...(current?.messages ?? []), { id: `local-${Date.now()}`, role: 'user', content: message, data: {} }] }));
    const requestId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const socket = getSocket();
    const onStep = (next) => setStep(next);
    socket.emit('assistant:subscribe', requestId);
    socket.on('assistant:step', onStep);
    try {
      const fields = (assistant?.fields() ?? []).map(({ apply, ...field }) => field);
      const result = await api.askAssistant(siteId, { message, screen: { path: location.pathname, title: pageLabel ?? document.title }, fields, requestId });
      setFreshId(result.message.id);
      setState((current) => ({ ...current, status: result.status, messages: [...(current?.messages ?? []), result.message] }));
    } catch (err) {
      toast.error(err.message);
      setState((current) => ({ ...current, messages: [...(current?.messages ?? []), { id: `error-${Date.now()}`, role: 'assistant', content: err.message, data: {} }] }));
    } finally {
      socket.off('assistant:step', onStep);
      socket.emit('assistant:unsubscribe', requestId);
      setBusy(false);
      setStep(null);
    }
  };

  const clear = async () => {
    if (!(await confirmAction({ title: 'Clear this conversation?', description: 'Your messages with the assistant on this site are removed. Facts and changes it made stay.', confirmLabel: 'Clear' }))) return;
    await api.clearAssistant(siteId).catch((err) => toast.error(err.message));
    load();
  };

  if (!siteId) return null;
  const messages = state?.messages ?? [];
  const ready = state?.status?.ready !== false;

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={`Ask ${assistantName}, the assistant`}
          className="group fixed bottom-5 right-5 z-40 flex size-12 items-center justify-center gap-2 rounded-full bg-linear-to-br from-primary to-violet-600 text-white sm:w-auto sm:px-3.5 shadow-lg shadow-primary/30 ring-1 ring-white/20 transition-all hover:-translate-y-0.5 hover:shadow-xl hover:shadow-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:pr-4"
        >
          <AssistantMark className="size-6 transition-transform duration-500 group-hover:rotate-90" />
          <span className="hidden text-sm font-semibold tracking-tight sm:inline">Ask {assistantName}</span>
        </button>
      )}
      {open && (
        <div role="dialog" aria-label={`${assistantName}, the RankScope assistant`} className="fixed inset-0 z-50 flex flex-col bg-background sm:inset-auto sm:bottom-5 sm:right-5 sm:h-[min(680px,calc(100vh-40px))] sm:w-[420px] sm:rounded-xl sm:border sm:shadow-2xl">
          <div className="flex items-center gap-2.5 border-b px-4 py-3">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-linear-to-br from-primary to-violet-600 text-white shadow-sm shadow-primary/30">
              <AssistantMark className="size-5" active={busy} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[14px] font-semibold tracking-tight">
                {assistantName}
                <span className="rounded bg-primary/10 px-1 py-px text-[9px] font-semibold uppercase tracking-wider text-primary">AI</span>
              </div>
              <div className="truncate text-[11px] text-muted-foreground">
                {siteName || 'This site'} · knows your data, searches the web
              </div>
            </div>
            {messages.length > 0 && (
              <Button size="icon" variant="ghost" className="size-7 text-muted-foreground" aria-label="Clear the conversation" onClick={clear}>
                <Trash2 className="size-3.5" />
              </Button>
            )}
            <Button size="icon" variant="ghost" className="size-7" aria-label="Close the assistant" onClick={() => setOpen(false)}>
              <X className="size-4" />
            </Button>
          </div>

          <div ref={listRef} className="flex-1 space-y-4 overflow-y-auto px-4 py-3">
            {!messages.length && (
              <div className="space-y-3">
                <p className="text-[13px] text-muted-foreground">Hi, I&apos;m {assistantName}. Ask anything about {siteName || 'this site'}: your numbers, what to do next, help with a field on this screen, or anything on the web.</p>
                {state?.brief?.items?.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Needs you</div>
                    {state.brief.items.map((item) => (
                      <div key={item.text} className="space-y-1.5 rounded-lg border p-2.5 text-[13px]">
                        <p>{item.text}</p>
                        <div className="flex flex-wrap gap-1.5">
                          {item.ask && (
                            <Button size="sm" className="h-6 px-2 text-[11px]" onClick={() => ask(item.ask)} disabled={!ready}>
                              Ask about it
                            </Button>
                          )}
                          {item.path && (
                            <Button asChild size="sm" variant="outline" className="h-6 px-2 text-[11px]">
                              <Link to={item.path}>
                                <ExternalLink className="size-3" /> Open
                              </Link>
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Try</div>
                  {starters.map((text) => (
                    <button key={text} type="button" disabled={!ready} onClick={() => ask(text)} className="block w-full rounded-lg border px-3 py-2 text-left text-[13px] hover:bg-muted/60 disabled:opacity-50">
                      {text}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((message) =>
              message.role === 'user' ? (
                <div key={message.id} className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-primary px-3 py-2 text-[13px] text-primary-foreground [overflow-wrap:anywhere]">
                  {message.content}
                </div>
              ) : (
                <AssistantMessage key={message.id} message={message} siteId={siteId} onAsk={ask} animate={message.id === freshId} onShown={showStart} onRevealed={() => setFreshId((current) => (current === message.id ? null : current))} />
              ),
            )}
            {busy && (
              <p className="flex items-center gap-2 text-xs">
                <AssistantMark className="size-4 text-primary" active />
                <span className="assistant-shimmer font-medium">{step?.label ?? 'Thinking'}…</span>
              </p>
            )}
          </div>

          <div className="border-t p-3">
            {!ready && <p className="mb-2 text-xs text-amber-700 dark:text-amber-400">{state?.status?.reason}</p>}
            <form
              className="flex items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                ask();
              }}
            >
              <textarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    ask();
                  }
                }}
                rows={1}
                placeholder="Ask anything…"
                aria-label="Message"
                disabled={!ready}
                className="max-h-32 min-h-9 flex-1 resize-none rounded-lg border border-input bg-background px-3 py-2 text-[13px] [field-sizing:content] disabled:opacity-60"
              />
              <Button type="submit" size="icon" className={cn('size-9 shrink-0 rounded-lg')} disabled={busy || !input.trim() || !ready} aria-label="Send">
                {busy ? <Loader2 className="animate-spin" /> : <ArrowUp />}
              </Button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
