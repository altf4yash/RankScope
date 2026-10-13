import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Bot, CalendarPlus, ExternalLink, FileDown, Link2, Loader2, RefreshCw, PencilLine, Play, Send, Sparkles, Target, Trash2, UserRoundPlus, UsersRound } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { InfoTip } from '@/components/InfoTip';
import { ToolResult } from '@/components/marketing/ToolResults';
import { ToolRunContext } from '@/components/marketing/ToolkitResults';
import { NoSites, SiteSelect, useMarketingSite } from '@/components/marketing/useMarketingSite';
import { PageTitle, Panel, PanelHeader } from '@/components/shell';
import { api } from '@/lib/api';
import { useDataChanged } from '@/lib/assistant';
import { timeAgo } from '@/lib/format';
import { cn } from '@/lib/utils';
import { confirmAction } from '@/components/confirm';
import { reveal as revealElement } from '@/lib/reveal';
import { InboxPanel, LeadQueue } from '@/components/marketing/InboxPanel';
import { pickChoices, useAssistantFields } from '@/lib/assistant';

/**
 * Marketing agent: the toolkit (Postroom's modules). Every tool is rendered from the spec the server
 * sends — its fields become the form — so a tool added on the server appears here with no new screen.
 *
 * The toolkit fills itself in: the server pre-fills each tool from what the app already holds (brand,
 * plan, drafts, comments and leads from n8n, Search Console) and ranks the tools worth running now. A
 * person is asked only for what the app cannot know, and the scheduler can run the recommendations alone.
 */

const PLATFORM_LABELS = { facebook: 'Facebook', instagram: 'Instagram', linkedin: 'LinkedIn', x: 'X', youtube: 'YouTube', google_business: 'Google Business' };
const ACTION_ICONS = { makePdf: FileDown, setFollowerTarget: Target, saveLead: UserRoundPlus, addLinks: Link2, addOutlets: Link2, savePersonas: UsersRound, applyToPiece: PencilLine, addTopics: Target, addIdeas: CalendarPlus, postComment: Send };
/** Where an action's result can be seen, offered in its toast. */
const ACTION_DESTINATION = { saveLead: ['leads', 'Open leads'], addLinks: ['links', 'Open links'], addOutlets: ['links', 'Open links'], savePersonas: ['brand', 'Open brand'], applyToPiece: ['content', 'Open content'], addTopics: ['brand?tab=profile&section=channels', 'Open brand'], addIdeas: ['plan', 'Open plan'] };

/** A tool's form: its defaults, overlaid with what the app filled in. */
const initialForm = (tool) =>
  Object.fromEntries(tool.fields.map((field) => [field.key, tool.prefill?.values?.[field.key] ?? field.default ?? (field.kind === 'platforms' ? [] : '')]));

export function MarketingToolsPage() {
  const { siteId, sites, empty } = useMarketingSite('tools');
  if (empty) {
    return (
      <>
        <PageTitle title="Tools" />
        <NoSites />
      </>
    );
  }
  if (!siteId) return <Skeleton className="h-96 rounded-lg" />;
  return <SiteTools key={siteId} siteId={siteId} sites={sites} />;
}

const OTHER_AUDIENCE = '__other__';

/**
 * Who a tool writes for: a dropdown of the brand's personas, like every other choice on the form, with
 * "Someone else" opening a box to type an audience. (It was a text box with a browser suggestion list,
 * which looked like a dropdown and behaved like an input.) An audience that is not a persona, filled by
 * the app or the assistant, shows as "Someone else" with its text.
 */
function AudiencePicker({ id, value, personas, placeholder, missing, inputClass, onChange }) {
  const listed = personas.includes(value);
  const [typing, setTyping] = useState(() => Boolean(value) && !listed);
  useEffect(() => {
    if (value && !personas.includes(value)) setTyping(true);
    else if (personas.includes(value)) setTyping(false);
  }, [value, personas]);
  if (!personas.length) {
    return <input id={id} aria-invalid={missing || undefined} value={value ?? ''} placeholder={placeholder ?? 'Who it is for'} onChange={(event) => onChange(event.target.value)} className={cn(inputClass, 'h-8 px-2.5')} />;
  }
  return (
    <div className="space-y-1.5">
      <select
        id={id}
        aria-invalid={missing || undefined}
        value={typing ? OTHER_AUDIENCE : listed ? value : ''}
        onChange={(event) => {
          const next = event.target.value;
          setTyping(next === OTHER_AUDIENCE);
          onChange(next === OTHER_AUDIENCE ? '' : next);
        }}
        className={cn(inputClass, 'h-8 px-2')}
      >
        <option value="">Choose who it is for</option>
        {personas.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
        <option value={OTHER_AUDIENCE}>Someone else (type it)</option>
      </select>
      {typing && (
        <input aria-label="Describe the audience" autoFocus={!value} value={value ?? ''} placeholder={placeholder ?? 'Describe the audience'} onChange={(event) => onChange(event.target.value)} className={cn(inputClass, 'h-8 px-2.5')} />
      )}
    </div>
  );
}

function Field({ field, value, onChange, personas = [], source, missing }) {
  // The draft a text came from: filled by the app, carried with the run, never typed
  if (field.kind === 'piece') return null;
  const id = `tool-${field.key}`;
  const inputClass = cn('w-full rounded-md border border-input bg-background text-[13px]', missing && 'border-amber-500 ring-1 ring-amber-500/40');
  let control;
  if (field.kind === 'platform') {
    const options = field.options ?? Object.keys(PLATFORM_LABELS);
    control = (
      <select id={id} value={value ?? ''} onChange={(event) => onChange(event.target.value)} className={cn(inputClass, 'h-8 px-2')}>
        {options.map((platform) => (
          <option key={platform} value={platform}>
            {PLATFORM_LABELS[platform] ?? platform}
          </option>
        ))}
      </select>
    );
  } else if (field.kind === 'persona') {
    control = <AudiencePicker id={id} value={value} personas={personas} placeholder={field.placeholder} missing={missing} inputClass={inputClass} onChange={onChange} />;
  } else if (field.kind === 'platforms') {
    const list = value ?? [];
    control = (
      <div className="flex flex-wrap gap-1.5">
        {Object.entries(PLATFORM_LABELS).map(([platform, label]) => (
          <button
            key={platform}
            type="button"
            aria-pressed={list.includes(platform)}
            onClick={() => onChange(list.includes(platform) ? list.filter((entry) => entry !== platform) : [...list, platform])}
            className={cn('h-7 rounded-md border px-2.5 text-xs', list.includes(platform) ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted/60')}
          >
            {label}
          </button>
        ))}
      </div>
    );
  } else if (field.kind === 'select') {
    control = (
      <select id={id} value={value ?? ''} onChange={(event) => onChange(event.target.value)} className={cn(inputClass, 'h-8 px-2')}>
        {field.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  } else if (field.kind === 'textarea') {
    control = <textarea id={id} aria-invalid={missing || undefined} rows={3} value={value ?? ''} placeholder={field.placeholder ?? ''} onChange={(event) => onChange(event.target.value)} className={cn(inputClass, 'px-2.5 py-1.5')} />;
  } else {
    control = <input id={id} aria-invalid={missing || undefined} type={field.kind === 'number' ? 'number' : 'text'} value={value ?? ''} placeholder={field.placeholder ?? ''} onChange={(event) => onChange(event.target.value)} className={cn(inputClass, 'h-8 px-2.5')} />;
  }
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        {field.kind === 'platforms' ? <div className="text-sm font-medium">{field.label}</div> : <label htmlFor={id} className="text-sm font-medium">{field.label}</label>}
        {source && (
          <span className="inline-flex min-w-0 items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
            <Sparkles className="size-3 shrink-0" />
            <span className="[overflow-wrap:anywhere]">Filled from {source}</span>
          </span>
        )}
        {missing && <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">Only you can give this</span>}
      </div>
      {control}
      {field.hint && <p className="text-xs text-muted-foreground">{field.hint}</p>}
    </div>
  );
}

/** The tools worth running now, each with the reason, run in one click with the pre-filled inputs. */
function Recommended({ siteId, items, tools, busy, onRun, onOpen, onRunAll }) {
  const byId = new Map(tools.map((tool) => [tool.id, tool]));
  return (
    <Panel>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 text-[13px] font-semibold">
            <Bot className="size-4 text-primary" /> Recommended now
            <InfoTip text="The agent reads your brand, plan, drafts, new comments and leads, Search Console and the link tracker, and picks the tools that have something new to work on. Inputs are already filled in." />
          </h2>
          <p className="text-xs text-muted-foreground">
            {items.length ? `${items.length} tool${items.length === 1 ? ' has' : 's have'} something to work on, inputs already filled in.` : 'Nothing new to work on right now. The agent checks again whenever new comments, leads or drafts arrive.'}
          </p>
        </div>
        {items.length > 1 && (
          <Button size="sm" needs="write" disabled={Boolean(busy)} onClick={onRunAll}>
            {busy === 'all' ? <Loader2 className="animate-spin" /> : <Play />} Run all {items.length}
          </Button>
        )}
      </div>
      {items.length > 0 && (
        <ul className="divide-y">
          {items.map((item) => {
            const tool = byId.get(item.toolId);
            if (!tool) return null;
            return (
              <li key={item.toolId} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[13px] font-medium">
                    {tool.name}
                    <InfoTip text={tool.job} />
                  </div>
                  <div className="text-xs text-muted-foreground">{item.reason}</div>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <Button size="sm" variant="ghost" className="h-7" onClick={() => onOpen(item.toolId)}>
                    <PencilLine /> Review
                  </Button>
                  <Button size="sm" variant="outline" className="h-7" needs="write" disabled={Boolean(busy)} onClick={() => onRun(tool)}>
                    {busy === `rec:${tool.id}` ? <Loader2 className="animate-spin" /> : <Play />} Run
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="border-t px-4 py-2 text-[11px] text-muted-foreground">
        Want this hands-off? Turn on <span className="font-medium text-foreground">Run the marketing tools</span> in{' '}
        <Link to={`/settings/${siteId}`} className="text-primary underline-offset-2 hover:underline">
          Settings → Automation
        </Link>{' '}
        and the agent runs these on its own (at most 3 a run). Nothing is posted or sent.
      </p>
    </Panel>
  );
}

function SiteTools({ siteId, sites }) {
  const site = sites.find((entry) => entry.id === siteId);
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [tools, setTools] = useState(null);
  const [recommended, setRecommended] = useState([]);
  const [personas, setPersonas] = useState([]);
  const [runs, setRuns] = useState([]);
  const [run, setRun] = useState(null);
  const [form, setForm] = useState({});
  const [busy, setBusy] = useState(null);
  // What a click asked to see: the tool's form or a result. Both sit below the fold, so they are
  // scrolled into view once rendered (a result arrives from the server a moment after the click)
  const [reveal, setReveal] = useState(null);
  const toolPanel = useRef(null);
  const runPanel = useRef(null);

  const toolId = params.get('tool');
  const runId = params.get('run');
  const tool = tools?.find((entry) => entry.id === toolId) ?? tools?.find((entry) => entry.id === recommended[0]?.toolId) ?? tools?.[0] ?? null;
  const recommendedIds = useMemo(() => new Set(recommended.map((entry) => entry.toolId)), [recommended]);
  const setParam = (changes) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  };

  const loadToolkit = useCallback(
    () =>
      api
        .marketingTools(siteId)
        .then((data) => {
          setTools(data.tools);
          setRecommended(data.recommended ?? []);
          setPersonas(data.personas ?? []);
        })
        .catch((err) => toast.error(err.message)),
    [siteId],
  );

  useEffect(() => {
    loadToolkit();
  }, [loadToolkit]);

  // A fresh form, with the spec's defaults and what the app filled in, whenever the tool changes
  const toolKey = tool?.id;
  useEffect(() => {
    if (tool) setForm(initialForm(tool));
    // Only on a change of tool: a refreshed toolkit must not wipe what a person typed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toolKey]);

  const loadRuns = useCallback(async () => {
    if (!toolKey) return;
    try {
      setRuns(await api.toolRuns(siteId, toolKey));
    } catch (err) {
      toast.error(err.message);
    }
  }, [siteId, toolKey]);

  useEffect(() => {
    loadRuns();
  }, [loadRuns]);
  // A tool the assistant ran, or replies it drafted, show at once
  useDataChanged(['tools', 'inbox'], () => {
    loadToolkit();
    loadRuns();
  });

  useEffect(() => {
    if (!runId) return setRun(null);
    api.toolRun(siteId, runId).then(setRun).catch((err) => toast.error(err.message));
    return undefined;
  }, [siteId, runId]);

  useEffect(() => {
    if (!reveal) return undefined;
    const ready = reveal.kind === 'tool' ? tool?.id === reveal.id : run?.id === reveal.id;
    if (!ready) return undefined;
    const frame = requestAnimationFrame(() => {
      setReveal(null);
      // The form gets the cursor where the person is needed: the field only they can fill, else the first one
      revealElement((reveal.kind === 'tool' ? toolPanel : runPanel).current, { focus: reveal.kind === 'tool' });
    });
    return () => cancelAnimationFrame(frame);
  }, [reveal, tool?.id, run?.id]);

  const openTool = (id) => {
    setParam({ tool: id, run: null });
    setReveal({ kind: 'tool', id });
  };
  const openRun = (id, toolId = null) => {
    setParam(toolId ? { tool: toolId, run: id } : { run: id });
    setReveal({ kind: 'run', id });
  };

  // M11: "fill this tool in for me" — the open tool's fields, applied into the form
  useAssistantFields(
    (tool?.fields ?? [])
      .filter((field) => field.kind !== 'piece')
      .map((field) => ({
        id: `tool.${field.key}`,
        label: `${tool.name}: ${field.label}`,
        value: Array.isArray(form[field.key]) ? form[field.key].join(', ') : form[field.key] ?? '',
        options: field.kind === 'select' ? field.options : field.kind === 'platform' ? field.options ?? Object.keys(PLATFORM_LABELS) : null,
        apply: (value) =>
          setForm((current) => ({
            ...current,
            [field.key]: field.kind === 'platforms' ? pickChoices(value, field.options ?? Object.keys(PLATFORM_LABELS)) : value,
          })),
      })),
  );

  const groups = useMemo(() => {
    const out = new Map();
    for (const entry of tools ?? []) out.set(entry.group, [...(out.get(entry.group) ?? []), entry]);
    return [...out.entries()];
  }, [tools]);

  /** One run; the toolkit is reloaded after, since a finished run changes what is recommended. */
  const runWith = async (target, values) => {
    const created = await api.runTool(siteId, target.id, values);
    toast.success(`${target.name} is ready`, { action: { label: 'Open', onClick: () => openRun(created.id, target.id) } });
    return created;
  };

  const submit = async (event) => {
    event.preventDefault();
    setBusy('run');
    try {
      const created = await runWith(tool, form);
      await Promise.all([loadRuns(), loadToolkit()]);
      openRun(created.id);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const runRecommended = async (target) => {
    setBusy(`rec:${target.id}`);
    try {
      const created = await runWith(target, initialForm(target));
      await loadToolkit();
      openRun(created.id, target.id);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const runAll = async () => {
    setBusy('all');
    let last = null;
    for (const item of recommended) {
      const target = tools.find((entry) => entry.id === item.toolId);
      if (!target) continue;
      try {
        last = { tool: target.id, run: (await runWith(target, initialForm(target))).id };
      } catch (err) {
        toast.error(err.message);
      }
    }
    await loadToolkit();
    if (last) openRun(last.run, last.tool);
    setBusy(null);
  };

  const action = async (actionId, body = {}) => {
    setBusy(body.force ? `${actionId}:again` : actionId);
    try {
      const result = await api.toolAction(siteId, run.id, actionId, body);
      // A made file is remembered on the run: the button becomes "Open" and nothing is drawn twice
      if (result.pdf) setRun((current) => (current?.id === run.id ? { ...current, output: { ...current.output, pdf: result.pdf } } : current));
      const [section, label] = ACTION_DESTINATION[actionId] ?? [];
      // A made file (the lead magnet PDF) opens in a new tab; otherwise the toast offers where the result went
      if (result.url) toast.success(result.message ?? 'Done', { action: { label: 'Open', onClick: () => window.open(result.url, '_blank', 'noopener') } });
      else toast.success(result.message ?? 'Done', section ? { action: { label, onClick: () => navigate(`/marketing/${siteId}/${section}`) } } : undefined);
      if (actionId === 'savePersonas') loadToolkit();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(null);
    }
  };

  const remove = async (id) => {
    if (!(await confirmAction({ title: 'Delete this result?', description: 'The tool\'s answer is removed. This cannot be undone.' }))) return;
    try {
      await api.deleteToolRun(siteId, id);
      if (id === runId) setParam({ run: null });
      loadRuns();
    } catch (err) {
      toast.error(err.message);
    }
  };

  if (!tools) return <Skeleton className="h-96 rounded-lg" />;
  const missing = new Set(tool?.prefill?.missing ?? []);
  const sources = tool?.prefill?.sources ?? {};
  const filledCount = Object.keys(sources).length;
  return (
    <div className="space-y-4">
      <PageTitle title="Tools" description={`${site?.name ?? ''} · Postroom's toolkit, written for this brand and filled in from what the app already knows`} actions={<SiteSelect siteId={siteId} sites={sites} section="tools" />} />

      <Recommended siteId={siteId} items={recommended} tools={tools} busy={busy} onRun={runRecommended} onRunAll={runAll} onOpen={openTool} />

      <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
        <select
          aria-label="Tool"
          value={tool?.id ?? ''}
          onChange={(event) => openTool(event.target.value)}
          className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm lg:hidden"
        >
          {groups.map(([group, list]) => (
            <optgroup key={group} label={group}>
              {list.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                  {recommendedIds.has(entry.id) ? ' ●' : ''}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <nav aria-label="Tools" className="hidden lg:flex lg:flex-col lg:gap-3">
          {groups.map(([group, list]) => (
            <div key={group} className="shrink-0 space-y-1">
              <div className="px-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{group}</div>
              {list.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  title={entry.job}
                  onClick={() => openTool(entry.id)}
                  className={cn('flex w-full items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1.5 text-left text-[13px]', entry.id === tool?.id ? 'bg-primary/10 font-medium text-primary' : 'hover:bg-muted/60')}
                >
                  <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                  {recommendedIds.has(entry.id) && <span aria-label="Recommended now" className="size-1.5 shrink-0 rounded-full bg-primary" />}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="min-w-0 space-y-4">
          {/* M10: these two work from what arrived, not from pasted text; the form below stays for anything else */}
          {tool?.id === 'reply' && <InboxPanel siteId={siteId} />}
          {tool?.id === 'qualify' && <LeadQueue siteId={siteId} />}
          {tool && (
            <div ref={toolPanel} className="scroll-mt-20">
              <Panel>
                <div className="border-b px-4 py-2.5">
                  <h2 className="text-[13px] font-semibold">{tool.name}</h2>
                  <p className="text-xs text-muted-foreground">{tool.job}</p>
                </div>
                <form className="space-y-3 p-4" onSubmit={submit}>
                  {(filledCount > 0 || missing.size > 0) && (
                    <div className={cn('rounded-md border px-3 py-2 text-xs', missing.size ? 'border-amber-500/40 bg-amber-500/5' : 'border-emerald-500/30 bg-emerald-500/5')}>
                      {filledCount > 0 && <span>The agent filled in {filledCount} field{filledCount === 1 ? '' : 's'} from your data. Check them and run. </span>}
                      {missing.size > 0 && (
                        <span className="font-medium text-amber-800 dark:text-amber-300">
                          It cannot know {[...missing].map((key) => `“${tool.fields.find((field) => field.key === key)?.label}”`).join(', ')}: that is the only thing to add.
                        </span>
                      )}
                    </div>
                  )}
                  {tool.fields.map((field) => (
                    <Field
                      key={field.key}
                      field={field}
                      personas={personas}
                      value={form[field.key]}
                      source={sources[field.key]}
                      missing={missing.has(field.key) && !form[field.key]}
                      onChange={(value) => setForm((current) => ({ ...current, [field.key]: value }))}
                    />
                  ))}
                  {tool.note && <p className="text-xs text-muted-foreground">{tool.note}</p>}
                  <Button type="submit" size="sm" needs="write" disabled={Boolean(busy)}>
                    {busy === 'run' ? <Loader2 className="animate-spin" /> : <Sparkles />} {busy === 'run' ? (tool.slow ? 'Searching and reading pages… (up to a minute)' : 'Working… (10–30 seconds)') : `Run ${tool.name}`}
                  </Button>
                </form>
              </Panel>
            </div>
          )}

          {run && (
            <div ref={runPanel} className="scroll-mt-20 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-medium">{run.title}</div>
                  <div className="text-xs text-muted-foreground">
                    {run.createdBy ? `${run.createdBy} · ` : ''}
                    {timeAgo(run.createdAt)}
                    {run.costUsd != null ? ` · $${run.costUsd.toFixed(3)}` : ''}
                  </div>
                </div>
                {run.status === 'done' &&
                  (tool?.actions ?? []).filter((entry) => !entry.needsInput || run.input?.[entry.needsInput]).map((entry) => {
                    const Icon = ACTION_ICONS[entry.id] ?? Sparkles;
                    // The PDF exists: open it, or remake it after the brand kit or the facts changed
                    if (entry.id === 'makePdf' && run.output?.pdf?.url) {
                      return (
                        <div key={entry.id} className="flex items-center gap-1">
                          <Button asChild size="sm" variant="outline">
                            <a href={run.output.pdf.url} target="_blank" rel="noopener noreferrer">
                              <ExternalLink /> Open the PDF
                            </a>
                          </Button>
                          <Button size="sm" variant="ghost" needs="write" className="text-muted-foreground" title="Draw a new version, for after the brand kit or the facts changed" disabled={Boolean(busy)} onClick={() => action(entry.id, { force: true })}>
                            {busy === `${entry.id}:again` ? <Loader2 className="animate-spin" /> : <RefreshCw />} Remake
                          </Button>
                        </div>
                      );
                    }
                    return (
                      <Button key={entry.id} size="sm" variant="outline" needs="write" disabled={Boolean(busy)} onClick={() => action(entry.id)}>
                        {busy === entry.id ? <Loader2 className="animate-spin" /> : <Icon />} {entry.label}
                        {entry.id === 'setFollowerTarget' && run.output?.projection ? ` (${run.output.projection.high.toLocaleString('en-IN')})` : ''}
                      </Button>
                    );
                  })}
              </div>
              <ToolRunContext.Provider value={{ siteId, toolName: tool?.name ?? run.toolId }}>
                <ToolResult key={run.id} run={run} />
              </ToolRunContext.Provider>
            </div>
          )}

          {runs.length > 0 && (
            <Panel>
              <PanelHeader title="Earlier runs" />
              <ul className="divide-y">
                {runs.map((entry) => (
                  <li key={entry.id} className="flex items-center gap-2 px-4 py-2">
                    <button type="button" onClick={() => openRun(entry.id)} className={cn('min-w-0 flex-1 text-left text-[13px]', entry.id === runId && 'font-medium text-primary')}>
                      <div className="truncate">{entry.title}</div>
                      <div className="text-xs text-muted-foreground">
                        {entry.status === 'failed' ? 'failed · ' : ''}
                        {entry.createdBy === 'marketing-tools' ? 'run by the agent · ' : ''}
                        {timeAgo(entry.createdAt)}
                        {entry.costUsd != null ? ` · $${entry.costUsd.toFixed(3)}` : ''}
                      </div>
                    </button>
                    <Button size="icon" variant="ghost" className="size-7 text-muted-foreground hover:text-destructive" aria-label="Delete run" needs="write" onClick={() => remove(entry.id)}>
                      <Trash2 className="size-3.5" />
                    </Button>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}
